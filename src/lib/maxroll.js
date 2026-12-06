'use strict';
// Importa uma build do Maxroll (link do planner ou de um guia) e converte
// para um modelo pronto para exibir no overlay.
const { renderTemplate, escapeHtml } = require('./text');
const { UA } = require('./gamedata');
const { buildFilters } = require('./lootfilter');

const PROFILE_API = 'https://planners.maxroll.gg/profiles/d4/';

// ---------------------------------------------------------------- import
/** Aceita: link do planner, link de guia, ou o ID puro. Retorna { id, profileIndex? } */
async function resolveInput(input) {
  const s = String(input || '').trim();
  if (!s) throw new Error('Cole um link do Maxroll.');
  let m = /maxroll\.gg\/d4\/planner\/([a-z0-9]+)(?:#(\d+))?/i.exec(s);
  if (m) return { id: m[1], profileIndex: m[2] ? +m[2] - 1 : null };
  if (/^[a-z0-9]{6,12}$/i.test(s)) return { id: s, profileIndex: null };
  if (/maxroll\.gg\/d4\//i.test(s)) {
    // página de guia: o ID do planner vem embutido no HTML
    const url = s.split('#')[0];
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`Não consegui abrir o guia (HTTP ${res.status}).`);
    const html = await res.text();
    m = /"plannerProfile":\{"id":"([a-z0-9]+)"/i.exec(html) || /d4\/planner\/([a-z0-9]{6,12})/i.exec(html);
    if (!m) throw new Error('Não achei um planner dentro dessa página.');
    const idx = new RegExp(`d4/planner/${m[1]}#(\\d+)`).exec(html);
    return { id: m[1], profileIndex: idx ? +idx[1] - 1 : null, guideUrl: url };
  }
  throw new Error('Link não reconhecido. Use um link de planner ou de guia do maxroll.gg/d4.');
}

async function fetchProfile(id) {
  const res = await fetch(PROFILE_API + encodeURIComponent(id), { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`Planner "${id}" não encontrado (HTTP ${res.status}).`);
  const p = await res.json();
  return { ...p, data: typeof p.data === 'string' ? JSON.parse(p.data) : p.data };
}

// ---------------------------------------------------------------- gear
const SLOT_NAMES = {
  4: 'Elmo', 5: 'Peitoral', 6: 'Mão secundária', 7: 'Mão principal',
  8: 'Arma de impacto', 9: 'Arma cortante', 10: 'Arma à distância',
  11: 'Arma principal', 12: 'Arma secundária', 13: 'Luvas', 14: 'Calças', 15: 'Botas',
  16: 'Anel 1', 17: 'Anel 2', 18: 'Amuleto', 20: 'Selo Horádrico',
  21: 'Talismã 1', 22: 'Talismã 2', 23: 'Talismã 3', 24: 'Talismã 4', 25: 'Talismã 5', 26: 'Talismã 6',
};
const SLOT_ORDER = [4, 5, 13, 14, 15, 18, 16, 17, 7, 11, 6, 12, 8, 9, 10, 20, 21, 22, 23, 24, 25, 26];

function valueVars(values = []) {
  const v = {};
  values.forEach((x, i) => {
    v[`Affix_Value_${i + 1}`] = x;
    v[`value${i + 1}`] = x;
  });
  if (values.length) v.value = values[0];
  return v;
}

/** Texto de um afixo (explícito, temperado, aspecto, poder único). */
function affixHtml(gd, nid, values, ctx) {
  const a = gd.affixById.get(nid);
  if (!a) return `<span class="t-dim">Afixo desconhecido (${escapeHtml(nid)})</span>`;

  // "+1 na contagem do conjunto X" (talismãs da temporada): montado aqui para sair traduzido
  const setAttr = (a.attributes || []).find((x) => gd.attr(x.id)?.name === 'Set_Item_Count');
  if (setAttr) {
    const n = values?.[0] ?? setAttr.value ?? 1;
    const set = gd.setName(setAttr.param) || '?';
    const pt = /^pt/i.test(gd.locale);
    return `<span class="t-num">+${escapeHtml(n)}</span> ${pt ? 'na contagem do conjunto' : 'Set count to'} <span class="t-set">${escapeHtml(set)}</span>.`;
  }

  const loc = gd.str('affixes', a.key);
  if (loc?.desc) {
    // o texto pode usar o nome do atributo como variável (ex.: Hitpoints_Max_Percent_Bonus*100)
    const vars = valueVars(values);
    (a.attributes || []).forEach((attr, i) => {
      const def = gd.attr(attr.id);
      if (!def || values?.[i] == null) return;
      vars[def.name] = values[i];
      if (attr.param != null) vars[`${def.name}(${attr.param})`] = values[i];
    });
    return renderTemplate(loc.desc, vars, ctx);
  }

  // afixos "simples": um texto por atributo
  const lines = (a.attributes || []).map((attr, i) => {
    const def = gd.attr(attr.id);
    if (!def) return null;
    let tpl = null;
    if (attr.param != null && attr.param !== 0) {
      const paramKey = gd.skillById.get(attr.param);
      if (paramKey) tpl = gd.attrDesc(`${def.name}#${paramKey}`);
      if (!tpl) {
        const tagKey = Object.keys(gd.s.attributeDescriptions).find(
          (k) => k.startsWith(def.name + '#') && gd.d.skillTags?.[k.split('#')[1]]?.id === attr.param,
        );
        if (tagKey) tpl = gd.attrDesc(tagKey);
      }
    }
    tpl = tpl || gd.attrDesc(def.name);
    if (!tpl) return escapeHtml(def.name.replace(/_/g, ' '));
    const v = values?.[i] ?? values?.[0];
    // com parâmetro: {value1} = nome (habilidade/categoria/elemento), {value2} = número
    if (attr.param != null && /\{value2\}/.test(tpl)) {
      return renderTemplate(tpl, { value: v, value1: gd.paramName(attr.param), value2: v }, ctx);
    }
    return renderTemplate(tpl, { ...valueVars(values), value: v, value1: v }, ctx);
  });
  return lines.filter(Boolean).join('<br>');
}

/** Afixo da build: id do jogo (Maxroll) ou só texto (Mobalytics, quando não casou com o jogo). */
function fxHtml(gd, a, ctx) {
  if (!a) return '';
  if (a.text) return `<span class="t-imported">${escapeHtml(a.text)}</span>`;
  const html = affixHtml(gd, a.nid, a.values, ctx);
  // build sem valores (Mobalytics só diz quais afixos usar): tira o "#" do lugar do número
  if (!ctx?.noValues || a.values?.length) return html;
  return withoutNumber(html);
}

/** "+# de vida máxima" → "Vida máxima" (builds que só dizem quais afixos usar). */
function withoutNumber(html) {
  // tira os <span> de número (podem vir aninhados), deixando só o "#"
  let out = html, prev;
  do { prev = out; out = out.replace(/<span class="t-num">([^<]*)<\/span>/g, '$1'); } while (out !== prev);
  // cada linha: sem o número, sem o "de" que sobra no começo, com inicial maiúscula
  return out.split(/<br\s*\/?>/).map((line) => line
    .replace(/[+x×]?#%?\s*/g, '')
    .replace(/^(\s*(?:<[^>]+>)*)\s*(de|da|do|das|dos|para|of|to)\s+/i, '$1')
    .trim()
    .replace(/^((?:<[^>]+>)*)(\p{L})/u, (_, tags, c) => tags + c.toUpperCase()))
    .join('<br>');
}

// magicType do jogo: 2 = único, 3 = item de conjunto, 4 = único mítico
function itemRarity(gd, it) {
  const mt = gd.item(it.id)?.magicType;
  if (it.mythic || mt === 4) return 'mythic';
  if (mt === 3) return 'set';
  if (mt === 2 || /_Unique_/i.test(it.id)) return 'unique';
  if (it.aspects?.length) return 'legendary';
  return 'rare';
}

/** Se o afixo for "+N na contagem do conjunto X", devolve { setKey, n }. */
function setCountAffix(gd, nid, values) {
  const a = gd.affixById.get(nid);
  const attr = (a?.attributes || []).find((x) => gd.attr(x.id)?.name === 'Set_Item_Count');
  if (!attr) return null;
  const setKey = gd.setById.get(attr.param);
  return setKey ? { setKey, n: values?.[0] ?? attr.value ?? 1 } : null;
}

/** Bônus de 2/3/5 peças de um conjunto de talismãs. */
function setInfo(gd, setKey) {
  const def = gd.d.itemSets?.[setKey] || gd.ptr?.itemSets?.[setKey];
  if (!def) return null;
  return {
    key: setKey,
    name: gd.str('itemSets', setKey)?.name || setKey,
    bonuses: (def.bonuses || []).map((b) => {
      const loc = gd.str('affixes', b.affix);
      return { required: b.required, html: loc?.desc ? renderTemplate(loc.desc, {}, {}) : escapeHtml(b.affix) };
    }),
  };
}

function buildGear(gd, data, profile) {
  const out = [];
  const slots = Object.keys(profile.items || {}).map(Number)
    .sort((a, b) => (SLOT_ORDER.indexOf(a) + 1 || 99) - (SLOT_ORDER.indexOf(b) + 1 || 99));

  // quantas "peças" de cada conjunto a build tem: talismãs do conjunto + afixos "+1 na contagem"
  // (bônus horádrico ou afixo do próprio item, ex.: Tocha Infernígnea). O selo pode reduzir
  // o número de peças exigido (Set_Item_Discount, ex.: Selo da Mente de Diamante).
  const setPieces = {};
  let setDiscount = 0;
  for (const slot of slots) {
    const it = data.items[profile.items[slot]];
    if (!it) continue;
    const key = gd.item(it.id)?.set;
    if (key) setPieces[key] = (setPieces[key] || 0) + 1;
    for (const af of [...(it.explicits || []), ...(it.horadric ? [it.horadric] : [])]) {
      const extra = setCountAffix(gd, af.nid, af.values);
      if (extra) setPieces[extra.setKey] = (setPieces[extra.setKey] || 0) + extra.n;
      const disc = (gd.affixById.get(af.nid)?.attributes || []).find((x) => gd.attr(x.id)?.name === 'Set_Item_Discount');
      if (disc) setDiscount += Number(af.values?.[0] ?? disc.value ?? 1) || 0;
    }
  }

  for (const slot of slots) {
    const it = data.items[profile.items[slot]];
    if (!it) continue;
    const ctx = { mythic: !!it.mythic, noValues: !!it.noValues };
    const base = gd.item(it.id);
    const rarity = itemRarity(gd, it);
    const typeName = base?.type ? (gd.str('itemTypes', base.type)?.name || base.type) : '';
    // lendários/raros têm nome aleatório no jogo: mostramos o tipo do item
    const name = (rarity === 'legendary' || rarity === 'rare' ? typeName || (it.id && gd.itemName(it.id)) : it.id && gd.itemName(it.id))
      || it.text || SLOT_NAMES[slot] || '';
    const set = base?.set ? setInfo(gd, base.set) : null;
    if (set) {
      set.pieces = setPieces[base.set] || 0;
      set.discount = setDiscount;
      for (const b of set.bonuses) b.active = set.pieces >= b.required - setDiscount;
    }

    // poder único: é um afixo com descrição dentro dos explícitos
    const explicits = [];
    let uniquePower = null;
    for (const ex of it.explicits || []) {
      const a = gd.affixById.get(ex.nid);
      const loc = a && gd.str('affixes', a.key);
      const html = fxHtml(gd, ex, ctx);
      if (!ex.text && loc?.desc && rarity !== 'rare' && rarity !== 'legendary' && !uniquePower) {
        uniquePower = html;
        continue;
      }
      explicits.push({
        html,
        greater: !!ex.greater,
        masterwork: ex.upgrade || 0,
        priority: ex.uniquePriority ?? null,
      });
    }

    out.push({
      slot,
      slotName: SLOT_NAMES[slot] || `Slot ${slot}`,
      id: it.id,
      name,
      typeName,
      rarity,
      power: it.power || null,
      masterworkLevel: it.upgrade || 0,
      uniquePower,
      aspects: (it.aspects || []).map((asp) => {
        const a = gd.affixById.get(asp.nid);
        const loc = a && gd.str('affixes', a.key);
        return {
          name: asp.text || loc?.suffix || loc?.prefix || a?.key || 'Aspecto',
          html: asp.text ? '' : fxHtml(gd, asp, ctx),
        };
      }),
      explicits,
      tempered: (it.tempered || []).map((t) => ({
        html: fxHtml(gd, t, ctx),
        greater: !!t.greater,
      })),
      sockets: (it.sockets || []).map((s) => (s && s.text) || gd.itemName(s)),
      // bônus da temporada (talismãs/selo): poder do conjunto aplicado no item
      setBonus: it.horadric ? fxHtml(gd, it.horadric, ctx) : null,
      // talismã de conjunto: nome do conjunto, peças na build e bônus de 2/3/5
      set,
    });
  }
  return out;
}

// ---------------------------------------------------------------- skills
function buildSkills(gd, profile) {
  const className = gd.d.classes[profile.class]?.name;
  const tree = Object.entries(gd.d.skillTrees).find(([k]) => k === className || k.startsWith(className + '_'))?.[1];
  const nodeById = new Map((tree?.nodes || []).map((n) => [n.id, n]));

  const rewardLabel = (rewardId) => {
    const r = gd.d.skillTreeRewards[rewardId];
    if (!r) return { label: rewardId, kind: 'other' };
    const skillName = gd.skillName(r.power);
    if (r.type === 1) {
      const i = (gd.d.skills[r.power]?.mods || []).findIndex((m) => m.id === r.mod);
      const modName = i >= 0 ? gd.str('skills', r.power)?.mods?.[i]?.name : null;
      return { label: modName ? `${skillName}: ${modName}` : `${skillName} (modificador)`, kind: 'mod', skill: r.power };
    }
    return { label: skillName, kind: r.type === 0 ? 'skill' : 'passive', skill: r.power };
  };

  const variants = (profile.skillTree?.steps || []).map((step) => {
    const seq = [];
    for (const id of step.data || []) {
      const n = nodeById.get(id);
      const info = n ? rewardLabel(n.rewardId) : { label: `Nó ${id}`, kind: 'other' };
      const last = seq[seq.length - 1];
      if (last && last.nodeId === id) last.count++;
      else seq.push({ nodeId: id, ...info, count: 1, firstPoint: 0 });
    }
    let p = 1;
    for (const s of seq) { s.firstPoint = p; p += s.count; }
    return { name: step.name, totalPoints: p - 1, sequence: seq };
  });

  return {
    bar: (profile.skillBar || []).map((k) => ({ key: k, name: gd.skillName(k) })),
    variants,
  };
}

// ---------------------------------------------------------------- paragon
const BOARD_W = 21;

function nodeKind(gd, name) {
  if (!name) return null;
  if (/Gate/i.test(name)) return 'gate';
  if (/Socket/i.test(name)) return 'socket';
  if (/Legendary/i.test(name)) return 'legendary';
  const r = gd.d.paragonNodes[name]?.rarity;
  if (r === 3 || /_Rare_/i.test(name)) return 'rare';
  if (r === 2 || /_Magic_/i.test(name)) return 'magic';
  if (/Start|Origin/i.test(name)) return 'start';
  return 'normal';
}

function nodeDescription(gd, name) {
  const def = gd.d.paragonNodes[name];
  const loc = gd.str('paragonNodes', name);
  const parts = [];
  if (loc?.desc) parts.push(renderTemplate(loc.desc, {}, {}));
  else if (def?.attributes?.length) {
    for (const attr of def.attributes) {
      const a = gd.attr(attr.id);
      const tpl = a && gd.attrDesc(a.name);
      const f = gd.d.attributeFormulas?.[attr.formula]?.[0]?.formula;
      const v = f != null && /^-?[\d.]+$/.test(f) ? parseFloat(f) : null;
      if (tpl) parts.push(renderTemplate(tpl, v != null ? { value: v, value1: v } : {}, {}));
    }
  }
  return parts.join('<br>');
}

function nodeTitle(gd, name, kind) {
  const loc = gd.str('paragonNodes', name);
  if (loc?.name) return loc.name;
  const nice = { gate: 'Portão', socket: 'Encaixe de Glifo', start: 'Início' };
  if (nice[kind]) return nice[kind];
  // nós normais/mágicos não têm nome: usamos o atributo principal
  const def = gd.d.paragonNodes[name];
  const a = def?.attributes?.[0] && gd.attr(def.attributes[0].id);
  const tpl = a && gd.attrDesc(a.name);
  if (tpl) return tpl.replace(/\[[^\]]*\]/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').replace(/^[+\s]+/, '').trim();
  return name;
}

/** Rotação em passos de 90° no sentido horário. */
function rotate(x, y, r) {
  const W = BOARD_W - 1;
  switch (((r % 4) + 4) % 4) {
    case 1: return [W - y, x];
    case 2: return [W - x, W - y];
    case 3: return [y, W - x];
    default: return [x, y];
  }
}

function buildParagonStep(gd, step) {
  const data = step.data || {};
  const boards = [];
  const cellsByKey = new Map(); // "gx,gy" → cell (global)

  for (const b of data.boards || []) {
    const def = gd.d.paragonBoards[b.id];
    if (!def) continue;
    const cells = [];
    def.nodes.forEach((name, index) => {
      if (!name) return;
      const lx = index % def.width, ly = Math.floor(index / def.width);
      const [rx, ry] = rotate(lx, ly, b.rotation || 0);
      const kind = nodeKind(gd, name);
      const cell = {
        index, name, kind, x: rx, y: ry,
        allocated: !!b.nodes?.[index],
        gx: (b.position?.x || 0) * BOARD_W + rx,
        gy: (b.position?.y || 0) * BOARD_W + ry,
        board: b.id,
      };
      cells.push(cell);
      if (cell.allocated) cellsByKey.set(`${cell.gx},${cell.gy}`, cell);
    });
    boards.push({
      id: b.id,
      name: gd.boardName(b.id),
      rotation: b.rotation || 0,
      position: b.position || { x: 0, y: 0 },
      glyph: b.glyph ? { id: b.glyph, name: gd.glyphName(b.glyph), level: b.glyphLevel || null } : null,
      cells,
      points: cells.filter((c) => c.allocated).length,
    });
  }

  // ---- rota: segue os "waypoints" do Maxroll e conta os pontos entre eles (BFS)
  const route = [];
  const taken = new Set();
  const startBoard = boards[0];
  if (startBoard) {
    // nó inicial = nó alocado do tabuleiro inicial mais próximo da borda de baixo/centro
    const start = startBoard.cells.filter((c) => c.allocated)
      .sort((a, b) => (Math.abs(a.x - 10) + (20 - a.y)) - (Math.abs(b.x - 10) + (20 - b.y)))[0];
    if (start) { taken.add(`${start.gx},${start.gy}`); start.order = 0; }
  }
  const neighbors = (k) => {
    const [x, y] = k.split(',').map(Number);
    return [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].map(([a, b]) => `${a},${b}`).filter((n) => cellsByKey.has(n));
  };
  const bfsPath = (targetKey) => {
    if (taken.has(targetKey)) return [];
    const prev = new Map();
    const q = [...taken];
    for (const k of q) prev.set(k, null);
    for (let i = 0; i < q.length; i++) {
      const k = q[i];
      if (k === targetKey) break;
      for (const n of neighbors(k)) if (!prev.has(n)) { prev.set(n, k); q.push(n); }
    }
    if (!prev.has(targetKey)) return null;
    const path = [];
    for (let k = targetKey; k && !taken.has(k); k = prev.get(k)) path.unshift(k);
    return path;
  };

  // pontos do caminho por tabuleiro (o caminho pode passar por outros tabuleiros antes do objetivo)
  const perBoard = (keys) => {
    const out = {};
    for (const k of keys) { const b = cellsByKey.get(k)?.board; if (b) out[b] = (out[b] || 0) + 1; }
    return Object.entries(out).map(([id, n]) => ({ id, name: gd.boardName(id), points: n }));
  };

  let spent = taken.size;
  let wpNum = 0;
  for (const w of data.order || []) {
    const board = boards.find((b) => b.id === w.board);
    const cell = board?.cells.find((c) => c.index === w.index);
    if (!cell) continue;
    const key = `${cell.gx},${cell.gy}`;
    let path = cellsByKey.has(key) ? bfsPath(key) : null;
    if (path == null) path = [];
    wpNum++;
    for (const k of path) { taken.add(k); cellsByKey.get(k).step = wpNum; }
    cell.waypoint = wpNum;
    spent += path.length;
    route.push({
      n: wpNum,
      board: board.id,
      boardName: board.name,
      index: cell.index,
      kind: cell.kind,
      title: nodeTitle(gd, cell.name, cell.kind),
      desc: nodeDescription(gd, cell.name),
      glyph: cell.kind === 'socket' ? board.glyph : null,
      points: path.length,
      totalAfter: spent,
      boards: perBoard(path),
    });
  }
  // pontos alocados que não estão no caminho dos waypoints (preenchimento final)
  const leftovers = [...cellsByKey.keys()].filter((k) => !taken.has(k));
  if (leftovers.length) {
    // ordena por proximidade para gerar um caminho contínuo
    let remaining = new Set(leftovers);
    let guard = 0;
    while (remaining.size && guard++ < 2000) {
      let progressed = false;
      for (const k of [...remaining]) {
        if (neighbors(k).some((n) => taken.has(n))) {
          taken.add(k); remaining.delete(k); cellsByKey.get(k).step = wpNum + 1; progressed = true;
        }
      }
      if (!progressed) break;
    }
    route.push({
      n: wpNum + 1, fill: true, title: 'Completar o restante dos nós marcados',
      points: leftovers.length, totalAfter: spent + leftovers.length,
      boards: perBoard(leftovers),
      boardName: [...new Set(leftovers.map((k) => cellsByKey.get(k).board))].map((id) => gd.boardName(id)).join(', '),
    });
  }

  // descrições para tooltips dos nós especiais
  for (const b of boards) {
    for (const c of b.cells) {
      if (['rare', 'legendary', 'socket', 'gate', 'magic'].includes(c.kind) || c.waypoint) {
        c.title = nodeTitle(gd, c.name, c.kind);
        c.desc = nodeDescription(gd, c.name);
      }
    }
  }

  const total = boards.reduce((a, b) => a + b.points, 0);
  return { name: step.name, boards, route, totalPoints: total };
}

function buildParagon(gd, profile) {
  return (profile.paragon?.steps || []).map((s) => buildParagonStep(gd, s));
}

// ---------------------------------------------------------------- tudo
function buildModel(gd, raw, meta = {}) {
  const data = raw.data;
  const profiles = (data.profiles || []).map((p, i) => ({
    index: i,
    name: p.name,
    level: p.level,
    className: gd.className(p.class),
    gear: buildGear(gd, data, p),
    skills: buildSkills(gd, p),
    paragon: buildParagon(gd, p),
  }));
  return {
    id: raw.id,
    name: raw.name,
    className: raw.class,
    updated: raw.date,
    locale: gd.locale,
    source: meta.guideUrl || `https://maxroll.gg/d4/planner/${raw.id}`,
    sourceName: { mobalytics: 'Mobalytics', d2core: 'DiabloCore', infinitybuilds: 'Infinity Builds' }[raw.source] || 'Maxroll',
    author: raw.author || null,
    activeProfile: meta.profileIndex ?? data.activeProfile ?? 0,
    profiles,
    lootFilters: raw.source === 'mobalytics' ? [] : buildFilters(data),
  };
}

async function importBuild(gd, input) {
  const ref = await resolveInput(input);
  const raw = await fetchProfile(ref.id);
  return { raw, ref, model: buildModel(gd, raw, ref) };
}

module.exports = { resolveInput, fetchProfile, buildModel, importBuild, rotate, affixHtml, nodeKind, BOARD_W };
