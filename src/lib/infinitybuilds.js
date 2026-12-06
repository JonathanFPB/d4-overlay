'use strict';
// Importa os códigos de exportação do Infinity Builds (infinitybuilds.gg), um por aba:
//   IB1.gear.<...>  IB1.skills.<...>  IB1.paragon.<...>  IB1.talisman.<...>
// Cada código é: 1 byte de versão + JSON comprimido (zlib), em base64url. Nas abas de
// habilidades e paragon, o "payload" é de novo um bloco comprimido no mesmo esquema.
// Os identificadores são as chaves do jogo em minúsculas, com "-" no lugar de "_" e
// um prefixo/sufixo do tipo ("item-…-itm", "affix-…", "aspect-asp-…-asp"), então casam
// direto com os dados do jogo que o Maxroll publica.
const zlib = require('zlib');
const { rotate, BOARD_W, affixHtml } = require('./maxroll');
const { slugify, humanize } = require('./mobalytics');
const { suggestOrder } = require('./d2core');

const CODE = /IB1\.([a-z]+)\.([A-Za-z0-9_-]+)/g;
const isInfinityBuilds = (s) => /IB1\.[a-z]+\.[A-Za-z0-9_-]{8,}/.test(String(s || ''));

function unpack(b64) {
  const buf = Buffer.from(b64, 'base64url');
  return JSON.parse(zlib.inflateSync(buf.subarray(1)).toString('utf8'));
}

/** Separa os códigos colados (podem vir grudados, sem quebra de linha). */
function parseCodes(text) {
  // "." não existe em base64url, então "IB1." sempre marca o início de um código
  const parts = String(text || '').split(/(?=IB1\.)/);
  const tabs = {};
  for (const p of parts) {
    CODE.lastIndex = 0;
    const m = CODE.exec(p);
    if (!m) continue;
    try {
      const doc = unpack(m[2]);
      if (doc?.game !== 'd4') continue;
      if (typeof doc.payload === 'string') doc.payload = unpack(doc.payload);
      tabs[doc.tab || m[1]] = { doc, code: m[0] };
    } catch { /* código cortado ou de outra versão: ignora */ }
  }
  return tabs;
}

const SLOTS = { helm: 4, chest: 5, offhand: 6, weapon: 7, bludgeoning: 8, slashing: 9, ranged: 10, dualwield1: 11, dualwield2: 12, gloves: 13, pants: 14, boots: 15, ring1: 16, ring2: 17, amulet: 18 };
function slotNumber(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (SLOTS[s] != null) return SLOTS[s];
  if (/bludg|blunt|mace2h|twohandedblunt/.test(s)) return 8;
  if (/slash|twohandedslash/.test(s)) return 9;
  if (/ranged|bow/.test(s)) return 10;
  if (/(dual|weapon|mainhand)\D*2$/.test(s)) return 12;
  if (/(dual|weapon|mainhand)\D*1$/.test(s)) return 11;
  if (/off/.test(s)) return 6;
  if (/weapon|mainhand/.test(s)) return 7;
  if (/legs|pant/.test(s)) return 14;
  if (/ring/.test(s)) return 16;
  return null;
}

