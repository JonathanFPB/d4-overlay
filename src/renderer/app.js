'use strict';
/* global d4 */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// os textos *html* vêm do processo principal já escapados (lib/text.js)

const ui = {
  model: null,
  builds: [],
  currentId: null,
  settings: {},
  hotkeys: {},
  tab: 'paragon',
  profileIdx: 0,
  stepIdx: 0,
  boardSel: null, // null = segue o próximo waypoint
  skillVariant: 0,
};

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
};

// ------------------------------------------------------------------ boot
async function boot() {
  const st = await d4.state();
  $('#loading')?.remove();
  Object.assign(ui, { builds: st.builds, currentId: st.currentId, settings: st.settings, hotkeys: st.hotkeys });
  ui.tab = store.get('tab', 'paragon');
  setLocked(st.clickThrough);
  setModel(st.model);
  renderSettings();
  if (!st.model) showTab('builds');
}

function setModel(model) {
  ui.model = model;
  if (model) {
    const saved = store.get(`profile:${model.id}`, null);
    ui.profileIdx = saved != null && model.profiles[saved] ? saved : Math.min(model.activeProfile || 0, model.profiles.length - 1);
    ui.stepIdx = Math.max(0, (profile()?.paragon.length || 1) - 1);
    ui.stepIdx = store.get(`step:${model.id}:${ui.profileIdx}`, ui.stepIdx);
    ui.boardSel = null;
    ui.skillVariant = 0;
  }
  renderAll();
}

const profile = () => ui.model?.profiles[ui.profileIdx];
const paragonStep = () => profile()?.paragon[ui.stepIdx] || profile()?.paragon[0];

