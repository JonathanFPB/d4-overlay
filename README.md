# D4 Overlay

Overlay para Diablo IV que importa builds do **Maxroll**, do **Mobalytics** ou do **DiabloCore** (d2core.com) e mostra, por cima do jogo:

- **Paragon**: rota passo a passo (os objetivos numerados do Maxroll), quantos pontos gastar até cada um, o tabuleiro desenhado na rotação certa e o glifo de cada tabuleiro. Dá para marcar o progresso por atalho, sem sair do jogo.
- **Equipamento**: por slot, aspecto/poder único, afixos (★ = afixo maior, `OP` = prioridade de obra-prima), têmpera e engastes.
- **Habilidades**: barra de skills e a ordem dos pontos na árvore, incluindo os modificadores.

Os textos vêm em **pt-BR** ou inglês, com os mesmos dados que o planner do Maxroll usa.

## Como usar

```powershell
npm install
npm start
```

1. Clique em ⚙ e cole um link do Maxroll, de guia (`maxroll.gg/d4/build-guides/...`) ou de planner (`maxroll.gg/d4/planner/...`), de uma build do Mobalytics (`mobalytics.gg/diablo-4/builds/...`) ou de um planner do DiabloCore (`d2core.com/d4/planner?bd=...`).
2. Escolha a variante da build (Starter, Endgame, Pushing…) no seletor do topo.
3. Jogue com o Diablo IV em **Tela cheia em janela** (borderless). Em tela cheia exclusiva nenhum overlay aparece.

### Atalhos

| Atalho | Ação |
|---|---|
| `Ctrl+Shift+D` | Mostrar / ocultar |
| `Ctrl+Shift+F` | Travar: o mouse atravessa o overlay (para jogar com ele visível) |
| `Ctrl+Shift+N` | Paragon: marcar o próximo objetivo como feito |
| `Ctrl+Shift+B` | Paragon: desfazer |
| `Ctrl+Shift+T` | Trocar aba |

O ícone na bandeja do Windows também mostra, oculta, destrava e fecha o app.

## É seguro?

O overlay é só uma janela transparente "sempre por cima". Ele **não** lê a memória do jogo, não injeta nada e não envia comandos ao jogo. Os únicos acessos à rede são ao Maxroll, ao Mobalytics e ao DiabloCore, para baixar a build e os dados do jogo.

## Estrutura

- `src/main.js`: janela, atalhos, bandeja, armazenamento (`%APPDATA%/d4overlay/store.json`)
- `src/lib/maxroll.js`: importa a build e monta o modelo (equipamento, habilidades, rota do paragon)
- `src/lib/mobalytics.js`: importa do Mobalytics e converte para o formato do Maxroll (casando os nomes em inglês com os dados do jogo)
- `src/lib/d2core.js` e `src/d2core-preload.js`: importa do DiabloCore (d2core.com)
- `src/lib/gamedata.js`: baixa e mantém em cache os dados do jogo (revalida a cada 12h)
- `src/lib/text.js`: converte os templates de texto do jogo em HTML
- `src/renderer/`: interface

### Desenvolvimento

```powershell
npm run test:import -- "https://maxroll.gg/d4/build-guides/dance-of-knives-rogue-guide"
```

Imprime a build importada no terminal e verifica se o paragon está conectado.

## Limitações conhecidas

- Usa a API pública e não oficial do planner do Maxroll. Se o Maxroll mudar o formato, o importador precisa de ajuste.
- Do Mobalytics, usa a API interna do site (não oficial). As builds de lá não trazem os valores dos afixos, só quais usar; nomes que não casarem com os dados do jogo aparecem em inglês, em itálico.
- Do DiabloCore, a build vem de uma função na nuvem que só o próprio site chama; o overlay abre a página do planner numa janela escondida, como um navegador, e lê a resposta que ela recebe. Leva alguns segundos. O DiabloCore não guarda a ordem dos pontos do paragon, então a rota é sugerida (nós raros, lendário e encaixe de glifo, do mais perto para o mais longe).
- Os bônus de conjunto do Selo Horádrico mostram `#` no lugar de números, porque esses valores dependem do personagem.
- A contagem de pontos entre objetivos é calculada pelo menor caminho entre os nós marcados na build, então pode diferir em 1–2 pontos da ordem que o autor imaginou.
