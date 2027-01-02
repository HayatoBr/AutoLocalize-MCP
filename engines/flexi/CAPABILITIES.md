# Capacidades da engine Flexi 3.0 (`.package` PCK0)

Catálogo de consulta rápida: **sintoma/superfície → script → como funciona / restrição**.
Referência: **Wushu Chronicles 2** (Steam, `wlz2/01_client/res/*.package`, PCK0 **v16** com
índice em texto claro). `detect_engine` ainda devolve `unknown`; o projeto declara
`engine: "flexi"` na mão.

## 1. Container `.package` (PCK0 v16)

- Cabeçalho 20 B: `PCK0` · `u16 version=16 @4` · `u32 patchVersion @6` · `u8 flag1 @10` ·
  `u32 totalFiles @0x0b` · `u32 indexSize/dataOffset @0x0f` · `u8 flag2 @0x13`.
- Índice não é criptografado nem comprimido; entradas consecutivas de tamanho variável:
  `u16 recLen` · `u64 offset` · `u32 dsize` · `u32 csize` · 7 B data/hora · `u16 flag` ·
  nome NUL (ASCII/GBK). `recLen = 27 + len(nome) + 1`.
- Payload: `zstd` quando `csize != dsize`; **cru** quando `csize == dsize` (o rebuild preserva
  o modo original de cada entrada; entradas não alteradas são copiadas byte a byte).
- `scripts/flexi-package.mjs` (`probe`, `list`, `extract`, `selftest`) lê/grava o pacote;
  `buildPackage` recalcula offsets e `verifyPackage` relê cada entrada.

## 2. Superfícies de texto

| Superfície | Script / regra | Como funciona | Restrição |
| --- | --- | --- | --- |
| `res/text/chineses/*.idres` e `res/text/chinesesyy/*.idres` | `scripts/flexi-extract.mjs` | UTF-8 (BOM, CRLF), linhas `chave=valor`, comentários `//`; 16.180 registros com CJK (15.548 + 752 chaves) | arquivo reescrito inteiro (sem slot fixo); preservar tags `<font>/<img>/<center>` e `{@N:tipo}`; valores sem CJK (sólidos/placeholders) ficam fora |
| `res/skin/**.xml` | allowlist `XML_RULES` (`prop@Text`, `prop@HtmlText`) | texto fixo de controles nas telas (1.142 + 82 com CJK) | XMLs de skin podem ser GBK; ao traduzir com acento o arquivo é convertido para UTF-8 (declaração atualizada) |
| `res/share/**.xml` | allowlist `XML_RULES` em `scripts/flexi-text.mjs` | atributos exibidos: `menu@Name` (npc_menu), `property@Name/Desc` (skill/buff, rule/newschool, item, modifypack...), `property@ShowName` (skill/keyboard_transfer.xml, nomes das teclas do menu Controles), `data@Name` (talenttree), `guide`/`struct`/`ai`/`columns` ficam **fora** (nota de editor) | comentários `<!-- -->` e atributos técnicos não entram; 10.553 registros UTF-8 + 565 em 19 XML GBK |

Strings de UI fixas no código (`01_client/bin/windows/*/fx_game_logic.dll`, UTF-16LE) não passam pelos pacotes: títulos como `移动控制`/`功能控制` do menu Controles podem ser trocados in-place por texto PT-BR do mesmo tamanho em bytes (slot com terminador, sem mudar o tamanho do arquivo); guardar o `.dll` original em `06_build/_backup_jogo_original/`.
| `res/ini/**.xml` | allowlist (`face`, `title`, `map`, `mainhall_active`, `gui*`) | rótulos de criação de personagem/títulos/mapas | `.ini` desta instalação só tem CJK em comentários (`fight_word.ini`, `quality_level.ini`) → não gera registro |
| `res/text/chineset/*`, `res/text/english/*`, `nickname/*.csv`, `res/default/text/zh_cn` | — | tradicional inativo, pivô EN legado desalinhado, pools de nomes aleatórios, texto do editor/engine | fora da tradução nesta etapa |
| `res_1.package` (fontes) | `scripts/flexi-font-patch.py` + `scripts/flexi-font-build.mjs` | glifos acentuados de `SGktjw.ttf`/`SGdbs_GBK.ttf`/`sghtjw2.ttf`/`sgshjw.ttf` (`font/` e `fonts/`) não existiam ou tinham avanço de largura cheia; o script redesenha cada acento a partir do doador `fonts/wrya.ttf` na caixa do glifo base e com o avanço do base; exceção: `í`/`ì` nativos (base `i`) só são deslocados para o centro do avanço base, porque o doador esticado na caixa estreita do "i" virava um bloco largo. Símbolos sem decomposição (`ª º – — aspas “ ” …`) são copiados do doador com escala uniforme (`upm` destino ÷ doador) e avanço proporcional — sem eles o motor desenha glifos errados empilhados em coluna vertical (nomes de habilidade `… – …` do Golpes) | `fzcy_gbk.ttf`/`sgszjw.ttf` fora: `hmtx` truncado em 2 B quebra o save do `fontTools`; `res_2_1.package` tem texturas de UI com CJK queimado (botões do menu `gui/dl/*.png` já refeitos com PIL/fonte de pincel) |

## 3. Estouro de largura (caixas de texto)

- A UI do Flexi define geometria em XML de skin:
  `<control name="lbl_x" entity="Label"><prop Width="655" Height="252" Left="46" .../></control>`.
