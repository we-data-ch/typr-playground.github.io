import { useEffect, useRef } from 'react';
import type { ConsoleEntry } from './console-model';

const ENTRY_TITLES: Record<ConsoleEntry['status'], string> = {
  ok: 'ran',
  'type-error': 'typR compile error, nothing executed',
  'r-error': 'R execution error',
  note: '',
};

/** Journal d'exécution du mode IDE (D1) : console en lecture seule. */
export function ConsolePane({ entries }: { entries: ConsoleEntry[] }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Auto-scroll vers la dernière entrée, comme une vraie console.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  return (
    <div className="ide-console" ref={scrollRef} aria-live="polite">
      {entries.length === 0 && (
        <div className="ide-console-empty">
          Run your TypR script. Output appears here, and state persists between runs (session mode).
        </div>
      )}
      {entries.map((entry) => (
        <div key={entry.id} className={`ide-console-entry ide-console-${entry.status}`}>
          <div className="ide-console-entry-header">
            <span className="ide-console-when">{entry.when}</span>
            <span className="ide-console-kind">
              {entry.kind === 'reset' ? 'session reset' : entry.kind === 'info' ? 'info' : ENTRY_TITLES[entry.status]}
            </span>
          </div>
          {entry.error && <pre className="ide-console-error-text">{entry.error}</pre>}
          {entry.output && <pre className="ide-console-output-text">{entry.output}</pre>}
          {entry.warnings && <pre className="ide-console-warnings-text">{entry.warnings}</pre>}
        </div>
      ))}
    </div>
  );
}
