'use strict';
// Uso: node scripts/test-import.js [link-do-maxroll] [pt-BR|en-US]
const path = require('path');
const fs = require('fs');
const { loadGameData } = require('../src/lib/gamedata');
const { importBuild } = require('../src/lib/maxroll');

const strip = (h) => String(h || '').replace(/<br>/g, ' / ').replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

(async () => {
  const url = process.argv[2] || 'https://maxroll.gg/d4/build-guides/dance-of-knives-rogue-guide#paragon-header';
  const locale = process.argv[3] || 'pt-BR';
  const gd = await loadGameData(path.join(__dirname, '..', 'cache'), locale);
  const { model } = await importBuild(gd, url);
  fs.writeFileSync(path.join(__dirname, '..', 'cache', 'last-model.json'), JSON.stringify(model, null, 1));

  console.log(`${model.name} (${model.className}) — ${model.profiles.length} perfis, ativo=${model.activeProfile}`);
  const p = model.profiles[model.activeProfile];
  console.log(`\n=== Perfil: ${p.name}`);
  console.log('Barra:', p.skills.bar.map((s) => s.name).join(' | '));
  for (const v of p.skills.variants) {
    console.log(`Árvore "${v.name}" (${v.totalPoints} pts):`);
    for (const s of v.sequence.slice(0, 12)) console.log(`  ${s.firstPoint}. ${s.label} x${s.count} [${s.kind}]`);
  }

  console.log('\n=== Equipamento');
  for (const g of p.gear) {
    console.log(`[${g.slotName}] ${g.name} (${g.rarity}${g.typeName ? ', ' + g.typeName : ''})`);
    if (g.uniquePower) console.log('   ÚNICO:', strip(g.uniquePower).slice(0, 140));
    for (const a of g.aspects) console.log('   ASPECTO', a.name, '→', strip(a.html).slice(0, 120));
    for (const e of g.explicits) console.log(`   ${e.greater ? '★' : '-'} ${strip(e.html)}${e.masterwork ? '  (MW)' : ''}`);
    for (const t of g.tempered) console.log(`   T ${strip(t.html)}`);
    if (g.sockets.length) console.log('   Engastes:', g.sockets.join(', '));
  }

  console.log('\n=== Paragon');
  for (const st of p.paragon) {
    console.log(`Etapa "${st.name}" — ${st.totalPoints} pontos`);
    for (const b of st.boards) console.log(`  ${b.name} rot=${b.rotation} pos=${b.position.x},${b.position.y} glifo=${b.glyph?.name} ${b.glyph?.level} (${b.points} pts)`);
    // conectividade: todos os nós alocados devem formar um único grupo
    const set = new Set();
    for (const b of st.boards) for (const c of b.cells) if (c.allocated) set.add(`${c.gx},${c.gy}`);
    const seen = new Set();
    let comps = 0;
    for (const k of set) {
      if (seen.has(k)) continue;
      comps++;
      const q = [k]; seen.add(k);
      while (q.length) {
        const [x, y] = q.pop().split(',').map(Number);
        for (const n of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`]) if (set.has(n) && !seen.has(n)) { seen.add(n); q.push(n); }
      }
    }
    console.log(`  componentes conectados: ${comps} ${comps === 1 ? '✔' : '✘ (rotação/posição errada?)'}`);
    for (const r of st.route) console.log(`  ${r.n}. [${r.boardName}] ${r.title} (${r.kind || 'fill'}) +${r.points} → ${r.totalAfter}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
