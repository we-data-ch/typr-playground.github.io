// Payload `#project=` (extension additive du contrat fragment, T11) —
// partage de projets multi-fichiers par lien, pour la galerie du site de doc.
//
// Format : `#project=<payload>` avec `payload = base64url(gzip(utf8(json)))`,
// même codec que `#code=` (src/lib/codec.ts — gzip+base64url, 64 Kio max après
// décodage, repli base64 brut). Le JSON validé :
//
//   {
//     "name"?: string,                     // défaut « linked.project »
//     "open"?: string,                     // fichier à activer (sinon : main)
//     "files": [{ "path": string, "content": string }]
//   }
//
// Ouvre le mode IDE en projet, onglet `open` (ou le premier main compilable)
// actif, autorun activé par défaut (suffixe `+noautorun` pour le couper).

import { sanitizeRelPath } from './webr';

export interface ProjectPayloadFile {
  path: string;
  content: string;
}

export interface ProjectPayload {
  name: string;
  files: ProjectPayloadFile[];
  open?: string;
  autorun: boolean;
  /** Titre d'affichage (exemples galerie, T12) — absent pour les liens #project=. */
  title?: string;
}

const MAX_FILES = 50;
const R_PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9.]{1,}$/;

/** Erreur volontairement bavarde : elle s'affiche telle quelle dans l'UI (jamais d'écran blanc). */
export class ProjectPayloadError extends Error {}

/** Valide et nettoie le JSON décodé ; refuse tout ce qui ne ressemble pas au schéma. */
export function parseProjectPayload(jsonText: string, autorun: boolean): ProjectPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new ProjectPayloadError('This project link is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ProjectPayloadError('This project link does not contain a project object');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.files) || obj.files.length === 0) {
    throw new ProjectPayloadError('This project link contains no files');
  }
  if (obj.files.length > MAX_FILES) {
    throw new ProjectPayloadError(`This project link has too many files (max ${MAX_FILES})`);
  }

  const files: ProjectPayloadFile[] = [];
  for (const entry of obj.files) {
    if (
      typeof entry !== 'object' || entry === null ||
      typeof (entry as Record<string, unknown>).path !== 'string' ||
      typeof (entry as Record<string, unknown>).content !== 'string'
    ) {
      throw new ProjectPayloadError('This project link has a malformed file entry (want {path, content})');
    }
    const clean = sanitizeRelPath((entry as { path: string }).path);
    // Un chemin qui sortirait de la racine est écarté silencieusement : le projet
    // reste cohérent plutôt que de rejeter tout le lien pour une entrée douteuse.
    if (clean) files.push({ path: clean, content: (entry as { content: string }).content });
  }
  if (files.length === 0) {
    throw new ProjectPayloadError('This project link has no usable file path');
  }

  const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
  const name = R_PACKAGE_NAME.test(rawName) ? rawName : 'linked.project';
  const rawOpen = typeof obj.open === 'string' ? sanitizeRelPath(obj.open) : null;
  const open = rawOpen && files.some((f) => f.path === rawOpen) ? rawOpen : undefined;

  return { name, files, open, autorun };
}
