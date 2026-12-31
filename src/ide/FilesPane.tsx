import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Check, Download, File, FilePlus2, Folder, FolderPlus, Pencil, RefreshCw, Trash2, Upload } from 'lucide-react';
import {
  listVfs, readVfsFile, writeVfsFile, deleteVfsRecursive, mkdirRecursiveVfs, sanitizeRelPath,
  type VfsEntry, type WebRStatus,
} from '../lib/webr';
import { buildZip, downloadBlob, type ZipFileEntry } from '../lib/zip';
import { KIND_CLASS, fileKindOf } from './file-kind';

interface FilesPaneProps {
  webRStatus: WebRStatus;
  /** Bumped by the view after each run/action: the VFS may have changed. */
  refreshKey: number;
  /** Click on a file: open it in an editor tab. */
  onOpenFile: (path: string) => void;
  /** Create/delete/upload/rename: the other panes refresh. */
  onChanged: () => void;
  /** A file was deleted here: close its tab if open (T8). */
  onDeleted: (path: string) => void;
  /** A file was renamed here: retarget its tab if open (T8). */
  onRenamed: (oldPath: string, newPath: string) => void;
}

type NewEntryKind = 'file' | 'dir';

/**
 * Files pane: the /home/web_user tree, always shown. Click opens in the editor;
 * create/rename/delete inline; upload/download per file or the whole tree as a
 * ZIP. Folders are filled red; files are tinted by extension (.ty/.typr, .r, .md).
 */
