// Modèle du journal Console du mode IDE (D1 : lecture seule, pas d'invite de saisie).

export interface ConsoleEntry {
  id: number;
  kind: 'run' | 'reset' | 'info';
  /** `ok` / `r-error` : l'exécution R ; `type-error` : le compilateur a planté (rien n'a tourné) ; `note` : message système. */
  status: 'ok' | 'type-error' | 'r-error' | 'note';
  output: string;
  error?: string | null;
  /** Avertissements de type non bloquants (`has_errors` côté WAM — même tolérance que le playground). */
  warnings?: string | null;
  when: string;
}

const MAX_ENTRIES = 100;

export function appendEntry(
  setEntries: React.Dispatch<React.SetStateAction<ConsoleEntry[]>>,
  entry: Omit<ConsoleEntry, 'id' | 'when'>,
): void {
  setEntries((prev) => {
    const next = [
      ...prev,
      {
        ...entry,
        id: prev.length ? prev[prev.length - 1].id + 1 : 1,
        when: new Date().toLocaleTimeString(),
      },
    ];
    return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
  });
}