- `scripts/flexi-build.mjs` NÃO alarga controles só de imagem/fundo (com `BackImage/NormalImage/...`,
  entity `Button`, ou nome com `item/icon/img/image/pic/picture/cover/background/bg/btn/button/effect/ani/frame`):
  antes o fator levava ícones do Golpes 136→184 e `Background` 1920→2592. Textos de runtime sem
  placeholder (descrições, valores) continuam a receber o fator. Controles em `res/skin/**.xml` e nas duas dicas de item em XML de skin
  (`res/skin/form_equip/itemtips_*.ui`): `Width *= factor` (padrão **1.35**), limitado
  à largura do controle pai; centralizado (`HAnchor=Center` ou `0.5/0.5`): `Left -= Δ/2` e
  `Right -= Δ/2`; alinhado à direita: `Left -= Δ`; à esquerda: `Right -= Δ`.
- `MultiTextBox` também é alargado; se o controle tem `ViewRect="l,t,w,h"` o `w` acompanha
  o novo `Width`. Ajuste fino em `projects/<slug>/05_review/ui_widen.json` (`factor`,
  `minWidth`, `skipNameRe`, `overrides: {"regex": 1.25}` e `edits: [{file, name, prop,
  value}]` aplicado depois do fator; `name` casa com nome OU entity; um edit explícito
  substitui o edit automático da mesma prop, mesmo com valor igual ao original (cancela
  troca automática de `Font` por `_fitNN`)). Relatório em
  `06_build/ui_widen_report.json` (controle, largura antiga/nova ou `edit`).
- Limitação: formas com `ClipChildren="true"` cortam se o filho crescer além do pai; por isso
  o clamp é a largura do pai − 4. Validar no jogo e ajustar `factor`/`overrides` por tela.
- **Ajuste por medição (2º teste):** `scripts/flexi-font-metrics.py` gera
  `engines/flexi/ui_font_metrics.json` (avanços em em/1000 de `sgktjw.ttf` e `fzcy_gbk.ttf`,
  acento = letra base). O build lê as definições `<font name font_file height>` de
  `res_font*.xml/.fonts` do pacote e, para controles com texto estático (valor já traduzido
  no XML), mede o texto: alarga só até o necessário, com dois limites — área interna do
  primeiro ancestral com largura ≥ 200 px (caixas decorativas pequenas não cortam) e o irmão
  à direita na mesma linha (`Left` − 4). Se ainda não cabe, troca `Font` por uma variante
  menor da mesma família (ex.: `font_normal_26` → `font_normal_22`) ou por uma entrada
  sintética `<fonte>_fitNN` (0.85/0.75/0.65 do corpo, mesmo estilo) acrescentada ao
  `res_font_new.fonts` do pacote. `AutoSize="true"` fica de fora (o motor dimensiona).
  Textos preenchidos em runtime (descrições, valores de opção) continuam só com o fator e
  `edits`; `edits` aceita qualquer prop, inclusive `Font`.
- **Imagens de botão (RadioButton):** o motor desenha `NormalImage/FocusImage/CheckedImage` no
  tamanho nativo do PNG (o `Width` do controle não estica a imagem). Para uma tarja maior (lista de
  meridianos `gui/jinmai/btn_anniu_1/2/3.png`) é preciso refazer o PNG mais largo (canvas 250x38,
  conteúdo esticado à direita) e inyectar em `res_2_1.package` com `scripts/flexi-font-build.mjs`;
  o `Width` do controle acompanha para o texto caber.

## 4. Pipeline (Wushu Chronicles 2)

1. `node scripts/flexi-package.mjs selftest` (round-trip sintético).
2. `node scripts/flexi-extract.mjs --project <slug>` → `01_extracted/**/*.jsonl` + `coverage.json`.
3. `build_glossary` (rascunho) + curadoria em `02_glossaries/glossary.json` (tom `wuxia`).
4. Tradução em lote: `scripts/flexi-translate.py --slug <slug> --batch 16` (HUD/`progress.json`,
   retomada em `03_translated/flexi_translations.json`, glossário obrigatório com reparo,
   `continuar_traducao.bat` → `continue_batch.py <slug>`). Roteamento: fila limpa com
   `--model` (`ali6parmak/hy-mt1.5:latest`), complexa (tag/placeholder/glossário) com
   `--complex-model` (`qwen3:8b`); numeral CJK (`十<br/>一` → `11`) e texto só de tags
   (`<手动存档1>`) resolvem por regra; retry solo e, por último, `translate_segments`
   (o texto entre as tags é traduzido sem passar as tags ao modelo).
5. Build: `node scripts/flexi-build.mjs --project <slug> [--packages res_2.package]` →
   `06_build/packages/<pkg>` + `build_report.json` + `ui_widen_report.json` (não instala no jogo).
6. Instalação/validação (com backup) e QA visual ficam para a etapa de release; o jogo não é
   aberto sem pedido do usuário.

## 5. Diagnóstico rápido

| Sintoma | Primeira checagem |
| --- | --- |
| texto sai com mojibake ou `?` | encoding do XML (`utf-8` declarado com bytes GBK é comum: `common_event_condition.xml`); `decodeText` decide por bytes inválidos UTF-8 e declaração |
| arquivo GBK alterado corrompe acentos | o build converte o XML alterado para UTF-8 e troca `encoding="gbk"` na declaração |
| texto traduzido não aparece | conferir `recordsApplied` no `build_report.json` e se o `source` do registro é igual ao valor traduzido (sem espaços nas pontas) |
| caixa cortando PT-BR | `factor`/override em `05_review/ui_widen.json`, reconstruir e conferir `ui_widen_report.json` (campos `font`/`needed`); textos de runtime pedem `edits` de `Font`/`Width` por controle |
| pacote inválido no jogo | rodar `verifyPackage`/`probe` no arquivo de `06_build/packages` e comparar `md5` com `build_report.json` |
| `W_LOCATE_ERRORS` do MCP | `detect_engine`/`locate_text_surfaces` não conhecem Flexi; usar este adapter |
