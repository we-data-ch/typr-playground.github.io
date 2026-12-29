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

/** Métadonnées d'un exemple, telles que publiées par le manifeste du site. */
export interface ExampleMeta {
  id: string;
  title: string;
  description: string;
  typr_version: string;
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
  manifestCache = data.filter(
    (entry): entry is ExampleMeta =>
      entry !== null &&
      typeof entry === 'object' &&
      typeof (entry as ExampleMeta).id === 'string' &&
      typeof (entry as ExampleMeta).title === 'string' &&
      typeof (entry as ExampleMeta).description === 'string' &&
      typeof (entry as ExampleMeta).typr_version === 'string',
  );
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

/** Tests uniquement : invalide le cache du manifeste entre deux scénarios. */
export function __resetManifestCache(): void {
  manifestCache = null;
}
