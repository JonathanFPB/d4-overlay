'use strict';
// D4 Overlay — processo principal do Electron.
// O overlay é só uma janela transparente "sempre por cima": não lê memória,
// não injeta nada e não interage com o processo do jogo.
const { app, BrowserWindow, globalShortcut, ipcMain, Tray, Menu, nativeImage, screen, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { iconPNG } = require('./lib/icon');
const { loadGameData, fetchCached } = require('./lib/gamedata');
const { importBuild: importMaxroll, buildModel } = require('./lib/maxroll');
const mobalytics = require('./lib/mobalytics');
const d2core = require('./lib/d2core');
const infinitybuilds = require('./lib/infinitybuilds');

const HOTKEYS = {
  toggle: 'Control+Shift+D',      // mostrar/ocultar
  clickThrough: 'Control+Shift+F', // travar (mouse atravessa) / destravar
  next: 'Control+Shift+N',        // marcar próximo waypoint do paragon como feito
  prev: 'Control+Shift+B',        // desfazer último waypoint
  tab: 'Control+Shift+T',         // alternar aba
};

let win = null;
let tray = null;
let gd = null;
let gdLocale = null;
let clickThrough = false;
const modelCache = new Map();

// ------------------------------------------------------------ storage
const storePath = () => path.join(app.getPath('userData'), 'store.json');
const cacheDir = () => path.join(app.getPath('userData'), 'gamedata');
const defaultStore = { settings: { locale: 'pt-BR', opacity: 0.92, bounds: null }, builds: [], currentId: null };

function readStore() {
  try { return { ...defaultStore, ...JSON.parse(fs.readFileSync(storePath(), 'utf8')) }; } catch { return structuredClone(defaultStore); }
}
function writeStore(s) {
  fs.mkdirSync(path.dirname(storePath()), { recursive: true });
  fs.writeFileSync(storePath(), JSON.stringify(s));
}
let store = null;

async function ensureGameData() {
  const loc = store.settings.locale;
  if (!gd || gdLocale !== loc) {
    send('status', 'Carregando dados do jogo…');
    gd = await loadGameData(cacheDir(), loc);
    gdLocale = loc;
    modelCache.clear();
    send('status', '');
  }
  return gd;
}

// textos em inglês: o Mobalytics identifica tudo pelo nome em inglês
let enStrings = null;
async function englishStrings() {
  if (store.settings.locale === 'en-US') return gd.s;
  if (!enStrings) enStrings = JSON.parse(await fetchCached('data.enus.json', cacheDir()));
  return enStrings;
}

// d2core: a build vem de uma função na nuvem que só o próprio site chama. Abrimos a
// página numa janela escondida (como um navegador) e pegamos a resposta que ela recebe.
function fetchD2corePlan(bd) {
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({
      show: false,
      width: 1200,
      height: 900,
      webPreferences: {
        partition: 'd2core',
        preload: path.join(__dirname, 'd2core-preload.js'),
        contextIsolation: false, // só nesta janela: o preload precisa ver o XMLHttpRequest da página
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    w.webContents.setAudioMuted(true);
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', (e, url) => { if (!/^https:\/\/(www\.)?d2core\.com\//.test(url)) e.preventDefault(); });
    let done = false;
    const finish = (err, plan) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ipcMain.removeListener('d2core:plan', onPlan);
      if (!w.isDestroyed()) w.destroy();
      err ? reject(err) : resolve(plan);
    };
    const onPlan = (e, text) => {
      if (e.sender !== w.webContents) return;
      try {
        const r = JSON.parse(text);
        const data = JSON.parse(r?.data?.response_data || 'null');
        if (!data?.data?.variants) return finish(new Error('O d2core não devolveu essa build (código errado ou build privada?).'));
        finish(null, data.data);
      } catch { finish(new Error('Resposta do d2core em formato inesperado.')); }
    };
    ipcMain.on('d2core:plan', onPlan);
    const timer = setTimeout(() => finish(new Error('O d2core demorou demais para responder. Tente de novo.')), 45000);
    w.loadURL(`https://www.d2core.com/d4/planner?bd=${encodeURIComponent(bd)}&lang=enUS`).catch(() => {});
  });
}

/** Importa de qualquer fonte suportada (Maxroll, Mobalytics, d2core ou códigos do Infinity Builds). */
async function importAny(input) {
  await ensureGameData();
  if (infinitybuilds.isInfinityBuilds(input)) {
    let r = infinitybuilds.convert(gd, input);
    // colou só algumas abas? junta com as que já estavam salvas desta mesma build
    const prev = store.builds.find((b) => b.id === r.raw.id)?.ref?.codes;
    if (prev && Object.keys(prev).some((k) => !r.tabs[k])) {
      r = infinitybuilds.convert(gd, Object.values({ ...prev, ...r.tabs }).join(' '));
    }
    if (r.missing.length) console.warn('infinitybuilds: sem correspondência:', r.missing.join(', '));
    const ref = { source: 'infinitybuilds', guideUrl: 'https://infinitybuilds.gg/', codes: r.tabs };
    return { raw: r.raw, ref, model: buildModel(gd, r.raw, ref), missing: r.missing };
  }
  if (d2core.isD2core(input)) {
    const ref = d2core.parseLink(input);
    send('status', 'Abrindo a build no d2core… (pode levar uns segundos)');
    try {
      const plan = await fetchD2corePlan(ref.bd);
      const { raw, missing } = d2core.convert(gd, await englishStrings(), plan, ref);
      if (missing.length) console.warn('d2core: sem correspondência:', missing.join(', '));
      const r = { source: 'd2core', guideUrl: `https://www.d2core.com/d4/planner?bd=${ref.bd}${ref.variant ? `&var=${ref.variant}` : ''}`, bd: ref.bd };
      return { raw, ref: r, model: buildModel(gd, raw, r), missing };
    } finally { send('status', ''); }
  }
  if (mobalytics.isMobalytics(input)) {
    send('status', 'Lendo a build do Mobalytics…');
    try {
      const { raw, ref, missing } = await mobalytics.importBuild(gd, await englishStrings(), input);
      if (missing.length) console.warn('mobalytics: sem correspondência:', missing.join(', '));
      return { raw, ref, model: buildModel(gd, raw, ref), missing };
    } finally { send('status', ''); }
  }
  return importMaxroll(gd, input);
}

async function getModel(id) {
  if (!id) return null;
  if (modelCache.has(id)) return modelCache.get(id);
  const b = store.builds.find((x) => x.id === id);
  if (!b) return null;
  await ensureGameData();
  const model = buildModel(gd, b.raw, b.ref);
  modelCache.set(id, model);
  return model;
}

function buildList() {
  return store.builds.map((b) => ({ id: b.id, name: b.raw.name, className: b.raw.class, updated: b.raw.date, importedAt: b.importedAt, source: b.raw.source || 'maxroll' }));
}

// ------------------------------------------------------------ window
function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const b = store.settings.bounds || { width: 460, height: Math.min(900, wa.height - 40), x: wa.x + wa.width - 480, y: wa.y + 20 };
  win = new BrowserWindow({
    ...b,
    minWidth: 340,
    minHeight: 300,
    frame: false,
    transparent: true,
    resizable: true,
    maximizable: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    hasShadow: false,
    title: 'D4 Overlay',
    icon: makeIcon(256),
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  win.setOpacity(store.settings.opacity);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.on('moved', saveBounds);
  win.on('resized', saveBounds);
  win.webContents.once('did-finish-load', () => { if (store.settings.collapsed) setCollapsed(true); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (OPEN_OK.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function saveBounds() {
  if (collapsed) {
    // recolhida: a janela é só o ícone; guarda onde ele está e mantém o tamanho cheio salvo
    const [x, y] = win.getPosition();
    store.settings.iconPos = { x, y };
  } else {
    store.settings.bounds = win.getBounds();
  }
  writeStore(store);
}

// Arrastar pela barra de cima: feito pelo app (e não pela área de arrastar do
// Windows) para a página receber o duplo clique que recolhe/expande.
let drag = null;
function dragStart() {
  if (drag || !win) return;
  const c = screen.getCursorScreenPoint();
  const b = win.getBounds();
  const follow = () => {
    const p = screen.getCursorScreenPoint();
    const x = b.x + p.x - c.x, y = b.y + p.y - c.y;
    if (x !== drag.x || y !== drag.y) { drag.x = x; drag.y = y; win.setBounds({ x, y, width: b.width, height: b.height }); }
  };
  drag = { x: b.x, y: b.y, timer: setInterval(follow, 10) };
}
function dragEnd() {
  if (!drag) return;
  clearInterval(drag.timer);
  drag = null;
  saveBounds();
}

// Recolhida: a janela vira só o ícone (✠) com a borda. Na primeira vez, fica
// onde o ícone da barra estava; depois, volta para onde o ícone foi deixado.
// Ao expandir, volta exatamente para a posição e o tamanho de antes.
let collapsed = false;
let collapsing = false;
let fullBounds = null;
const ICON_SIZE = 42;
const COLLAPSED_OPACITY = 0.75;

// o ícone ainda está numa tela que existe? (ex.: monitor desconectado)
function onScreen(pos) {
  return !!pos && screen.getAllDisplays().some(({ workArea: a }) =>
    pos.x + ICON_SIZE / 2 >= a.x && pos.x + ICON_SIZE / 2 < a.x + a.width &&
    pos.y + ICON_SIZE / 2 >= a.y && pos.y + ICON_SIZE / 2 < a.y + a.height);
}

async function setCollapsed(on) {
  if (!win || win.isDestroyed() || on === collapsed || collapsing) return;
  collapsing = true;
  try {
    if (on) {
      fullBounds = win.getBounds();
      // o ícone volta para onde ele estava da última vez
      let pos = onScreen(store.settings.iconPos) ? store.settings.iconPos : null;
      if (!pos) {
        // centro do ícone na tela, para o ícone recolhido ficar exatamente onde ele já estava
        let c = { x: 30, y: 28 };
        try { c = await win.webContents.executeJavaScript("(() => { const r = document.querySelector('#top .sigil').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()"); } catch {}
        if (win.isDestroyed()) return;
        pos = { x: Math.round(fullBounds.x + c.x - ICON_SIZE / 2), y: Math.round(fullBounds.y + c.y - ICON_SIZE / 2) };
      }
      collapsed = true;
      send('collapsed', true);
      win.setResizable(false);
      win.setMinimumSize(ICON_SIZE, ICON_SIZE);
      win.setBounds({ x: pos.x, y: pos.y, width: ICON_SIZE, height: ICON_SIZE });
      win.setOpacity(Math.min(store.settings.opacity, COLLAPSED_OPACITY));
      store.settings.iconPos = pos;
    } else {
      collapsed = false;
      const b = fullBounds || store.settings.bounds;
      win.setMinimumSize(340, 300);
      win.setResizable(true);
      if (b) win.setBounds(b);
      win.setOpacity(store.settings.opacity);
      send('collapsed', false);
    }
    store.settings.collapsed = collapsed;
    writeStore(store);
  } finally { collapsing = false; }
}
function toggleCollapsed() { setCollapsed(!collapsed); }

function setClickThrough(on) {
  clickThrough = on;
  // forward: true continua enviando o movimento do mouse para a página, que
  // reativa o clique quando o cursor passa sobre o botão de destravar
  win.setIgnoreMouseEvents(on, { forward: true });
  send('clickThrough', on);
  updateTray();
}

function toggleVisible() {
  if (win.isVisible()) win.hide();
  else { win.showInactive(); win.setAlwaysOnTop(true, 'screen-saver'); }
  updateTray();
}

// Ícone desenhado em código (src/lib/icon.js); o mesmo desenho gera o assets/icon.ico.
function makeIcon(size = 32) {
  return nativeImage.createFromBuffer(iconPNG(size));
}

function updateTray() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: win?.isVisible() ? `Ocultar (${HOTKEYS.toggle})` : `Mostrar (${HOTKEYS.toggle})`, click: toggleVisible },
    { label: `Travar clique (${HOTKEYS.clickThrough})`, type: 'checkbox', checked: clickThrough, click: () => setClickThrough(!clickThrough) },
    { type: 'separator' },
    { label: 'Resetar posição da janela', click: async () => { await setCollapsed(false); const wa = screen.getPrimaryDisplay().workArea; win.setBounds({ width: 460, height: Math.min(900, wa.height - 40), x: wa.x + wa.width - 480, y: wa.y + 20 }); win.show(); } },
    { label: 'Sair', click: () => app.quit() },
  ]));
}

// ------------------------------------------------------------ IPC
ipcMain.handle('state', async () => {
  const model = await getModel(store.currentId).catch((e) => { send('status', 'Erro: ' + e.message); return null; });
  return { settings: store.settings, builds: buildList(), currentId: store.currentId, model, hotkeys: HOTKEYS, clickThrough };
});

ipcMain.handle('import', async (_e, input) => {
  const { raw, ref, model, missing } = await importAny(input);
  const existing = store.builds.findIndex((b) => b.id === raw.id);
  const entry = { id: raw.id, raw, ref, importedAt: Date.now() };
  if (existing >= 0) store.builds[existing] = entry; else store.builds.unshift(entry);
  store.currentId = raw.id;
  writeStore(store);
  modelCache.set(raw.id, model);
  return { builds: buildList(), currentId: raw.id, model, missing: missing?.length || 0 };
});

ipcMain.handle('refresh', async (_e, id) => {
  const b = store.builds.find((x) => x.id === id);
  if (!b) throw new Error('Build não encontrada.');
  modelCache.delete(id);
  const { raw, ref, model } = await importAny(b.ref?.codes ? Object.values(b.ref.codes).join(' ') : b.ref?.guideUrl || id);
  Object.assign(b, { raw, ref: { ...b.ref, ...ref }, importedAt: Date.now() });
  writeStore(store);
  modelCache.set(id, model);
  return { builds: buildList(), currentId: store.currentId, model };
});

ipcMain.handle('select', async (_e, id) => {
  store.currentId = id;
  writeStore(store);
  return { currentId: id, model: await getModel(id) };
});

ipcMain.handle('delete', async (_e, id) => {
  store.builds = store.builds.filter((b) => b.id !== id);
  modelCache.delete(id);
  if (store.currentId === id) store.currentId = store.builds[0]?.id || null;
  writeStore(store);
  return { builds: buildList(), currentId: store.currentId, model: await getModel(store.currentId) };
});

ipcMain.handle('settings', async (_e, patch) => {
  const localeChanged = patch.locale && patch.locale !== store.settings.locale;
  store.settings = { ...store.settings, ...patch };
  writeStore(store);
  if (patch.opacity != null && !collapsed) win.setOpacity(Math.min(1, Math.max(0.3, patch.opacity)));
  if (localeChanged) { gd = null; enStrings = null; modelCache.clear(); }
  return { settings: store.settings, model: localeChanged ? await getModel(store.currentId) : undefined };
});

// ------------------------------------------------------------ atualização automática
// Só no app instalado: confere a última versão publicada no GitHub (Releases),
// baixa em segundo plano e instala ao fechar (ou na hora, se o usuário pedir).
let updateState = { state: 'idle' };
function setUpdate(s) { updateState = s; send('update', s); }

function initAutoUpdate() {
  if (!app.isPackaged) return;
  let autoUpdater;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => console.log('update: verificando…'));
  autoUpdater.on('update-not-available', (i) => console.log('update: já está na última versão', i?.version));
  autoUpdater.on('update-available', (i) => setUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => setUpdate({ ...updateState, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => { console.warn('update:', e?.message); if (updateState.state === 'downloading') setUpdate({ state: 'idle' }); });
  ipcMain.on('installUpdate', () => { if (updateState.state === 'ready') autoUpdater.quitAndInstall(true, true); });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 5000);
  setInterval(check, 4 * 60 * 60 * 1000); // e a cada 4h, para quem deixa aberto
}

ipcMain.handle('appInfo', () => ({ version: app.getVersion(), update: updateState }));
ipcMain.on('toggleCollapsed', () => toggleCollapsed());
ipcMain.on('dragStart', dragStart);
ipcMain.on('dragEnd', dragEnd);
ipcMain.on('hide', () => { win.hide(); updateTray(); });
ipcMain.on('clickThrough', (_e, on) => setClickThrough(!!on));
// copia o código do filtro para a área de transferência (o usuário cola no jogo)
ipcMain.handle('copy', (_e, text) => { if (typeof text === 'string' && text.length < 100000) clipboard.writeText(text); return true; });
// travado: o cursor sobre o botão de cadeado deixa a janela clicável só ali
ipcMain.on('hoverLock', (_e, over) => {
  if (clickThrough) win.setIgnoreMouseEvents(!over, { forward: true });
});
const OPEN_OK = /^https:\/\/(www\.)?(maxroll\.gg|mobalytics\.gg|d2core\.com|infinitybuilds\.gg)\//;
ipcMain.on('open', (_e, url) => { if (OPEN_OK.test(url)) shell.openExternal(url); });

// ------------------------------------------------------------ app
// autoteste roda isolado (pasta própria), sem disputar com o overlay instalado
if (process.env.D4_SHOT) app.setPath('userData', path.join(process.env.D4_SHOT, 'userdata'));
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });

