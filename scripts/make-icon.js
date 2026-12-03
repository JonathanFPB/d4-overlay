'use strict';
// Gera assets/icon.ico (para atalhos do Windows) e assets/icon.png a partir do desenho em src/lib/icon.js
const fs = require('fs');
const path = require('path');
const { iconICO, iconPNG } = require('../src/lib/icon');

const out = path.join(__dirname, '..', 'assets');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon.ico'), iconICO());
fs.writeFileSync(path.join(out, 'icon.png'), iconPNG(256));
console.log('Gerado:', path.join(out, 'icon.ico'));
