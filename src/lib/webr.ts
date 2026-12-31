// WebR integration for executing R code in the browser

import { WebR } from 'webr';

let webR: WebR | null = null;
let isInitializing = false;
let initPromise: Promise<WebR> | null = null;

export type WebRStatus = 'idle' | 'loading' | 'ready' | 'error';

export async function initWebR(onStatusChange?: (status: WebRStatus) => void): Promise<WebR> {
  if (webR) return webR;
  
  if (initPromise) return initPromise;
  
  isInitializing = true;
  onStatusChange?.('loading');
  
  initPromise = (async () => {
    try {
      const r = new WebR();
      await r.init();
      webR = r;
      onStatusChange?.('ready');
      return r;
    } catch (e) {
      onStatusChange?.('error');
      throw e;
    } finally {
      isInitializing = false;
    }
  })();
  
  return initPromise;
}

export function getWebR(): WebR | null {
  return webR;
}

// ---------------------------------------------------------------------------
// Système de fichiers virtuel webR (panneau « Files » du mode IDE, T4).
// API asynchrone `WebR.FS` (webr ≥ 0.5) — indépendante de toute session/shelter.
// ---------------------------------------------------------------------------

export interface VfsEntry {
  /** Chemin absolu dans le VFS, ex. `/home/web_user/data.csv`. */
  path: string;
  name: string;
  kind: 'dir' | 'file';
  children?: VfsEntry[];
}

const VFS_ROOT = '/home/web_user';
const VFS_MAX_DEPTH = 4;

/** Liste récursive (profondeur bornée) d'un dossier du VFS ; dossiers d'abord, puis alphabétique. */
export async function listVfs(dir: string = VFS_ROOT, depth = 0, maxDepth: number = VFS_MAX_DEPTH): Promise<VfsEntry[]> {
  const r = webR ?? (await initWebR()); // auto-attend le boot — les appels T7 partent avant la fin du téléchargement
  const node = await r.FS.lookupPath(dir);
  if (!node?.isFolder || !node.contents) return [];

  const entries: VfsEntry[] = Object.values(node.contents).map((child) => ({
    path: `${dir}/${child.name}`,
    name: child.name,
    kind: child.isFolder ? 'dir' : 'file',
  }));
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));

  if (depth >= maxDepth) return entries;
  for (const entry of entries) {
    if (entry.kind === 'dir') {
      entry.children = await listVfs(entry.path, depth + 1, maxDepth).catch(() => undefined);
    }
  }
  return entries;
}

/** Lit un fichier du VFS (téléchargement côté panneau Files). */
export async function readVfsFile(path: string): Promise<Uint8Array> {
  const r = webR ?? (await initWebR()); // auto-attend le boot — les appels T7 partent avant la fin du téléchargement
  return r.FS.readFile(path);
}

/** Écrit un fichier dans le VFS (upload vers la racine visible). Crée l'arborescence si besoin. */
export async function writeVfsFile(path: string, data: Uint8Array): Promise<void> {
  const r = webR ?? (await initWebR()); // auto-attend le boot — les appels T7 partent avant la fin du téléchargement
  await r.FS.writeFile(path, data);
}

export const VFS_ROOT_PATH = VFS_ROOT;

/**
 * Nettoie un chemin saisi par l'utilisateur (création de fichier/dossier, T9) :
 * retire les segments vides et `.`, refuse les `..` qui sortiraient de la racine
 * visible. Toute écriture VFS issue d'un champ libre passe par ici.
 */
export function sanitizeRelPath(input: string): string | null {
  const parts: string[] = [];
  for (const seg of input.trim().split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null; // tente de sortir de la racine : refusé
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.length ? parts.join('/') : null;
}

/** mkdir -p : la WebRFS ne crée qu'un niveau à la fois. */
export async function mkdirRecursiveVfs(path: string): Promise<void> {
  const r = webR ?? (await initWebR()); // auto-attend le boot — les appels T7 partent avant la fin du téléchargement
  const parts = path.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current += `/${part}`;
    try {
      await r.FS.mkdir(current);
    } catch {
      // Existe déjà (EEXIST) — ignorer suffit en pratique.
    }
  }
}