function renderAll() {
  const m = ui.model;
  $('#buildName').textContent = m ? m.name : 'D4 Overlay';
  $('#buildSub').textContent = m ? `${profile()?.className || m.className} · atualizado ${fmtDate(m.updated)}` : 'Nenhuma build importada';
  $('#profileBar').classList.toggle('hidden', !m);
  $('#tabs').classList.toggle('hidden', !m);
  if (m) {
    $('#btnSource').textContent = `${m.sourceName || 'Maxroll'} ↗`;
    $('#btnSource').title = `Abrir no ${m.sourceName || 'Maxroll'}`;
    $('#profileSel').innerHTML = m.profiles.map((p, i) => `<option value="${i}" ${i === ui.profileIdx ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  }
  renderParagon();
  renderGear();
  renderSkills();
  renderFilter();
  renderBuildList();
  showTab(m ? ui.tab : 'builds');
}

function fmtDate(s) {
  if (!s) return '';
  const iso = s.replace(' ', 'T');
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : iso + 'Z');
  return isNaN(d) ? s : d.toLocaleDateString('pt-BR');
}

function showTab(tab) {
  if (tab !== 'builds') { ui.tab = tab; store.set('tab', tab); }
  for (const s of document.querySelectorAll('.tab')) s.classList.toggle('hidden', s.id !== `tab-${tab}`);
  for (const b of document.querySelectorAll('#tabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  $('#btnBuilds').classList.toggle('on', tab === 'builds');
  if (tab === 'paragon') drawBoard();
}

// ------------------------------------------------------------------ paragon
const progKey = () => `prog:${ui.model.id}:${ui.profileIdx}:${ui.stepIdx}`;
const getDone = () => new Set(store.get(progKey(), []));
const setDone = (set) => store.set(progKey(), [...set].sort((a, b) => a - b));

function nextWaypoint(step, done) {
  return step.route.find((r) => !done.has(r.n)) || null;
}

function renderParagon() {
  const el = $('#tab-paragon');
  const step = paragonStep();
  if (!ui.model || !step) { el.innerHTML = ui.model ? '<div class="empty">Esta variante não tem paragon.</div>' : ''; return; }
  const p = profile();
  const done = getDone();
  const next = nextWaypoint(step, done);
  const spentDone = step.route.filter((r) => done.has(r.n)).reduce((a, r) => a + r.points, 0) + 1;
  const pct = Math.round((done.size / Math.max(1, step.route.length)) * 100);

  const steps = p.paragon.length > 1
    ? `<label class="row" style="margin-top:0">Etapa <select id="stepSel">${p.paragon.map((s, i) => `<option value="${i}" ${i === ui.stepIdx ? 'selected' : ''}>${esc(s.name)} (${s.totalPoints} pts)</option>`).join('')}</select></label>`
    : `<div class="hint" style="margin-top:0">${esc(step.name)} · ${step.totalPoints} pontos</div>`;

  // tabuleiros onde o próximo objetivo gasta pontos (o caminho pode passar por outros tabuleiros)
  const touched = new Map((next?.boards || []).filter((b) => b.points > 0).map((b) => [b.id, b.points]));
  const elsewhere = (next?.boards || []).filter((b) => b.points > 0 && b.id !== next.board);

  let nextHtml;
  if (next) {
    const glyph = next.glyph ? ` <span class="kind-socket">· Glifo: ${esc(next.glyph.name)}${next.glyph.level ? ` (nv ${next.glyph.level})` : ''}</span>` : '';
    nextHtml = `
      <div class="next-card">
        <div class="label">Próximo objetivo · ${next.n}/${step.route.length}</div>
        <div class="title kind-${next.kind || ''}">${esc(next.title)}</div>
        <div class="meta">${esc(next.boardName)}${glyph} · gaste <b>${next.points}</b> ponto${next.points === 1 ? '' : 's'} (total ≈ ${next.totalAfter})</div>
        ${elsewhere.length ? `<div class="elsewhere">${next.fill ? 'Pontos por tabuleiro:' : '⚠ Também tem ponto em outro tabuleiro:'} ${(next.boards || []).filter((b) => b.points > 0)
          .map((b) => `<button class="link" data-goto="${esc(b.id)}"><b>${b.points}</b> em ${esc(b.name)}</button>`).join(', ')}</div>` : ''}
        ${next.desc ? `<div class="desc">${next.desc}</div>` : ''}
        <div class="actions">
          <button class="btn" id="btnDone">Feito ✓</button>
          <button class="btn ghost" id="btnUndo" ${done.size ? '' : 'disabled'}>Desfazer</button>
          <span class="kbd">${esc(ui.hotkeys.next || '')}</span>
        </div>
        <div class="progress"><div style="width:${pct}%"></div></div>
      </div>`;
  } else {
    nextHtml = `<div class="next-card"><div class="title">Paragon completo ✓</div>
      <div class="meta">${step.totalPoints} pontos distribuídos.</div>
      <div class="actions"><button class="btn ghost" id="btnReset">Recomeçar</button></div></div>`;
  }

  const curBoard = ui.boardSel || next?.board || step.boards[0]?.id;
  const chips = step.boards.map((b) => `
    <button class="board-chip ${b.id === curBoard ? 'active' : ''} ${b.id === next?.board ? 'current' : ''} ${touched.has(b.id) ? 'touched' : ''}" data-board="${esc(b.id)}"
      ${touched.has(b.id) ? `title="O próximo objetivo gasta ${touched.get(b.id)} ponto(s) aqui"` : ''}>
      ${touched.has(b.id) ? `<span class="badge">+${touched.get(b.id)}</span>` : ''}${esc(b.name)}<small>${b.glyph ? esc(b.glyph.name) + (b.glyph.level ? ' ' + b.glyph.level : '') : 'sem glifo'} · ${b.points} pts</small>
    </button>`).join('');

  const route = step.route.map((r) => `
    <li class="${done.has(r.n) ? 'done' : ''} ${next && r.n === next.n ? 'next' : ''}" data-n="${r.n}" data-board="${esc(r.board || '')}">
      <input type="checkbox" ${done.has(r.n) ? 'checked' : ''} data-n="${r.n}">
      <span class="num">${r.n}</span>
      <span class="rt"><span class="kind-${r.kind || ''}">${esc(r.title)}${r.glyph ? ': ' + esc(r.glyph.name) : ''}</span><small>${esc(r.boardName)}</small></span>
      <span class="pts">+${r.points}</span>
    </li>`).join('');

  el.innerHTML = `
    ${steps}
    ${nextHtml}
    <div class="boards">${chips}</div>
    <div class="board-wrap">
      <div class="board-head"><span class="name" id="boardTitle"></span><span class="glyph" id="boardGlyph"></span></div>
      <canvas id="boardCanvas"></canvas>
      <div class="legend">
        <span><i style="background:#e6a84c"></i>caminho atual</span>
        <span><i style="background:#c9b08a"></i>a fazer</span>
        <span><i style="background:#4b6b3c"></i>feito</span>
        <span><i style="background:#e6d65a"></i>raro</span>
        <span><i style="background:#e07b28"></i>lendário</span>
        <span><i style="background:#8a6cff"></i>glifo</span>
      </div>
    </div>
    <h2>Rota completa <small class="hint">(${spentDone > 1 ? '≈' + spentDone + ' pts feitos' : 'clique para marcar'})</small></h2>
    <ul class="route">${route}</ul>`;

  $('#stepSel')?.addEventListener('change', (e) => { ui.stepIdx = +e.target.value; ui.boardSel = null; store.set(`step:${ui.model.id}:${ui.profileIdx}`, ui.stepIdx); renderParagon(); });
  $('#btnDone')?.addEventListener('click', () => advance(1));
  $('#btnUndo')?.addEventListener('click', () => advance(-1));
  $('#btnReset')?.addEventListener('click', () => { setDone(new Set()); renderParagon(); });
  for (const g of el.querySelectorAll('[data-goto]')) g.addEventListener('click', () => { ui.boardSel = g.dataset.goto; renderParagon(); });
  for (const c of el.querySelectorAll('.board-chip')) c.addEventListener('click', () => { ui.boardSel = c.dataset.board === ui.boardSel ? null : c.dataset.board; renderParagon(); });
  for (const li of el.querySelectorAll('.route li')) {
    li.addEventListener('click', (e) => {
      const n = +li.dataset.n;
      if (e.target.tagName === 'INPUT') {
        const d = getDone();
        // marcar um waypoint marca também todos os anteriores (a rota é sequencial)
        if (e.target.checked) step.route.forEach((r) => { if (r.n <= n) d.add(r.n); });
        else step.route.forEach((r) => { if (r.n >= n) d.delete(r.n); });
        setDone(d); renderParagon();
      } else if (li.dataset.board) { ui.boardSel = li.dataset.board; renderParagon(); }
    });
  }
  drawBoard();
}

function advance(dir) {
  const step = paragonStep();
  if (!step) return;
  const done = getDone();
  if (dir > 0) { const n = nextWaypoint(step, done); if (n) done.add(n.n); }
  else { const last = Math.max(0, ...done); if (last) done.delete(last); }
  setDone(done);
  ui.boardSel = null;
  renderParagon();
}

const COLORS = {
  normal: '#c9b08a', magic: '#6b8cff', rare: '#e6d65a', legendary: '#e07b28', socket: '#8a6cff', gate: '#9a9a9a', start: '#c9b08a',
};
let boardHit = null; // para tooltip

function drawBoard() {
  const canvas = $('#boardCanvas');
  const step = paragonStep();
  if (!canvas || !step) return;
  const done = getDone();
  const next = nextWaypoint(step, done);
  const boardId = ui.boardSel || next?.board || step.boards[0]?.id;
  const board = step.boards.find((b) => b.id === boardId) || step.boards[0];
  if (!board) return;
  $('#boardTitle').textContent = board.name;
  $('#boardGlyph').textContent = board.glyph ? `${board.glyph.name}${board.glyph.level ? ' · nv ' + board.glyph.level : ''}` : '';

  const N = 21;
  const avail = canvas.parentElement.clientWidth - 12;
  if (avail < 100) return; // aba oculta: desenha quando ficar visível
  const cs = Math.floor(avail / N);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = cs * N * dpr; canvas.height = cs * N * dpr;
  canvas.style.width = cs * N + 'px'; canvas.style.height = cs * N + 'px';
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cs * N, cs * N);

  const curN = next?.n ?? Infinity;
  const pad = Math.max(1, cs * 0.12);
  for (const c of board.cells) {
    const x = c.x * cs, y = c.y * cs;
    const base = COLORS[c.kind] || COLORS.normal;
    const isDone = c.allocated && c.step != null && c.step < curN && done.has(c.step);
    const isCur = c.allocated && c.step === curN;
    const isStart = c.allocated && c.step == null && c.order === 0;
    const big = ['rare', 'legendary', 'socket', 'gate'].includes(c.kind);
    const r = big ? cs / 2 - 1 : cs / 2 - pad;
    const cx = x + cs / 2, cy = y + cs / 2;

    ctx.beginPath();
    if (c.kind === 'socket') ctx.arc(cx, cy, r, 0, Math.PI * 2);
    else if (c.kind === 'gate') { ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath(); }
    else ctx.rect(cx - r, cy - r, r * 2, r * 2);

    if (!c.allocated) {
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      ctx.fill();
      ctx.strokeStyle = hexA(base, big ? 0.45 : 0.18);
      ctx.lineWidth = 1;
      ctx.stroke();
      continue;
    }
    if (isCur) { ctx.shadowColor = '#ff9a3c'; ctx.shadowBlur = 8; }
    ctx.fillStyle = isDone ? (big ? hexA(base, 0.45) : '#4b6b3c') : isCur ? (big ? base : '#e6a84c') : isStart ? '#e6a84c' : hexA(base, big ? 0.9 : 0.75);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = isCur ? '#fff2d0' : 'rgba(0,0,0,0.6)';
    ctx.lineWidth = isCur ? 1.5 : 1;
    ctx.stroke();
  }
  // números dos waypoints
  ctx.font = `bold ${Math.max(9, cs * 0.55)}px Segoe UI`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const c of board.cells) {
    if (!c.waypoint) continue;
    const cx = c.x * cs + cs / 2, cy = c.y * cs + cs / 2;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.85)';
    ctx.strokeText(String(c.waypoint), cx, cy);
    ctx.fillStyle = c.waypoint === curN ? '#fff' : done.has(c.waypoint) ? '#a9c79a' : '#ffe9b0';
    ctx.fillText(String(c.waypoint), cx, cy);
  }
  boardHit = { board, cs, canvas };
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Tooltips: nós do tabuleiro de paragon e slots de equipamento.
// (Com o overlay travado o movimento do mouse continua chegando, então funciona jogando.)
let ttKey = null;
document.addEventListener('mousemove', (e) => {
  const tt = $('#tooltip');
  const hide = () => { tt.classList.add('hidden'); ttKey = null; };

  const slotEl = e.target.closest?.('.slot[data-slot]');
  if (slotEl) {
    const key = 'slot:' + slotEl.dataset.slot;
    if (ttKey === key) return;
    const g = profile()?.gear.find((x) => String(x.slot) === slotEl.dataset.slot);
    if (!g) return hide();
    ttKey = key;
    tt.className = 'item';
    tt.innerHTML = itemTooltip(g);
    placeNear(tt, slotEl.getBoundingClientRect());
    return;
  }

  if (!boardHit || e.target !== boardHit.canvas) return hide();
  const rect = boardHit.canvas.getBoundingClientRect();
  const x = Math.floor((e.clientX - rect.left) / boardHit.cs), y = Math.floor((e.clientY - rect.top) / boardHit.cs);
  const c = boardHit.board.cells.find((k) => k.x === x && k.y === y);
  if (!c || !c.title) return hide();
  ttKey = 'node';
  tt.className = '';
  tt.innerHTML = `<div class="tt-title kind-${c.kind}">${c.waypoint ? c.waypoint + '. ' : ''}${esc(c.title)}</div>${c.desc || ''}${c.allocated ? '' : '<div class="t-dim">não usado nesta build</div>'}`;
  const w = tt.offsetWidth, h = tt.offsetHeight;
  tt.style.left = Math.min(window.innerWidth - w - 6, e.clientX + 12) + 'px';
  tt.style.top = (e.clientY + 14 + h > window.innerHeight ? e.clientY - h - 8 : e.clientY + 14) + 'px';
});
document.addEventListener('mouseleave', () => { $('#tooltip').classList.add('hidden'); ttKey = null; });

/** Posiciona o tooltip ao lado do slot sem sair da janela. */
function placeNear(tt, r) {
  const W = window.innerWidth, H = window.innerHeight, m = 6;
  tt.style.maxWidth = Math.min(320, W - m * 2) + 'px';
  tt.style.left = '0px'; tt.style.top = '0px';
  const w = tt.offsetWidth, h = Math.min(tt.offsetHeight, H - m * 2);
  let left;
  if (r.right + m + w <= W - m) left = r.right + m;           // à direita do slot
  else if (r.left - m - w >= m) left = r.left - m - w;        // à esquerda
  else left = Math.max(m, Math.min(W - w - m, r.left + r.width / 2 - w / 2)); // por cima, centralizado
  let top = r.top;
  if (left > r.left - w && left < r.right) top = r.bottom + m + h <= H - m ? r.bottom + m : r.top - m - h; // não cobrir o slot
  top = Math.max(m, Math.min(H - h - m, top));
  tt.style.left = left + 'px';
  tt.style.top = top + 'px';
}

// ------------------------------------------------------------------ gear
const RARITY_LABEL = { mythic: 'Único Mítico', unique: 'Único', legendary: 'Lendário', rare: 'Raro', set: 'Item de Conjunto' };

function setBlock(s) {
  const disc = s.discount ? ` <span class="t-dim">(selo: −${s.discount} peça${s.discount > 1 ? 's' : ''} exigida${s.discount > 1 ? 's' : ''})</span>` : '';
  const bonuses = s.bonuses.map((b) => `
    <div class="setb ${b.active ? 'on' : 'off'}"><span class="req">(${b.required}${s.discount ? '→' + Math.max(1, b.required - s.discount) : ''})</span><div>${b.html}</div></div>`).join('');
  return `<div class="setbox"><div class="setname">${esc(s.name)} <span class="t-dim">· ${s.pieces} peça${s.pieces === 1 ? '' : 's'} na build</span>${disc}</div>${bonuses}</div>`;
}

/** Corpo com os detalhes do item (usado na lista e no tooltip). */
function itemBody(g) {
  const asp = g.aspects.map((a) => `<div class="power"><div class="ptitle">Aspecto ${esc(a.name)}</div>${a.html}</div>`).join('');
  const uniq = g.uniquePower ? `<div class="power"><div class="ptitle">${g.rarity === 'mythic' ? 'Mítico' : 'Único'}</div>${g.uniquePower}</div>` : '';
  const ex = g.explicits.map((a) => `<li class="${a.greater ? 'greater' : ''}">${a.html}${a.masterwork ? '<span class="tag mw">OP</span>' : ''}</li>`).join('');
  const tp = g.tempered.map((a) => `<li class="temper ${a.greater ? 'greater' : ''}">${a.html}</li>`).join('');
  const sock = g.sockets.length ? `<div class="sockets">Engastes: <b>${g.sockets.map(esc).join(', ')}</b></div>` : '';
  const set = g.setBonus ? `<li class="setbonus">${g.setBonus}</li>` : '';
  return `${uniq}${asp}<ul class="affixes">${ex}${tp}${set}</ul>${sock}${g.set ? setBlock(g.set) : ''}`;
}

function itemTooltip(g) {
  return `
    <div class="itt ${g.rarity}">
      <div class="itt-head">
        <div class="itt-name">${esc(g.name)}</div>
        <div class="itt-type">${esc(RARITY_LABEL[g.rarity] || '')} · ${esc(g.typeName || g.slotName)}</div>
      </div>
      <div class="itt-body">${itemBody(g)}</div>
    </div>`;
}

// Disposição igual à tela de personagem do jogo
const DOLL_LEFT = [4, 5, 13, 14, 15];       // elmo, peitoral, luvas, calças, botas
const DOLL_RIGHT = [18, 16, 17];            // amuleto, anéis
const DOLL_WEAPONS = [7, 11, 6, 12, 8, 9, 10];
const DOLL_CHARMS = [20, 21, 22, 23, 24, 25, 26];

function slotCell(g, slot, fallbackName) {
  if (!g) return `<div class="slot empty-slot"><span class="sl">${esc(fallbackName || '')}</span><span class="sn">—</span></div>`;
  const greater = g.explicits.filter((a) => a.greater).length + g.tempered.filter((a) => a.greater).length;
  const sub = g.set ? g.set.name : g.aspects[0]?.name || (g.uniquePower || g.rarity === 'mythic' || g.rarity === 'unique' ? (g.rarity === 'mythic' ? 'Mítico' : 'Único') : '');
  return `
    <div class="slot ${g.rarity}" data-slot="${slot}">
      <span class="sl">${esc(g.slotName)}</span>
      <span class="sn">${esc(g.name)}</span>
      ${sub ? `<span class="ss">${esc(sub)}</span>` : ''}
      ${greater ? `<span class="sg" title="afixos maiores">${'★'.repeat(Math.min(greater, 4))}</span>` : ''}
      ${g.setBonus ? '<span class="sset" title="bônus de conjunto da temporada">✦</span>' : ''}
    </div>`;
}

function renderGear() {
  const el = $('#tab-gear');
  const p = profile();
  if (!p) { el.innerHTML = ''; return; }
  if (!p.gear.length) { el.innerHTML = '<div class="empty">Esta variante não tem equipamento definido.</div>'; return; }
  const mode = store.get('gearMode', 'slots');
  const toggle = `
    <div class="seg">
      <button data-mode="slots" class="${mode === 'slots' ? 'active' : ''}">Slots</button>
      <button data-mode="list" class="${mode === 'list' ? 'active' : ''}">Lista</button>
    </div>`;
  const legend = `<div class="gear-legend"><span><span class="t-imp">★</span> afixo maior</span><span><span class="tag mw">OP</span> obra-prima</span><span>⚒ temperado</span><span><span class="t-set">✦</span> bônus de conjunto</span></div>`;

  if (mode === 'slots') {
    const bySlot = new Map(p.gear.map((g) => [g.slot, g]));
    const left = DOLL_LEFT.map((s) => slotCell(bySlot.get(s), s, { 4: 'Elmo', 5: 'Peitoral', 13: 'Luvas', 14: 'Calças', 15: 'Botas' }[s])).join('');
    const right = DOLL_RIGHT.map((s) => slotCell(bySlot.get(s), s, { 18: 'Amuleto', 16: 'Anel 1', 17: 'Anel 2' }[s])).join('');
    const weapons = DOLL_WEAPONS.filter((s) => bySlot.has(s)).map((s) => slotCell(bySlot.get(s), s)).join('');
    const charms = DOLL_CHARMS.filter((s) => bySlot.has(s)).map((s) => slotCell(bySlot.get(s), s)).join('');
    el.innerHTML = `
      <div class="gear-top">${toggle}<span class="hint">passe o mouse num slot</span></div>
      <div class="doll">
        <div class="doll-col">${left}</div>
        <div class="doll-mid">
          <div class="doll-sigil">✠</div>
          <div class="doll-class">${esc(p.className)}</div>
          <div class="doll-prof">${esc(p.name)}</div>
        </div>
        <div class="doll-col">${right}${weapons}</div>
      </div>
      ${charms ? `<h3>Selo e talismãs</h3><div class="charms">${charms}</div>` : ''}
      ${legend}`;
  } else {
    el.innerHTML = `<div class="gear-top">${toggle}</div>` + legend + p.gear.map((g) => {
      const aspName = g.aspects[0] ? `<span class="aspname">${esc(g.aspects[0].name)}</span>` : '';
      return `
        <div class="gear-card ${g.rarity}">
          <div class="gear-head"><div><div class="slot-lbl">${esc(g.slotName)}</div><div class="iname">${esc(g.name)}</div></div>${aspName}</div>
          <div class="gear-body">${itemBody(g)}</div>
        </div>`;
    }).join('');
    for (const h of el.querySelectorAll('.gear-head')) h.addEventListener('click', () => h.parentElement.classList.toggle('collapsed'));
  }
  for (const b of el.querySelectorAll('.seg button')) b.addEventListener('click', () => { store.set('gearMode', b.dataset.mode); renderGear(); });
}

// ------------------------------------------------------------------ skills
function renderSkills() {
  const el = $('#tab-skills');
  const p = profile();
  if (!p) { el.innerHTML = ''; return; }
  const s = p.skills;
  const bar = s.bar.map((k, i) => `<div><small>${i < 4 ? 'Slot ' + (i + 1) : i === 4 ? 'Botão esq.' : 'Botão dir.'}</small>${esc(k.name)}</div>`).join('');
  const v = s.variants[ui.skillVariant] || s.variants[0];
  const sel = s.variants.length > 1 ? `<select id="skillVar">${s.variants.map((x, i) => `<option value="${i}" ${i === ui.skillVariant ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : '';
  const seq = v ? v.sequence.map((x) => {
    const range = x.count > 1 ? `${x.firstPoint}–${x.firstPoint + x.count - 1}` : `${x.firstPoint}`;
    return `<li class="${x.kind}"><span class="pt">${range}</span><span class="nm">${esc(x.label)}</span><span class="cnt">${x.count > 1 ? '×' + x.count : ''}</span></li>`;
  }).join('') : '';
  el.innerHTML = `
    ${bar ? `<h2>Barra de habilidades</h2>
    <div class="skillbar">${bar}</div>` : ''}
    <h2>Ordem dos pontos ${v ? `<small class="hint">(${v.totalPoints} pontos)</small>` : ''}</h2>
    ${sel}
    <ul class="seq">${seq || '<li>Sem árvore de habilidades.</li>'}</ul>`;
  $('#skillVar')?.addEventListener('change', (e) => { ui.skillVariant = +e.target.value; renderSkills(); });
}

// ------------------------------------------------------------------ filtro de itens
function renderFilter() {
  const el = $('#tab-filter');
  const m = ui.model;
  if (!m) { el.innerHTML = ''; return; }
  const filters = m.lootFilters || [];
  if (!filters.length) {
    el.innerHTML = ['Mobalytics', 'Infinity Builds'].includes(m.sourceName)
      ? `<div class="empty">Filtro de itens não vem nas builds do ${esc(m.sourceName)}.</div>`
      : `<div class="empty">Esta build não tem filtro de itens no ${esc(m.sourceName || 'Maxroll')}.<br><small>Tente ⟳ (atualizar) na lista de builds: o autor pode ter adicionado depois.</small></div>`;
    return;
  }
  el.innerHTML = `
    <h2>Filtro de itens da build</h2>
    <p class="hint">O ${esc(m.sourceName || 'Maxroll')} publica filtros prontos para esta build: eles destacam no chão os itens com os afixos certos e escondem o resto.
    Copie um código e importe no jogo, na tela de <b>filtro de itens</b> (opção de importar), colando com <b>Ctrl+V</b>.</p>
    ${filters.map((f, i) => `
      <div class="filter-card">
        <div class="filter-head">
          <div><div class="fname">${esc(f.name)}</div>${f.hint ? `<div class="fhint">${esc(f.hint)}</div>` : ''}</div>
          <button class="btn" data-copy="${i}">Copiar código</button>
        </div>
        ${f.rules.length ? `<details><summary>${f.rules.length} regras</summary><ol class="rules">${f.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ol></details>` : ''}
      </div>`).join('')}
    <p class="hint">Dica: os códigos mudam quando o autor atualiza a build. Use ⟳ na lista de builds para pegar a versão mais recente.</p>`;
  for (const b of el.querySelectorAll('[data-copy]')) {
    b.addEventListener('click', async () => {
      await d4.copy(filters[+b.dataset.copy].code);
      const old = b.textContent;
      b.textContent = 'Copiado ✓';
      b.disabled = true;
      setTimeout(() => { b.textContent = old; b.disabled = false; }, 1800);
    });
  }
}

// ------------------------------------------------------------------ builds/config
function renderBuildList() {
  $('#buildList').innerHTML = ui.builds.length ? ui.builds.map((b) => `
    <li class="${b.id === ui.currentId ? 'current' : ''}" data-id="${esc(b.id)}">
      <span class="bname" data-act="select"><b>${esc(b.name)}</b><small>${esc(b.className)} · ${SOURCE_NAMES[b.source] || 'Maxroll'} · ${fmtDate(b.updated)}</small></span>
      <button class="icon" data-act="refresh" title="Atualizar do ${SOURCE_NAMES[b.source] || 'Maxroll'}">⟳</button>
      <button class="icon" data-act="delete" title="Remover">🗑</button>
    </li>`).join('') : '<li class="hint">Nenhuma build ainda.</li>';
}

$('#buildList').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const id = e.target.closest('li')?.dataset.id;
  if (!act || !id) return;
  try {
    if (act === 'select') { const r = await d4.select(id); ui.currentId = r.currentId; setModel(r.model); showTab(ui.tab); }
    if (act === 'delete') { const r = await d4.remove(id); Object.assign(ui, { builds: r.builds, currentId: r.currentId }); setModel(r.model); showTab('builds'); }
    if (act === 'refresh') {
      msg('Atualizando…');
      const r = await d4.refresh(id);
      Object.assign(ui, { builds: r.builds, currentId: r.currentId });
      if (id === ui.currentId) setModel(r.model);
      showTab('builds'); msg('Build atualizada ✓', 'ok');
    }
  } catch (err) { msg(cleanErr(err), 'err'); }
});

function msg(text, cls = '') { const m = $('#importMsg'); m.textContent = text; m.className = 'msg ' + cls; }
const cleanErr = (err) => String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

$('#importForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = $('#importUrl').value.trim();
  if (!url) return;
  $('#importBtn').disabled = true;
  msg('Importando… (a primeira vez baixa ~15 MB de dados do jogo)');
  try {
    const r = await d4.importBuild(url);
    Object.assign(ui, { builds: r.builds, currentId: r.currentId });
    $('#importUrl').value = '';
    msg(r.missing ? `Importada: ${r.model.name} ✓ (${r.missing} nome(s) não reconhecido(s) aparecem em inglês)` : `Importada: ${r.model.name} ✓`, 'ok');
    ui.tab = 'paragon';
    setModel(r.model);
  } catch (err) { msg(cleanErr(err), 'err'); }
  $('#importBtn').disabled = false;
});

function renderSettings() {
  $('#localeSel').value = ui.settings.locale || 'pt-BR';
  $('#opacity').value = ui.settings.opacity ?? 0.92;
  const names = { toggle: 'Mostrar / ocultar', clickThrough: 'Travar clique (mouse atravessa)', next: 'Paragon: próximo objetivo feito', prev: 'Paragon: desfazer', tab: 'Trocar aba' };
  $('#hotkeyList').innerHTML = Object.entries(ui.hotkeys).map(([k, v]) => `<div class="hk"><span>${esc(names[k] || k)}</span><span class="kbd">${esc(v)}</span></div>`).join('');
}
$('#localeSel').addEventListener('change', async (e) => {
  msg('Trocando idioma…');
  try {
    const r = await d4.settings({ locale: e.target.value });
    ui.settings = r.settings;
    if (r.model) setModel(r.model);
    showTab('builds'); msg('Idioma alterado ✓', 'ok');
  } catch (err) { msg(cleanErr(err), 'err'); }
});
$('#opacity').addEventListener('input', (e) => d4.settings({ opacity: +e.target.value }));

// ------------------------------------------------------------------ topo / atalhos
$('#btnHide').addEventListener('click', () => d4.hide());
$('#btnBuilds').addEventListener('click', () => showTab($('#tab-builds').classList.contains('hidden') ? 'builds' : (ui.model ? ui.tab : 'builds')));
$('#btnLock').addEventListener('click', () => d4.setClickThrough(!document.body.classList.contains('locked')));
// Travado, a janela ignora o mouse, mas continua recebendo o movimento.
// Sobre o cadeado, pedimos ao processo principal para aceitar o clique.
let overLock = false;
document.addEventListener('mousemove', (e) => {
  if (!document.body.classList.contains('locked')) return;
  // travado: o botão de cadeado (ou o ícone, se recolhida) continua clicável
  const over = !!e.target.closest?.(document.body.classList.contains('collapsed') ? '#top' : '#btnLock');
  if (over !== overLock) { overLock = over; d4.hoverLock(over); }
});
document.addEventListener('mouseleave', () => { if (overLock) { overLock = false; d4.hoverLock(false); } });
$('#btnSource').addEventListener('click', () => ui.model && d4.open(ui.model.source));
$('#profileSel').addEventListener('change', (e) => {
  ui.profileIdx = +e.target.value;
  store.set(`profile:${ui.model.id}`, ui.profileIdx);
  ui.stepIdx = store.get(`step:${ui.model.id}:${ui.profileIdx}`, Math.max(0, profile().paragon.length - 1));
  ui.boardSel = null; ui.skillVariant = 0;
  renderParagon(); renderGear(); renderSkills();
});
for (const b of document.querySelectorAll('#tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));

function setLocked(on) {
  document.body.classList.toggle('locked', on);
  $('#btnLock').textContent = on ? '🔒' : '🔓';
  $('#btnLock').classList.toggle('on', on);
  $('#btnLock').title = on
    ? 'Travado: clique aqui (ou Ctrl+Shift+F) para destravar'
    : 'Travar: o mouse atravessa o overlay (Ctrl+Shift+F)';
  if (!on) overLock = false;
}
d4.on('clickThrough', setLocked);
d4.on('collapsed', (on) => document.body.classList.toggle('collapsed', !!on));

// barra de cima: arrastar move a janela; 2 cliques recolhem/expandem
const onBar = (e) => e.button === 0 && !e.target.closest('.win-btns');
$('#top').addEventListener('mousedown', (e) => { if (onBar(e)) { e.preventDefault(); d4.dragStart(); } });
window.addEventListener('mouseup', () => d4.dragEnd());
window.addEventListener('blur', () => d4.dragEnd());
$('#top').addEventListener('dblclick', (e) => { if (onBar(e)) d4.toggleCollapsed(); });

// ------------------------------------------------------------------ atualização
function renderUpdate(u) {
  const bar = $('#updateBar');
  if (!u || u.state === 'idle') { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  if (u.state === 'downloading') {
    bar.innerHTML = `Baixando a versão ${esc(u.version)}… ${u.percent || 0}%`;
  } else if (u.state === 'ready') {
    bar.innerHTML = `Versão ${esc(u.version)} pronta. <button class="btn" id="btnUpdate">Reiniciar e atualizar</button><small>ou instala sozinha ao fechar</small>`;
    $('#btnUpdate').addEventListener('click', () => d4.installUpdate());
  }
}
d4.on('update', renderUpdate);
d4.appInfo().then((i) => {
  $('#versionInfo').textContent = `D4 Overlay v${i.version} · atualiza sozinho pelo GitHub`;
  renderUpdate(i.update);
}).catch(() => {});
const SOURCE_NAMES = { maxroll: 'Maxroll', mobalytics: 'Mobalytics', d2core: 'DiabloCore', infinitybuilds: 'Infinity Builds' };
d4.on('status', (t) => { $('#status').textContent = t || ''; });
d4.on('hotkey', (k) => {
  if (!ui.model) return;
  if (k === 'next') advance(1);
  if (k === 'prev') advance(-1);
  if (k === 'tab') { const order = ['paragon', 'gear', 'skills', 'filter']; showTab(order[(order.indexOf(ui.tab) + 1) % order.length]); }
});
window.addEventListener('resize', () => { if (ui.tab === 'paragon') drawBoard(); });

boot().catch((e) => { $('#status').textContent = 'Erro: ' + e.message; });