export function FilesPane({ webRStatus, refreshKey, onOpenFile, onChanged, onDeleted, onRenamed }: FilesPaneProps) {
  const [entries, setEntries] = useState<VfsEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false); // feedback visible du refresh (T8)
  const [adding, setAdding] = useState<NewEntryKind | null>(null);
  const [newName, setNewName] = useState('');
  /** Dossier cible de création (T9) : la racine par défaut, un dossier si demandé via son bouton. */
  const [createTarget, setCreateTarget] = useState('/home/web_user');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [zipping, setZipping] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // No synchronous setState in the effect body: updates leave from Promise
  // callbacks only (react-hooks rule).
  const load = useCallback(() => {
    if (webRStatus !== 'ready') return Promise.resolve();
    setBusy(true);
    return listVfs().then(
      (list) => { setEntries(list); setError(null); setBusy(false); },
      (e) => { setError(String(e)); setBusy(false); },
    );
  }, [webRStatus]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const refresh = useCallback(() => { void load().then(onChanged); }, [load, onChanged]);

  const handleUploadClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFilesChosen = useCallback(async (list: FileList | null) => {
    if (!list || webRStatus !== 'ready') return;
    // Parallel upload to the visible root; one failure does not block the others.
    // Cap 32 MB/file (T9 security): the VFS is in-memory, a huge file would OOM the tab.
    const MAX_UPLOAD = 32 * 1024 * 1024;
    const skipped: string[] = [];
    await Promise.allSettled(
      Array.from(list).map(async (f) => {
        if (f.size > MAX_UPLOAD) { skipped.push(f.name); return; }
        writeVfsFile(`/home/web_user/${f.name}`, new Uint8Array(await f.arrayBuffer()));
      }),
    );
    if (skipped.length) setError(`skipped (>32 MB): ${skipped.join(', ')}`);
    void load().then(onChanged);
  }, [webRStatus, load, onChanged]);

  const createEntry = useCallback(async () => {
    const clean = sanitizeRelPath(newName);
    if (!clean || !adding) {
      if (newName.trim()) setError('invalid name: ".." cannot leave the visible root');
      return;
    }
    const abs = `${createTarget}/${clean}`;
    try {
      if (adding === 'dir') {
        await mkdirRecursiveVfs(abs);
      } else {
        await mkdirRecursiveVfs(abs.slice(0, abs.lastIndexOf('/')));
        await writeVfsFile(abs, new Uint8Array());
      }
      setAdding(null);
      setNewName('');
      setCreateTarget('/home/web_user');
      void load().then(onChanged);
    } catch (e) {
      setError(String(e));
    }
  }, [newName, adding, createTarget, load, onChanged]);

  const deleteEntry = useCallback(async (path: string) => {
    try {
      await deleteVfsRecursive(path);
      onDeleted(path); // ferme l'onglet correspondant avant de rafraîchir
      void load().then(onChanged);
    } catch (e) {
      setError(String(e));
    }
  }, [load, onChanged, onDeleted]);

  /** Renommage (T8) : la WebRFS n'expose pas rename → lecture + écriture + suppression. */
  const submitRename = useCallback(async () => {
    if (!renaming) return;
    const clean = renameValue.trim().replace(/^\/+/, '');
    setRenaming(null);
    if (!clean || clean.includes('/')) {
      if (clean.includes('/')) setError('rename: give a name, not a path');
      return;
    }
    const dir = renaming.slice(0, renaming.lastIndexOf('/'));
    const target = `${dir}/${clean}`;
    if (target === renaming) return;
    try {
      const data = await readVfsFile(renaming).catch(() => null);
      if (data !== null) {
        await writeVfsFile(target, data);
        await deleteVfsRecursive(renaming);
      } else {
        // Dossier : copie récursive via listVfs + re-création (le volume reste petit).
        await mkdirRecursiveVfs(target);
        await copyDirRecursive(renaming, target);
        await deleteVfsRecursive(renaming);
      }
      onRenamed(renaming, target);
      void load().then(onChanged);
    } catch (e) {
      setError(String(e));
    }
  }, [renaming, renameValue, load, onChanged, onRenamed]);

  const download = useCallback(async (path: string, name: string) => {
    try {
      downloadBlob((await readVfsFile(path)).buffer as ArrayBuffer, name);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  /** Export ZIP de tout le VFS visible (T8) : walk + lecture de chaque fichier. */
  const downloadZip = useCallback(async () => {
    if (webRStatus !== 'ready' || zipping) return;
    setZipping(true);
    try {
      const files: ZipFileEntry[] = [];
      let bytes = 0;
      const MAX_ZIP_BYTES = 200 * 1024 * 1024; // borne mémoire, tout est en RAM ici
      await collectFiles('/home/web_user', '', files, () => bytes, (n) => { bytes = n; }, MAX_ZIP_BYTES);
      const zip = buildZip(files);
      downloadBlob(zip.buffer as ArrayBuffer, 'typr-vfs.zip', 'application/zip');
    } catch (e) {
      setError(String(e));
    } finally {
      setZipping(false);
    }
  }, [webRStatus, zipping]);

  return (
    <div className="ide-side-pane">
      <div className="ide-pane-actions">
        <button className="btn-icon" onClick={refresh} title="Refresh file list" aria-label="Refresh files" disabled={busy}>
          <RefreshCw size={15} className={busy ? 'ide-spin' : undefined} />
        </button>
        <button
          className="btn-icon"
          onClick={() => { setAdding('file'); setNewName(''); setCreateTarget('/home/web_user'); }}
          disabled={webRStatus !== 'ready'}
          title="New file"
          aria-label="New file"
        >
          <FilePlus2 size={15} />
        </button>
        <button
          className="btn-icon"
          onClick={() => { setAdding('dir'); setNewName(''); setCreateTarget('/home/web_user'); }}
          disabled={webRStatus !== 'ready'}
          title="New folder"
          aria-label="New folder"
        >
          <FolderPlus size={15} />
        </button>
        <button
          className="btn-icon"
          onClick={handleUploadClick}
          disabled={webRStatus !== 'ready'}
          title="Upload files into the session"
          aria-label="Upload files"
        >
          <Upload size={15} />
        </button>
        <button
          className="btn-icon"
          onClick={() => void downloadZip()}
          disabled={webRStatus !== 'ready' || zipping}
          title="Download the whole tree as a ZIP"
          aria-label="Download ZIP of all files"
        >
          {zipping ? <RefreshCw size={15} className="ide-spin" /> : <Archive size={15} />}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => { void handleFilesChosen(e.target.files); e.target.value = ''; }}
        />
      </div>

      {adding && (
        <div className="ide-vfs-new">
          <span className="ide-vfs-new-prefix" title={createTarget}>
            {createTarget.replace('/home/web_user', '~')}/
          </span>
          <input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void createEntry();
              if (e.key === 'Escape') setAdding(null);
            }}
            placeholder={adding === 'dir' ? 'new-folder' : 'new-file.ty'}
            aria-label={adding === 'dir' ? 'New folder name' : 'New file name'}
          />
          <button className="btn btn-primary ide-btn" onClick={() => void createEntry()}>Create</button>
        </div>
      )}

      <div className="ide-pane-body">
        {webRStatus !== 'ready' ? (
          <div className="ide-pane-note">WebR is still loading…</div>
        ) : error ? (
          <div className="ide-pane-note ide-pane-error">{error}</div>
        ) : entries === null ? (
          <div className="ide-pane-note">Loading…</div>
        ) : entries.length === 0 ? (
          <div className="ide-pane-note">
            Empty directory. Create a file above, upload one, or open a project.
          </div>
        ) : (
          <VfsTree
            entries={entries}
            depth={0}
            renaming={renaming}
            renameValue={renameValue}
            onOpen={onOpenFile}
            onDownload={(p, n) => void download(p, n)}
            onDelete={(p) => void deleteEntry(p)}
            onStartRename={(p, current) => { setRenaming(p); setRenameValue(current); }}
            onRenameChange={setRenameValue}
            onRenameSubmit={() => void submitRename()}
            onRenameCancel={() => setRenaming(null)}
            onCreateIn={(dir, kind) => { setCreateTarget(dir); setAdding(kind); setNewName(''); }}
          />
        )}
      </div>
    </div>
  );
}

interface TreeCallbacks {
  renaming: string | null;
  renameValue: string;
  onOpen: (path: string) => void;
  onDownload: (path: string, name: string) => void;
  onDelete: (path: string) => void;
  onStartRename: (path: string, currentName: string) => void;
  onRenameChange: (value: string) => void;
  onRenameSubmit: () => void;
  onRenameCancel: () => void;
  onCreateIn: (dir: string, kind: NewEntryKind) => void;
}