app.whenReady().then(() => {
  store = readStore();
  createWindow();
  tray = new Tray(makeIcon());
  tray.setToolTip('D4 Overlay');
  tray.on('click', toggleVisible);
  updateTray();

  const reg = (key, fn) => { if (!globalShortcut.register(key, fn)) console.warn('Atalho em uso:', key); };
  reg(HOTKEYS.toggle, toggleVisible);
  reg(HOTKEYS.clickThrough, () => setClickThrough(!clickThrough));
  reg(HOTKEYS.next, () => send('hotkey', 'next'));
  reg(HOTKEYS.prev, () => send('hotkey', 'prev'));
  reg(HOTKEYS.tab, () => send('hotkey', 'tab'));
  initAutoUpdate();
});

// Modo de autoteste (desenvolvimento): D4_SHOT=<pasta> [D4_IMPORT=<link>] npm start
// Importa a build, tira print de cada aba e fecha.
if (process.env.D4_SHOT) {
  app.whenReady().then(async () => {
    const out = process.env.D4_SHOT;
    fs.mkdirSync(out, { recursive: true });
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    const run = (js) => win.webContents.executeJavaScript(js);
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    try {
      if (process.env.D4_IMPORT) {
        await run(`document.querySelector('#importUrl').value=${JSON.stringify(process.env.D4_IMPORT)};document.querySelector('#importForm').requestSubmit();`);
        for (let i = 0; i < 120 && !(await run(`!!document.querySelector('#importMsg.ok, #importMsg.err')`)); i++) await wait(500);
        console.log('import:', await run(`document.querySelector('#importMsg').textContent`));
      }
      for (const tab of (process.env.D4_TABS || 'paragon,gear,skills,builds').split(',')) {
        await run(tab === 'builds' ? `document.querySelector('#btnBuilds').click()` : `document.querySelector('#tabs [data-tab=${tab}]').click()`);
        if (process.env.D4_JS) await run(process.env.D4_JS);
        await wait(400);
        fs.writeFileSync(path.join(out, `${tab}.png`), (await win.webContents.capturePage()).toPNG());
      }
      const errs = await run(`document.querySelector('#status').textContent`);
      if (errs) console.log('status:', errs);
    } catch (e) { console.error('autotest:', e); }
    app.quit();
  });
}

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
