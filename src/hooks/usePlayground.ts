import { useState, useCallback, useEffect, useRef } from 'react';
import { initTypR, compileTypR } from '../lib/typr-wasm';
import { initWebR, runR, type WebRStatus } from '../lib/webr';
import { defaultCode } from '../lib/examples';
import { readSharedParams, buildShareUrl } from '../lib/share';
import { parseFragment, stripFragment } from '../lib/fragment';
import { decodePayload, copyToClipboard } from '../lib/codec';
import {
  fetchExample,
  fetchProjectExample,
  UnknownExampleError,
  MalformedExampleError,
  MissingExampleFileError,
  type ExampleMeta,
} from '../lib/remote-examples';
import { onHostMessage, postToHost, READY, RESULT } from '../lib/embed';
import { parseProjectPayload, ProjectPayloadError, type ProjectPayload } from '../lib/project-payload';
import { EXAMPLES_BASE as EXAMPLES_BASE_FOR_CHECK } from '../lib/remote-examples';

export type { WebRStatus };
export type PlaygroundStatus = 'idle' | 'compiling' | 'running' | 'error';

/** Feedback du bouton Share : affiché ~2 s par le Header. */
export type ShareFeedback = 'copied' | 'failed' | 'too-large';

export interface PlaygroundState {
  code: string;
  output: string;
  error: string | null;
  warnings: string | null;
  status: PlaygroundStatus;
  typrReady: boolean;
  webRStatus: WebRStatus;
  /** Métadonnées de l'exemple distant chargé via `#example=` (bandeau, P2). */
  loadedExample: Pick<ExampleMeta, 'title' | 'description'> | null;
}

/** « Copié ! » reste affiché ce délai avant de revenir à l'icône de partage. */
const SHARE_FEEDBACK_MS = 2000;

