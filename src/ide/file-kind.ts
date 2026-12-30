// Couleurs par extension (T7.3) : distinguer d'un coup d'œil les sources TypR,
// le R généré et la doc — dans le panneau Files comme dans le strip d'onglets.

export type FileKind = 'typr' | 'r' | 'md' | 'other';

export function fileKindOf(name: string): FileKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'ty' || ext === 'typr') return 'typr';
  if (ext === 'r' || ext === 'R') return 'r';
  if (ext === 'md' || ext === 'markdown') return 'md';
  return 'other';
}

/** Classe CSS appliquée à l'icône ET au libellé (couleur d'extension). */
export const KIND_CLASS: Record<FileKind, string> = {
  typr: 'ide-kind-typr',
  r: 'ide-kind-r',
  md: 'ide-kind-md',
  other: '',
};

export const EXTENSION_CLASS: Record<string, string> = {
  ty: 'ide-kind-typr',
  typr: 'ide-kind-typr',
  r: 'ide-kind-r',
  R: 'ide-kind-r',
  md: 'ide-kind-md',
  markdown: 'ide-kind-md',
};
