// Routeur de fragment URL (AGENT SPEC §2.1, tâche P1) — le contrat qui lie le
// playground au site de documentation (typr.github.io). NE PAS MODIFIER sans
// synchroniser les deux dépôts : la spec est dupliquée des deux côtés.
//
// Formats acceptés, au démarrage ET à chaque événement `hashchange` :
//
//   #example=<id>[+autorun|+noautorun]   exemple distant (EXAMPLES_BASE, §2.2)
//   #code=<payload>[+autorun|+noautorun] code embarqué dans le lien (§2.3)
//   #project=<payload>[+autorun|+noautorun] projet multi-fichiers en JSON (T11) —
//                                          extension additive : ouvre le mode IDE
//
// Autorun est ACTIVÉ par défaut ; `+noautorun` le coupe, `+autorun` l'explicite.
// Après ingestion réussie, le fragment est retiré de la barre d'adresse et de
// l'historique par `history.replaceState(null, '', location.pathname)` (§2.1) :
// Précédent ramène alors à un playground sans hash plutôt que de rejouer le lien.
//
// Ce module est volontairement pur (aucun fetch, aucun effet de bord hors
// `stripFragment`) pour rester testable et approuvable en revue.

export interface FragmentRoute {
  kind: 'example' | 'code' | 'project';
  /** Identifiant d'exemple (`#example=`) ou payload `#code=`/`#project=` encore encodé. */
  value: string;
  /** §2.1 : activé par défaut, sauf suffixe `+noautorun`. */
  autorun: boolean;
}

const FLAG_PATTERN = /\+(autorun|noautorun)$/;

/**
 * Analyse `window.location.hash`. Renvoie `null` quand le fragment ne relève
 * pas du contrat (vide, ancre quelconque, clé inconnue, valeur vide) : dans ce
 * cas on n'y touche pas — seuls les fragments reconnus sont consommés puis
 * retirés de l'URL.
 */
export function parseFragment(hash: string): FragmentRoute | null {
  let body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (body.length === 0) return null;

  // Le flag est un suffixe séparé par `+` : `#code=<payload>+noautorun`.
  // Un `+` dans le payload n'est pas possible (base64url n'utilise ni `+`
  // ni `=` en fin), donc la regexp ne peut pas mordre sur le payload.
  let autorun = true;
  const flagMatch = FLAG_PATTERN.exec(body);
  if (flagMatch) {
    autorun = flagMatch[1] === 'autorun';
    body = body.slice(0, flagMatch.index);
  }

  const separator = body.indexOf('=');
  if (separator <= 0) return null;
  const key = body.slice(0, separator);
  const value = body.slice(separator + 1);
  if (value.length === 0) return null;

  if (key === 'example') return { kind: 'example', value, autorun };
  if (key === 'code') return { kind: 'code', value, autorun };
  if (key === 'project') return { kind: 'project', value, autorun };
  return null;
}

/** §2.1 : retire le fragment de la barre d'adresse sans toucher à l'historique profond. */
export function stripFragment(): void {
  window.history.replaceState(null, '', window.location.pathname);
}
