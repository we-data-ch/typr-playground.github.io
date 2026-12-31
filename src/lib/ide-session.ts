// Session webR persistante pour le mode IDE (spec « Agent Spec — IDE Mode.md » §4).
//
// Contrairement à `runR` (webr.ts), qui ouvre un `Shelter` par exécution et le purge
// aussitôt — le playground est sans mémoire —, ce module garde le même shelter ouvert
// d'un run à l'autre : les affectations `<-` atterrissent dans `globalenv()` et y
// restent, ce qui donne au mode IDE sa sémantique de session (D7). Le partage avec le
// playground vient gratis : `initWebR` est déjà un singleton pour toute l'application.

import type { Shelter } from 'webr';
import { initWebR, writeVfsFile, mkdirRecursiveVfs } from './webr';
import { compileTypR } from './typr-wasm';

// ATTENTION — le prélude TypR pollue globalenv (T7.1) : chaque programme compilé
// émet ~200 fonctions utilitaires dans la session, dont des homonymes de base R
// (`get`, `cat`, `gsub`, `substr`, `getwd`, `setwd`, `dir`, `plot`, `filter`…).
// Conséquences partout dans ce fichier :
//  1. tout appel au R de base est qualifié `base::` (sinon on tape la version TypR) ;
//  2. le panneau Environment soustrait le prélude via un baseline capturé après
//     pré-chauffage (sinon il noie les variables utilisateur sous 200 entrées).

export type IdeSessionStatus = 'idle' | 'booting' | 'ready' | 'error';

let shelter: Shelter | null = null;
let shelterPromise: Promise<Shelter> | null = null;
/** Noms présents dans globalenv juste après pré-chauffage du prélude — soustraits du panneau Environment. */
let baselineNames: string[] = [];

/** Ouvre (ou retourne) la session persistante. Suppose webR initialisé — sinon le lance. */
export function ensureSession(): Promise<Shelter> {
  if (shelter) return Promise.resolve(shelter);
  if (shelterPromise) return shelterPromise;

  shelterPromise = (async () => {
    const webR = await initWebR();
    const s = await new webR.Shelter();
    // Pré-chauffage : exécute un micro-programme compilé pour que le prélude TypR
    // soit déjà chargé, puis capture le baseline AVANT toute variable utilisateur.
    // Sans ça, le premier run ferait apparaître ~200 entrées parasites (T7.1).
    try {
      const { rCode, errors } = compileTypR('# prelude warm-up\n');
      if (!errors && rCode) await s.captureR(rCode, { captureStreams: true });
      // Le pré-chauffage ouvre un device graphique → Rplots.pdf parasite (T7.1).
      await webR.FS.unlink('/home/web_user/Rplots.pdf').catch(() => {});
      const ls = await s.evalR('base::ls(envir = globalenv())');
      // SAFETY: `ls()` renvoie toujours un character vector R → toJs() = { values: string[] }.
      baselineNames = (await ls.toJs() as { values: string[] }).values;
    } catch {
      // WASM pas prêt ou R capricieux : baseline vide, le filtre est juste inopérant.
      baselineNames = [];
    }
    shelter = s;
    return s;
  })().finally(() => {
    // Ne pas garder la promesse si elle a échoué : un nouvel appel doit réessayer.
    if (!shelter) shelterPromise = null;
  });

  return shelterPromise;
}

/**
 * Remise à zéro complète (D8) : le shelter accumule les allocations R depuis sa
 * création — on le purge, on en repart avec un neuf, et on vide explicitement
 * `globalenv()` au cas où une liaison aurait survécu à la purge. Bouton « Reset »
 * du mode script ; appelé automatiquement avant chaque run projet.
 */
export async function resetSession(): Promise<void> {
  const s = await ensureSession();
  // T8/R1 : plus de `shelter.purge()` + recréation. webR annule (« Canceled ») les
  // appels FS/eval qui suivent un purge de près — après un Reset, les runs
  // suivants ne peuplaient plus l'environnement (bug review). On garde le MÊME
  // shelter et on supprime uniquement les objets utilisateur (hors baseline
  // prélude) : même sémantique de remise à zéro, zéro course.
  try {
    const baselineLit = baselineNames.length
      ? `c(${baselineNames.map((n) => JSON.stringify(n)).join(',')})`
      : 'base::character(0)';
    await s.evalR(
      `base::rm(list = base::setdiff(base::ls(envir = globalenv()), ${baselineLit}), envir = globalenv())`,
    );
  } catch { /* la session reste utilisable ; l'env du run suivant tranchera */ }
  await s.evalR('base::setwd("/home/web_user")').catch(() => {});
}

/** True si une session existe déjà (T10) : les corvées comme leaveSessionCwd ne doivent
    pas DÉMARRER webR pour ensuite nettoyer — elles ne concernent qu'une session vivante. */
export function sessionExists(): boolean {
  return shelter !== null;
}

export const SESSION_CWD_ROOT = '/home/web_user';

/**
 * Sort le cwd R de `/` avant une suppression massive (T7.6) : Emscripten refuse
 * `rmdir` sur le répertoire courant — après un run projet, le cwd EST le dossier
 * projet, et le Reset échouait silencieusement à le supprimer.
 */
