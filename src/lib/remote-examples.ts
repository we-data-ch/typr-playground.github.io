import { sanitizeRelPath } from './webr';

// Chargement des exemples distants `#example=<id>` (AGENT SPEC §2.2, tâche P2) —
// fait partie du contrat avec typr.github.io : NE PAS MODIFIER sans synchroniser
// les deux dépôts.
//
// Le fetch est cross-origin : GitHub Pages n'émet pas d'en-têtes CORS, donc la
// base est raw.githubusercontent.com (`Access-Control-Allow-Origin: *`, pas de
// cache CDN à purger) pendant que le dépôt du site reste la source de vérité.
// Deux états d'erreur prescrits, jamais d'écran blanc :
//
//   id inconnu      → "Unknown example <id>"        + éditeur vide
//   échec réseau    → "Could not load example (network/CORS)" + éditeur vide

export const EXAMPLES_BASE =
  'https://raw.githubusercontent.com/we-data-ch/typr.github.io/main/static/examples';

/**
 * Métadonnées d'un exemple, telles que publiées par le manifeste du site.
 * Extension T12 (philosophie webrarian : le lien pointe vers le contenu plutôt
 * que de le porter) : une entrée peut décrire un PROJET multi-fichiers — les
 * fichiers sont alors téléchargés un par un, chemins préservés :
 *
 *   { id, title, description, typr_version,
 *     type: 'project', open?: string, files: string[] }
 *
 * `type` absent (ou autre chose) = exemple mono-fichier historique, inchangé.
 */
export interface ExampleMeta {
  id: string;
  title: string;
  description: string;
  typr_version: string;
  type?: string;
  open?: string;
  files?: string[];
}

export interface RemoteExample {
  meta: ExampleMeta;
  code: string;
}

export class UnknownExampleError extends Error {
  readonly exampleId: string;

  constructor(exampleId: string) {
    super(`Unknown example ${exampleId}`);
    this.name = 'UnknownExampleError';
    this.exampleId = exampleId;
  }
}

export class ExampleNetworkError extends Error {
  constructor() {
    super('Could not load example (network/CORS)');
    this.name = 'ExampleNetworkError';
  }
}

/** Entrée projet mal formée dans le manifeste (T12) — affichée telle quelle. */
export class MalformedExampleError extends Error {
  constructor(exampleId: string, reason: string) {
    super(`Malformed project example ${exampleId}: ${reason}`);
    this.name = 'MalformedExampleError';
  }
}

/** Un fichier listé par le manifeste est introuvable côté site (T12). */
export class MissingExampleFileError extends Error {
  constructor(exampleId: string, path: string) {
    super(`Missing file ${path} in example ${exampleId}`);
    this.name = 'MissingExampleFileError';
  }
}

/** Exemple projet résolu : fichiers téléchargés, prêt pour `importProject` (T12). */
export interface RemoteProjectExample {
  kind: 'project';
  meta: ExampleMeta;
  name: string;
  files: { path: string; content: string }[];
  open?: string;
}

let manifestCache: ExampleMeta[] | null = null;

/**
 * Récupère le manifeste (mis en cache pour la session : la navigation entre
 * `#example=a` puis `#example=b` via hashchange ne doit pas le re-télécharger).
 */
async function fetchManifest(base: string = EXAMPLES_BASE): Promise<ExampleMeta[]> {
  if (manifestCache) return manifestCache;

  let response: Response;
  try {
    response = await fetch(`${base}/manifest.json`);
  } catch {
    throw new ExampleNetworkError();
  }
  if (!response.ok) throw new ExampleNetworkError();

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new ExampleNetworkError();
  }
  if (!Array.isArray(data)) throw new ExampleNetworkError();

  // On ne conserve que les entrées conformes au schéma minimal du contrat :
  // mieux vaut ignorer une entrée exotique que casser la galerie entière.
  // Les champs d'extension (type/open/files) sont laissés tels quels :
  // leur validation fine a lieu au chargement, contexte d'erreur en main.
  manifestCache = data
    .filter(
      (entry): entry is ExampleMeta =>
        entry !== null &&
        typeof entry === 'object' &&
        typeof (entry as ExampleMeta).id === 'string' &&
        typeof (entry as ExampleMeta).title === 'string' &&
        typeof (entry as ExampleMeta).description === 'string' &&
        typeof (entry as ExampleMeta).typr_version === 'string',
    )
    .map((entry) => {
      // SAFETY: `entry` vient d'être affiné par le type-guard ci-dessus ; on
      // le rouvre pour lire les champs d'extension sans les exiger du schéma.
      const raw = entry as unknown as Record<string, unknown>;
      return {
        ...entry,
        ...(typeof raw.type === 'string' ? { type: raw.type } : {}),
        ...(typeof raw.open === 'string' ? { open: raw.open } : {}),
        ...(Array.isArray(raw.files) ? { files: raw.files as string[] } : {}),
      };
    });
  return manifestCache;
}

