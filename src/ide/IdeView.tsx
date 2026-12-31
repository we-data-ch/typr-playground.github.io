import { useCallback, useEffect, useRef, useState } from 'react';
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelHandle } from 'react-resizable-panels';
import { compileTypR } from '../lib/typr-wasm';
import { resetSession, runInSession, syncProjectToVfs, leaveSessionCwd } from '../lib/ide-session';
import { wipeVfsRoot } from '../lib/webr';
import type { WebRStatus } from '../lib/webr';
import { Editor } from '../components/Editor';
import { ConsolePane } from './ConsolePane';
import { TerminalPane } from './TerminalPane';
import { SidePanel } from './SidePanel';
import { IdeToolbar } from './IdeToolbar';
import { useWorkspace } from './useWorkspace';
import { concatSources, COMPILED_RE } from './project-model';
import { appendEntry, type ConsoleEntry } from './console-model';
import '../styles/ide.css';

interface IdeViewProps {
  /** Buffer de script partagé avec le playground (D7) : basculer de vue conserve le code. */
  code: string;
  onCodeChange: (code: string) => void;
  theme: 'light' | 'dark';
  typrReady: boolean;
  webRStatus: WebRStatus;
  /** Lien `#project=` (T11) : projet multi-fichiers à charger, posé par l'ingestion fragment. */
  ingestedProject: import('../lib/project-payload').ProjectPayload | null;
  /** Appelé une fois le payload chargé : verrouille la vue IDE côté App. */
  onIngested: () => void;
}

type RunPhase = 'idle' | 'compiling' | 'running' | 'resetting';

const WEBR_CHIP: Record<WebRStatus, { label: string; className: string }> = {
  idle: { label: 'webR: idle', className: 'ide-chip' },
  loading: { label: 'webR: loading…', className: 'ide-chip ide-chip-loading' },
  ready: { label: 'webR: ready', className: 'ide-chip ide-chip-ready' },
  error: { label: 'webR: error', className: 'ide-chip ide-chip-error' },
};

/** ≤ 768 px (D5) : empilement vertical complet — éditeur, console, panneau latéral. */
function useIsNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 768px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}

/**
 * Vue IDE : éditeur Monaco multi-onglets au-dessus de la Console journal, panneau
 * latéral « Files / Environment » repliable — panneaux redimensionnables, empilés
 * verticalement sur téléphone. T7 : workspace unifié (script + projet + fichiers
 * VFS), Run file / Run project distincts, Reset « tout », panneaux auto-frais.
 */
