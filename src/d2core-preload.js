'use strict';
// Preload da janela escondida que abre o planner do d2core.
// O site busca a build numa função da nuvem (tcb-api.tencentcloudapi.com); aqui só
// "escutamos" a resposta que o próprio site recebe e a repassamos ao processo principal.
// (contextIsolation desligado só nesta janela, para enxergar o XMLHttpRequest da página;
// nada do Node é exposto à página.)
const { ipcRenderer } = require('electron');

const X = window.XMLHttpRequest;
const open = X.prototype.open;
const send = X.prototype.send;
X.prototype.open = function (method, url) {
  this.__d4url = String(url || '');
  return open.apply(this, arguments);
};
X.prototype.send = function (body) {
  if (/^https:\/\/tcb-api\.tencentcloudapi\.com\//.test(this.__d4url) && typeof body === 'string' && body.includes('function-planner-queryplandetail')) {
    this.addEventListener('load', () => {
      try { ipcRenderer.send('d2core:plan', String(this.responseText || '')); } catch { /* janela fechando */ }
    });
  }
  return send.apply(this, arguments);
};
