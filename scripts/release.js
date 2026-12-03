'use strict';
// Publica uma nova versão no GitHub Releases (os apps instalados se atualizam sozinhos).
// Uso: npm run release -- [patch|minor|major]   (padrão: patch → 0.1.0 vira 0.1.1)
// Requer: GitHub CLI logado (gh auth login).
const { execSync } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const run = (cmd, opts = {}) => execSync(cmd, { cwd: root, stdio: 'inherit', ...opts });
const out = (cmd) => execSync(cmd, { cwd: root, encoding: 'utf8' }).trim();

const bump = process.argv[2] || 'patch';
if (!['patch', 'minor', 'major'].includes(bump)) {
  console.error('Use: npm run release -- patch|minor|major');
  process.exit(1);
}

// gh pode não estar no PATH em terminais abertos antes da instalação
const fs = require('fs');
const GH = ['C:\\Program Files\\GitHub CLI\\gh.exe'].find((p) => fs.existsSync(p)) ? '"C:\\Program Files\\GitHub CLI\\gh.exe"' : 'gh';

let token;
try { token = out(`${GH} auth token`); } catch {
  console.error('GitHub CLI não está logado. Rode: gh auth login');
  process.exit(1);
}

// 1) sobe a versão no package.json (sem criar tag do git; o electron-builder cria a release)
run(`npm version ${bump} --no-git-tag-version`);
const version = require(path.join(root, 'package.json')).version;
console.log(`\n== Publicando v${version}\n`);

// 2) registra a versão no git e envia o código + tag (o GitHub exige a tag antes da release)
run('node scripts/make-icon.js');
run('git add -A');
run(`git commit -m "Versão ${version}"`);
run(`git tag v${version}`);
run(`git push origin HEAD v${version}`);

// 3) gera o instalador do zero (dist limpa, para não sobrar latest.yml de outra versão)...
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true });
run('npx electron-builder --win nsis --publish never');

// 4) ...e publica no GitHub Releases com os 3 arquivos de uma vez (exe, blockmap e o
// latest.yml que o atualizador lê). Publicar pelo próprio electron-builder às vezes
// cria a release em duplicidade e aborta antes de enviar o latest.yml.
const files = [`D4-Overlay-Setup-${version}.exe`, `D4-Overlay-Setup-${version}.exe.blockmap`, 'latest.yml']
  .map((f) => `"dist/${f}"`).join(' ');
const latest = fs.readFileSync(path.join(root, 'dist', 'latest.yml'), 'utf8');
if (!latest.includes(`version: ${version}`)) throw new Error('latest.yml não corresponde à versão ' + version);
run(`${GH} release create v${version} ${files} --title "${version}" --notes "Versão ${version}"`, { env: { ...process.env, GH_TOKEN: token } });
console.log(`\n✔ v${version} publicada. Os apps instalados vão atualizar sozinhos na próxima abertura.`);