export default function IdeView({ code, onCodeChange, theme, typrReady, webRStatus, ingestedProject, onIngested }: IdeViewProps) {
  const [entries, setEntries] = useState<ConsoleEntry[]>([]);
  const [phase, setPhase] = useState<RunPhase>('idle');
  // Incrémenté après chaque action susceptible de toucher le VFS ou le globalenv :
  // les panneaux Files/Environment se rafraîchissent SEULS (demande D5 de la review).
  const [refreshKey, setRefreshKey] = useState(0);
  const sidePanelRef = useRef<ImperativePanelHandle>(null);
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [bottomTab, setBottomTab] = useState<'console' | 'terminal'>('console');
  const narrow = useIsNarrow();
  // Le workspace signale chaque écriture VFS (création de projet, fichier, fermeture)
  // via cet évènement — pas d'effet espion, les panneaux restent frais d'eux-mêmes.
  const ws = useWorkspace(code, onCodeChange, () => setRefreshKey((k) => k + 1));
  const busy = phase !== 'idle';
  const isReady = typrReady && webRStatus === 'ready';

  // Ingestion d'un lien `#project=` (T11) : chargement via timeout 0 (l'effet ne
  // fait QUE planifier — les setState partent de la callback, règle react-hooks),
  // puis autorun en file tant que les runtimes bootent, à la P4.
  const [projectRunQueued, setProjectRunQueued] = useState(false);
  // Callbacks « dernière version » : l'effet d'ingestion ne doit se déclencher qu'à
  // l'arrivée d'un payload, jamais parce que ws/onIngested changent d'identité.
  const latestRef = useRef({ importProject: ws.importProject, onIngested });
  useEffect(() => {
    latestRef.current = { importProject: ws.importProject, onIngested };
  });
  useEffect(() => {
    if (!ingestedProject) return;
    const timer = window.setTimeout(() => {
      const payload = ingestedProject;
      ws.importProject(payload);
      appendEntry(setEntries, {
        kind: 'info',
        status: 'note',
        output: payload.title
          ? `Loaded example "${payload.title}" (${payload.files.length} file${payload.files.length > 1 ? 's' : ''}).`
          : `Loaded project link ${payload.name}/ (${payload.files.length} file${payload.files.length > 1 ? 's' : ''}).`,
      });
      setProjectRunQueued(payload.autorun);
      latestRef.current.onIngested();
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ingestedProject]);

  /** Garde commune aux runs ; renvoie false en loggant pourquoi. */
  const guardReady = useCallback((): boolean => {
    if (!typrReady) {
      appendEntry(setEntries, { kind: 'info', status: 'note', output: 'TypR compiler is still loading…' });
      return false;
    }
    if (webRStatus !== 'ready') {
      appendEntry(setEntries, { kind: 'info', status: 'note', output: 'WebR is still loading, please wait…' });
      return false;
    }
    return !busy;
  }, [typrReady, webRStatus, busy]);

  /** Compile + exécute `source` dans la session, avec l'entrée de journal adéquate. */
  const compileAndRun = useCallback(async (source: string) => {
    setPhase('compiling');
    // `errors` = plantage du compilateur (rien ne s'exécute, D6) ; `typeWarnings`
    // = problèmes de typage non bloquants — même tolérance que le playground.
    const { rCode, errors, typeWarnings } = compileTypR(source);
    if (errors) {
      appendEntry(setEntries, { kind: 'run', status: 'type-error', output: '', error: errors });
      setPhase('idle');
      return;
    }
    setPhase('running');
    const result = await runInSession(rCode);
    appendEntry(setEntries, {
      kind: 'run',
      status: result.error ? 'r-error' : 'ok',
      output: result.error ? '' : result.output || '(no output)',
      error: result.error,
      warnings: typeWarnings,
    });
    setRefreshKey((k) => k + 1); // objets + fichiers ont pu changer : panneaux frais
    setPhase('idle');
  }, []);

  /** Run file (T7.5) : l'onglet actif, compilé seul — la session survit. */
  const runFile = useCallback(async () => {
    if (!guardReady() || !ws.activeTab) return;
    setBottomTab('console'); // T8 : le run ramène le focus sur la Console
    // T8 : pas de compilation hors .ty/.typr — échouer en douceur au lieu d'évaluer de la prose.
    if (!COMPILED_RE.test(ws.activeTab.name)) {
      appendEntry(setEntries, { kind: 'info', status: 'note', output: `${ws.activeTab.name} is not a TypR file (.ty/.typr), nothing to run.` });
      return;
    }
    appendEntry(setEntries, { kind: 'info', status: 'note', output: `Running ${ws.activeTab.name}…` });
    await compileAndRun(ws.activeTab.content);
  }, [guardReady, ws.activeTab, compileAndRun]);

  /**
   * Run project (D8) : reset de session AUTOMATIQUE à chaque run, resynchro des
   * fichiers projet vers le VFS + setwd dans la racine, puis compile la source
   * concaténée dans l'ordre des onglets (cf. project-model.ts).
   */
  const runProject = useCallback(async () => {
    if (!guardReady() || !ws.project) return;
    setBottomTab('console'); // T8 : focus Console aussi pour le run projet
    setPhase('resetting');
    try {
      await resetSession();
      await syncProjectToVfs(ws.project.name, ws.projectFiles);
    } catch (e) {
      appendEntry(setEntries, { kind: 'run', status: 'r-error', output: '', error: String(e) });
      setPhase('idle');
      return;
    }
    appendEntry(setEntries, {
      kind: 'info',
      status: 'note',
      output: `Running project ${ws.project.name}/ (session auto-reset, files synced to VFS)…`,
    });
    await compileAndRun(concatSources({ name: ws.project.name, files: ws.projectFiles }));
  }, [guardReady, ws.project, ws.projectFiles, compileAndRun]);

  /** Reset « TOUT » (T7.6) : session R, fichiers VFS, onglets disque/projet. */
  const reset = useCallback(async () => {
    if (busy) return;
    setPhase('resetting');
    try {
      // 1. sortir le cwd R du dossier à supprimer (Emscripten refuse rmdir(cwd)) ;
      // 2. FS d'abord, shelter ensuite : les appels FS qui suivent un purge/recréation
      //    se font annuler par webR (« Canceled », T7.6) — l'ordre inverse échouait.
      await leaveSessionCwd();
      await wipeVfsRoot();
      await resetSession();
      ws.resetWorkspace();
      appendEntry(setEntries, { kind: 'reset', status: 'note', output: 'Reset everything: fresh R session, files wiped, disk tabs closed.' });
    } catch (e) {
      appendEntry(setEntries, { kind: 'reset', status: 'r-error', output: '', error: String(e) });
    }
    setRefreshKey((k) => k + 1);
    setPhase('idle');
  }, [busy, ws]);

  // Autorun du lien projet : attend WASM + webR, comme l'autorun du playground.
  useEffect(() => {
    if (!projectRunQueued || !isReady || !ws.project) return;
    setProjectRunQueued(false);
    queueMicrotask(() => { void runProject(); });
  }, [projectRunQueued, isReady, ws.project, runProject]);

  const chip = WEBR_CHIP[webRStatus];
  const activeRun = ws.project ? runProject : runFile; // Ctrl+Enter suit le contexte

  return (
    <div className="ide-view">
      <IdeToolbar
        ws={ws}
        busy={busy}
        isReady={isReady}
        phase={phase}
        sideCollapsed={sideCollapsed}
        onRunFile={runFile}
        onRunProject={runProject}
        onReset={reset}
        onExpandSide={() => sidePanelRef.current?.expand()}
        statusChip={chip}
      />

      <PanelGroup
        direction={narrow ? 'vertical' : 'horizontal'}
        className="ide-panels"
        // Deux ids distincts : les tailles mémorisées d'une orientation ne doivent
        // pas fuiter dans l'autre quand on pivote l'écran d'un téléphone.
        autoSaveId={narrow ? 'typr-ide-v' : 'typr-ide-h'}
      >
        <Panel defaultSize={narrow ? 65 : 78} minSize={25}>
          <PanelGroup direction="vertical">
            <Panel defaultSize={65} minSize={25}>
              {ws.activeTab ? (
                <Editor
                  value={ws.activeTab.content}
                  onChange={(next: string) => ws.updateTab(ws.activeTab!.path, next)}
                  theme={theme}
                  onRun={activeRun}
                  typeCheckReady={typrReady && COMPILED_RE.test(ws.activeTab.name)}
                  path={`inmemory://ws/${ws.activeTab.path}`}
                />
              ) : (
                <div className="ide-editor-empty">
                  {ws.project ? (
                    <>
                      <p>Project <b>{ws.project.name}</b> is synced to the virtual filesystem.</p>
                      <p>Open a file from the <b>Files</b> pane, or create one with <b>+</b>.</p>
                    </>
                  ) : (
                    <p>No file open. Click one in the <b>Files</b> pane, or:</p>
                  )}
                  <button className="btn btn-secondary ide-btn" onClick={ws.openScript}>
                    Open script.ty
                  </button>
                </div>
              )}
            </Panel>
            <PanelResizeHandle className="ide-resize-handle" />
            <Panel defaultSize={35} minSize={10} collapsible>
              <div className="ide-bottom">
                <div className="ide-bottom-tabs" role="tablist" aria-label="Bottom panel">
                  <button
                    role="tab"
                    aria-selected={bottomTab === 'console'}
                    className={`ide-side-tab ${bottomTab === 'console' ? 'active' : ''}`}
                    onClick={() => setBottomTab('console')}
                  >
                    Console
                  </button>
                  <button
                    role="tab"
                    aria-selected={bottomTab === 'terminal'}
                    className={`ide-side-tab ${bottomTab === 'terminal' ? 'active' : ''}`}
                    onClick={() => setBottomTab('terminal')}
                  >
                    Terminal
                  </button>
                </div>
                {bottomTab === 'console' ? (
                  <ConsolePane entries={entries} />
                ) : (
                  <TerminalPane
                    webRStatus={webRStatus}
                    onOpenFile={(path: string) => void ws.openVfsFile(path)}
                    onActivity={() => setRefreshKey((k) => k + 1)}
                  />
                )}
              </div>
            </Panel>
          </PanelGroup>
        </Panel>
        <PanelResizeHandle className={narrow ? 'ide-resize-handle' : 'ide-resize-handle-v'} />
        <Panel
          ref={sidePanelRef}
          defaultSize={narrow ? 35 : 22}
          minSize={narrow ? 15 : 12}
          collapsible
          collapsedSize={0}
          onCollapse={() => setSideCollapsed(true)}
          onExpand={() => setSideCollapsed(false)}
        >
          <SidePanel
            webRStatus={webRStatus}
            refreshKey={refreshKey}
            onCollapse={() => sidePanelRef.current?.collapse()}
            onOpenFile={(path: string) => void ws.openVfsFile(path)}
            onFilesChanged={() => setRefreshKey((k) => k + 1)}
            onDeleteFile={ws.handleVfsDelete}
            onRenameFile={ws.renameVfsTab}
          />
        </Panel>
      </PanelGroup>
    </div>
  );
}