export async function leaveSessionCwd(): Promise<void> {
  const s = await ensureSession();
  await s.evalR('base::setwd("/")').catch(() => {});
}

/**
 * Synchronise un projet IDE vers le VFS sous `/home/web_user/<name>/` (T5) :
 * tous les fichiers (compilés comme contexte) sont écrits, pour que le R généré
 * voie un vrai projet sur disque — puis la session se place dedans (setwd).
 */
export async function syncProjectToVfs(
  name: string,
  files: { path: string; content: string }[],
): Promise<string> {
  const root = `${SESSION_CWD_ROOT}/${name.replace(/[^A-Za-z0-9_.-]/g, '-')}`;
  await mkdirRecursiveVfs(root);
  const encoder = new TextEncoder();
  for (const file of files) {
    const target = `${root}/${file.path}`;
    await mkdirRecursiveVfs(target.slice(0, target.lastIndexOf('/')));
    await writeVfsFile(target, encoder.encode(file.content));
  }
  const s = await ensureSession();
  await s.evalR(`base::setwd(${JSON.stringify(root)})`); // `setwd` de base, pas celui du prélude
  return root;
}

export interface IdeRunResult {
  output: string;
  error: string | null;
}

// Pont de debug/test : expose la couche session (dev only, jamais en production)
// pour que les tests Playwright sondent l'état réel de la session courante.
if (import.meta.env.DEV && typeof window !== 'undefined') {
  // SAFETY: window accepte n'importe quelle propriété à l'exécution ; le double cast
  // sert uniquement à poser une clé debug sans la déclarer dans la lib dom.ts.
  (window as unknown as Record<string, unknown>).__ideSession = {
    ensureSession,
    runInSession,
    resetSession,
    listEnv,
  };
}

/** Une entrée du panneau « Environment » (T4) : objet du globalenv de la session. */
export interface EnvEntry {
  name: string;
  className: string;
  preview: string;
}

/**
 * Liste les objets du `globalenv()` de la session, sous forme tabulée `nom \t classe \t aperçu`.
 * Base R uniquement (pas de jsonlite dans webR de base) ; `str(max.level = 1)` tronqué à
 * 140 caractères pour l'aperçu. Environnement vide → liste vide (le panneau affiche sa note).
 */
export async function listEnv(): Promise<EnvEntry[]> {
  const s = await ensureSession();
  // `mget` évite le `get` de base (masqué par le prélude) ; le baseline fait le tri.
  const baselineLit = baselineNames.length
    ? `c(${baselineNames.map((n) => JSON.stringify(n)).join(',')})`
    : 'base::character(0)';
  const wrapped = `
    .typr_env_all <- base::ls(envir = globalenv())
    .typr_env_names <- base::setdiff(.typr_env_all, ${baselineLit})
    if (length(.typr_env_names) > 0L) {
      .vals <- base::mget(.typr_env_names, envir = globalenv(), inherits = FALSE)
      base::cat(base::paste(vapply(base::names(.vals), function(n) {
        o <- .vals[[n]]
        d <- tryCatch(utils::capture.output(utils::str(o, max.level = 1))[1], error = function(e) NA_character_)
        if (is.na(d)) d <- "?"
        d <- base::substr(base::gsub("[[:space:]]+", " ", d), 1, 140)
        base::paste(n, base::paste(base::class(o), collapse = ", "), d, sep = "\t")
      }, character(1)), collapse = "\n"))
    }
  `;
  // Les erreurs remontent (la pane affiche sa note rouge) — plus de silence T7.1.
  const result = await s.captureR(wrapped, {
    withAutoprint: false,
    captureStreams: true,
    captureConditions: false,
  });
  await s.evalR('base::rm(.typr_env_all, .typr_env_names, .vals, envir = globalenv())').catch(() => {});

  const stdout = result.output
    .filter((e) => e.type === 'stdout')
    .map((e) => String(e.data))
    .join('\n');

  return stdout
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [name, className, preview] = line.split('\t');
      return { name: name ?? '?', className: className ?? '?', preview: preview ?? '' };
    });
}

/**
 * Exécute du code R (déjà transpilé depuis TypR par l'appelant) dans la session.
 * Capture stdout via `capture.output`, comme `runR`, mais sans purge finale : c'est
 * toute la différence entre « console de playground » et « session d'IDE ».
 */
export async function runInSession(rCode: string): Promise<IdeRunResult> {
  try {
    const s = await ensureSession();
    const wrappedCode = `
      .typr_ide_output <- capture.output({
        ${rCode}
      })
      cat(.typr_ide_output, sep = "\\n")
    `;

    const result = await s.captureR(wrappedCode, {
      withAutoprint: false,
      captureStreams: true,
      captureConditions: false,
    });

    const parts: string[] = [];
    for (const event of result.output) {
      if (event.type === 'stdout') parts.push(event.data);
    }

    await s.evalR('rm(.typr_ide_output)').catch(() => {});

    return { output: parts.join('\n').trimEnd(), error: null };
  } catch (e) {
    return { output: '', error: String(e) };
  }
}
