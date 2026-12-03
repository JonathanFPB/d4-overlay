'use strict';
// Desenha o ícone do D4 Overlay (anel dourado + cruz vermelha) e gera PNG/ICO,
// sem depender de arquivos de imagem.
const zlib = require('zlib');

const GOLD = [199, 160, 90];
const RED = [170, 20, 20];

/** Cor do pixel (x, y) no desenho de referência de 32x32 (coordenadas contínuas). */
function shade(x, y) {
  const dx = x - 16, dy = y - 16, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 15 && d > 11.5) return GOLD;
  if (d < 11.5 && (d < 7 || (Math.abs(dx) < 2 && Math.abs(dy) < 12) || (Math.abs(dy) < 2 && Math.abs(dx) < 12))) return RED;
  return null;
}

/** Pixels RGBA do ícone em qualquer tamanho, com antisserrilhado (4x4 amostras). */
function iconRGBA(size) {
  const px = Buffer.alloc(size * size * 4);
  const k = 32 / size, N = 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const c = shade((x + (sx + 0.5) / N) * k, (y + (sy + 0.5) / N) * k);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
        }
      }
      const o = (y * size + x) * 4;
      if (a) { px[o] = r / a; px[o + 1] = g / a; px[o + 2] = b / a; px[o + 3] = Math.round((a / (N * N)) * 255); }
    }
  }
  return px;
}

let crcTable;
function crc32(buf) {
  if (!crcTable) {
    crcTable = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  }
  let r = 0xffffffff;
  for (const b of buf) r = crcTable[(r ^ b) & 0xff] ^ (r >>> 8);
  return (r ^ 0xffffffff) >>> 0;
}

function iconPNG(size) {
  const px = iconRGBA(size);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) px.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Arquivo .ico com vários tamanhos (PNG embutido, aceito desde o Windows Vista). */
function iconICO(sizes = [16, 24, 32, 48, 64, 128, 256]) {
  const pngs = sizes.map(iconPNG);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
  let offset = 6 + 16 * sizes.length;
  const dir = sizes.map((s, i) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s; e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12);
    offset += pngs[i].length;
    return e;
  });
  return Buffer.concat([header, ...dir, ...pngs]);
}

module.exports = { iconPNG, iconICO };
