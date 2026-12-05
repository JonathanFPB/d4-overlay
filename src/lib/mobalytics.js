'use strict';
// Importa uma build do Mobalytics (mobalytics.gg/diablo-4/builds/...) e converte
// para o mesmo formato do planner do Maxroll, para usar as mesmas telas.
//
// O Mobalytics identifica tudo por "slugs" do nome em inglês (ex.: cowl-of-the-nameless,
// rogue-exploit-weakness, ranks-to-imbuements-skills). Casamos esses nomes com os dados
// do jogo do Maxroll pelos textos em inglês; o que não casar vira texto (em inglês).
const { UA } = require('./gamedata');
const { affixHtml, rotate, BOARD_W } = require('./maxroll');

const API = 'https://mobalytics.gg/api/diablo4/v4/graphql/query';

const QUERY = `query D4OverlayBuild($input: Diablo4UserGeneratedDocumentInputBySlug!) {
  game: diablo4 { documents { userGeneratedDocumentBySlug(input: $input) { error data {
    ... on NgfUserGeneratedDocument {
      id slugifiedName updatedAt author { name }
      content: contentV2 { ... on NgfDocumentCmWidgetContentVariantsV1 { data { childrenVariants { id title } } } }
    }
    ... on Diablo4UserGeneratedDocument { data { name buildVariants { values {
      id
      skillTree { skills { actionType skill { slug } } }
      assignedSkills { skills { position skill { slug classSlug } } }
      paragon {
        nodes { slug }
        boards { x y rotation board { slug } glyph { slug } glyphLevel }
        priorityList { slug type }
      }
      genericBuilder { slots { gameSlotSlug gameEntity {
        slug type
        modifiers {
          gearStats { id isGreater isMasterwork }
          implicitStats { id }
          socketStats { slug }
          temperingStats { id isGreater isMasterwork }
          sealStats { id } charmStats { id } horadricStats { id }
          isMythic
        }
      } } }
    } } } }
  } } } }
}`;

// ---------------------------------------------------------------- link
const LINK = /mobalytics\.gg\/(?:[a-z-]+\/)?diablo-4\/(?:profile\/[^/]+\/)?builds\/([a-z0-9-]+)/i;
const isMobalytics = (s) => LINK.test(String(s || ''));

async function fetchDocument(slug) {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ query: QUERY, variables: { input: { slug, type: 'builds' } } }),
  });
  const json = await res.json().catch(() => null);
  const r = json?.data?.game?.documents?.userGeneratedDocumentBySlug;
  if (!res.ok || !r) throw new Error(`Não consegui ler a build no Mobalytics (HTTP ${res.status}).`);
  if (r.error === 'NOT_FOUND' || !r.data) throw new Error('Build não encontrada no Mobalytics.');
  if (r.error) throw new Error(`Mobalytics recusou a build (${r.error}).`);
  return r.data;
}

