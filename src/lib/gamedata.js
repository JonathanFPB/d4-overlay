'use strict';
// Baixa e mantém em cache os dados do jogo que o planner do Maxroll usa
// (estrutura + textos traduzidos), e monta índices para consulta rápida.
const fs = require('fs');
const path = require('path');

const BASE = 'https://assets-ng.maxroll.gg/d4-tools/game/';
const MAX_AGE_MS = 12 * 60 * 60 * 1000; // revalida a cada 12h
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) D4Overlay/0.1';

const LOCALES = { 'pt-BR': 'ptbr', 'en-US': 'enus' };

async function fetchCached(file, cacheDir, { force = false } = {}) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const dest = path.join(cacheDir, file);
  const meta = dest + '.meta.json';
  let headers = { 'User-Agent': UA };
  let cached = null;
  if (fs.existsSync(dest) && fs.existsSync(meta)) {
    cached = JSON.parse(fs.readFileSync(meta, 'utf8'));
    if (!force && Date.now() - cached.checked < MAX_AGE_MS) return fs.readFileSync(dest, 'utf8');
    if (cached.etag) headers['If-None-Match'] = cached.etag;
    if (cached.lastModified) headers['If-Modified-Since'] = cached.lastModified;
  }
  let res;
  try {
    res = await fetch(BASE + file, { headers });
  } catch (err) {
    if (cached) return fs.readFileSync(dest, 'utf8'); // offline: usa o cache
    throw err;
  }
  if (res.status === 304 && cached) {
    fs.writeFileSync(meta, JSON.stringify({ ...cached, checked: Date.now() }));
    return fs.readFileSync(dest, 'utf8');
  }
  if (!res.ok) {
    if (cached) return fs.readFileSync(dest, 'utf8');
    throw new Error(`Falha ao baixar ${file}: HTTP ${res.status}`);
  }
  const text = await res.text();
  fs.writeFileSync(dest, text);
  fs.writeFileSync(meta, JSON.stringify({
    checked: Date.now(),
    etag: res.headers.get('etag'),
    lastModified: res.headers.get('last-modified'),
  }));
  return text;
}

// Hash usado pelo jogo para nomes de tags (DJB ×33 em minúsculas, 32 bits com sinal)
function hashLower(s) {
  let h = 0;
  for (const c of s.toLowerCase()) h = (Math.imul(h, 33) + c.charCodeAt(0)) | 0;
  return h;
}

