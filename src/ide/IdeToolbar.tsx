import { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, PanelRightOpen, FolderPlus, FilePlus2, X, Package, FileCode2, Layers } from 'lucide-react';
import type { UseWorkspace } from './useWorkspace';
import type { TemplateKind } from './templates';
import { COMPILED_RE } from './project-model';
import { EXTENSION_CLASS } from './file-kind';
import { sanitizeRelPath } from '../lib/webr';

interface IdeToolbarProps {
  ws: UseWorkspace;
  busy: boolean;
  isReady: boolean;
  phase: string;
  sideCollapsed: boolean;
  onRunFile: () => void;
  onRunProject: () => void;
  onReset: () => void;
  onExpandSide: () => void;
  statusChip: { label: string; className: string };
}

/** R package name rules (CRAN): letter first, 2+ chars, only letters/digits/dots, no trailing dot. */
function packageNameError(name: string): string | null {
  if (!/^[A-Za-z]/.test(name)) return 'must start with a letter';
  if (name.length < 2) return 'needs at least 2 characters';
  if (!/^[A-Za-z0-9.]+$/.test(name)) return 'only letters, digits and dots (no "-" or "_")';
  if (name.endsWith('.')) return 'cannot end with a dot';
  return null;
}

/**
 * IDE toolbar (T8/R2): the control cluster (Run file, Run project, Reset, New
 * project, status) sits on its OWN row; the unified tab strip lives on the row
 * below, with the create-file popover anchored to its button.
 */