/** Suppression récursive (T7.3/T7.6) : unlink les fichiers, rmdir les dossiers. */
export async function deleteVfsRecursive(path: string): Promise<void> {
  const r = webR ?? (await initWebR()); // auto-attend le boot — les appels T7 partent avant la fin du téléchargement
  const node = await r.FS.lookupPath(path);
  if (node?.isFolder && node.contents) {
    for (const child of Object.values(node.contents)) {
      await deleteVfsRecursive(`${path}/${child.name}`).catch(() => {});
    }
    await r.FS.rmdir(path);
  } else {
    await r.FS.unlink(path);
  }
}

/** Vide le contenu de la racine visible (Reset « tout » — T7.6), sans la supprimer. */
export async function wipeVfsRoot(): Promise<void> {
  const r = webR ?? (await initWebR()); // auto-attend le boot — les appels T7 partent avant la fin du téléchargement
  // webR annule parfois des appels FS qui suivent de près un purge/recréation de
  // shelter (« Uncaught Canceled ») : la boucle retente jusqu'à racine réellement
  // vide au lieu d'échouer en silence (T7.6).
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const node = await r.FS.lookupPath(VFS_ROOT);
      if (!node?.isFolder || !node.contents) return;
      const names = Object.keys(node.contents);
      if (names.length === 0) return;
      for (const name of names) {
        await deleteVfsRecursive(`${VFS_ROOT}/${name}`).catch(() => {});
      }
    } catch { /* tentative suivante */ }
    await new Promise((res) => setTimeout(res, 250));
  }
}

export function isWebRReady(): boolean {
  return webR !== null;
}

export function isWebRLoading(): boolean {
  return isInitializing;
}

export interface RExecutionResult {
  output: string;
  error: string | null;
}

export async function executeR(code: string): Promise<RExecutionResult> {
  if (!webR) {
    throw new Error('WebR not initialized');
  }
  
  try {
    // Capture output using capture.output
    const wrappedCode = `
      .output <- capture.output({
        .result <- tryCatch({
          ${code}
        }, error = function(e) {
          cat("Error:", conditionMessage(e), "\\n")
          NULL
        })
        if (!is.null(.result)) {
          print(.result)
        }
      })
      paste(.output, collapse = "\\n")
    `;
    
    const result = await webR.evalR(wrappedCode);
    const output = await result.toJs() as { values: string[] };
    
    // Clean up
    await webR.evalR('rm(.output, .result)');
    
    return {
      output: Array.isArray(output.values) ? output.values.join('\n') : String(output.values || ''),
      error: null,
    };
  } catch (e) {
    return {
      output: '',
      error: String(e),
    };
  }
}

// Execute R code and return just the result, handling print output nicely
export async function runR(code: string): Promise<RExecutionResult> {
  if (!webR) {
    throw new Error('WebR not initialized');
  }
  
  try {
    const shelter = await new webR.Shelter();
    
    try {
      // Wrap the code to use capture.output which properly captures print() output
      // with newlines preserved
      const wrappedCode = `
        .typr_output <- capture.output({
          ${code}
        })
        cat(.typr_output, sep = "\\n")
      `;
      
      // Execute the code and capture output
      const result = await shelter.captureR(wrappedCode, {
        withAutoprint: false,
        captureStreams: true,
        captureConditions: false,
      });
      
      // Collect output
      const outputParts: string[] = [];
      for (const event of result.output) {
        if (event.type === 'stdout') {
          outputParts.push(event.data);
        }
      }
      
      // Join the parts with newlines to preserve line breaks between output events
      const output = outputParts.join('\n');
      
      // Clean up
      await shelter.evalR('rm(.typr_output)').catch(() => {});
      
      return {
        output: output.trimEnd(),
        error: null,
      };
    } finally {
      await shelter.purge();
    }
  } catch (e) {
    return {
      output: '',
      error: String(e),
    };
  }
}
