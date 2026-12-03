'use strict';
// Converte os templates de texto do jogo (formato usado pelo Maxroll) em HTML seguro.
// Ex.: "+[{value}*100|1%|] Maximum Life"  →  "+<span class=t-num>12.5%</span> Maximum Life"

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- avaliador de expressões aritméticas (sem eval) ----------
// Suporta números, + - * /, parênteses e variáveis conhecidas.
// Qualquer coisa desconhecida (funções do jogo, atributos do personagem) → null.
function evalExpr(src, vars) {
  let s = src.replace(/\{([^{}]+)\}/g, (_, name) => {
    const v = lookupVar(name.trim(), vars);
    return v == null ? ' __UNKNOWN__ ' : `(${v})`;
  });
  let i = 0;
  const peek = () => { while (s[i] === ' ') i++; return s[i]; };
  function primary() {
    const c = peek();
    if (c === '(') { i++; const v = sum(); if (peek() === ')') i++; else throw 0; return v; }
    if (c === '-') { i++; return -primary(); }
    if (c === '+') { i++; return primary(); }
    const num = /^\d+(\.\d+)?/.exec(s.slice(i));
    if (num) { i += num[0].length; return parseFloat(num[0]); }
    const id = /^[A-Za-z_][A-Za-z0-9_.#]*/.exec(s.slice(i));
    if (id) {
      i += id[0].length;
      if (peek() === '(') {
        // "Atributo(4)" = atributo com parâmetro; outras funções do jogo não sabemos avaliar
        const close = s.indexOf(')', i);
        if (close < 0) throw 0;
        const key = `${id[0]}(${s.slice(i + 1, close).trim()})`;
        i = close + 1;
        const v = lookupVar(key, vars);
        if (v == null) throw 0;
        return v;
      }
      const v = lookupVar(id[0], vars);
      if (v == null) throw 0;
      return v;
    }
    throw 0;
  }
  function prod() {
    let v = primary();
    for (;;) {
      const c = peek();
      if (c === '*') { i++; v *= primary(); } else if (c === '/') { i++; v /= primary(); } else return v;
    }
  }
  function sum() {
    let v = prod();
    for (;;) {
      const c = peek();
      if (c === '+') { i++; v += prod(); } else if (c === '-') { i++; v -= prod(); } else return v;
    }
  }
  try {
    const v = sum();
    if (peek() !== undefined) return null;
    return Number.isFinite(v) ? v : null;
  } catch { return null; }
}

function lookupVar(name, vars) {
  if (name in vars) return vars[name];
  const lower = name.toLowerCase();
  for (const k of Object.keys(vars)) if (k.toLowerCase() === lower) return vars[k];
  return null;
}

// ---------- formatação numérica (mesmas regras do planner) ----------
let decimalComma = false; // pt-BR: 3.500 e 18,8
function setNumberLocale(locale) { decimalComma = /^pt/i.test(locale || ''); }

function fmtNumber(v, fmt) {
  const dm = /\d+/.exec(fmt);
  const digits = dm ? parseInt(dm[0], 10) : 0;
  let str = Math.abs(v).toFixed(digits);
  if (fmt.includes('?') || digits > 0) str = String(parseFloat(str));
  const [a, b] = str.split('.');
  const [th, dec] = decimalComma ? ['.', ','] : [',', '.'];
  str = (Math.abs(v) >= 1000 ? a.replace(/\B(?=(\d{3})+(?!\d))/g, th) : a) + (b ? dec + b : '');
  if (v < 0) str = '-' + str;
  if (fmt.includes('%')) str += '%';
  if (fmt.includes('~') && v >= 0) str = '+' + str;
  let html = `<span class="t-num">${escapeHtml(str)}</span>`;
  if (fmt.includes('x')) html += '<span class="t-dim">[x]</span>';
  else if (fmt.includes('+')) html += '<span class="t-dim">[+]</span>';
  return html;
}

// ---------- condicionais {if:X}..{else}..{/if} ----------
function evalCond(cond, ctx) {
  const c = cond.trim();
  if (/^IsMythic$/i.test(c)) return !!ctx.mythic;
  if (/^ADVANCED_TOOLTIP$/i.test(c)) return false;
  return false;
}

function resolveConditionals(str, ctx) {
  // resolve de dentro para fora (if mais interno primeiro)
  const re = /\{if:([^{}]*)\}((?:(?!\{if:)[\s\S])*?)\{\/if\}/;
  let guard = 0;
  while (re.test(str) && guard++ < 200) {
    str = str.replace(re, (_, cond, body) => {
      const parts = body.split('{else}');
      return evalCond(cond, ctx) ? parts[0] : (parts[1] || '');
    });
  }
  return str;
}

const COLOR_CLASS = {
  c_number: 't-num', c_random: 't-num', c_resource: 't-num', c_important: 't-imp',
  c_label: 't-dim', c_mythic: 't-mythic', c_unique: 't-unique', c_legendary: 't-leg',
  c_gray: 't-dim', c_set: 't-set', c_white: 't-white', c_green: 't-green', c_red: 't-red', c_yellow: 't-imp',
};

/**
 * Renderiza um template do jogo em HTML.
 * @param {string} template
 * @param {object} vars  variáveis numéricas (value, value1, Affix_Value_1, ...)
 * @param {object} ctx   { mythic }
 */
function renderTemplate(template, vars = {}, ctx = {}) {
  if (!template) return '';
  // colchetes escapados ("\[x\]") são texto literal
  let str = resolveConditionals(String(template), ctx).replace(/\\([[\]])/g, '$1');

  // 1) blocos numéricos [expr|fmt|]
  const nums = [];
  str = str.replace(/\[([^\[\]|]*)\|([^|\]]*)\|\]/g, (_, expr, fmt) => {
    const v = evalExpr(expr, vars);
    nums.push(v == null ? '<span class="t-num">#</span>' : fmtNumber(v, fmt));
    return `\u0001${nums.length - 1}\u0002`;
  });

  // 2) tags de estilo / ícones
  let out = '';
  let open = 0;
  const parts = str.split(/(\{[^{}]*\})/);
  for (const p of parts) {
    if (!p) continue;
    const m = /^\{([^{}]*)\}$/.exec(p);
    if (!m) { out += escapeHtml(p); continue; }
    const tag = m[1];
    if (tag.startsWith('/')) {
      if (tag === '/c' || tag.startsWith('/c_') || tag === '/u' || tag === '/b') {
        if (open > 0) { out += '</span>'; open--; }
      }
      continue;
    }
    if (tag === 'u') { out += '<span class="t-u">'; open++; continue; }
    if (tag === 'b') { out += '<span class="t-b">'; open++; continue; }
    if (tag.startsWith('c_') || tag.startsWith('c:')) {
      out += `<span class="${COLOR_CLASS[tag] || 't-imp'}">`; open++; continue;
    }
    if (tag === 'icon:bullet' || tag.startsWith('icon:')) { out += '• '; continue; }
    const v = lookupVar(tag, vars);
    if (typeof v === 'string') { out += escapeHtml(v); continue; }
    if (typeof v === 'number') { out += fmtNumber(v, '?'); continue; }
    // placeholders que não conseguimos resolver ({s1}, {param}...) são descartados
  }
  while (open-- > 0) out += '</span>';

  out = out.replace(/\u0001(\d+)\u0002/g, (_, n) => nums[+n]);
  return out.replace(/\r?\n/g, '<br>').replace(/(<br>){3,}/g, '<br><br>').replace(/^(<br>)+|(<br>)+$/g, '');
}

module.exports = { renderTemplate, escapeHtml, evalExpr, setNumberLocale };
