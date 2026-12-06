'use strict';
// Importa uma build do DiabloCore (d2core.com/d4/planner?bd=...) e converte para o
// formato do planner do Maxroll, para usar as mesmas telas.
//
// O d2core usa as mesmas chaves dos dados do jogo que o Maxroll (afixos, itens,
// tabuleiros, nós), e traz os valores dos afixos. A build em si vem de uma função
// na nuvem da Tencent, que o próprio site chama; quem busca é o processo principal
// (main.js), abrindo a página numa janela escondida. Aqui só convertemos.
const { rotate, BOARD_W } = require('./maxroll');
const { Names, slugify, humanize } = require('./mobalytics');

const LINK = /d2core\.com\/d4\/planner\?[^#]*\bbd=([A-Za-z0-9]+)/i;
const isD2core = (s) => LINK.test(String(s || ''));
function parseLink(s) {
  const str = String(s || '');
  const m = LINK.exec(str);
  if (!m) return null;
  const v = /[?&]var=(\d+)/.exec(str);
  return { bd: m[1], variant: v ? +v[1] : null };
}

// d2core numera os slots de 0 a 13; o tipo do item decide o slot do Maxroll
const ARMOR = { Helm: 4, ChestArmor: 5, Gloves: 13, Legs: 14, Boots: 15, Amulet: 18 };
const RANGED = /Bow|Crossbow/i;
const OFFHAND = /Shield|Focus|OffHand|Totem/i;
const BLUNT_2H = /^(Mace2H|Staff|Quarterstaff|Flail2H)$/i;
const SLASH_2H = /^(Sword2H|Axe2H|Polearm|Scythe2H|Glaive)$/i;

function convert(gd, en, plan, ref = {}) {
  const names = new Names(gd, en);
  const missing = new Set();
  const affixId = new Map();
  for (const src of [gd.ptr?.oldAffixes, gd.ptr?.affixes, gd.d.oldAffixes, gd.d.affixes]) {
    for (const [k, a] of Object.entries(src || {})) if (a?.id != null) affixId.set(k, a.id);
  }
  const affix = (key, value) => {
    const k = String(key || '').replace(/^Affix_/, '');
    const id = affixId.get(k);
    if (id == null) { missing.add(k); return { text: humanize(slugify(k)) }; }
    return value == null ? { nid: id } : { nid: id, values: Array.isArray(value) ? value : [value] };
  };

  const classIdx = Object.keys(gd.d.classes).find((i) => gd.d.classes[i].name === plan.char);
  if (classIdx == null) throw new Error(`Classe não reconhecida no d2core: "${plan.char}".`);
  const cls = gd.d.classes[classIdx];

  // ---- itens
  const items = [];
  // gemas vêm como "Item_Gem_Emerald_08" (no jogo: "Gem_Emerald_08"); runas já vêm com a chave do jogo
  const sockets = (list) => (list || []).filter(Boolean).map((s) => {
    const k = String(s.key || '');
    if (gd.item(k)) return k;
    if (gd.item(k.replace(/^Item_/, ''))) return k.replace(/^Item_/, '');
    return { text: humanize(slugify(k.replace(/^Item_|^Rune_/, ''))) };
  });
  const fromGear = (g) => {
    const it = { explicits: [], aspects: [], tempered: [], sockets: sockets(g.sockets) };
    if (g.type === 'legendary' || /^Affix_/.test(g.key)) it.aspects.push(affix(g.key));
    else if (gd.item(g.key)) it.id = g.key;
    else { it.text = humanize(slugify(g.key)); missing.add(g.key); }
    if (g.mythic) it.mythic = true;
    // poder único (vem nos explícitos do próprio item)
    if (it.id) {
      for (const ak of gd.item(it.id)?.explicits || []) {
        if (gd.str('affixes', ak)?.desc && affixId.has(ak)) { it.explicits.push({ nid: affixId.get(ak) }); break; }
      }
    }
    for (const m of g.mods || []) {
      const a = { ...affix(m.name, m.value), greater: !!m.greater };
      if (/^Tempered_/i.test(m.name)) it.tempered.push(a);
      else it.explicits.push(a);
    }
    return it;
  };

  const buildItems = (v) => {
    const out = {};
    const put = (slot, it) => { items.push(it); out[slot] = items.length - 1; };
    const weapons = [];
    let ring = 0;
    for (const [idx, g] of Object.entries(v.gear || {}).sort((a, b) => +a[0] - +b[0])) {
      if (!g?.key) continue;
      const t = g.itemType || '';
      if (ARMOR[t] != null) put(ARMOR[t], fromGear(g));
      else if (/Ring/i.test(t)) put(ring++ ? 17 : 16, fromGear(g));
      else weapons.push(g);
    }
    // armas: à distância → 10, mão secundária → 6, 2 mãos do bárbaro → 8/9, o resto → 7 ou 11/12
    const melee = [];
    for (const g of weapons) {
      const t = g.itemType || '';
      if (RANGED.test(t)) put(10, fromGear(g));
      else if (OFFHAND.test(t)) put(6, fromGear(g));
      else if (cls.name === 'Barbarian' && BLUNT_2H.test(t) && out[8] == null) put(8, fromGear(g));
      else if (cls.name === 'Barbarian' && SLASH_2H.test(t) && out[9] == null) put(9, fromGear(g));
      else melee.push(g);
    }
    if (melee.length === 1) put(7, fromGear(melee[0]));
    else melee.forEach((g, i) => put(i === 0 ? 11 : i === 1 ? 12 : 7, fromGear(g)));

    // selo e talismãs
    let charm = 21;
    for (const c of v.charms || []) {
      if (!c?.key) continue;
      const it = fromGear({ ...c, type: 'charm' });
      if (c.horadric?.key) it.horadric = affix(c.horadric.key, c.horadric.rolls);
      if (/Seal/i.test(c.type || c.key)) put(20, it);
      else if (charm <= 26) put(charm++, it);
    }
    return out;
  };

  // ---- habilidades
  const tree = Object.entries(gd.d.skillTrees).find(([k]) => k === cls.name || k.startsWith(cls.name + '_'))?.[1];
  const powerId = (key) => (gd.d.skills[key] || gd.ptr?.skills?.[key])?.id;
  const buildSkillTree = (v) => {
    const ranks = v.skill || {};
    const seq = [];
    for (const n of tree?.nodes || []) {
      const r = gd.d.skillTreeRewards[n.rewardId];
      const pid = r && powerId(r.power);
      if (pid == null) continue;
      if (r.type === 1) { if (+ranks[`${pid}_${r.mod}`] === 1) seq.push(n.id); }
      else for (let i = 0; i < Math.min(+ranks[pid] || 0, 20); i++) seq.push(n.id);
    }
    return seq;
  };
  const skillBar = (v) => (v.equipSkills || []).map((s) => {
    const want = String(s?.key || '').replace(/^[a-z]+_/, '').replace(/_/g, '-');
    const keys = names.index('skills').get(want) || [];
    const k = keys.find((x) => cls.skills?.includes(x)) || keys[0];
    if (!k && s?.key) missing.add(s.key);
    return k;
  }).filter(Boolean);

  // ---- paragon
  const glyphKey = (g) => {
    const n = /(\d+)$/.exec(g || '')?.[1];
    if (!n) return null;
    const keys = Object.keys(gd.d.paragonGlyphs).filter((k) => k.startsWith(`Rare_${n.padStart(3, '0')}_`));
    return keys.find((k) => gd.d.paragonGlyphs[k]?.classFilter?.[classIdx]) || keys[0] || null;
  };
  const buildParagon = (v) => {
    const W = BOARD_W;
    const boards = [];
    const entries = Object.entries(v.paragon || {}).filter(([, b]) => b && !b.deleted)
      .sort((a, b) => (a[1].index ?? 0) - (b[1].index ?? 0));
    for (const [id, b] of entries) {
      if (!gd.d.paragonBoards[id]) { missing.add(id); continue; }
      const nodes = {};
      for (const s of b.data || []) {
        const m = /^(\d+)_(\d+)_/.exec(s);
        if (m) nodes[+m[1] * W + +m[2]] = 1; // "linha_coluna_Nó"
      }
      const socket = Object.keys(b.glyph || {})[0];
      boards.push({
        id,
        rotation: ((b.rotate || 0) % 4 + 4) % 4,
        position: { x: b.x || 0, y: b.y || 0 },
        glyph: socket ? glyphKey(b.glyph[socket]) : null,
        glyphLevel: socket ? b.glyphRank?.[socket] || null : null,
        nodes,
      });
    }
    return { steps: [{ name: 'DiabloCore', data: { boards, order: suggestOrder(gd, boards) } }] };
  };

  const variants = plan.variants || [];
  if (!variants.length) throw new Error('Essa build do d2core está vazia.');
  const profiles = variants.map((v, i) => ({
    name: v.name || `Variante ${i + 1}`,
    class: +classIdx,
    items: buildItems(v),
    skillBar: skillBar(v),
    skillTree: { steps: [{ name: v.name || 'DiabloCore', data: buildSkillTree(v) }] },
    paragon: buildParagon(v),
  }));
  const active = ref.variant && profiles[ref.variant - 1] ? ref.variant - 1 : profiles.length - 1;
  const filters = (variants[active]?.filters || []).filter((f) => f?.config).map((f) => ({ name: f.title || 'Filtro', code: f.config }));

  return {
    raw: {
      id: `d2-${plan._id || ref.bd}`,
      source: 'd2core',
      name: plan.title || ref.bd,
      class: cls.name,
      date: plan._updateTime ? new Date(plan._updateTime).toISOString() : null,
      author: plan.owner_nick || null,
      data: { profiles, items, activeProfile: active, lootFilters: filters },
    },
    missing: [...missing],
  };
}

/**
 * O d2core não guarda a ordem dos pontos do paragon. Sugerimos uma: tabuleiro por
 * tabuleiro (na ordem em que foram colocados), os nós especiais (raros, lendário,
 * encaixe de glifo) do mais perto para o mais longe do caminho já feito.
 */
function suggestOrder(gd, boards) {
  const W = BOARD_W;
  const cells = new Map(); // "gx,gy" → { board, index, name }
  for (const b of boards) {
    const def = gd.d.paragonBoards[b.id];
    for (const idx of Object.keys(b.nodes).map(Number)) {
      const [rx, ry] = rotate(idx % W, Math.floor(idx / W), b.rotation);
      cells.set(`${b.position.x * W + rx},${b.position.y * W + ry}`, { board: b.id, index: idx, name: def?.nodes?.[idx] || '' });
    }
  }
  const start = [...cells.entries()].find(([, c]) => /Start|Origin/i.test(c.name))?.[0] || cells.keys().next().value;
  if (!start) return [];
  // distância (em pontos) a partir do início, andando só pelos nós marcados
  const dist = new Map([[start, 0]]);
  const q = [start];
  for (let i = 0; i < q.length; i++) {
    const [x, y] = q[i].split(',').map(Number);
    for (const n of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].map((a) => a.join(','))) {
      if (cells.has(n) && !dist.has(n)) { dist.set(n, dist.get(q[i]) + 1); q.push(n); }
    }
  }
  const boardOrder = new Map(boards.map((b, i) => [b.id, i]));
  return [...cells.entries()]
    .filter(([, c]) => /Rare|Legendary|Socket/i.test(c.name))
    .sort((a, b) => (boardOrder.get(a[1].board) - boardOrder.get(b[1].board)) || ((dist.get(a[0]) ?? 1e9) - (dist.get(b[0]) ?? 1e9)))
    .map(([, c]) => ({ board: c.board, index: c.index }));
}

module.exports = { isD2core, parseLink, convert, suggestOrder };
