import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readVfsFile, writeVfsFile, mkdirRecursiveVfs, deleteVfsRecursive, wipeVfsRoot, sanitizeRelPath } from '../lib/webr';
import { leaveSessionCwd, sessionExists } from '../lib/ide-session';
import { emptyProject, packageProject, type TemplateKind } from './templates';
import { COMPILED_RE } from './project-model';
import type { ProjectPayload } from '../lib/project-payload';
import { VFS_ROOT_PATH } from '../lib/webr';

export type TabOrigin = 'script' | 'project' | 'vfs';

export interface WorkspaceTab {
  /** Clé unique. script : `script.typr` ; projet : chemin relatif ; vfs : chemin absolu VFS. */
  path: string;
  name: string;
  content: string;
  origin: TabOrigin;
}

export interface ProjectMeta {
  name: string;
}

const SCRIPT_PATH = 'script.ty';
/** Le script vit aussi sur le disque (T8) : visible dans le panneau Files, supprimable. */
export const SCRIPT_VFS_PATH = `${VFS_ROOT_PATH}/script.ty`;
const VFS_WRITE_THROUGH_MS = 800;

/**
 * Espace de travail du mode IDE (T7.2) : un strip d'onglets unifié — l'onglet script
 * (buffer partagé avec le playground), les fichiers du projet ouvert, et les fichiers
 * VFS ouverts depuis le panneau Files. Le VFS reste le miroir disque ; l'onglet est
 * l'autorité d'édition (write-through débouncé pour les fichiers VFS).
 */
