// Écriture de ZIP sans dépendance (T8) : format « store » (pas de compression).
// Structure : en-têtes locaux + données, puis répertoire central, puis EOCD.
// Lisible par tous les dézippeurs ; suffisant pour exporter le VFS webR.

export interface ZipFileEntry {
  /** Chemin relatif dans l'archive (séparateur `/`). */
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Construit un ZIP (store) en mémoire à partir des entrées données. */
export function buildZip(entries: ZipFileEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); // signature local header
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // flags : UTF-8
    local.setUint16(8, 0, true); // méthode : store
    local.setUint16(10, 0, true); // heure/date : inchangé
    local.setUint16(12, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, entry.data.length, true); // taille compressée (= brute en store)
    local.setUint32(22, entry.data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true); // extra
    chunks.push(new Uint8Array(local.buffer), nameBytes, entry.data);

    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); // signature central directory
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, 0, true);
    cd.setUint16(14, 0, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, entry.data.length, true);
    cd.setUint32(24, entry.data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint32(42, offset, true); // offset du header local
    central.push(new Uint8Array(cd.buffer), nameBytes);

    offset += 30 + nameBytes.length + entry.data.length;
  }

  const centralStart = offset;
  const centralSize = central.reduce((acc, c) => acc + c.length, 0);

  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, entries.length, true);
  eocd.setUint16(10, entries.length, true);
  eocd.setUint32(12, centralSize, true);
  eocd.setUint32(16, centralStart, true);

  const total = offset + centralSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of [...chunks, ...central, new Uint8Array(eocd.buffer)]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

/** Télécharge un blob sous le nom donné (factorise FilesPane). */
export function downloadBlob(data: BlobPart, filename: string, mime = 'application/octet-stream'): void {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
