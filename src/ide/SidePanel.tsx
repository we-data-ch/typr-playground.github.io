import { useState } from 'react';
import { PanelRightClose } from 'lucide-react';
import { FilesPane } from './FilesPane';
import { EnvPane } from './EnvPane';
import type { WebRStatus } from '../lib/webr';

interface SidePanelProps {
  webRStatus: WebRStatus;
  refreshKey: number;
  onCollapse: () => void;
  /** Clic sur un fichier du panneau Files → ouverture dans l'éditeur (T7.3). */
  onOpenFile: (path: string) => void;
  /** Création/suppression/upload depuis le panneau → les autres vues se rafraîchissent. */
  onFilesChanged: () => void;
  /** Suppression depuis le panneau (T8) → ferme l'onglet correspondant. */
  onDeleteFile: (path: string) => void;
  /** Renommage depuis le panneau (T8) → l'onglet ouvert suit. */
  onRenameFile: (oldPath: string, newPath: string) => void;
}

type SideTab = 'files' | 'env';

/** Panneau latéral empilé : onglets Files / Environment, repliable. */
export function SidePanel({ webRStatus, refreshKey, onCollapse, onOpenFile, onFilesChanged, onDeleteFile, onRenameFile }: SidePanelProps) {
  const [tab, setTab] = useState<SideTab>('files');

  return (
    <div className="ide-side">
      <div className="ide-side-tabs">
        <button
          className={`ide-side-tab ${tab === 'files' ? 'active' : ''}`}
          onClick={() => setTab('files')}
        >
          Files
        </button>
        <button
          className={`ide-side-tab ${tab === 'env' ? 'active' : ''}`}
          onClick={() => setTab('env')}
        >
          Environment
        </button>
        <button
          className="btn-icon ide-side-collapse"
          onClick={onCollapse}
          title="Collapse side panel"
          aria-label="Collapse side panel"
        >
          <PanelRightClose size={15} />
        </button>
      </div>
      {tab === 'files' ? (
        <FilesPane
          webRStatus={webRStatus}
          refreshKey={refreshKey}
          onOpenFile={onOpenFile}
          onChanged={onFilesChanged}
          onDeleted={onDeleteFile}
          onRenamed={onRenameFile}
        />
      ) : (
        <EnvPane webRStatus={webRStatus} refreshKey={refreshKey} />
      )}
    </div>
  );
}