// ---------------------------------------------------------------- nomes
const slugify = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const humanize = (slug) => String(slug || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Índices por nome em inglês (data.enus.json + textos embutidos do PTR). */
class Names {
  constructor(gd, en) {
    this.gd = gd;
    this.en = en;
    this.cache = new Map();
  }
  name(section, key, field = 'name') {
    return this.en?.[section]?.[key]?.[field] ?? this.gd.ptr?.[section]?.[key]?.[field] ?? null;
  }
  /** slugs do nome atual (live) e do nome da próxima temporada (PTR), que o Mobalytics às vezes já usa. */
  slugs(section, key) {
    return [this.en?.[section]?.[key]?.name, this.gd.ptr?.[section]?.[key]?.name].filter(Boolean).map(slugify);
  }
  /** slug do nome → [chaves] para uma seção (itens, habilidades, glifos...). */
  index(section) {
    if (this.cache.has(section)) return this.cache.get(section);
    const map = new Map();
    const keys = new Set([...Object.keys(this.gd.d[section] || {}), ...Object.keys(this.gd.ptr?.[section] || {})]);
    for (const k of keys) {
      for (const s of new Set(this.slugs(section, k))) {
        if (!map.has(s)) map.set(s, []);
        map.get(s).push(k);
      }
    }
    this.cache.set(section, map);
    return map;
  }
}

// ---------------------------------------------------------------- afixos
// Texto em inglês do afixo → conjunto de palavras normalizado, para comparar com o id do Mobalytics.
const STOP = new Set(['to', 'the', 'of', 'a', 'an', 'and', 'for', 'your', 'with', 'ranks', 'rank', 'total', 'all', 'on', 'while', 'you', 'are']);
const tokenKey = (text) => {
  const t = String(text || '').toLowerCase()
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\?\[x\\?\]/g, ' multiplier ')
    .replace(/\{[^}]*\}/g, '')      // {c_set}, {/c}, {icon:...}
    .replace(/\[[^\]]*\]/g, '#')   // [Valor*100|%|]
    .replace(/(^|[\s:])x\s*#/g, ' multiplier ')
    .replace(/[’']/g, '')
    .replace(/[#%+\d.]+/g, ' ')
    .split(/[^a-z]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => (w === 'multipler' ? 'multiplier' : w).replace(/ies$/, 'y').replace(/s$/, ''));
  return [...new Set(t)].sort().join(' ');
};

// chaves que não queremos usar quando houver uma versão "normal" do mesmo afixo
const AVOID = /UNIQUE|Transfiguration|RuneWord|Runeword|Lesser|Greater|Double|Triple|Quadruple|INHERENT|^zz|^unique_|^legendary_|Mount|^mnt|performance|^QA|TEST|Always1|_Weapon$|Jewelry/i;

function buildAffixIndex(gd, names) {
  const idx = new Map(); // tokenKey → [{ key, id }]
  const seen = new Set();
  for (const src of [gd.d.affixes, gd.ptr?.affixes]) {
    for (const [key, a] of Object.entries(src || {})) {
      if (seen.has(key) || a?.id == null) continue;
      seen.add(key);
      if (/^(legendary_|unique_|zz|performance)/i.test(key)) continue;
      // texto em inglês: com os textos do enus quando houver, senão PTR
      let text;
      const loc = names.en?.affixes?.[key] || gd.ptr?.affixes?.[key];
      if (loc?.desc) text = loc.desc;
      else {
        const enGd = names.enGd;
        try { text = affixHtml(enGd, a.id, [], {}); } catch { text = ''; }
      }
      const k = tokenKey(text);
      if (!k) continue;
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push({ key, id: a.id });
    }
  }
  return idx;
}

/** Escolhe a melhor chave entre os candidatos conforme o contexto (talismã, têmpera...). */
function pickAffix(cands, kind) {
  const score = ({ key }) => {
    let s = key.length / 100;
    if (AVOID.test(key)) s += 5;
    const tal = /^Talisman_/i.test(key);
    if (kind === 'charm' || kind === 'seal') { if (!tal) s += 3; if (kind === 'seal' && !/Seal/i.test(key)) s += 1; }
    else if (tal) s += 4;
    if (kind === 'tempered') { if (!/^Tempered_/i.test(key)) s += 2; } else if (/^Tempered_/i.test(key)) s += 3;
    if (/^X2_|^S\d\d_/.test(key)) s += 0.5;
    return s;
  };
  return [...cands].sort((a, b) => score(a) - score(b))[0];
}

// ---------------------------------------------------------------- conversão
const CLASS_TOKEN = { sorcerer: 'Sorc', barbarian: 'Barb', necromancer: 'Necro', druid: 'Druid', rogue: 'Rogue', spiritborn: 'Spirit', paladin: 'Paladin', warlock: 'Warlock' };

const SLOT = {
  helm: 4, 'chest-armor': 5, gloves: 13, pants: 14, boots: 15, amulet: 18, 'ring-1': 16, 'ring-2': 17,
  weapon: 7, 'main-hand-weapon': 7, 'one-handed-weapon': 7, 'two-handed-weapon': 7, offhand: 6, 'off-hand': 6, focus: 6, shield: 6,
  'two-handed-bludgeoning-weapon': 8, 'bludgeoning-weapon': 8, 'two-handed-slashing-weapon': 9, 'slashing-weapon': 9,
  'ranged-weapon': 10, 'dual-wield-weapon-1': 11, 'dual-wield-weapon-2': 12,
};
function slotNumber(s) {
  if (SLOT[s] != null) return SLOT[s];
  if (/seal$/.test(s)) return 20;
  const m = /charm-(\d+)$/.exec(s);
  if (m) return 20 + Math.min(6, +m[1]);
  return null;
}

function convert(gd, en, doc, slug) {
  const names = new Names(gd, en);
  // GameData "em inglês" só para montar textos de afixos sem descrição pronta
  const { GameData } = require('./gamedata');
  names.enGd = Object.assign(Object.create(GameData.prototype), gd, { s: en || gd.s });
  const affixIdx = buildAffixIndex(gd, names);
  const missing = new Set();

  // variantes vazias (o Mobalytics às vezes manda uma "no-variant-id" sem nada)
  const variants = (doc.data?.buildVariants?.values || []).filter((v) =>
    v?.assignedSkills?.skills?.length || v?.paragon?.boards?.length || v?.genericBuilder?.slots?.length);
  if (!variants.length) throw new Error('Essa build do Mobalytics está vazia.');
  const titles = new Map();
  for (const c of doc.content || []) for (const v of c?.data?.childrenVariants || []) titles.set(v.id, v.title);

  // classe: pelo tabuleiro inicial ou pelas habilidades
  const classSlug = variants.map((v) => v.assignedSkills?.skills?.find((s) => s?.skill?.classSlug)?.skill.classSlug
    || /^([a-z]+)-starter-board/.exec(v.paragon?.boards?.find((b) => /starter-board/.test(b?.board?.slug))?.board?.slug || '')?.[1])
    .find(Boolean) || '';
  const classIdx = Object.keys(gd.d.classes).find((i) => slugify(gd.d.classes[i].name) === classSlug);
  if (classIdx == null) throw new Error(`Classe não reconhecida no Mobalytics: "${classSlug}".`);
  const cls = gd.d.classes[classIdx];
  const classToken = CLASS_TOKEN[classSlug] || cls.name;
  const stripClass = (s) => String(s || '').replace(new RegExp(`^${classSlug}-`), '');

  // ---- afixo (id do Mobalytics) → { nid } ou { text }
  const stat = (id, kind) => {
    if (!id) return null;
    // "+1 na contagem do conjunto X"
    const sc = /^(\d+)-set-count-to-(.+)$/.exec(id);
    if (sc) {
      const setKey = names.index('itemSets').get(sc[2])?.[0];
      const setId = setKey && (gd.d.itemSets?.[setKey] || gd.ptr?.itemSets?.[setKey])?.id;
      if (setId != null) {
        for (const src of [gd.ptr?.affixes, gd.d.affixes]) {
          for (const a of Object.values(src || {})) {
            if ((a.attributes || []).some((x) => x.param === setId && gd.attr(x.id)?.name === 'Set_Item_Count')) {
              return { nid: a.id, values: [+sc[1]] };
            }
          }
        }
      }
    }
    // tenta o id inteiro; depois sem as primeiras palavras (nome da receita de têmpera / do conjunto)
    const words = id.split('-');
    for (let i = 0; i < words.length; i++) {
      const k = tokenKey(words.slice(i).join(' '));
      if (!k) break;
      const cands = affixIdx.get(k);
      if (cands?.length) return { nid: pickAffix(cands, kind).id };
      if (i >= 4) break;
    }
    missing.add(id);
    return { text: humanize(id) };
  };

  // ---- itens
  const items = [];
  const itemByName = (slugName, slot) => {
    const keys = names.index('items').get(slugName) || [];
    const talSlot = slot >= 20;
    const score = (k) => {
      const it = gd.item(k) || {};
      let s = 0;
      if (/^Talisman_/i.test(k) !== talSlot) s += 5;
      if (![2, 3, 4].includes(it.magicType)) s += 3;
      if (it.classFilter && it.classFilter[classIdx] === false) s += 2;
      if (/PreTorment/i.test(k)) s += 1;
      return s;
    };
    return keys.sort((a, b) => score(a) - score(b))[0] || null;
  };
  const aspectByName = (slugName) => {
    const base = slugName.replace(/-(sorcerer|barbarian|necromancer|druid|rogue|spiritborn|paladin|warlock)$/, '');
    const cands = [];
    for (const src of [en?.affixes, gd.ptr?.affixes]) {
      for (const [k, v] of Object.entries(src || {})) {
        if (!v || !(v.prefix || v.suffix)) continue;
        const forms = [];
        if (v.prefix) forms.push(`${slugify(v.prefix)}-aspect`);
        if (v.suffix) forms.push(slugify(`aspect ${v.suffix}`));
        if (v.name) forms.push(slugify(v.name));
        if (forms.includes(base)) cands.push(k);
      }
    }
    const tok = classToken.toLowerCase();
    const rank = (k) => (/^legendary_/i.test(k) ? 0 : /_BSK_|Aspect/i.test(k) ? 1 : 5)
      + (k.toLowerCase().includes(tok) ? 0 : 0.5) + (/_x2$/.test(k) ? 0.2 : 0);
    cands.sort((a, b) => rank(a) - rank(b));
    const key = cands[0];
    const a = key && (gd.d.affixes[key] || gd.ptr?.affixes?.[key]);
    return a ? a.id : null;
  };

  const buildItems = (variant) => {
    const out = {};
    for (const s of variant.genericBuilder?.slots || []) {
      const slot = slotNumber(s.gameSlotSlug);
      const ent = s.gameEntity;
      if (slot == null || !ent) continue;
      const m = ent.modifiers || {};
      const kind = slot === 20 ? 'seal' : slot > 20 ? 'charm' : 'gear';
      const it = { noValues: true, explicits: [], aspects: [], tempered: [], sockets: [] };

      if (ent.type === 'aspects') {
        const nid = aspectByName(ent.slug);
        if (nid != null) it.aspects.push({ nid });
        else { it.aspects.push({ text: humanize(ent.slug) }); missing.add(ent.slug); }
      } else if (ent.slug) {
        const key = itemByName(ent.slug, slot);
        if (key) {
          it.id = key;
          // poder único do item (vem nos explícitos do próprio item, com descrição). Se o
          // Mobalytics não listar afixos (ex.: Tocha Infernígnea, de afixos fixos), usamos todos.
          const listed = [m.gearStats, m.charmStats, m.sealStats].some((x) => x?.filter(Boolean).length);
          for (const ak of gd.item(key)?.explicits || []) {
            const a = gd.d.affixes[ak] || gd.ptr?.affixes?.[ak];
            if (!a) continue;
            const hasDesc = !!(names.en?.affixes?.[ak]?.desc || gd.str('affixes', ak)?.desc);
            // talismãs e selo únicos têm afixos fixos: entram todos
            if (!listed || slot >= 20) it.explicits.push({ nid: a.id });
            else if (hasDesc) { it.explicits.push({ nid: a.id }); break; }
          }
        } else { it.text = humanize(ent.slug); missing.add(ent.slug); }
      }
      if (m.isMythic) it.mythic = true;

      for (const g of [...(m.gearStats || []), ...(m.charmStats || []), ...(m.sealStats || [])]) {
        const a = g && stat(g.id, kind);
        if (a) it.explicits.push({ ...a, greater: !!g.isGreater, upgrade: g.isMasterwork ? 1 : 0 });
      }
      for (const g of m.temperingStats || []) {
        const a = g && stat(g.id, 'tempered');
        if (a) it.tempered.push({ ...a, greater: !!g.isGreater });
      }
      const hor = (m.horadricStats || []).filter(Boolean)[0];
      if (hor) it.horadric = stat(hor.id, 'charm');
      it.sockets = (m.socketStats || []).filter(Boolean).map((x) => ({ text: humanize(x.slug) }));
      items.push(it);
      out[slot] = items.length - 1;
    }
    return out;
  };

  // ---- habilidades
  const skillByName = (slugName) => (names.index('skills').get(slugName) || []).find((k) => cls.skills?.includes(k))
    || (names.index('skills').get(slugName) || [])[0] || null;
  const treeEntry = Object.entries(gd.d.skillTrees).find(([k]) => k === cls.name || k.startsWith(cls.name + '_'));
  const treeNodeBySlug = new Map();
  for (const n of treeEntry?.[1]?.nodes || []) {
    const r = gd.d.skillTreeRewards[n.rewardId];
    if (!r) continue;
    const base = slugify(names.name('skills', r.power));
    if (!base) continue;
    if (r.type === 1) {
      const i = (gd.d.skills[r.power]?.mods || []).findIndex((mm) => mm.id === r.mod);
      const mod = i >= 0 ? (en?.skills?.[r.power]?.mods?.[i]?.name || gd.ptr?.skills?.[r.power]?.mods?.[i]?.name) : null;
      if (mod) treeNodeBySlug.set(`${base}-${slugify(mod)}`, n.id);
    } else if (!treeNodeBySlug.has(base)) treeNodeBySlug.set(base, n.id);
  }

  // ---- paragon
  const boardKey = (s) => {
    const name = stripClass(s) === 'starter-board' ? 'start' : stripClass(s);
    const own = cls.paragonBoards || [];
    return own.find((k) => names.slugs('paragonBoards', k).includes(name))
      || (names.index('paragonBoards').get(name) || []).find((k) => k.includes(`_${classToken}_`)) || null;
  };
  const glyphKey = (s) => {
    const name = stripClass(s);
    const keys = names.index('paragonGlyphs').get(name) || [];
    return keys.find((k) => (gd.d.paragonGlyphs[k] || gd.ptr?.paragonGlyphs?.[k])?.classFilter?.[classIdx]) || keys[0] || null;
  };
  const nodeRef = (s) => {
    const m = /^(.+)-x(\d+)-y(\d+)$/.exec(s || '');
    // coordenadas do Mobalytics começam em 1 e são do tabuleiro sem rotação
    return m ? { boardSlug: m[1], x: +m[2] - 1, y: +m[3] - 1 } : null;
  };

  const buildParagon = (variant) => {
    const p = variant.paragon || {};
    const boards = [];
    const bySlug = new Map();
    for (const b of p.boards || []) {
      const id = boardKey(b.board?.slug);
      if (!id) { missing.add(b.board?.slug); continue; }
      const entry = {
        id,
        // Mobalytics: rotação em graus (horário) e posição com os eixos trocados
        // (o "x" deles é a linha: negativo = para cima); Maxroll: passos de 90° e {x: coluna, y: linha}
        rotation: (Math.round((b.rotation || 0) / 90) % 4 + 4) % 4,
        position: { x: b.y || 0, y: b.x || 0 },
        glyph: b.glyph?.slug ? glyphKey(b.glyph.slug) : null,
        glyphLevel: b.glyphLevel || null,
        nodes: {},
      };
      boards.push(entry);
      bySlug.set(b.board.slug, entry);
    }
    const W = 21;
    for (const n of p.nodes || []) {
      const r = nodeRef(n.slug);
      const b = r && bySlug.get(r.boardSlug);
      if (b) b.nodes[r.y * W + r.x] = 1;
    }
    // o Mobalytics não lista os nós "gratuitos": encaixe de glifo (se o tabuleiro tem glifo)
    // e os portões que ligam um tabuleiro ao outro. Marcamos aqui para o caminho ficar contínuo.
    const gates = new Map(); // "gx,gy" → { board, index }
    for (const b of boards) {
      (gd.d.paragonBoards[b.id]?.nodes || []).forEach((name, index) => {
        if (!name) return;
        if (/Socket/i.test(name) && b.glyph) b.nodes[index] = 1;
        if (/Gate/i.test(name)) {
          const lx = index % W, ly = Math.floor(index / W);
          // portão em uso: tem um nó marcado do lado de dentro do próprio tabuleiro
          const used = [[lx + 1, ly], [lx - 1, ly], [lx, ly + 1], [lx, ly - 1]]
            .some(([x, y]) => x >= 0 && y >= 0 && x < W && y < W && b.nodes[y * W + x]);
          const [rx, ry] = rotate(lx, ly, b.rotation);
          if (used) gates.set(`${b.position.x * BOARD_W + rx},${b.position.y * BOARD_W + ry}`, { b, index });
        }
      });
    }
    for (const [k, g] of gates) {
      const [x, y] = k.split(',').map(Number);
      const pair = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].map((a) => gates.get(a.join(','))).find((o) => o && o.b !== g.b);
      if (pair) g.b.nodes[g.index] = 1;
    }

    // ordem: a lista de prioridade do autor (nós raros e glifos); sem ela, os nós especiais na ordem marcada
    const order = [];
    const pushRef = (slugRef) => {
      const r = nodeRef(slugRef);
      const b = r && bySlug.get(r.boardSlug);
      if (b) order.push({ board: b.id, index: r.y * W + r.x });
    };
    if (p.priorityList?.length) {
      for (const it of p.priorityList) pushRef(nodeRef(it.slug) ? it.slug : it.type);
    } else {
      for (const n of p.nodes || []) {
        const r = nodeRef(n.slug);
        const b = r && bySlug.get(r.boardSlug);
        const name = b && (gd.d.paragonBoards[b.id]?.nodes || [])[r.y * W + r.x];
        if (name && /Rare|Legendary|Socket/i.test(name)) pushRef(n.slug);
      }
    }
    return { steps: [{ name: 'Mobalytics', data: { boards, order } }] };
  };

  const profiles = variants.map((v, i) => {
    const seq = [];
    for (const s of v.skillTree?.skills || []) {
      const id = treeNodeBySlug.get(s?.skill?.slug);
      if (id == null) { if (s?.skill?.slug) missing.add(s.skill.slug); continue; }
      if (s.actionType === 'DEACTIVATE') {
        const at = seq.lastIndexOf(id);
        if (at >= 0) seq.splice(at, 1);
      } else seq.push(id);
    }
    const bar = (v.assignedSkills?.skills || []).filter((s) => s?.skill?.slug)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((s) => skillByName(s.skill.slug)).filter(Boolean);
    return {
      name: titles.get(v.id) || `Variante ${i + 1}`,
      class: +classIdx,
      items: buildItems(v),
      skillBar: bar,
      skillTree: { steps: [{ name: titles.get(v.id) || 'Mobalytics', data: seq }] },
      paragon: buildParagon(v),
    };
  });

  return {
    raw: {
      id: `mb-${doc.id || slug}`,
      source: 'mobalytics',
      name: doc.data?.name || humanize(slug),
      class: cls.name,
      date: doc.updatedAt,
      author: doc.author?.name,
      data: { profiles, items, activeProfile: 0, lootFilters: [] },
    },
    missing: [...missing],
  };
}

async function importBuild(gd, en, input) {
  const m = LINK.exec(String(input || ''));
  if (!m) throw new Error('Link do Mobalytics não reconhecido.');
  const slug = m[1];
  const url = `https://mobalytics.gg/diablo-4/builds/${slug}`;
  const doc = await fetchDocument(slug);
  const { raw, missing } = convert(gd, en, doc, slug);
  return { raw, ref: { source: 'mobalytics', guideUrl: url, slug }, missing };
}

module.exports = { isMobalytics, importBuild, convert, fetchDocument, tokenKey, slugify, Names, humanize };
