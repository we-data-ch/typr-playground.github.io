import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { listEnv, type EnvEntry } from '../lib/ide-session';
import type { WebRStatus } from '../lib/webr';

interface EnvPaneProps {
  webRStatus: WebRStatus;
  /** Incrémenté par la vue après chaque run/reset : l'environnement a changé. */
  refreshKey: number;
}

/**
 * Panneau « Environment » (T4) : objets du globalenv de la session (nom, classe,
 * aperçu `str()` tronqué). Rafraîchi automatiquement après chaque run — c'est
 * là qu'on *voit* que la session persiste d'un run à l'autre (D7).
 */
export function EnvPane({ webRStatus, refreshKey }: EnvPaneProps) {
  const [items, setItems] = useState<EnvEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Même discipline que FilesPane : les setState ne partent que des callbacks
  // Promise, jamais du corps de l'effet.
  const load = useCallback(() => {
    if (webRStatus !== 'ready') return Promise.resolve();
    return listEnv().then(
      (list) => { setItems(list); setError(null); },
      (e) => setError(String(e)),
    );
  }, [webRStatus]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const refresh = useCallback(() => { void load(); }, [load]);

  return (
    <div className="ide-side-pane">
      <div className="ide-pane-actions">
        <button className="btn-icon" onClick={refresh} title="Refresh environment" aria-label="Refresh environment">
          <RefreshCw size={15} />
        </button>
      </div>

      <div className="ide-pane-body">
        {webRStatus !== 'ready' ? (
          <div className="ide-pane-note">WebR is still loading…</div>
        ) : error ? (
          <div className="ide-pane-note ide-pane-error">{error}</div>
        ) : items === null ? (
          <div className="ide-pane-note">Loading…</div>
        ) : items.length === 0 ? (
          <div className="ide-pane-note">
            No objects yet. Run a script and its variables will appear here.
          </div>
        ) : (
          <table className="ide-env-table">
            <thead>
              <tr><th>Name</th><th>Class</th><th>Preview</th></tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.name}>
                  <td className="ide-env-name">{item.name}</td>
                  <td className="ide-env-class">{item.className}</td>
                  <td className="ide-env-preview" title={item.preview}>{item.preview}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