/**
 * Charge l'exemple `<id>` : manifeste puis `${base}/src/<id>.typr`.
 * Lève `UnknownExampleError` / `ExampleNetworkError` — les deux seuls états
 * d'erreur du contrat, affichés tels quels par le playground.
 */
export async function fetchExample(id: string, base: string = EXAMPLES_BASE): Promise<RemoteExample> {
  const manifest = await fetchManifest(base);
  const meta = manifest.find((entry) => entry.id === id);
  if (!meta) throw new UnknownExampleError(id);

  const safeId = encodeURIComponent(id);
  let response: Response;
  try {
    response = await fetch(`${base}/src/${safeId}.typr`);
  } catch {
    throw new ExampleNetworkError();
  }

  if (response.status === 404) throw new UnknownExampleError(id);
  if (!response.ok) throw new ExampleNetworkError();

  const code = await response.text();
  return { meta, code };
}

const MAX_PROJECT_FILES = 50;

/** Nom de paquet sain pour le workspace, dérivé de l'id (lettres/chiffres/points). */
function packageNameOf(id: string): string {
  const cleaned = id.replace(/[^A-Za-z0-9.]+/g, '.').replace(/^[^A-Za-z]+/, '');
  return /^[A-Za-z][A-Za-z0-9.]{1,}$/.test(cleaned) ? cleaned.replace(/\.$/, '') : 'linked.project';
}

/**
 * Charge un exemple PROJET (T12) : le manifeste liste les chemins, chaque fichier
 * est téléchargé individuellement à `${base}/src/<id>/<path>` — jamais d'archive,
 * chemins préservés tels quels dans le FS virtuel (philosophie webrarian §files).
 */
export async function fetchProjectExample(
  id: string,
  base: string = EXAMPLES_BASE,
): Promise<RemoteProjectExample> {
  const manifest = await fetchManifest(base);
  const meta = manifest.find((entry) => entry.id === id);
  if (!meta) throw new UnknownExampleError(id);
  if (meta.type !== 'project') {
    throw new MalformedExampleError(id, 'entry is not a project (add "type": "project")');
  }
  if (!Array.isArray(meta.files) || meta.files.length === 0) {
    throw new MalformedExampleError(id, '"files" must be a non-empty array of paths');
  }
  if (meta.files.length > MAX_PROJECT_FILES) {
    throw new MalformedExampleError(id, `too many files (max ${MAX_PROJECT_FILES})`);
  }

  const safeId = encodeURIComponent(id);
  const files: { path: string; content: string }[] = [];
  for (const rawPath of meta.files) {
    if (typeof rawPath !== 'string') throw new MalformedExampleError(id, 'file paths must be strings');
    const clean = sanitizeRelPath(rawPath);
    if (!clean) continue; // « .. » qui sortirait de la racine : écartée comme dans le payload #project=
    let response: Response;
    try {
      response = await fetch(`${base}/src/${safeId}/${encodeURI(clean)}`);
    } catch {
      throw new ExampleNetworkError();
    }
    if (response.status === 404) throw new MissingExampleFileError(id, clean);
    if (!response.ok) throw new ExampleNetworkError();
    files.push({ path: clean, content: await response.text() });
  }
  if (files.length === 0) throw new MalformedExampleError(id, 'no usable file path');

  const cleanOpen = meta.open ? sanitizeRelPath(meta.open) : null;
  const open = cleanOpen && files.some((f) => f.path === cleanOpen) ? cleanOpen : undefined;

  return { kind: 'project', meta, name: packageNameOf(id), files, open };
}

/** Tests uniquement : invalide le cache du manifeste entre deux scénarios. */
export function __resetManifestCache(): void {
  manifestCache = null;
}
