// Codec des liens `#code=` (AGENT SPEC §2.3) : `base64url( gzip( utf8(code) ) )`,
// avec repli vers le base64url brut quand `CompressionStream` n'existe pas
// (très vieux navigateurs). Le décodage tente le gzip puis le brut, ce qui
// couvre aussi les anciens liens `?code=` (base64url non compressé).
//
// Limite de 64 Kio de texte décodé : au-delà, `PayloadTooLargeError` —
// une erreur « métier » que l'UI transforme en message amical, jamais un crash.

export const MAX_DECODED_BYTES = 64 * 1024;

export class PayloadTooLargeError extends Error {
  readonly size: number;

  constructor(size: number) {
    super(`Shared code is too large (${Math.ceil(size / 1024)} KB, limit 64 KB)`);
    this.name = 'PayloadTooLargeError';
    this.size = size;
  }
}

export class CorruptPayloadError extends Error {
  constructor() {
    super('This share link is corrupted or truncated');
    this.name = 'CorruptPayloadError';
  }
}

// ---------------------------------------------------------------------------
// Compression (APIs natives, feature-détectées)
// ---------------------------------------------------------------------------

function hasCompression(): boolean {
  return typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ---------------------------------------------------------------------------
// base64url
// ---------------------------------------------------------------------------

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(payload: string): Uint8Array {
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new CorruptPayloadError();
  }
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function strictUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new CorruptPayloadError();
  }
}

const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;

function looksLikeGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === GZIP_MAGIC_0 && bytes[1] === GZIP_MAGIC_1;
}

// ---------------------------------------------------------------------------
// Encode / Decode (contrat §2.3)
// ---------------------------------------------------------------------------

/**
 * `base64url( gzip( utf8(code) ) )` quand `CompressionStream` est disponible,
 * `base64url( utf8(code) )` sinon. Jamais d'exception sur du code normal.
 */
export async function encodePayload(code: string): Promise<string> {
  const bytes = new TextEncoder().encode(code);
  if (hasCompression()) {
    try {
      return bytesToBase64Url(await gzip(bytes));
    } catch {
      // CompressionStream présent mais défaillant (jamais vu en pratique) :
      // on retombe sur le brut, le décodeur saura le lire.
    }
  }
  return bytesToBase64Url(bytes);
}

/**
 * Miroir exact de `encodePayload` : tente le gzip (magic bytes `1F 8B`, ou
 * en renvoi de secours si `DecompressionStream` échoue), puis le brut.
 * Lève `PayloadTooLargeError` (> 64 Kio décodés) ou `CorruptPayloadError`.
 */
export async function decodePayload(payload: string): Promise<string> {
  const bytes = base64UrlToBytes(payload);
  if (bytes.length === 0) return '';

  if (hasCompression() && looksLikeGzip(bytes)) {
    try {
      const inflated = await gunzip(bytes);
      assertWithinLimit(inflated.length);
      return strictUtf8(inflated);
    } catch (e) {
      if (e instanceof PayloadTooLargeError || e instanceof CorruptPayloadError) throw e;
      // Magic bytes gzip mais flux invalide → peut-être un payload brut qui
      // commence par hasard par 1F 8B : on laisse le repli brut tenter.
    }
  }

  assertWithinLimit(bytes.length);
  return strictUtf8(bytes);
}

function assertWithinLimit(size: number): void {
  if (size > MAX_DECODED_BYTES) throw new PayloadTooLargeError(size);
}

/**
 * Copie dans le presse-papiers avec repli « legacy » (`execCommand`) pour les
 * contextes où `navigator.clipboard` n'existe pas ou refuse (permissions,
 * iframe sans `allow="clipboard-write"`). Renvoie `true` si la copie a réussi.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission refusée ou API en échec → repli ci-dessous.
    }
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    // Hors écran mais visible : un textarea `display:none` n'est pas focusable.
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}
