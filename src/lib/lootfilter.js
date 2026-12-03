'use strict';
// Lê os códigos de filtro de itens que o Maxroll publica em cada build.
// O código é um protobuf em base64 (o mesmo formato que o jogo importa); aqui só
// extraímos os nomes das regras para mostrar ao usuário. O código em si é
// repassado intacto: quem importa no jogo é o próprio usuário.

/** Leitor mínimo de protobuf: devolve [{ field, wire, value }] de um buffer. */
function readMessage(buf) {
  const out = [];
  let i = 0;
  const varint = () => {
    let r = 0, shift = 0, b;
    do {
      if (i >= buf.length) throw new Error('fim inesperado');
      b = buf[i++];
      r += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80);
    return r;
  };
  while (i < buf.length) {
    const key = varint();
    const field = Math.floor(key / 8), wire = key & 7;
    if (wire === 0) out.push({ field, wire, value: varint() });
    else if (wire === 1) { out.push({ field, wire, value: buf.subarray(i, i + 8) }); i += 8; }
    else if (wire === 2) { const len = varint(); out.push({ field, wire, value: buf.subarray(i, i + len) }); i += len; }
    else if (wire === 5) { out.push({ field, wire, value: buf.readUInt32LE(i) }); i += 4; }
    else throw new Error('tipo de campo desconhecido: ' + wire);
  }
  return out;
}

/** Nome do filtro e nomes das regras, na ordem em que o jogo as avalia. */
function describeFilter(code) {
  try {
    const top = readMessage(Buffer.from(code, 'base64'));
    const rules = top
      .filter((f) => f.field === 1 && f.wire === 2)
      .map((f) => readMessage(f.value).find((x) => x.field === 1 && x.wire === 2))
      .filter(Boolean)
      .map((x) => x.value.toString('utf8'));
    const nameField = top.find((f) => f.field === 2 && f.wire === 2);
    return { name: nameField ? nameField.value.toString('utf8') : null, rules };
  } catch {
    return { name: null, rules: [] };
  }
}

const LEVEL_HINT = {
  light: 'Mais permissivo: esconde só o lixo óbvio. Bom para o começo da temporada.',
  medium: 'Equilibrado: mostra o que tem chance real de servir para a build.',
  strict: 'Mais rigoroso: só itens muito próximos do ideal. Para quem já está com a build montada.',
};

function buildFilters(data) {
  return (data.lootFilters || [])
    .filter((f) => f && typeof f.code === 'string' && f.code.length > 10)
    .map((f) => {
      const info = describeFilter(f.code);
      const level = /strict/i.test(f.name) ? 'strict' : /medium/i.test(f.name) ? 'medium' : /light/i.test(f.name) ? 'light' : null;
      return { name: f.name || info.name || 'Filtro', code: f.code, rules: info.rules, hint: level ? LEVEL_HINT[level] : '' };
    });
}

module.exports = { buildFilters, describeFilter, readMessage };