export function useWorkspace(
  scriptCode: string,
  onScriptChange: (code: string) => void,
  /** Évènement « le VFS a changé » (projet créé, fichier créé/supprimé) — rafraîchit le panneau Files. */
  onVfsTouched?: () => void,
) {
  const [tabs, setTabs] = useState<WorkspaceTab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(SCRIPT_PATH);
  const [project, setProject] = useState<ProjectMeta | null>(null);
  const [projectFiles, setProjectFiles] = useState<{ path: string; content: string }[]>([]);
  /** L'onglet script peut être fermé (T8) ; le buffer partagé survit, on le rouvre à la demande. */
  const [scriptClosed, setScriptClosed] = useState(false);
  const writeTimers = useRef(new Map<string, number>());

  const scriptTab: WorkspaceTab = useMemo(
    () => ({ path: SCRIPT_PATH, name: SCRIPT_PATH, content: scriptCode, origin: 'script' }),
    [scriptCode],
  );
  const allTabs = useMemo(
    () => (scriptClosed ? tabs : [scriptTab, ...tabs]),
    [scriptTab, tabs, scriptClosed],
  );

  // Matérialisation du script sur le VFS (T8) : le panneau Files le voit dès le
  // départ et les modifications y sont répercutées (débounce). Effet = synchro
  // vers un système externe (le FS), pas de setState : règle react-hooks respectée.
  // Le timeout capture directement scriptCode : chaque frappe replanifie l'effet.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void writeVfsFile(SCRIPT_VFS_PATH, new TextEncoder().encode(scriptCode));
    }, VFS_WRITE_THROUGH_MS);
    return () => window.clearTimeout(timer);
  }, [scriptCode]);

  const activeTab = useMemo(
    () => allTabs.find((t) => t.path === activePath) ?? null,
    [allTabs, activePath],
  );

  const vfsPathOf = useCallback(
    (tab: WorkspaceTab): string =>
      tab.origin === 'vfs'
        ? tab.path
        : `${VFS_ROOT_PATH}/${project?.name ?? 'scratch'}/${tab.path}`,
    [project],
  );

  /** Écriture différée d'un onglet VFS/projet vers son fichier disque (T7.3). */
  const scheduleWrite = useCallback((tab: WorkspaceTab, path: string) => {
    const timers = writeTimers.current;
    const prev = timers.get(tab.path);
    if (prev) window.clearTimeout(prev);
    timers.set(
      tab.path,
      window.setTimeout(() => {
        timers.delete(tab.path);
        void mkdirRecursiveVfs(path.slice(0, path.lastIndexOf('/')))
          .then(() => writeVfsFile(path, new TextEncoder().encode(tab.content)));
      }, VFS_WRITE_THROUGH_MS),
    );
  }, []);

  const updateTab = useCallback((path: string, content: string) => {
    if (path === SCRIPT_PATH) { onScriptChange(content); return; }
    setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, content } : t)));
    setProjectFiles((prev) =>
      prev.some((f) => f.path === path) ? prev.map((f) => (f.path === path ? { ...f, content } : f)) : prev,
    );
    const tab = tabs.find((t) => t.path === path);
    if (tab) scheduleWrite({ ...tab, content }, vfsPathOf({ ...tab, content }));
  }, [onScriptChange, tabs, scheduleWrite, vfsPathOf]);

  /** Ouvre un fichier du VFS dans un onglet (clic du panneau Files, commande `open`). */
  const openVfsFile = useCallback(async (absPath: string) => {
    const existing = tabs.find((t) => t.path === absPath);
    if (existing) { setActivePath(absPath); return; }
    const bytes = await readVfsFile(absPath);
    const tab: WorkspaceTab = {
      path: absPath,
      name: absPath.split('/').pop() ?? absPath,
      content: new TextDecoder().decode(bytes),
      origin: 'vfs',
    };
    setTabs((prev) => [...prev, tab]);
    setActivePath(absPath);
  }, [tabs]);

  /**
   * Crée un fichier (projet : relatif ; sinon : VFS courant) et l'ouvre.
   * T10 : l'onglet s'ouvre TOUT DE SUITE — l'écriture VFS se fait en arrière-plan
   * (elle auto-attend le boot webR, parfois 10-30 s : attendre l'écriture avant
   * d'ouvrir l'onglet ressemblait à « le bouton ne marche pas »).
   */
  const createFile = useCallback((rawPath: string, content = '') => {
    const clean = sanitizeRelPath(rawPath); // T9 : refuse les « .. » hors de la racine visible
    if (!clean) return;
    const name = clean.split('/').pop() ?? clean;

    if (project) {
      if (!projectFiles.some((f) => f.path === clean)) {
        setProjectFiles((prev) => [...prev, { path: clean, content }]);
      }
      if (!tabs.some((t) => t.path === clean)) {
        setTabs((prev) => [...prev, { path: clean, name, content, origin: 'project' }]);
      }
      setActivePath(clean);
      const abs = `${VFS_ROOT_PATH}/${project.name}/${clean}`;
      void (async () => {
        await mkdirRecursiveVfs(abs.slice(0, abs.lastIndexOf('/')));
        await writeVfsFile(abs, new TextEncoder().encode(content));
        onVfsTouched?.();
      })().catch(() => onVfsTouched?.());
      return;
    }

    const abs = `${VFS_ROOT_PATH}/${clean}`;
    const existing = tabs.find((t) => t.path === abs);
    if (existing) { setActivePath(abs); return; }
    setTabs((prev) => [...prev, { path: abs, name, content, origin: 'vfs' }]);
    setActivePath(abs);
    void (async () => {
      await mkdirRecursiveVfs(abs.slice(0, abs.lastIndexOf('/')));
      await writeVfsFile(abs, new TextEncoder().encode(content));
      onVfsTouched?.();
    })().catch(() => onVfsTouched?.());
  }, [project, projectFiles, tabs, onVfsTouched]);

  /** Annule l'écriture différée en vol d'un onglet (sinon un fichier fermé/supprimé peut renaître). */
  const cancelWrite = useCallback((path: string) => {
    const timer = writeTimers.current.get(path);
    if (timer) { window.clearTimeout(timer); writeTimers.current.delete(path); }
  }, []);

  /** Ferme un onglet. Script : simplement masqué (le buffer survit). Projet : retiré du projet et du disque. */
  const closeTab = useCallback(async (path: string) => {
    if (path === SCRIPT_PATH) {
      setScriptClosed(true);
      setActivePath((current) => (current === SCRIPT_PATH ? null : current));
      return;
    }
    const tab = tabs.find((t) => t.path === path);
    if (!tab) return;
    cancelWrite(path);
    setTabs((prev) => prev.filter((t) => t.path !== path));
    if (tab.origin === 'project') {
      setProjectFiles((prev) => prev.filter((f) => f.path !== path));
      await deleteVfsRecursive(vfsPathOf(tab)).catch(() => {});
    }
    setActivePath((current) => (current === path ? SCRIPT_PATH : current));
    onVfsTouched?.();
  }, [tabs, vfsPathOf, onVfsTouched, cancelWrite]);

  /** Rouvre l'onglet script (bouton de l'état vide). */
  const openScript = useCallback(() => {
    setScriptClosed(false);
    setActivePath(SCRIPT_PATH);
  }, []);

  /**
   * Nouveau projet (T8) : table rase COMPLÈTE — cwd sorti, tout le VFS vidé
   * (restes de sessions inclus), gabarit synchronisé immédiatement. L'éditeur
   * reste vide : seul le panneau Files est peuplé.
   */
  const newProject = useCallback((kind: TemplateKind, name?: string) => {
    const tpl = kind === 'package' ? packageProject((name ?? '').trim() || 'my-package') : emptyProject();
    // 1. ÉTAT IMMÉDIAT (T10) : le projet apparaît et le main s'ouvre sans attendre
    //    le boot webR — la version précédente attendait leaveSessionCwd, qui
    //    démarrait la session entière (10-30 s) avant tout affichage.
    writeTimers.current.forEach((t) => window.clearTimeout(t));
    writeTimers.current.clear();
    const mainFile =
      tpl.files.find((f) => COMPILED_RE.test(f.path) && /(^|\/)main\./.test(f.path))
      ?? tpl.files.find((f) => COMPILED_RE.test(f.path))
      ?? null;
    setTabs(mainFile ? [{ path: mainFile.path, name: mainFile.path.split('/').pop() ?? mainFile.path, content: mainFile.content, origin: 'project' }] : []);
    setScriptClosed(true); // le script se ferme aussi (table rase complète, T9)
    setProject({ name: tpl.name });
    setProjectFiles(tpl.files);
    setActivePath(mainFile?.path ?? null);
    // 2. Corvées FS en arrière-plan : cwd (seulement si une session tourne déjà),
    //    wipe complet, puis synchro du gabarit — le panneau Files rattrape via onVfsTouched.
    void (async () => {
      if (sessionExists()) await leaveSessionCwd().catch(() => {});
      await wipeVfsRoot().catch(() => {});
      for (const f of tpl.files) {
        const abs = `${VFS_ROOT_PATH}/${tpl.name}/${f.path}`;
        await mkdirRecursiveVfs(abs.slice(0, abs.lastIndexOf('/')));
        await writeVfsFile(abs, new TextEncoder().encode(f.content));
      }
      onVfsTouched?.();
    })().catch(() => onVfsTouched?.());
  }, [onVfsTouched]);

  /**
   * Lien `#project=` (T11) : charge un projet venant d'un payload validé —
   * mêmes règles que newProject (état immédiat, main/`open` actif, corvées FS
   * en arrière-plan), plus le fichier explicitement demandé par le lien.
   */
  const importProject = useCallback((payload: ProjectPayload) => {
    writeTimers.current.forEach((t) => window.clearTimeout(t));
    writeTimers.current.clear();
    const mainFile =
      (payload.open ? payload.files.find((f) => f.path === payload.open) : undefined)
      ?? payload.files.find((f) => COMPILED_RE.test(f.path) && /(^|\/)main\./.test(f.path))
      ?? payload.files.find((f) => COMPILED_RE.test(f.path))
      ?? payload.files[0];
    setTabs([{ path: mainFile.path, name: mainFile.path.split('/').pop() ?? mainFile.path, content: mainFile.content, origin: 'project' }]);
    setScriptClosed(true);
    setProject({ name: payload.name });
    setProjectFiles(payload.files);
    setActivePath(mainFile.path);
    void (async () => {
      if (sessionExists()) await leaveSessionCwd().catch(() => {});
      await wipeVfsRoot().catch(() => {});
      for (const f of payload.files) {
        const abs = `${VFS_ROOT_PATH}/${payload.name}/${f.path}`;
        await mkdirRecursiveVfs(abs.slice(0, abs.lastIndexOf('/')));
        await writeVfsFile(abs, new TextEncoder().encode(f.content));
      }
      onVfsTouched?.();
    })().catch(() => onVfsTouched?.());
  }, [onVfsTouched]);

  /** Ferme le projet (T8) : onglets retirés ET dossier VFS supprimé. */
  const closeProject = useCallback(async () => {
    const name = project?.name;
    writeTimers.current.forEach((t) => window.clearTimeout(t));
    writeTimers.current.clear();
    setTabs((prev) => prev.filter((t) => t.origin !== 'project'));
    setProject(null);
    setProjectFiles([]);
    setActivePath(SCRIPT_PATH);
    if (name) {
      await leaveSessionCwd().catch(() => {});
      await deleteVfsRecursive(`${VFS_ROOT_PATH}/${name}`).catch(() => {});
      onVfsTouched?.();
    }
  }, [project, onVfsTouched]);

  /** Renommage depuis le panneau Files (T8) : l'onglet ouvert suit le nouveau chemin. */
  const renameVfsTab = useCallback((oldPath: string, newPath: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.path === oldPath
          ? { ...t, path: newPath, name: newPath.split('/').pop() ?? newPath }
          : t,
      ),
    );
    setActivePath((current) => (current === oldPath ? newPath : current));
  }, []);

  /** Suppression depuis le panneau Files (T8) : ferme l'onglet concerné ; le script est masqué. */
  const handleVfsDelete = useCallback((absPath: string) => {
    if (absPath === SCRIPT_VFS_PATH) {
      setScriptClosed(true);
      setActivePath((current) => (current === SCRIPT_PATH ? null : current));
      return;
    }
    cancelWrite(absPath);
    setTabs((prev) => prev.filter((t) => t.path !== absPath));
    setActivePath((current) => (current === absPath ? SCRIPT_PATH : current));
  }, [cancelWrite]);

  /** Reset « tout » (T7.6) : ferme les onglets disque/projet, vide le VFS (fait en amont). */
  const resetWorkspace = useCallback(() => {
    setTabs([]);
    setProject(null);
    setProjectFiles([]);
    setActivePath(SCRIPT_PATH);
  }, []);

  return {
    allTabs,
    tabs: allTabs,
    activeTab,
    activePath,
    setActivePath,
    project,
    projectFiles,
    updateTab,
    openVfsFile,
    createFile,
    closeTab,
    newProject,
    closeProject,
    resetWorkspace,
    openScript,
    renameVfsTab,
    handleVfsDelete,
    importProject,
    vfsPathOf,
    COMPILED_RE,
  };
}

export type UseWorkspace = ReturnType<typeof useWorkspace>;