// Textos em pt-BR trazem variantes de gênero: "[fs]Esmagadora[ms]Esmagador[fp]...".
// Escolhemos a variante masculina singular (ou a primeira) e removemos os marcadores.
const GENDER_RUN = /(?:\[(?:fs|ms|fp|mp)\][^\[]*)+/g;
function cleanGender(str) {
  if (!str.includes('[') || !/\[(?:fs|ms|fp|mp)\]/.test(str)) return str;
  return str.replace(GENDER_RUN, (run) => {
    const parts = [...run.matchAll(/\[(fs|ms|fp|mp)\]([^\[]*)/g)].map((m) => ({ g: m[1], t: m[2] }));
    if (parts.length === 1) return parts[0].t;
    // a última variante "engole" o resto da frase; cortamos pelo nº de palavras da primeira
    const words = parts[0].t.trim().split(/\s+/).length;
    const last = parts[parts.length - 1];
    const tokens = last.t.split(/(\s+)/);
    const keep = tokens.slice(0, words * 2 - 1).join('');
    const rest = last.t.slice(keep.length);
    last.t = keep;
    const pick = parts.find((p) => p.g === 'ms') || parts[0];
    return pick.t.trimEnd() + rest;
  });
}
function deepClean(obj) {
  if (typeof obj === 'string') return cleanGender(obj);
  if (Array.isArray(obj)) return obj.map(deepClean);
  if (obj && typeof obj === 'object') {
    for (const k of Object.keys(obj)) obj[k] = deepClean(obj[k]);
  }
  return obj;
}

// Campos de texto que o arquivo PTR traz embutidos (em inglês)
const TEXT_FIELDS = ['name', 'desc', 'prefix', 'suffix', 'flavor', 'nameMale', 'nameFemale', 'mods', 'rankup'];

class GameData {
  /**
   * @param data    data.min.json (versão "live" do Maxroll)
   * @param strings textos traduzidos (data.ptbr.json / data.enus.json)
   * @param ptr     data.ptr.json (versão mais nova do jogo, só em inglês) — usado
   *                como reserva para conteúdo de temporada que o live ainda não tem
   */
  constructor(data, strings, locale, ptr = null) {
    this.d = data;
    this.s = deepClean(strings);
    this.locale = locale;
    this.ptr = ptr;
    this.tagByHash = new Map();
    for (const k of Object.keys(data.skillTags || {})) this.tagByHash.set(hashLower(k), k);

    // affixes: build usa o id numérico ("nid"); dados são indexados por nome
    this.affixById = new Map();
    for (const src of [ptr?.oldAffixes, ptr?.affixes, data.oldAffixes, data.affixes]) {
      for (const [key, a] of Object.entries(src || {})) this.affixById.set(a.id, { key, ...a });
    }
    this.skillById = new Map();
    for (const src of [ptr?.skills, data.skills]) {
      for (const [key, sk] of Object.entries(src || {})) if (sk && sk.id != null) this.skillById.set(sk.id, key);
    }
    this.setById = new Map();
    for (const src of [ptr?.itemSets, data.itemSets]) {
      for (const [key, st] of Object.entries(src || {})) if (st?.id != null) this.setById.set(st.id, key);
    }
  }

  /** Texto traduzido; se não existir, usa o texto em inglês do PTR. */
  str(section, key) {
    const loc = this.s[section]?.[key];
    if (loc) return loc;
    const p = this.ptr?.[section]?.[key];
    if (!p || typeof p !== 'object') return null;
    const out = {};
    for (const f of TEXT_FIELDS) if (p[f] != null) out[f] = p[f];
    return Object.keys(out).length ? out : null;
  }

  attr(id) { return this.d.attributes[id] || this.ptr?.attributes?.[id] || null; }
  itemName(id) { return this.str('items', id)?.name || id; }
  item(id) { return this.d.items[id] || this.ptr?.items?.[id] || null; }
  setName(id) { const k = this.setById.get(id); return (k && this.str('itemSets', k)?.name) || null; }
  skillName(key) { return this.str('skills', key)?.name || key; }
  boardName(id) { return this.str('paragonBoards', id)?.name || id; }
  glyphName(id) { return this.str('paragonGlyphs', id)?.name || id; }
  className(idx) { return this.str('classes', idx)?.nameMale || this.d.classes[idx]?.name || '?'; }
  attrDesc(name) { return this.s.attributeDescriptions?.[name] || this.ptr?.attributeDescriptions?.[name] || null; }

  /** Nome legível do parâmetro de um atributo (habilidade, categoria ou elemento). */
  paramName(param) {
    if (param == null) return '';
    if (param > 100) {
      const sk = this.skillById.get(param);
      if (sk) return this.skillName(sk);
    }
    const tag = this.tagByHash.get(param);
    if (tag) return this.str('skillTags', tag)?.name || tag.replace(/^Skill_(Primary_)?/, '').replace(/_/g, ' ');
    const dt = this.s.uiStrings?.damageType?.[param];
    if (dt) return dt;
    return '';
  }
}

async function loadGameData(cacheDir, locale = 'pt-BR', opts = {}) {
  const loc = LOCALES[locale] || 'enus';
  const [dataTxt, strTxt, ptrTxt] = await Promise.all([
    fetchCached('data.min.json', cacheDir, opts),
    fetchCached(`data.${loc}.json`, cacheDir, opts),
    // conteúdo de temporada novo às vezes só existe aqui; se falhar, seguimos sem
    fetchCached('data.ptr.json', cacheDir, opts).catch(() => null),
  ]);
  require('./text').setNumberLocale(locale);
  return new GameData(JSON.parse(dataTxt), JSON.parse(strTxt), locale, ptrTxt ? JSON.parse(ptrTxt) : null);
}

module.exports = { loadGameData, fetchCached, GameData, LOCALES, UA, cleanGender, hashLower };