export function usePlayground() {
  // Les paramètres d'URL sont lus avant le premier rendu : sinon un lien venant
  // de la documentation affiche brièvement l'exemple par défaut avant son code.
  const [sharedParams] = useState(() => readSharedParams());

  const [state, setState] = useState<PlaygroundState>({
    code: sharedParams.code ?? defaultCode,
    output: '',
    error: null,
    warnings: null,
    status: 'idle',
    typrReady: false,
    webRStatus: 'idle',
    loadedExample: null,
  });

  const [shareFeedback, setShareFeedback] = useState<ShareFeedback | null>(null);
  // Lien `#project=` (T11) : projet multi-fichiers à charger dans le mode IDE.
  // Posé ici (l'ingestion fragment vit dans ce hook), consommé par IdeView.
  const [ingestedProject, setIngestedProject] = useState<ProjectPayload | null>(null);
  const shareFeedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runIdRef = useRef(0);
  // Course hashchange : un `#example=` lent ne doit pas écraser un chargement
  // plus récent (l'utilisateur a édité le hash entre-temps).
  const ingestSeqRef = useRef(0);
  // P4 : temps écoulé entre le début de l'ingestion (`#example=`/`#code=`, ou
  // `?run=1` historique) et le premier affichage produit — loggé une fois.
  // Initialisé par effet : `performance.now()` est impur, interdit en render.
  const timingRef = useRef<number | null>(null);
  useEffect(() => {
    if (sharedParams.autorun && sharedParams.code !== null) {
      timingRef.current = performance.now();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Autorun en attente, matérialisé par un objet (identité neuve à chaque
  // ingestion) : l'effet ci-dessous se re-déclenche ainsi même quand le lien
  // charge exactement le même code que celui déjà dans l'éditeur.
  const [queuedRun, setQueuedRun] = useState<{ code: string } | null>(() =>
    sharedParams.autorun && sharedParams.code !== null ? { code: sharedParams.code } : null,
  );

  // Initialize TypR WASM
  useEffect(() => {
    initTypR()
      .then(() => {
        setState(s => ({ ...s, typrReady: true }));
      })
      .catch(e => {
        console.error('Failed to init TypR:', e);
        setState(s => ({ ...s, error: 'Failed to load TypR compiler' }));
      });
  }, []);

  // Initialize WebR
  useEffect(() => {
    initWebR((status) => {
      setState(s => ({ ...s, webRStatus: status }));
    }).catch(e => {
      console.error('Failed to init WebR:', e);
    });
  }, []);

  const setCode = useCallback((code: string) => {
    // Édition manuelle (Monaco, exemple local du menu) : le bandeau d'exemple
    // distant ne décrit plus le contenu de l'éditeur.
    setState(s => ({ ...s, code, error: null, warnings: null, loadedExample: null }));
  }, []);

  const run = useCallback(async () => {
    if (!state.typrReady) {
      setState(s => ({ ...s, error: 'TypR compiler not ready' }));
      return;
    }

    if (state.webRStatus !== 'ready') {
      setState(s => ({ ...s, error: 'WebR is still loading, please wait...' }));
      return;
    }

    const currentRunId = ++runIdRef.current;

    setState(s => ({ ...s, status: 'compiling', output: '', error: null, warnings: null }));

    // Step 1: Compile TypR to R
    const { rCode, errors: compileErrors, typeWarnings } = compileTypR(state.code);

    if (currentRunId !== runIdRef.current) return;

    if (compileErrors) {
      setState(s => ({
        ...s,
        status: 'error',
        error: compileErrors,
        warnings: null,
      }));
      logTimeToFirstOutput(timingRef);
      postToHost({ type: RESULT, output: '', error: compileErrors, warnings: null });
      return;
    }

    // Step 2: Execute R code with WebR (even if there are type warnings)
    setState(s => ({ ...s, status: 'running', warnings: typeWarnings }));

    const result = await runR(rCode);

    if (currentRunId !== runIdRef.current) return;

    if (result.error) {
      setState(s => ({
        ...s,
        status: 'error',
        error: result.error,
        warnings: typeWarnings,
      }));
    } else {
      setState(s => ({
        ...s,
        status: 'idle',
        output: result.output || '(no output)',
        error: null,
        warnings: typeWarnings,
      }));
    }

    logTimeToFirstOutput(timingRef);
    postToHost({
      type: RESULT,
      output: result.error ? '' : result.output,
      error: result.error ?? null,
      warnings: typeWarnings,
    });
  }, [state.typrReady, state.webRStatus, state.code]);

  const format = useCallback(() => {
    // TODO: Implement code formatting
  }, []);

  const flashShareFeedback = useCallback((feedback: ShareFeedback) => {
    if (shareFeedbackTimer.current) clearTimeout(shareFeedbackTimer.current);
    setShareFeedback(feedback);
    shareFeedbackTimer.current = setTimeout(() => setShareFeedback(null), SHARE_FEEDBACK_MS);
  }, []);

  // P3 : lien `#code=` au contrat fragment (gzip + base64url), copié via
  // navigator.clipboard avec repli legacy (codec.ts). Au-delà de 64 Kio de code,
  // on refuse plutôt que d'émettre un lien que le décodeur rejetterait.
  const share = useCallback(async () => {
    const url = await buildShareUrl(state.code);
    if (url === null) {
      flashShareFeedback('too-large');
      return;
    }
    flashShareFeedback((await copyToClipboard(url)) ? 'copied' : 'failed');
  }, [state.code, flashShareFeedback]);

  const isReady = state.typrReady && state.webRStatus === 'ready';

  // ---------------------------------------------------------------------------
  // Ingestion par fragment URL (AGENT SPEC §2, P1/P2/P4)
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const ingest = async () => {
      const route = parseFragment(window.location.hash);
      if (route === null) return; // ancre quelconque : on n'y touche pas.

      // §2.1 : le fragment est consommé ici, puis retiré de la barre d'adresse
      // et de l'historique — Précédent ramène à un playground sans hash au lieu
      // de rejouer le lien.
      stripFragment();

      const seq = ++ingestSeqRef.current;
      timingRef.current = performance.now();

      const fail = (message: string) => {
        // État d'erreur propre, jamais d'écran blanc (§2.1) : éditeur vide +
        // message dans le panneau de sortie.
        setState(s => ({ ...s, code: '', output: '', error: message, warnings: null, loadedExample: null }));
      };

      if (route.kind === 'code') {
        try {
          const code = await decodePayload(route.value);
          if (seq !== ingestSeqRef.current) return;
          setState(s => ({ ...s, code, output: '', error: null, warnings: null, loadedExample: null }));
          if (route.autorun) setQueuedRun({ code });
        } catch (e) {
          if (seq !== ingestSeqRef.current) return;
          fail(e instanceof Error ? e.message : 'This share link is corrupted or truncated');
        }
        return;
      }

      // `#project=` (T11) : même codec/limite que `#code=`, validation schéma en plus.
      if (route.kind === 'project') {
        try {
          const text = await decodePayload(route.value);
          if (seq !== ingestSeqRef.current) return;
          setIngestedProject(parseProjectPayload(text, route.autorun));
        } catch (e) {
          if (seq !== ingestSeqRef.current) return;
          fail(
            e instanceof ProjectPayloadError
              ? e.message
              : 'This project link is corrupted or truncated',
          );
        }
        return;
      }

      // `#example=<id>` : manifeste + source distants (§2.2). Une entrée de
      // manifeste de type « project » (T12) bascule le chargement vers l'IDE.
      try {
        const manifestEntryIsProject = await isGalleryProject(route.value);
        if (seq !== ingestSeqRef.current) return;

        if (manifestEntryIsProject) {
          const project = await fetchProjectExample(route.value);
          if (seq !== ingestSeqRef.current) return;
          setIngestedProject({
            name: project.name,
            files: project.files,
            open: project.open,
            autorun: route.autorun,
            title: project.meta.title,
          });
          return;
        }

        const { meta, code } = await fetchExample(route.value);
        if (seq !== ingestSeqRef.current) return;
        setState(s => ({
          ...s,
          code,
          output: '',
          error: null,
          warnings: null,
          loadedExample: { title: meta.title, description: meta.description },
        }));
        if (route.autorun) setQueuedRun({ code });
      } catch (e) {
        if (seq !== ingestSeqRef.current) return;
        fail(
          e instanceof UnknownExampleError || e instanceof MalformedExampleError || e instanceof MissingExampleFileError
            ? e.message
            : 'Could not load example (network/CORS)',
        );
      }
    };

    // Au démarrage ET à chaque hashchange (§2.1) : l'utilisateur peut éditer le
    // hash à la main dans la page ouverte, le chargement se redéclenche.
    void ingest();
    window.addEventListener('hashchange', ingest);
    return () => window.removeEventListener('hashchange', ingest);
  }, []);

  // P4 : lancement automatique. `run` capture `state.code` — on n'autorise le
  // déclenchement que quand l'éditeur contient bien le code ingéré, pour ne
  // jamais compiler un état périmé.
  useEffect(() => {
    if (queuedRun === null || !isReady || state.code !== queuedRun.code) return;
    setQueuedRun(null);
    // Microtâche : ne pas relancer un rendu depuis l'effet.
    queueMicrotask(() => { void run(); });
  }, [queuedRun, isReady, state.code, run]);

  // Intégration en <iframe> : la page hôte peut pousser du code sans passer par
  // l'URL, ce qui lève la limite de longueur.
  useEffect(() => {
    const stop = onHostMessage(({ code, run: shouldRun }) => {
      setState(s => ({ ...s, code, error: null, warnings: null, loadedExample: null }));
      if (shouldRun) setQueuedRun({ code });
    });
    postToHost({ type: READY });
    return stop;
  }, []);

  const clearIngestedProject = useCallback(() => setIngestedProject(null), []);

  return {
    ...state,
    embed: sharedParams.embed,
    initialTheme: sharedParams.theme,
    setCode,
    run,
    format,
    share,
    shareFeedback,
    isReady,
    isLoading: !state.typrReady || state.webRStatus === 'loading',
    ingestedProject,
    clearIngestedProject,
  };
}

/** T12 : l'entrée `<id>` du manifeste décrit-elle un projet ? (id inconnu → false, le chemin mono-fichier lèvera l'erreur attendue). */
async function isGalleryProject(id: string): Promise<boolean> {
  try {
    const manifest = await fetch(`${EXAMPLES_BASE_FOR_CHECK}/manifest.json`);
    if (!manifest.ok) return false;
    const data = await manifest.json();
    if (!Array.isArray(data)) return false;
    const entry = data.find((e) => e && typeof e === 'object' && (e as { id?: unknown }).id === id);
    return !!entry && (entry as { type?: unknown }).type === 'project';
  } catch {
    return false; // réseau en rade : le chemin mono-fichier produira l'erreur réseau prescrite
  }
}

/** P4 : log une seule fois le temps ingestion → premier affichage. */
function logTimeToFirstOutput(timingRef: React.RefObject<number | null>): void {
  if (timingRef.current === null) return;
  const elapsed = Math.round(performance.now() - timingRef.current);
  timingRef.current = null;
  console.info(`[typr-playground] time to first output: ${elapsed} ms`);
}
