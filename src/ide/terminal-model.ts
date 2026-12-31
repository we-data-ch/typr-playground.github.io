// Modèle du terminal (T7.7) : répartiteur de commandes — builtins shell sur le
// VFS webR, sous-commandes `typr` mappées sur le vrai compilateur WASM, et tout
// le reste évalué comme du R dans la session persistante.
//
// Ce n'est PAS un vrai bash : webR n'exécute aucun binaire. Les builtins
// couvrent la vie du projet (fichiers) ; `typr check/build` appellent les
// mêmes fonctions WASM que le CLI natif ; l'éval R est un REPL rapide.
// Limite documentée : le prélude TypR masque certains noms de base R
// (`cat`, `dir`, `plot`…) — voir « Agent Spec — IDE Mode.md » §8.

import {
  listVfs, readVfsFile, writeVfsFile, deleteVfsRecursive, mkdirRecursiveVfs, VFS_ROOT_PATH,
} from '../lib/webr';
import { ensureSession } from '../lib/ide-session';
import { compileTypR } from '../lib/typr-wasm';

export interface TerminalResult {
  stdout: string;
  stderr?: string;
  /** Action côté IDE : ouvrir le fichier dans l'éditeur. */
  openPath?: string;
  /** Le VFS a changé → rafraîchir les panneaux. */
  touchedVfs?: boolean;
}

export interface TerminalContext {
  cwd: string; // chemin ABSOLU dans le VFS (ex. /home/web_user/projet)
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Résout un chemin (relatif au cwd ou absolu) en chemin VFS normalisé. */
export function resolvePath(input: string, cwd: string): string {
  const raw = input.startsWith('/') ? input : `${cwd}/${input}`;
  const parts: string[] = [];
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return '/' + parts.join('/');
}

const HELP = `Builtins (virtual FS):
  pwd  ls  cd <dir>  cat <file>  touch <file>  mkdir <dir>  rm [-r] <path>
  open <file>              open in the editor
  typr check <file.ty>     type-check with the typR compiler (WASM)
  typr build <file.ty>     transpile to a sibling .r file
  clear                    clear this terminal
Anything else is evaluated as R in the live session (autoprint).
Note: the TypR prelude shadows some base R names (cat, dir, plot…).`;

/** Exécute une ligne de terminal. `ctx.cwd` est mis à jour par `cd`. */
export async function execTerminalCommand(input: string, ctx: TerminalContext): Promise<TerminalResult> {
  const line = input.trim();
  if (!line) return { stdout: '' };
  const [cmd, ...args] = line.split(/\s+/);

  switch (cmd) {
    case 'help': return { stdout: HELP };
    case 'clear': return { stdout: '' }; // l'appelant vide son journal
    case 'pwd': return { stdout: ctx.cwd };

    case 'ls': {
      const dir = args[0] ? resolvePath(args[0], ctx.cwd) : ctx.cwd;
      const entries = await listVfs(dir);
      return { stdout: entries.map((e) => e.name + (e.kind === 'dir' ? '/' : '')).join('  ') || '(empty)' };
    }

    case 'cd': {
      const target = resolvePath(args[0] ?? VFS_ROOT_PATH, ctx.cwd);
      if (!target.startsWith(VFS_ROOT_PATH)) return { stdout: '', stderr: `cd: outside VFS root: ${target}` };
      const entries = await listVfs(target).catch(() => null);
      if (entries === null) return { stdout: '', stderr: `cd: not a directory: ${args[0]}` };
      ctx.cwd = target;
      return { stdout: '' };
    }

    case 'cat': {
      if (!args[0]) return { stdout: '', stderr: 'cat: missing file' };
      const bytes = await readVfsFile(resolvePath(args[0], ctx.cwd));
      return { stdout: decoder.decode(bytes) };
    }

    case 'touch': {
      if (!args[0]) return { stdout: '', stderr: 'touch: missing file' };
      const abs = resolvePath(args[0], ctx.cwd);
      await mkdirRecursiveVfs(abs.slice(0, abs.lastIndexOf('/')));
      await writeVfsFile(abs, new Uint8Array());
      return { stdout: '', touchedVfs: true };
    }

    case 'mkdir': {
      if (!args[0]) return { stdout: '', stderr: 'mkdir: missing directory' };
      await mkdirRecursiveVfs(resolvePath(args[0], ctx.cwd));
      return { stdout: '', touchedVfs: true };
    }

    case 'rm': {
      const recursive = args[0] === '-r' || args[0] === '-rf';
      const target = args[recursive ? 1 : 0];
      if (!target) return { stdout: '', stderr: 'rm: missing path' };
      const abs = resolvePath(target, ctx.cwd);
      if (abs === VFS_ROOT_PATH) return { stdout: '', stderr: 'rm: refusing to remove the VFS root (use the Reset button)' };
      await deleteVfsRecursive(abs);
      return { stdout: '', touchedVfs: true };
    }

    case 'open': {
      if (!args[0]) return { stdout: '', stderr: 'open: missing file' };
      const abs = resolvePath(args[0], ctx.cwd);
      await readVfsFile(abs); // valide l'existence avant d'ouvrir un onglet
      return { stdout: `opened ${abs}`, openPath: abs };
    }

    case 'typr': {
      const sub = args[0];
      const file = args[1];
      if ((sub !== 'check' && sub !== 'build') || !file) {
        return { stdout: '', stderr: 'usage: typr check <file.ty> | typr build <file.ty>' };
      }
      const abs = resolvePath(file, ctx.cwd);
      const source = decoder.decode(await readVfsFile(abs));
      const { rCode, errors, typeWarnings } = compileTypR(source);
      if (errors) return { stdout: '', stderr: errors };
      if (sub === 'check') {
        return { stdout: typeWarnings ? `type-check warnings:\n${typeWarnings}` : 'OK, no diagnostics' };
      }
      const out = abs.replace(/\.(ty|typr)$/, '') + '.r';
      await writeVfsFile(out, encoder.encode(rCode));
      return {
        stdout: `written ${out}${typeWarnings ? `\n(warnings):\n${typeWarnings}` : ''}`,
        touchedVfs: true,
      };
    }

    default:
      // Fallback : éval R dans la session persistante, avec autoprint façon console.
      return evalR(line);
  }
}

/** Évalue du R dans la session (autoprint activé — rendu console R classique). */
async function evalR(code: string): Promise<TerminalResult> {
  try {
    const s = await ensureSession();
    const result = await s.captureR(code, {
      withAutoprint: true,
      captureStreams: true,
      captureConditions: true,
    });
    const out: string[] = [];
    const err: string[] = [];
    for (const event of result.output) {
      if (event.type === 'stdout') out.push(String(event.data));
      else if (event.type === 'stderr') err.push(String(event.data));
      else if (event.type === 'error') err.push((event as { data: { message?: string } }).data?.message ?? 'R error');
    }
    return { stdout: out.join('\n').trimEnd(), stderr: err.join('\n').trimEnd() || undefined, touchedVfs: true };
  } catch (e) {
    return { stdout: '', stderr: String(e), touchedVfs: true };
  }
}