export function IdeToolbar({
  ws, busy, isReady, phase, sideCollapsed,
  onRunFile, onRunProject, onReset, onExpandSide, statusChip,
}: IdeToolbarProps) {
  const [newOpen, setNewOpen] = useState(false);
  const [pkgName, setPkgName] = useState('my.package');
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const submitNewFile = () => {
    if (!newPath.trim()) return;
    if (!sanitizeRelPath(newPath)) {
      setAddError('invalid name: ".." cannot leave the visible root');
      return;
    }
    setAddError(null);
    ws.createFile(newPath, defaultNewContent(newPath));
    setAdding(false);
  };
  const nameError = packageNameError(pkgName);

  // Fermeture au clic à l'extérieur (T10) : popovers nouveau fichier / nouveau projet.
  // Même motif que le menu « Examples » du Header — l'écouteur ne se pose qu'à l'ouverture.
  const newProjectRef = useRef<HTMLDivElement>(null);
  const plusRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!newOpen && !adding) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (newOpen && !newProjectRef.current?.contains(target)) setNewOpen(false);
      if (adding && !plusRef.current?.contains(target)) { setAdding(false); setAddError(null); }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [newOpen, adding]);

  const startProject = (kind: TemplateKind, name?: string) => {
    setNewOpen(false);
    void ws.newProject(kind, name);
  };

  return (
    <div className="ide-toolbar">
      <div className="ide-toolbar-row ide-toolbar-controls">
        <div className="ide-run-cluster">
          <button
            className={`btn ide-run-btn ${isReady ? 'btn-primary' : 'btn-loading'}`}
            onClick={onRunFile}
            disabled={busy || !isReady || !ws.activeTab}
            title="Run current file (Ctrl+Enter). Keeps the session."
          >
            {busy && phase !== 'idle' ? <div className="spinner" /> : <Play size={16} />}
            Run file
          </button>
          {ws.project && (
            <button
              className={`btn ide-run-btn ${isReady ? 'btn-accent' : 'btn-loading'}`}
              onClick={onRunProject}
              disabled={busy || !isReady}
              title="Run the whole project. Resets the session first."
            >
              <Layers size={16} />
              Run project
            </button>
          )}
          <button
            className="btn btn-secondary ide-run-btn"
            onClick={onReset}
            disabled={busy}
            title="Reset everything: R session, files, tabs."
          >
            <RotateCcw size={16} />
            Reset
          </button>
        </div>

        <div className="ide-project-new" ref={newProjectRef}>
          <button className="btn btn-secondary ide-btn" onClick={() => setNewOpen(!newOpen)} disabled={busy}>
            <FolderPlus size={15} />
            New project
          </button>
          {newOpen && (
            <div className="ide-popover" role="dialog" aria-label="New project">
              <div className="ide-popover-note">Creates a clean slate: closes tabs and wipes previous files.</div>
              <button className="ide-popover-item" onClick={() => startProject('empty')}>
                <FileCode2 size={15} />
                <span><b>Empty</b>, a single <code>main.typr</code></span>
              </button>
              <div className="ide-popover-sep" />
              <div className="ide-popover-item ide-popover-static">
                <Package size={15} />
                <span><b>Package</b>, the <code>typr new</code> layout</span>
              </div>
              <div className="ide-popover-form">
                <input
                  value={pkgName}
                  onChange={(e) => setPkgName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !nameError) startProject('package', pkgName); }}
                  placeholder="package name"
                  aria-label="Package name"
                  aria-invalid={!!nameError}
                />
                <button
                  className="btn btn-primary ide-btn"
                  onClick={() => startProject('package', pkgName)}
                  disabled={!!nameError}
                >
                  Create
                </button>
              </div>
              {nameError && <div className="ide-popover-error" role="alert">Package name {nameError}.</div>}
            </div>
          )}
        </div>

        <div className="ide-toolbar-right">
          {ws.project && (
            <>
              <span className="ide-project-label" title="Project root (VFS)">/{ws.project.name}/</span>
              <button className="btn btn-secondary ide-btn" onClick={() => void ws.closeProject()} title="Close project (deletes its files)">
                <X size={15} />
                Close
              </button>
            </>
          )}
          <span className={statusChip.className}>{statusChip.label}</span>
          {sideCollapsed && (
            <button className="btn btn-secondary ide-btn" onClick={onExpandSide} title="Show Files / Environment">
              <PanelRightOpen size={15} />
              Panels
            </button>
          )}
        </div>
      </div>

      <div className="ide-toolbar-row ide-toolbar-tabs-row">
        <div className="ide-tabs" role="tablist" aria-label="Open files">
          {ws.tabs.map((t) => (
            <div
              key={t.path}
              role="tab"
              aria-selected={ws.activePath === t.path}
              className={`ide-tab ${ws.activePath === t.path ? 'active' : ''} ${EXTENSION_CLASS[t.name.split('.').pop() ?? ''] ?? ''}`}
              onClick={() => ws.setActivePath(t.path)}
              title={t.path}
            >
              <span className={`ide-tab-name ${t.origin === 'project' && !COMPILED_RE.test(t.path) ? 'ide-tab-context' : ''}`}>
                {t.name}
              </span>
              <button
                className="ide-tab-close"
                onClick={(e) => { e.stopPropagation(); void ws.closeTab(t.path); }}
                aria-label={`Close ${t.name}`}
                title={t.origin === 'script' ? 'Close (buffer is kept)' : t.origin === 'project' ? 'Remove from project (deletes the file)' : 'Close (file stays on disk)'}
              >
                <X size={12} />
              </button>
            </div>
          ))}
        </div>
        <span className="ide-plus-anchor" ref={plusRef}>
          <button
            className="btn-icon"
            onClick={() => { setAdding(!adding); setNewPath(''); }}
            title="Create a new file"
            aria-label="Create a new file"
          >
            <FilePlus2 size={15} />
          </button>
          {adding && (
            <div className="ide-add-file">
              <input
                autoFocus
                value={newPath}
                onChange={(e) => { setNewPath(e.target.value); setAddError(null); }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitNewFile();
                  if (e.key === 'Escape') { setAdding(false); setAddError(null); }
                }}
                placeholder="echo.ty"
                aria-label="New file path"
              />
              {addError && <div className="ide-add-file-error" role="alert">{addError}</div>}
            </div>
          )}
        </span>
      </div>
    </div>
  );
}

/** Prefilled content by extension: a ready-made TypR module, otherwise empty. */
function defaultNewContent(path: string): string {
  if (!COMPILED_RE.test(path)) return '';
  const base = (path.split('/').pop() ?? path).replace(COMPILED_RE, '');
  const safe = /^[A-Za-z][A-Za-z0-9_.]*$/.test(base) ? base : 'mymodule';
  // Shape verified against the WASM build (T7 spike): fn, one argument, num.
  return `# Files share code through modules. Call it: ${safe}$id(1)\nmodule ${safe} {\n  @pub let id <- fn(x: num): num { x };\n};\n`;
}
