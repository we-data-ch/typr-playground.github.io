// Modèle « projet » du mode IDE (T5) — voir « Agent Spec — IDE Mode.md » §3.
//
// Compilation d'un projet : le build WASM 0.7.0 ne lie pas les imports entre
// fichiers passés à compileMultiple (`mod`/`use`/`import` échouent tous avec
// « Undefined variable » — vérifié empiriquement, cf. spec §8). Le runner
// concatène donc les sources compilables dans l'ordre des onglets, avec une
// bannière `# ---- path ----` pour que les diagnostics pointent la bonne zone,
// et le partage entre fichiers se fait avec des blocs `module X { … }` et des
// appels qualifiés `X$membre` — sémantique TypR standard, validée en WASM.

export interface ProjectFile {
  /** Chemin relatif au projet, ex. `TypR/main.ty` ou `DESCRIPTION`. */
  path: string;
  content: string;
}

export interface Project {
  name: string;
  files: ProjectFile[];
}

/** Fichiers compilés et concaténés pour l'exécution ; le reste n'est que contexte VFS. */
export const COMPILED_RE = /\.(ty|typr)$/;

export function isCompiled(file: ProjectFile): boolean {
  return COMPILED_RE.test(file.path);
}

/** Source unique envoyée au compilateur : fichiers compilés, dans l'ordre des onglets. */
export function concatSources(project: Project): string {
  return project.files
    .filter(isCompiled)
    .map((f) => `# ---- ${f.path} ----\n${f.content.trimEnd()}\n`)
    .join('\n');
}