function VfsTree({ entries, depth, ...cb }: { entries: VfsEntry[]; depth: number } & TreeCallbacks) {
  return (
    <ul className="ide-vfs-tree">
      {entries.map((entry) => {
        const kind = entry.kind === 'dir' ? null : fileKindOf(entry.name);
        const isRenaming = cb.renaming === entry.path;
        return (
          <li key={entry.path}>
            <div className="ide-vfs-row" style={{ paddingLeft: `${depth * 14 + 6}px` }}>
              {entry.kind === 'dir' ? (
                <Folder size={14} className="ide-icon-dir" fill="currentColor" />
              ) : (
                <File size={14} className={kind ? KIND_CLASS[kind] : ''} />
              )}
              {isRenaming ? (
                <span className="ide-vfs-rename">
                  <input
                    autoFocus
                    value={cb.renameValue}
                    onChange={(e) => cb.onRenameChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') cb.onRenameSubmit();
                      if (e.key === 'Escape') cb.onRenameCancel();
                    }}
                    aria-label="Rename to"
                  />
                  <button className="btn-icon" onClick={cb.onRenameSubmit} aria-label="Confirm rename" title="Confirm">
                    <Check size={13} />
                  </button>
                </span>
              ) : entry.kind === 'file' ? (
                <button
                  className={`ide-vfs-name ide-vfs-open ${kind ? KIND_CLASS[kind] : ''}`}
                  onClick={() => cb.onOpen(entry.path)}
                  title={`Open ${entry.path} in the editor`}
                >
                  {entry.name}
                </button>
              ) : (
                <span className="ide-vfs-name" title={entry.path}>{entry.name}</span>
              )}
              {!isRenaming && (
                <span className="ide-vfs-actions">
                  {entry.kind === 'dir' && (
                    <>
                      <button
                        className="btn-icon ide-vfs-action"
                        onClick={() => cb.onCreateIn(entry.path, 'file')}
                        title={`New file inside ${entry.name}`}
                        aria-label={`New file inside ${entry.name}`}
                      >
                        <FilePlus2 size={13} />
                      </button>
                      <button
                        className="btn-icon ide-vfs-action"
                        onClick={() => cb.onCreateIn(entry.path, 'dir')}
                        title={`New folder inside ${entry.name}`}
                        aria-label={`New folder inside ${entry.name}`}
                      >
                        <FolderPlus size={13} />
                      </button>
                    </>
                  )}
                  <button
                    className="btn-icon ide-vfs-action"
                    onClick={() => cb.onStartRename(entry.path, entry.name)}
                    title={`Rename ${entry.name}`}
                    aria-label={`Rename ${entry.name}`}
                  >
                    <Pencil size={13} />
                  </button>
                  {entry.kind === 'file' && (
                    <button
                      className="btn-icon ide-vfs-action"
                      onClick={() => cb.onDownload(entry.path, entry.name)}
                      title={`Download ${entry.name}`}
                      aria-label={`Download ${entry.name}`}
                    >
                      <Download size={13} />
                    </button>
                  )}
                  <button
                    className="btn-icon ide-vfs-action ide-vfs-delete"
                    onClick={() => cb.onDelete(entry.path)}
                    title={entry.kind === 'dir' ? `Delete folder ${entry.name} (recursive)` : `Delete ${entry.name}`}
                    aria-label={`Delete ${entry.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              )}
            </div>
            {entry.children && entry.children.length > 0 && (
              <VfsTree entries={entry.children} depth={depth + 1} {...cb} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Récupère tous les fichiers sous `root` pour l'export ZIP (borné à 2000 entrées). */
async function collectFiles(
  dir: string,
  prefix: string,
  out: ZipFileEntry[],
  getBytes: () => number,
  setBytes: (n: number) => void,
  maxBytes: number,
): Promise<void> {
  // Walk profond (maxDepth 64) puis consommation récursive des enfants retournés.
  for (const entry of await listVfs(dir, 0, 64)) {
    if (out.length >= 2000 || getBytes() >= maxBytes) return;
    if (entry.kind === 'file') {
      const data = await readVfsFile(entry.path);
      setBytes(getBytes() + data.length);
      if (getBytes() >= maxBytes) return; // borne atteinte : les suivants sont ignorés
      out.push({ name: `${prefix}${entry.name}`, data });
    } else if (entry.children) {
      await collectFiles(`${dir}/${entry.name}`, `${prefix}${entry.name}/`, out, getBytes, setBytes, maxBytes);
    }
  }
}

async function copyDirRecursive(src: string, dst: string): Promise<void> {
  const children = await listVfs(src, 0, 16);
  for (const child of children) {
    const targetChild = `${dst}/${child.name}`;
    if (child.kind === 'dir') {
      await mkdirRecursiveVfs(targetChild);
      await copyDirRecursive(child.path, targetChild);
    } else {
      await writeVfsFile(targetChild, await readVfsFile(child.path));
    }
  }
}