function convert(gd, codesText) {
  const tabs = parseCodes(codesText);
  const docs = Object.values(tabs).map((t) => t.doc);
  if (!docs.length) throw new Error('Não encontrei nenhum código do Infinity Builds (IB1.…) no texto.');
  const head = docs[0];
  const missing = new Set();

  // índices: chave do jogo em "slug" → chave original
  const slug = (k) => String(k).toLowerCase().replace(/_/g, '-');
  const index = (...objs) => {
    const m = new Map();
    for (const o of objs) for (const k of Object.keys(o || {})) if (!m.has(slug(k))) m.set(slug(k), k);
    return m;
  };
  const itemKeys = index(gd.d.items, gd.ptr?.items);
  const affixKeys = index(gd.d.affixes, gd.d.oldAffixes, gd.ptr?.affixes, gd.ptr?.oldAffixes);
  const affixId = new Map();
  for (const src of [gd.ptr?.oldAffixes, gd.ptr?.affixes, gd.d.oldAffixes, gd.d.affixes]) {
    for (const [k, a] of Object.entries(src || {})) if (a?.id != null) affixId.set(k, a.id);
  }
  // o site guarda percentuais como aparecem na tela (8.5 = 8,5%); o Maxroll, como fração (0.085)
  const pct = new Map();
  const isPercent = (nid) => {
    if (!pct.has(nid)) {
      let txt = '';
      try { txt = String(affixHtml(gd, nid, [1], {})).replace(/<[^>]+>/g, ''); } catch { /* sem texto */ }
      pct.set(nid, /(^|[^0-9.,])100(?:[.,]0+)?\s*%/.test(txt));
    }
    return pct.get(nid);
  };
  const itemKey = (id) => {
    const k = itemKeys.get(String(id || '').replace(/^item-/, '').replace(/-itm$/, ''));
    if (!k && id) missing.add(id);
    return k || null;
  };
  const affix = (id, value) => {
    const s = String(id || '').replace(/^(affix|aspect)-/, '').replace(/^asp-/, '').replace(/-asp$/, '');
    const k = affixKeys.get(s);
    const nid = k != null ? affixId.get(k) : null;
    if (nid == null) { missing.add(id); return { text: humanize(s) }; }
    return value == null ? { nid } : { nid, values: [isPercent(nid) ? value / 100 : value] };
  };

  const classIdx = Object.keys(gd.d.classes).find((i) => gd.d.classes[i].name.toLowerCase() === String(head.classId || '').toLowerCase());
  if (classIdx == null) throw new Error(`Classe não reconhecida: "${head.classId}".`);
  const cls = gd.d.classes[classIdx];

  // ---- itens
  const items = [];
  const slots = {};
  const put = (slot, it) => { items.push(it); slots[slot] = items.length - 1; };
  const sockets = (list) => (list || []).filter(Boolean).map((s) => itemKey(s) || { text: humanize(String(s).replace(/^item-|-itm$/g, '')) });
  const uniquePower = (key) => {
    for (const ak of gd.item(key)?.explicits || []) {
      if (gd.str('affixes', ak)?.desc && affixId.has(ak)) return { nid: affixId.get(ak) };
    }
    return null;
  };

  const gear = tabs.gear?.doc.payload?.gear || [];
  let ringCount = 0;
  for (const g of gear) {
    let slot = slotNumber(g.slot);
    if (slot === 16 && /ring/i.test(g.slot) && !/\d/.test(g.slot)) slot = ringCount++ ? 17 : 16;
    if (slot == null || slots[slot] != null) { missing.add(`slot:${g.slot}`); continue; }
    const it = { explicits: [], aspects: [], tempered: [], sockets: sockets(g.sockets) };
    const key = itemKey(g.itemId);
    if (key) it.id = key;
    else it.text = g.itemName || humanize(slugify(g.itemId || ''));
    if (g.aspectId) it.aspects.push(affix(g.aspectId));
    if (/mythic/i.test(g.kind || '')) it.mythic = true;
    if (key && /unique|mythic/i.test(g.kind || '')) {
      const up = uniquePower(key);
      if (up) it.explicits.push(up);
    }
    if (g.masterworkLevel) it.upgrade = g.masterworkLevel;
    for (const a of g.affixes || []) {
      const x = { ...affix(a.affixId, a.value), greater: !!a.greater };
      if (g.masterworkFinalAffixId && a.affixId === g.masterworkFinalAffixId) x.upgrade = 1;
      if (a.tempered || /^affix-tempered-/.test(a.affixId)) it.tempered.push(x);
      else it.explicits.push(x);
    }
    if (g.horadricAffix?.affixId) it.horadric = affix(g.horadricAffix.affixId, g.horadricAffix.value);
    put(slot, it);
  }

  // selo e talismãs
  const tal = tabs.talisman?.doc.payload;
  if (tal) {
    if (tal.seal) {
      const it = { explicits: [], aspects: [], tempered: [], sockets: [] };
      const key = itemKey(tal.seal);
      if (key) it.id = key; else it.text = 'Selo horádrico';
      (tal.sealAffixes || []).forEach((a, i) => {
        const id = typeof a === 'string' ? a : a?.affixId;
        if (!id) return;
        const v = tal.sealAffixValues?.[i] ?? (typeof a === 'object' ? a.value : null);
        it.explicits.push({ ...affix(id, v ?? null), greater: !!tal.sealAffixGreater?.[i] });
      });
      put(20, it);
    }
    let n = 21;
    for (const c of tal.charms || []) {
      if (!c || n > 26) continue;
      const key = itemKeys.get(slug(c)) || itemKey(c);
      const it = { explicits: [], aspects: [], tempered: [], sockets: [] };
      if (key) {
        it.id = key;
        const up = uniquePower(key);
        if (up) it.explicits.push(up);
      } else it.text = humanize(slugify(c));
      put(n++, it);
    }
  }

  // ---- habilidades: "lp" já é a ordem de subida, nó a nó
  const sk = tabs.skills?.doc.payload;
  const tree = Object.entries(gd.d.skillTrees).find(([k]) => k === cls.name || k.startsWith(cls.name + '_'))?.[1];
  const nodeIds = new Set((tree?.nodes || []).map((n) => n.id));
  const nodeNum = (k) => +String(k).split('-').pop();
  let skillSeq = [];
  if (sk?.s) {
    const left = new Map(Object.entries(sk.s).map(([k, r]) => [nodeNum(k), +r || 0]));
    for (const k of sk.lp || []) {
      const id = nodeNum(k);
      if (!nodeIds.has(id) || !(left.get(id) > 0)) continue;
      skillSeq.push(id);
      left.set(id, left.get(id) - 1);
    }
    for (const [id, r] of left) for (let i = 0; i < r; i++) if (nodeIds.has(id)) skillSeq.push(id);
  }

  // ---- paragon
  // No Infinity Builds os nós vêm na posição original do tabuleiro, mas os portões
  // (os da lista de nós e os das ligações) vêm na posição em que o tabuleiro aparece
  // girado. A posição de cada tabuleiro sai do portão onde ele se liga ao anterior.
  const pg = tabs.paragon?.doc.payload;
  const boards = [];
  if (pg?.np) {
    const W = BOARD_W;
    const boardKeys = index(gd.d.paragonBoards);
    const glyphKeys = index(gd.d.paragonGlyphs);
    const boardKey = (id) => boardKeys.get(String(id).replace(/^paragon-board::/, '').replace(/::.*$/, ''));
    const gate = (gid) => +String(gid).split('::').pop();
    // lado do tabuleiro (já girado) onde fica um índice de borda
    const side = (idx) => {
      const x = idx % W, y = Math.floor(idx / W);
      if (y === 0) return [0, -1];
      if (y === W - 1) return [0, 1];
      if (x === 0) return [-1, 0];
      if (x === W - 1) return [1, 0];
      return null;
    };
    // índice girado (na tela) → índice original, para cada rotação
    const UNROT = [0, 1, 2, 3].map((rot) => {
      const m = new Map();
      for (let i = 0; i < W * W; i++) {
        const [x, y] = rotate(i % W, Math.floor(i / W), rot);
        m.set(y * W + x, i);
      }
      return m;
    });
    const isGate = (def, i) => /Gate/i.test(def?.nodes?.[i] || '');
    // o site pode girar no sentido contrário ao nosso: fica a rotação em que os portões
    // caem colados nos nós marcados
    const placeGates = (def, nodes, gates, rot) => {
      const orig = gates.map((i) => UNROT[rot].get(i));
      const score = orig.filter((i) => {
        const x = i % W, y = Math.floor(i / W);
        return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].some(([nx, ny]) => nx >= 0 && ny >= 0 && nx < W && ny < W && nodes.has(ny * W + nx));
      }).length;
      return { orig, score };
    };
    const byId = new Map();
    const add = (ibId, r0, position) => {
      const key = boardKey(ibId);
      if (!key) { missing.add(ibId); return null; }
      const def = gd.d.paragonBoards[key];
      const list = pg.np[`${ibId}::`] || [];
      const plain = new Set(list.filter((i) => !isGate(def, i)));
      const gates = list.filter((i) => isGate(def, i));
      let best = null;
      for (const rot of [...new Set([r0, (4 - r0) % 4])]) {
        const f = placeGates(def, plain, gates, rot);
        if (!best || f.score > best.score) best = { ...f, rot };
      }
      const nodes = {};
      for (const i of [...plain, ...best.orig]) nodes[i] = 1;
      let glyph = null;
      for (const [sock, gl] of Object.entries(pg.g || {})) {
        if (!sock.startsWith(`${ibId}::`)) continue;
        glyph = glyphKeys.get(String(gl).replace(/^glyph::/, '')) || null;
        if (!glyph) missing.add(gl);
      }
      const b = { id: key, rotation: best.rot, position, glyph, glyphLevel: null, nodes };
      boards.push(b);
      byId.set(ibId, b);
      return b;
    };
    // o tabuleiro inicial é o que não aparece como "filho" na lista de ligações
    const children = new Set((pg.sl || []).map((l) => l.boardId));
    const first = Object.keys(pg.np).map((k) => k.replace(/::$/, '')).find((k) => !children.has(k));
    if (first) add(first, 0, { x: 0, y: 0 });
    for (const l of pg.sl || []) {
      const parent = byId.get(String(l.parentGateId).replace(/::\d+$/, ''));
      const dir = parent && side(gate(l.parentGateId));
      if (!dir) { missing.add(l.boardId); continue; }
      add(l.boardId, ((+l.rotation || 0) % 4 + 4) % 4, { x: parent.position.x + dir[0], y: parent.position.y + dir[1] });
    }
  }
  const src = head.src || {};
  const name = humanize(String(src.build || 'Build do Infinity Builds').replace(/-[A-Za-z0-9]{8,}$/, '').replace(/^s(\d+)-/, 'S$1 '));
  const profile = {
    name: 'Infinity Builds',
    class: +classIdx,
    items: slots,
    skillBar: [],
    skillTree: { steps: [{ name: 'Infinity Builds', data: skillSeq }] },
    paragon: { steps: [{ name: 'Infinity Builds', data: { boards, order: suggestOrder(gd, boards) } }] },
  };
  const dates = docs.map((d) => d.src?.at).filter(Boolean).sort();
  return {
    raw: {
      id: `ib-${src.build || 'build'}${src.variant ? '-' + src.variant : ''}`,
      source: 'infinitybuilds',
      name,
      class: cls.name,
      date: dates.length ? new Date(dates[dates.length - 1]).toISOString() : null,
      author: null,
      data: { profiles: [profile], items, activeProfile: 0, lootFilters: [] },
    },
    tabs: Object.fromEntries(Object.entries(tabs).map(([k, t]) => [k, t.code])),
    missing: [...missing],
  };
}

module.exports = { isInfinityBuilds, parseCodes, convert };
