import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { execTerminalCommand, type TerminalContext } from './terminal-model';
import { VFS_ROOT_PATH, type WebRStatus } from '../lib/webr';

interface TerminalPaneProps {
  webRStatus: WebRStatus;
  /** Ouvre un fichier du VFS dans l'éditeur (commande `open`). */
  onOpenFile: (path: string) => void;
  /** Après chaque commande : rafraîchit Files/Environment (T7 — panneaux auto-frais). */
  onActivity: () => void;
}

interface TermEntry {
  id: number;
  kind: 'cmd' | 'out' | 'err';
  text: string;
  cwd?: string;
}

export interface ConsoleLikeEntry {
  id: number;
  kind: 'run' | 'reset' | 'info';
  status: 'ok' | 'type-error' | 'r-error' | 'note';
  output: string;
  error?: string | null;
  warnings?: string | null;
  when: string;
}

/**
 * Terminal (T7.7) : builtins shell sur le VFS, `typr check/build` sur le WASM,
 * tout le reste évalué comme du R dans la session. Historique ↑/↓.
 */
export function TerminalPane({ webRStatus, onOpenFile, onActivity }: TerminalPaneProps) {
  const [entries, setEntries] = useState<TermEntry[]>([]);
  const [value, setValue] = useState('');
  const ctxRef = useRef<TerminalContext>({ cwd: VFS_ROOT_PATH });
  const historyRef = useRef<string[]>([]);
  const historyIdxRef = useRef<number>(-1);
  const nextIdRef = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  const push = useCallback((items: Omit<TermEntry, 'id'>[]) => {
    setEntries((prev) => {
      const withIds = items.map((it) => ({ ...it, id: nextIdRef.current++ }));
      const next = [...prev, ...withIds];
      return next.length > 300 ? next.slice(next.length - 300) : next;
    });
  }, []);

  const runLine = useCallback(async (line: string) => {
    push([{ kind: 'cmd', text: line, cwd: ctxRef.current.cwd }]);
    if (line.trim().toLowerCase() === 'clear') {
      setEntries([]);
      return;
    }
    try {
      const result = await execTerminalCommand(line, ctxRef.current);
      const out: Omit<TermEntry, 'id'>[] = [];
      if (result.stdout) out.push({ kind: 'out', text: result.stdout });
      if (result.stderr) out.push({ kind: 'err', text: result.stderr });
      if (out.length) push(out);
      if (result.openPath) onOpenFile(result.openPath);
      if (result.touchedVfs) onActivity();
    } catch (e) {
      push([{ kind: 'err', text: String(e) }]);
      onActivity();
    }
  }, [push, onOpenFile, onActivity]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const h = historyRef.current;
    if (e.key === 'Enter' && value.trim()) {
      const line = value;
      h.push(line);
      historyIdxRef.current = -1;
      setValue('');
      void runLine(line);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const idx = historyIdxRef.current === -1 ? h.length - 1 : Math.max(0, historyIdxRef.current - 1);
      if (h[idx] !== undefined) { historyIdxRef.current = idx; setValue(h[idx]); }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const idx = historyIdxRef.current === -1 ? -1 : historyIdxRef.current + 1;
      if (idx === -1 || idx >= h.length) { historyIdxRef.current = -1; setValue(''); }
      else { historyIdxRef.current = idx; setValue(h[idx]); }
    }
  }, [value, runLine]);

  const disabled = webRStatus !== 'ready';

  return (
    <div className="ide-terminal" onClick={() => inputRef.current?.focus()}>
      <div className="ide-terminal-body" ref={scrollRef}>
        {entries.length === 0 && (
          <div className="ide-console-empty">
            Shell builtins, <code>typr check/build</code>, and anything else runs as R in your session. Try <code>help</code>.
          </div>
        )}
        {entries.map((entry) =>
          entry.kind === 'cmd' ? (
            <div key={entry.id} className="ide-term-cmd">
              <span className="ide-term-prompt">{shortCwd(entry.cwd)} ❯</span> {entry.text}
            </div>
          ) : (
            <pre key={entry.id} className={entry.kind === 'err' ? 'ide-console-error-text' : 'ide-console-output-text'}>
              {entry.text}
            </pre>
          ),
        )}
      </div>
      <div className={`ide-terminal-input-row ${value === '' ? 'ide-term-empty' : ''}`}>
        <ChevronRight size={14} className="ide-term-chevron" />
        {/* Curseur clignotant décoratif (T8/R6) : pure CSS, coupé en reduced-motion.
            Positionné à l'endroit où le prochain caractère tombera (T9). */}
        <span className="ide-term-cursor" aria-hidden="true" />
        <input
          ref={inputRef}
          className="ide-terminal-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={disabled ? 'waiting for webR…' : 'command, or R expression…'}
          aria-label="Terminal input"
          spellCheck={false}
          autoComplete="off"
        />
      </div>
    </div>
  );
}

function shortCwd(cwd?: string): string {
  if (!cwd || cwd === VFS_ROOT_PATH) return '~';
  return '~/' + cwd.slice(VFS_ROOT_PATH.length + 1);
}
