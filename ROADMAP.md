# Roadmap AutoLocalize-MCP

> **Manutenção:** todo passo atualiza `AGENTS.md`, `README.md`, `STATUS.md` e
> `ROADMAP.md` no mesmo passo (o que mudou, o que foi verificado, limitações e
> próximo passo). Tool/parâmetro/etapa novos só entram com `AGENTS.md` atualizado.
> Versão/tools/testes batem com `package.json` e `STATUS.md`.
>
> Atual: **v0.40.0 · 31 tools · 136/136 testes**.

## ✅ Adapter Flexi 3.0 (PCK0 v16) e projeto Wushu Chronicles 2 (pós-v0.40.0, 31 tools, 136 testes — 31/12/2026)

**Mudança:** pedido do usuário — tradução PT-BR do Wushu Chronicles 2 (Steam, `wlz2`):
`scripts/flexi-package.mjs` (PCK0 v16: índice em texto claro, zstd/cru),
`scripts/flexi-text.mjs` (UTF-8/GBK, `.idres`, allowlist XML, offset rewrite),
`scripts/flexi-extract.mjs` (27.098 registros em `01_extracted`), `scripts/flexi-translate.py`
(lote com HUD/glossário/retomada) e `scripts/flexi-build.mjs` (aplica traduções, alarga
caixas de texto dos XML de `res/skin` com `05_review/ui_widen.json`, reempacota).
Tom `wuxia` em `TONE_PROFILES` (JS/Python); `engines/flexi/CAPABILITIES.md` e fixture
`tests/fixtures/flexi/FLEXI_PCK0_V16.json`.

**Verificado:** `npm test` 136/136; selftest do pacote ok; extração 44 pacotes/89.465
entradas → 27.098 registros (0 mojibake); build `res_2.package` 7.815 entradas
verificadas (0 ruins), 204 arquivos/1.306 registros aplicados, 5.678 controles alargados
em 179 XML de skin. Jogo não instalado/aberto; tradução completa em segundo plano
(estado `03_translated/flexi_translations.json` + `continuar_traducao.bat`).

**Limitação/próximo passo:** acompanhar o lote de tradução, revisar QA (`apply_patches`/
`review_translation`), ajustar `ui_widen.json` por tela, corrigir fontes (`SGktjw`,
`fzcy_gbk`, `SGdbs_GBK` sem acentos) e montar instalação com backup + QA visual.

## ✅ Release v1.4 do Bloody Spell com o selo `Novo` do equipamento afastado (pós-v0.40.0, 31 tools, 136 testes — 31/12/2026)

**Mudança:** a pedido do usuário, `build_nsis_installer` (offset, v1.4) recompilou o
instalador com o build do ajuste do selo `Novo` nos equipamentos (level191: 9 selos em
x=210, 9 Toggles do nome em x=50; 87.038 entradas em 207 arquivos).

**Verificado:** `npm test` 136/136; dryRun ok (0 erros abertos); instalador `ok:true`,
207 arquivos, 207 `.pat` = 79.714.953 B, `PATCH_VERSION "1.4"`, exe 25.692.847 B MD5
`6b4aae1680fb64b144ec578822eddfe2`; `LEIA-ME.txt` 6.216 B MD5
`eb3291e1fd30dd892e757bd78771937b`; `POST.md` 6.373 B MD5
`0748e9632cb64d1449fc2b245e4c3173`; ZIP `bloodyspell_PTBR_v1.4.zip` 25.470.720 B MD5
`e129c413ea5abeb67a66c26c85436e10` (exe CRC `e0b23a78`, LEIA-ME CRC `93b09837`);
`work/x/verify_zip_v14.py` ok; `work/x/check_installer_pat_v14.py` 6/6 `.pat` = MD5 de
`06_build/patch`. Jogo não aberto nesta rodada.

**Limitação/próximo passo:** usuário publicar o ZIP v1.4/POST.md.

## ✅ Selo `Novo` do equipamento do Bloody Spell afastado do nome do item (pós-v0.40.0, 31 tools, 136 testes — 31/12/2026)

**Mudança:** o usuário validou a v1.3 no jogo e viu o selo `Novo` cobrindo o nome dos
equipamentos (`Cabeça de Tigre`, `Bonsai de Yilong`, `Chapéu Sem Rosto`, `Fantasia de
Gata -...`). Em `level191`, o nome é o `Label` do `Toggle` (241x54 em x=80 do `Text (N)`,
centralizado em x=310 do `slot root`) e o selo `text new` (`al=0`) ficava em x=186
(centro 416, caixa 378..454). `work/x/gen_tips_props_3012.py` agora gera 18 props novas:
9 selos `pos.x 186→210` (caixa 402..478, `size.x 76` mantido) e 9 `Toggle` do nome
`x 80→50` (caixa 155,5..400,5). Pior caso `Fantasia de Gata -...` (Arial 26 = 232 un)
termina em 396, antes do selo em 402; o rótulo do slot não muda.

**Verificado:** `npm test` 136/136; build ok (87.038 entradas, 207 arquivos;
`patch_offsets.jsonl` 16.198.278 B MD5 `009aefeede3913fa347f9101f92d640c`; `props_report`
level191 347/347, level0 155/155, sharedassets191 6/6 `inplace`, `missed` 0; `level191`
`0a66396233ac9d71c168c964920707d9`, `resources.assets` `2ce3d62743532395c22cfea0663f28d7`,
`sharedassets0` `0701c2514abb45b8c79c1c752d4fee6a`, `sharedassets191`/`sharedassets1`/
`sharedassets2`/DLL iguais); `validate_patch(syncManifest:false)`: `ok:true`, 0 erros,
1 aviso (`manifest-pending` 1049), `artifact.ok:true`; jogo restaurado do backup
(207 arquivos), aplicado (`applied 87038`, `failed 0`, `problems []`, `files_replaced 4`,
`files_touched 207`), `--dry-run`: 87038 `unchanged`; `work/x/audit_equip_3112.py`:
build = jogo (9 Toggles x=50, 9 selos x=210 `size.x 76`). O jogo não foi aberto nesta
rodada.

**Limitação/próximo passo:** usuário validar no jogo o afastamento do selo; o
instalador/ZIP v1.3 fica anterior a este ajuste (recompilar só com pedido).

## ✅ Release v1.3 do Bloody Spell com o HUD do tutorial em PT (pós-v0.40.0, 31 tools, 136 testes — 31/12/2026)

**Mudança:** a pedido do usuário, `build_nsis_installer` (offset, v1.3) recompilou o
instalador com o build da 4ª rodada (DLL de 614 textos do tutorial: `ataque: X X X`,
`Esquiva: LT`/`Esquiva: Shift`, `Pulo: espaço`, `Dardo: B B B` e dica `Ao equipar`).

**Verificado:** `npm test` 136/136; dryRun ok (0 erros abertos); `bloodyspell_PTBR_setup.exe`
25.691.331 B MD5 `79c86700eee5a39e16332582f8b5f837` (207 arquivos, 207 `.pat`
= 79.714.787 B, `PATCH_VERSION "1.3"`); `LEIA-ME.txt` 6.028 B MD5
`dcd1db3b979fe61be863007fc593a3ab`, `POST.md` 6.220 B MD5
`b35014d2b817a83bddd3a27a157dddd7`, ZIP `bloodyspell_PTBR_v1.3.zip`
25.469.283 B MD5 `d00ffc187574cf29ff099919cee35a80`; `verify_zip_v13.py` ok;
`.pat` de amostra 6/6 MD5 = `06_build/patch` (inclui a DLL principal
`9fff5068e7740954e77b38697d77a785`). Jogo não aberto nesta rodada.

**Limitação/próximo passo:** usuário publicar o ZIP v1.3/POST.md e validar no jogo o
HUD do tutorial; se o jogo mudar de versão, recompilar o instalador.

## ✅ Tutorial do Bloody Spell: HUD em PT completo (`ataque`, `Esquiva: LT/Shift`, `Pulo: espaço`, `Dardo: B B B`) (pós-v0.40.0, 31 tools, 136 testes — 30/12/2026, 4ª rodada)

**Mudança:** o usuário viu `attack: X X X` em inglês e `Esq.: LT` abreviado no
tutorial com controle. Os avisos do tutorial são literais UTF-16 do heap `#US` do
`Assembly-CSharp.dll` (os rótulos de cena já estavam traduzidos; o HUD não os usa).
`05_review/dll_strings_pt.json` recebeu `attack: X X X`→`ataque: X X X`, `Dodge: `→`Esquiva: `,
`Dodge: LT`→`Esquiva: LT`, `Dodge: Shift`→`Esquiva: Shift`, `Jump: space`→`Pulo: espaço`,
`dart: B B B`→`Dardo: B B B` e a dica de equipar habilidade traduzida (614 entradas;
heap 309.475/311.240 B; a caixa do HUD não era o limite).
`scripts/unity-dll-strings.py`: o verificador de tokens `ldstr` antigos agora só
acusa offsets `< heap_size` (ignora byte `0x70` dentro do operando de um token novo).

**Verificado:** `npm test` 136/136; build ok (87.029 entradas, 207 arquivos;
`dll_report` 614/614 `verify ok`; `level4`/`level48` 64/64, 0 overflow, 0 missed;
`patch_offsets.jsonl` 16.196.820 B MD5 `da0f6b976bf3bd203f66496a3f15093b`;
`Assembly-CSharp.dll` `9fff5068e7740954e77b38697d77a785`, `resources.assets`
`2d9bdeff2897195dd12b6de5926753cd`, `sharedassets0` `6e2c95c2b60b0cbcbdc44c380417c963`,
`level4` `a2e330373803f03958d4e082306d443a`, `level48` `ee6fdcc92e0346931f5dac0dc720bfbb`);
`--resync-manifest` 0 entradas, mismatched 0; `validate_patch`: `ok:true`, 0 erros,
1 aviso (`manifest-pending` 1049), `artifact.ok:true`, `fontMetricDrift` 0; jogo
restaurado (207 arquivos), aplicado (`applied 87029`, `failed 0`, `problems []`,
`files_replaced 4`, `files_touched 207`) e `--dry-run`: 87029 `unchanged`; DLL do jogo
sem `attack: X X X`/`Dodge: `/`Esq.:` e com `ataque: X X X`/`Esquiva: LT`/`Esquiva: Shift`/
`Pulo: espaço`. Jogo não aberto nesta rodada.

**Limitação/próximo passo:** usuário validar no tutorial; o release v1.2
(instalador/ZIP/LEIA-ME/POST) fica anterior a esta correção e só deve ser
recompilado a pedido explícito.

## ✅ Selo `Novo` das conquistas afastado do contador + release v1.2 do Bloody Spell (pós-v0.40.0, 31 tools, 136 testes — 30/12/2026, 3ª rodada)

**Mudança:** o usuário validou o selo `Novo` inteiro, mas nas conquistas ele
cobria os números de progresso (`250/250`, `6000/6000`). Em `sharedassets191.assets`
e `level191` (`achieveCell`), `Text (4)` ficou com caixa 88 e `pos.x 1273→1304`
(+31): o contador `Text (3)` (caixa 148, centro 1181) termina em 1255 e a tinta
do `Novo` (Arial 30 = 71 un) passou a ocupar 1268,5..1339,5 (folga ~13 un).
`work/x/gen_tips_props_3012.py` atualizado (`NOVO_CONQUISTA_X`), `prefab_props.json`
regerado. A pedido do usuário, `build_nsis_installer` (offset, v1.2) recompilou o
instalador e `work/x/update_release_v12.py` regenerou `LEIA-ME.txt`, `POST.md` e o
ZIP v1.2 com as melhorias (rodapés `Direcional`/`Ordenar`, setas `← → ↓`, selo
`Novo` sem corte nem sobreposição).

**Verificado:** `npm test` 136/136; build ok (87.036 entradas, 207 arquivos;
`patch_offsets.jsonl` 16.197.572 B MD5 `14550486b4e7403c2f5525f928cfae48`;
`props_report` 155/155, 329/329, 2/2, 6/6 `inplace` 0 `missed`; `resources.assets`
`1760584b6d2598cd88ed21ba189f1f70`, `level0` `06d0e720837d364cae591e77bbea6f94`,
`level191` `81f816e4ca40cdb0722e6da94f965bc6`, `sharedassets0`
`0d41c6a6f78f6409502fbec8648f0189`, `sharedassets191.assets`
`f2d76bb8df6d37a1effd637310a766ff`); `--resync-manifest` 0 entradas, mismatched 0;
`validate_patch`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049),
`artifact.ok:true` (cjk 0/missing 0/mismatched 0/unverified 0), `fontMetricDrift` 0;
`work/x/audit_shared191.py`: `Text (4)` 88 em `pos.x 1304` no build e no jogo;
jogo restaurado (207 arquivos), aplicado (`applied 87036`, `failed 0`, `problems []`,
`files_replaced 4`, `files_touched 207`) e `--dry-run`: 87036 `unchanged`; jogo = build;
instalador `bloodyspell_PTBR_setup.exe` 25.692.793 B MD5
`a5b9db4e1df62928d99f4528e6828858` (207 `.pat` = 79.714.616 B, `PATCH_VERSION
"1.2"`); `LEIA-ME.txt` MD5 `e9a91e76809536dcd6b9402ff94f21ba`, `POST.md` MD5
`12d4278370ecc5f92a5ea9f2127eae0d`, ZIP `bloodyspell_PTBR_v1.2.zip` 25.470.578 B
MD5 `779874f936b856d53d427ce4eda76a37`; `verify_zip_v12.py` ok; `.pat` de amostra
(level0, level191, sharedassets191.assets, resources.assets, GameServer DLL) = 5/5
MD5 = `06_build/patch`. Jogo não aberto nesta rodada.

**Limitação/próximo passo:** usuário validar o afastamento no jogo e publicar o ZIP
v1.2; se o jogo mudar de versão, recompilar o instalador.

## ✅ Selos `Novo` do Bloody Spell nos prefabs reais de `sharedassets191.assets` (pós-v0.40.0, 31 tools, 136 testes — 30/12/2026, 2ª rodada)

**Mudança:** o usuário testou e os selos `Nov` continuavam cortados nas
habilidades e conquistas. `UI_Rune`/`UI_Standard` instanciam `prefabCell` de
`sharedassets191.assets` (`Btn rune cell`, `achieveCell`, `Btn unitIntro cell`),
não as células da cena `level191`; o `UI.Text` (`Wrap`/`Truncate`) quebra e
trunca quando a caixa é menor que o texto (Arial 28 = 66 un > 60; Arial 30 =
71 un > 63/61,6). `sharedassets191.assets` foi copiado do jogo para
`_backup_jogo_original` e `patch`, e `work/x/gen_tips_props_3012.py` passou a
gerar `prefab_props.json` também para ele (5 props): `Text setting tag (1)`
60→84 (`pos.x 29,18→17,18`, borda direita fixa), `Text (4)` 63→88 (centro),
`Text (1)` unit intro 61,6→84 (`pos.x −74,1→−85,3`, borda direita fixa).

**Verificado:** `npm test` 136/136; build ok (87.036 entradas, 207 arquivos;
`patch_offsets.jsonl` 16.197.524 B MD5 `c5864be02ccbb357d36fc05fe5019b63`;
`props_report` level0 155/155, level191 328/328, resources.assets 2/2,
sharedassets191.assets 5/5, todos `inplace`, 0 `missed`; `resources.assets`
`ab856f9fdb2a52421374df33a06eaa2c`, `level0`
`06d0e720837d364cae591e77bbea6f94`, `level191`
`6dec16dbe086da89feee09a306a3bc36`, `sharedassets0`
`0c5a861598b3f360bc426ec5736b67a3`, `sharedassets191.assets`
`4544a60139fa5e454ad46dc8c8048754`); `build_manifest.json` ressincronizado
(0 entradas, mismatched 0; MD5 `e48d148d7bf1cf9cfc01042c1874b497`);
`validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso
(`manifest-pending` 1049), `artifact.ok:true`, `uiTableWidth` ok,
`fontMetricDrift` 0; auditoria `audit_shared191.py`: 84/88/84 no build e no
jogo; jogo restaurado (207 arquivos) e aplicado (`applied 87036`, `failed 0`,
`problems []`), `--dry-run`: 87036 `unchanged`; arquivos do jogo = build. Jogo
não aberto nesta rodada.

**Próximo:** usuário validar os selos `Novo`; só com confirmação explícita
recompilar o instalador NSIS/ZIP/LEIA-ME/POST (release de 28/12 fica anterior
a estes ajustes).

## ✅ Rodapé `Panel btn tips` do Bloody Spell: `Direcional`/`Ordenar`, selos `Novo` e setas nas habilidades (pós-v0.40.0, 31 tools, 136 testes — 30/12/2026)

**Mudança:** depois de o usuário validar o afastamento dos rodapés,
`ui_table_pt.json` passou a ter `tips/directions` `Direcional`, `equip/sort`
`Ordenar`, `rune/left` `←`, `rune/right` `→` e `rune/down` `↓`;
`ui_width_allow.json` ficou com `tips/directions` 10 colunas e `equip/sort` 7.
`work/x/gen_tips_props_3012.py` regerou `prefab_props.json`: `level0`
(155 props) e `level191` (327 props) com painel `800→930` (`pos.x += 65`),
ícones `x=37+228*rank` (37/265/493/721), Text `160` com centro por chave
e selos `Novo` 56→76, 60→84 e 63→88.

**Verificado:** `npm test` 136/136; build ok (87.033 entradas, 206 arquivos;
`patch_offsets.jsonl` 16.196.983 B MD5 `4d839767d9bfe7c055f2473fc2c682e6`;
`props_report_level0/191` 155/155 e 327/327 `inplace`, 0 `missed`;
`ui_width_report` ok (0/328); `resources.assets` `ae46f21ba7c38a53f995b4f44764d545`,
`level0` `06d0e720837d364cae591e77bbea6f94`, `level191`
`973694354647a40c0ae70f559c9d5410`; auditoria dos 36 painéis e selos ok;
`build_manifest.json` ressincronizado (5 entradas, mismatched 0);
`validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso
(`manifest-pending` 1049), `artifact.ok:true`, `uiTableWidth` ok,
`fontMetricDrift` 0; jogo restaurado do backup e aplicado (`applied 87033`,
`failed 0`, `problems []`), `--dry-run`: 87033 `unchanged`; arquivos do jogo =
build. Jogo não aberto nesta rodada.

**Próximo:** usuário validar no jogo os rodapés, os selos `Novo` e as setas; só
com confirmação explícita recompilar o instalador NSIS/ZIP/LEIA-ME/POST
(release de 28/12 fica anterior a estes ajustes).

## ✅ Rodapé `Panel btn tips` do Bloody Spell em todos os menus: caixas 120, botões afastados e `Direção` (pós-v0.40.0, 31 tools, 136 testes — 29/12/2026)

**Mudança:** depois de o usuário validar o teste no menu de equipamento,
`prefab_props.json` ganhou `level191` (24 painéis, 290 props) e `level0`
(12 painéis, 143 props): Text de cada ícone `67,5→120` com borda esquerda fixa,
ícones em `x=37+200*rank` (37/237/437/637) e painel `555→800`.
`src/tools.js` aplica `prefab_props` também para cenas `level*` (depois dos
rótulos/falas de cena) e `scripts/unity-prefab-props.py` grava **in-place**
(só os bytes dos campos; tamanho/offsets preservados). `ui_table_pt.json`
`tips/directions`: `Dir.` → `Direção`; `ui_width_allow.json`: orçamento de 8
colunas para a caixa alargada. Docs: `engines/unity/CAPABILITIES.md`,
`CHANGELOG.md`, `STATUS.md`, `ROADMAP.md`.

**Verificado:** `npm test` 136/136; build ok (87.021 entradas, 206 arquivos;
`patch_offsets.jsonl` 16.194.615 B MD5 `03bd85ed3f332ada9846fbeb6f6c111b`;
zip `615.350.040 B` MD5 `5c5899d7a9d30bc64c5874ebdd81984d`; `resources.assets`
`b2590537813ff222de3ef3b29d105d62`; `sharedassets0.assets`
`5520de222b1906959dc3e5770d339ee6`; `level0`
`b365169ab06bafaf6a7d52c4112248d7`; `level191`
`430ced2405b3264627bcfed01ba89bbd`); `props_report_level0/191` 143/143 e
290/290 em modo `inplace`, 0 `missed`; 36/36 painéis com painel 800, Text 120 e
espaçamento 200; `build_manifest.json` ressincronizado do binário (1 entrada,
mismatched 0); `validate_patch(syncManifest:false)`: **`ok:true`**, 0 erros,
1 aviso (`manifest-pending` 1049), `artifact.ok:true` (cjk 0, missing 0,
mismatched 0, unverified 0), `uiTableWidth` ok (0/328), `fontMetricDrift` 0;
jogo restaurado do backup (206 arquivos; 0 divergências), aplicado (`applied
87021`, `failed 0`, `problems []`, `files_replaced 4`) e `--dry-run`: 87021
`unchanged`; `level0`, `level191` e `resources.assets` do jogo = build. O jogo
não foi aberto nesta rodada.

**Próximo passo:** usuário testar os rodapés no jogo (menus de equipamento,
habilidades, conquistas, itens, ajustes e menu principal); com validação e
confirmação explícita, rodar `build_nsis_installer` e o fluxo de release.

## ✅ Release do Bloody Spell recompilado: instalador NSIS, ZIP, LEIA-ME e POST com as revisões de 27–28/12 (pós-v0.40.0, 31 tools, 136 testes — 28/12/2026)

**Mudança:** com o `validate_patch` ok e a confirmação explícita do usuário,
o `build_nsis_installer` (modo offset, v1.0; dryRun ok, 0 erros abertos)
recompilou o instalador (206 `.pat` = 79.707.603 B, 25.686.506 B, MD5
`3a3c7f85ccd6b40eaeb90e3c29b25e14`, 86.733 entradas) e o fluxo
`update_release_2812.py` regenerou `LEIA-ME.txt` (5.407 B, MD5
`60fbaa95793a2c376dd4cd7b9e89eafc`), `POST.md` (5.597 B, MD5
`1a3d3c0a252f4cd056a0099dca5fbd0a`) e `bloodyspell_PTBR_v1.0.zip`
(25.464.077 B / 24,3 MB, MD5 `ffee876f4f20e77ea10d726fa3163627`), agora com as
revisões de 27/12 (falas de cena, 569 fontes) e 28/12 (`Dialog_en.xml`, 570
fontes; 8 erros do `validate_patch` fechados).

**Verificado:** `verify_zip_2812.py` ok (`testzip` None, exe e LEIA-ME do ZIP =
release, sem placeholders nem números antigos); `check_installer_pat_2812.py`
(pasta temp, sem tocar no jogo): 10/10 `.pat` de amostra (DLL, level50,
level100, level2, resources.assets, sharedassets0/1/2/24, GameServer DLL)
deram os MD5 de `06_build/patch`. O jogo não foi aberto.

**Próximo passo:** usuário testar no jogo e publicar o ZIP/POST.md; recompilar
só se o jogo mudar de versão.

## ✅ `validate_patch` do Bloody Spell zerado: 8 erros restantes fechados (pós-v0.40.0, 31 tools, 136 testes — 28/12/2026)

**Mudança:** em `equipment_en`, `weaponSkill_en`, `item_en`, `MsgTips_en` e
`runeSkill_en`: comentários XML em chinês traduzidos; falsos positivos do glossário
corrigidos sem quebrar o português («No norte» → «Ao norte», «No Ar …» → «Aéreo …»,
«Continue chutando…» → «Siga chutando…»); alvo `runa` incluído em `item_en`
(comentário), `MsgTips_en` (`rune_sureLearn` → «Confirmar aprendizado da runa?»)
e `runeSkill_en` (id 0 `title` → «Sem runa»), sem mexer nas chaves `rune_*` nem nas
tags `<rune>`. 14 regras novas (`PROJ_P529`–`PROJ_P542`); backups
`work/x/*.pre_fix_2812.xml.bak`.

**Verificado:** `npm test` 136/136; build ok (86.733 entradas, 206 arquivos;
`patch_offsets.jsonl` MD5 `b21a7393f86a3d9586a18aee7dbf2ced`; `resources.assets`
`6b51b6a99bd11cb915839029dc7fb123`, `sharedassets0.assets`
`ca6cfdb098ae0bf43f6d137921fba291`); `build_manifest.json` ressincronizado do
binário (14 entradas, mismatched 0); `validate_patch(syncManifest:false)`: **`ok:
true`**, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok: true` (cjk 0,
missing 0, mismatched 0, unverified 0); jogo restaurado do backup (206 arquivos; 0
divergências), pacote aplicado (`applied 86733`, `failed 0`, `problems []`) e
`--verify-only`: `86733 unchanged`. O jogo não foi aberto.

**Próximo passo:** instalador NSIS/ZIP/LEIA-ME/POST só com nova confirmação
explícita (o de 27/12 fica anterior a esta revisão de textos).

## ✅ Escopo 2 concluído: `Dialog_en.xml` revisado e aplicado (pós-v0.40.0, 31 tools, 136 testes — 28/12/2026)

**Mudança:** revisão manual dos Lotes 3–4 e aplicação das 570 fontes do
`Dialog_en.xml` (118 achados: 34+34+28+22) a pedido do usuário, fechando as
dívidas do `validate_patch` em `Dialog_en`: `cjk-residual` (#343 «Yejin: ！！！» →
«Yejin: !??» e comentários XML traduzidos) e `glossary-divergence` (`Start` →
`Iniciar`, #216). Aplicado: 137 registros (77 `dialog id`), 135 regras
`PROJ_P394`–`PROJ_P528`, memória/retomada sincronizadas, backups em
`work/x/*.pre_revisao_lotes.*`; depois: 5 multi-variante (eram 24), 0 overflow,
0 CJK.

**Verificado:** `npm test` 136/136; build oficial ok (86.733 entradas, 206
arquivos; `patch_offsets.jsonl` MD5 `d4a4db7103fcdf26267ea170b358dfaf`;
`resources.assets` `fc8774c0c0c1f6522017672faf9b1593`, `sharedassets0.assets`
`373257055e4791a17b8f1163a098e7f3`); `build_manifest.json` ressincronizado do
binário (37 entradas); `validate_patch(syncManifest:false)` com `artifact.ok:true`
(cjk 0, missing 0, mismatched 0, unverified 0; fontMetricDrift 0; uiTableWidth ok)
e sem achados em `Dialog_en` (restam 8 erros nas demais tabelas + aviso
`manifest-pending` 1049); jogo restaurado do backup (206 arquivos; 0 divergências),
pacote aplicado (`applied 86733`, `failed 0`, `problems []`); `--verify-only`:
`86733 unchanged`; textos novos conferidos no `resources.assets` do jogo. O jogo
não foi aberto.

**Próximo passo:** fechar os 8 erros restantes das demais tabelas (`equipment_en`,
`item_en`, `MsgTips_en`, `runeSkill_en`, `weaponSkill_en`: cjk em comentários,
'rune'→'runa', 'No'→'Não', 'Continue'→'Continuar'); instalador NSIS/ZIP/LEIA-ME/POST
só com nova confirmação explícita.

## ✅ Revisão manual das falas de cena do Bloody Spell aplicada + escopo 2 `Dialog_en.xml` (pós-v0.40.0, 31 tools, 136 testes — 27/12/2026)

**Mudança:** revisão manual das 569 fontes únicas de falas de cena (3.530 registros,
99 cenas) em 4 lotes, 293 achados (69 tradução nova + 39 variantes antigas
divergentes / 198 registros + 185 fontes antigas); D1–D8 (苏夜锦 → `Yejin`, 灵虚队长 →
`Capitão Lingxu`, 邪魂钩 → `Gancho de Alma`, 中年男子 → `Homem maduro`, antigos
alinhados à nova final, #296 `Irmão Su!`, #049 mantido). Aplicado em
`03_translated/scene_dialogs.jsonl`: 1.940 registros (1.256 novos, 198 alinhados,
317 L3, 169 L4), tags 34→0, 0 overflow/CJK/resíduos; glossário `Homem maduro`.
Escopo 2 (`Dialog_en.xml` × `Dialog.xml`): índice (570 fontes, 618 registros, 0
overflow, 1 CJK #343) e Lote 1 (001–150) revisado com 35 problemas.

**Verificado:** `npm test` 136/136; build oficial ok (86.733 entradas, 206
arquivos; 99/99 cenas `ok:true`; `patch_offsets.jsonl` MD5
`911a059c1bec22249e47d02661fe6938`; zip MD5 `868754a45ad9d59ba738249ca01774d6`;
`resources.assets` `35fe2707a91c3e5b3aebd6c8e197f84c`, `sharedassets0.assets`
`fb289160a143d4d7defb75bbd3f20081`); `validate_patch(syncManifest:false)` sem
regressão (mesma dívida: 10 erros em tabelas XML, cjk 1, pendingNotInjected
1049; mismatched 0, missing 0); jogo restaurado do backup (206 arquivos; 0
divergências) e aplicado (`applied 86733`, `failed 0`, `problems []`);
`--verify-only`: `86733 unchanged`; textos novos conferidos em
`level10`/`level22`/`level46`. O jogo não foi aberto.

**Próximo passo:** usuário validar o Lote 1 do escopo 2; revisar Lotes 2–4
(151–570); aplicar em `Dialog_en.xml` (incluindo CJK #343 e `Start`→`Iniciar`);
instalador NSIS/ZIP só com nova confirmação explícita.

## ✅ Revisão das falas de cena novas do Bloody Spell (pós-v0.40.0, 31 tools, 136 testes — 27/12/2026)

**Mudança:** das 341 fontes novas (2.646 registros), 40 casos claros foram
corrigidos em `03_translated/scene_dialogs.jsonl` (184 registros, 23 cenas):
`Irmão Su!` para 师兄, fala trocada de pessoa em `Lu Tinghan`/`Su Ye Jin`,
ordem `arrastaram até aqui para executá-lo`, `balestra` em vez de `besta` (箭弩),
`causa da morte incerta`, `será que não posso...`, `Se atacado... defender/aparar`,
`Pular ajuda a esquivar...`, `persistência`, `se dissolveram`, `não ser
derrotado`, `Credo!`, `ninguém entra`, `interromper o ritual`, `Xi... Xiao Li...`,
`Caçula?`, `Você é...?`, `Bloody Spell` (jogo) no lugar de `Selo de Sangue` em
Tio Li; o resto ficou igual e os registros antigos com `\x01` não foram tocados.

**Verificado:** pré-checagem 3.530 registros, 99 cenas, 0 overflow, 0 CJK, 0
duplicadas; `npm test` 136/136; build oficial ok (86.727 entradas, 206 arquivos;
99/99 cenas `ok:true`, `applied 3530`; `patch_offsets.jsonl` MD5
`0ad67d02b72e679a7bfcac56a2b51175`; zip MD5 `d140be693a5a5f5f47e6b27d9441ca15`;
`resources.assets` `21d9d0f1dd97ec21cf7fcc5332c5cab4`, `sharedassets0.assets`
`c79c6bed7a5022b01117d800cbef546a`, `level2` `187d2c800fe9c4c90d84af8b857b02f5`,
`level10` `0312fbd8e14bb55e86090ea407194086`); `validate_patch(syncManifest:false)`
sem regressão (mesma dívida: 10 erros em tabelas XML, cjk 1, pendingNotInjected
1049; mismatched 0, missing 0, fontCoverage ok, fontMetricDrift 0); jogo
restaurado do backup (206 arquivos; 0 divergências) e aplicado (`applied 86727`,
`failed 0`, `problems []`); `--verify-only`: `86727 unchanged`; 206 arquivos do
jogo = patch e 184 registros novos presentes nas 23 cenas. O jogo não foi aberto.

**Próximo passo:** usuário testar no jogo; o instalador NSIS e o ZIP/LEIA-ME/POST
de 27/12 ficam anteriores a esta revisão — recompilar/regenerar só com nova
confirmação explícita.

## ✅ Falas de cena restantes do Bloody Spell traduzidas (pós-v0.40.0, 31 tools, 136 testes — 26/12/2026)

**Mudança:** traduzidas as 335 fontes únicas restantes de
`01_extracted/scene_dialogs.jsonl` (2.630 registros; `03_translated/scene_dialogs.jsonl`
passou de 900 para 3.530 registros em 99 cenas), dentro do `strlen` de cada
slot, sem CJK residual e preservando tags `<color>`. As 55 cenas `level*` que
faltavam no `_backup_jogo_original`/`06_build/patch` foram copiadas do jogo
(pristinas) para as duas árvores; o build passou a ter 206 arquivos (198 `level*`).

**Verificado:** `npm test` 136/136; build oficial ok (86.727 entradas, 206
arquivos; 99/99 cenas `ok:true`, `applied 3530`, `overflow 0`, `missed 0`;
`patch_offsets.jsonl` 16.148.805 B MD5 `02da9672f049781775a3f44dcc552907`;
`resources.assets` `d5f25e82e44d0fdde96d78e4a443bdc1`, `sharedassets0.assets`
`eb3ff9c241f6f99c830c19f8890c525b`; zip 615.328.285 B MD5
`3ab2e018e6cdbfad080cdd90c2803e68`); `validate_patch(syncManifest:false)` sem
regressão (mesma dívida conhecida: 10 erros em tabelas XML, cjk 1,
pendingNotInjected 1049; mismatched 0, missing 0, fontCoverage ok,
fontMetricDrift 0); jogo restaurado do backup (206 arquivos; 0 divergências) e
pacote aplicado (`applied 86727`, `failed 0`, `problems []`); `--verify-only`:
`86727 unchanged`; MD5 no jogo = build (`level2`, `level10`, `level171`,
`level100`, `level52`). O jogo não foi aberto nesta rodada.

**Release (27/12/2026):** após confirmação do usuário, `build_nsis_installer`
recompilou o instalador com as correções de 26–27/12 (206 `.pat` = 79.707.349 B;
25.691.646 B; MD5 `788f182f2c085833a373bf9d9de08bfc`; cópia em
`06_build/release/`) e o ZIP `release/bloodyspell_PTBR_v1.0.zip` foi refeito
(25.469.187 B, MD5 `64d5387d6c8c1be275490269dd76e0b9`) com `LEIA-ME.txt` (MD5
`1411d4b36997f53f205c49aee50c8c72`) e `POST.md` (MD5
`606245b7a9e711708b70aa7782066a18`) novos (206 arquivos, 86.727 entradas, 3.530
falas de cena em 99 cenários, 612 textos na DLL). `.pat` de amostra (DLL,
`level50`, `level100`, `level2`, `resources.assets`, `sharedassets0/1/2/24`,
GameServer DLL) aplicados ao pristino em pasta temp deram os MD5 do build; o
exe e o LEIA-ME do ZIP conferem por MD5. O jogo não foi aberto nesta rodada.

**Próximo passo:** usuário testar no jogo (tutorial do controle, equipamentos,
puzzle, Studio e falas de cena) e publicar o ZIP/`POST.md` atualizados.

## ✅ Fotos do Bloody Spell de 26/12: tutorial, equipamentos, puzzle e Studio (pós-v0.40.0, 31 tools, 136 testes)

**Mudança:** dados do projeto (`projects/bloodyspell/`, fora do git): mapa de
diálogos da DLL ganhou `' and '` → `' e '` e `' at the same time when hit'` →
`' ao mesmo tempo ao ser atingido'`; `equipment_en.xml` teve 13 nomes e 22
descrições de efeito encurtados (largura medida com a fonte `simkai` do build,
alvo ≤ 396 px @23 px; `Vida < 30%` inválido em XML virou `Vida até 30%: +100%
Crítico`); `UITable` ganhou `Dir.` e puzzle (`rule`/`intro_joy`) em 5–6 linhas;
+19 falas de cena traduzidas (Studio e `Pessoa Estranha`); `build_manifest.json`
sincronizado (20 registros).

**Verificado:** `npm test` 136/136; build oficial ok (85.567 entradas, 151
arquivos, `patch_offsets.jsonl` 15.656.098 B MD5
`34f16797842a3aa3a5e919d7712cd694`); `validate_patch(syncManifest:false)` sem
regressão (mesma dívida conhecida: 10 erros em tabelas XML, cjk 1,
pendingNotInjected 1049; mismatched 0, missing 0, fontCoverage ok,
fontMetricDrift 0); jogo restaurado do backup (151 arquivos) e pacote aplicado
(`applied 85567`, `failed 0`, `problems []`); `--verify-only`: `85567 unchanged`,
`failed 0`; MD5 no jogo = build; `level2/6/12` sem `口罩` e com as falas do Studio.
O jogo não foi aberto nesta rodada.

**Próximo passo:** usuário testar no jogo; após confirmação, recompilar o
instalador NSIS e regenerar o ZIP de release/LEIA-ME/POST.

## ✅ Workspace organizado por projeto (pós-v0.40.0, 31 tools, 136 testes)

**Mudança:** arquivos de trabalho saíram de `temp/` e `temp/gujian/` e foram para
`projects/bloodyspell/work/{raiz,x,ilspy}` e `projects/gujian-1/work/` (com
`raiz/` para os do Gujian que estavam soltos em `temp/`). `temp/` ficou só com
pastas/arquivos de teste do MCP. `continue.json` do Gujian, scripts internos do
Gujian e docs (`README`, `STATUS`, `ROADMAP`, `CHANGELOG`,
`scripts/continue_batch.py`, `scripts/qa/setup_qa_session.py`) atualizados para
`projects/gujian-1/work/`.

**Verificado:** `temp/gujian` removido; raiz de `temp/` só com os 20 arquivos e
as pastas de teste do MCP; Bloody `raiz` 1.259, `x` 110 (+5 pastas), `ilspy`
1.720; Gujian `work` 213 itens (x 824, raiz 23); `continue.json` aponta para
`projects/gujian-1/work/run_mt_hy_all.py`; `npm test` 136/136.

**Próximo passo:** nada pendente desta organização; seguir o teste de `load_xu`
no jogo e a tradução do Gujian.

## ✅ Falas de cena dos `level*` sem deslocar o layout (pós-v0.40.0, 31 tools, 136 testes)

**Mudança:** `scripts/unity-scene-dialogs.py` mantém o `u32` original do slot da
fala e preenche o restante com espaços (antes gravava `u32 = len(tradução)` e
NUL no resto). O Unity lê o MonoBehaviour pelo layout da classe; o `u32` menor
deslocava `heibian`/`talkobj1..6`/`xuzhangpd` e as falas seguintes. Selftest,
idempotência e fallback ajustados. `engines/unity/CAPABILITIES.md` atualizado.

**Verificado:** `--selftest` do script ok (5 checks); `npm test` 136/136; build
oficial ok (85.554 entradas, 151 arquivos, `patch_offsets.jsonl` 15.650.472 B MD5
`9e287ebb779ecf0193fd880826bd5890`); parser sequencial próprio no `level50` novo:
`read == size` nos 5 objetos e campos finais corretos; `validate_patch(syncManifest:
false)` sem regressão (mesma dívida conhecida: 10 erros em tabelas XML, cjk 1,
pendingNotInjected 1049; fontCoverage ok, fontMetricDrift 0, mismatched 0,
missing 0); jogo restaurado de `_backup_jogo_original` (151 arquivos) e pacote
aplicado (`applied 85554`, `failed 0`, `problems []`); `--verify-only`: `applied 0`,
`85554 unchanged`, `failed 0`, `problems []`; MD5 no jogo = build (`level50`
`18154aa89572abce3a20d71217d2a163`). O jogo não foi aberto nesta rodada.

**Release:** após confirmação do usuário, instalador NSIS recompilado (151
`.pat`, 79.563.375 B, 25.661.777 B, MD5
`daa25f91db3420060f07255b080205ed`, cópia em `06_build/release/`) e ZIP
`release/bloodyspell_PTBR_v1.0.zip` refeito (25.439.199 B, MD5
`962b8482bf3bbf91506104cc51b2c4d3`) com LEIA-ME/POST novos. `.pat` principais
(DLL, `level50`, `resources.assets`, `sharedassets0/1/2/24`, GameServer DLL)
aplicados ao pristino em pasta temp deram os MD5 do build.

**Próximo passo:** o usuário testar `load_xu` no jogo.

## ✅ Canal Python das texturas em UTF-8 (pós-v0.40.0, 31 tools, 136 testes)

**Mudança:** em `src/textures.js`, `runPython` passou a definir
`PYTHONIOENCODING=utf-8` e `PYTHONUTF8=1` no ambiente do Python filho (antes o
nome estava com typo: `PYTHONIOSENCODING`). Como resultado,
`translate_texture`/`translate_textures_batch` (e as demais tools de textura)
não quebram mais com `'charmap' codec can't encode` ao imprimir texto chinês no
stdout do Windows. `runPython` foi exportado para o teste de regressão.

**Verificado:** teste 136 novo (checa a fonte sem o typo e executa um Python
filho imprimindo `继续游戏`); `npm test` 136/136. Nenhum arquivo em `projects/`
foi alterado; 31 tools e v0.40.0 mantidas.

**Próximo passo:** seguir a tradução do Gujian 1 PT-BR (texturas dos botões do
`main.swf` e revisão no jogo).

## ✅ Pré-voo/dryRun e execução não bloqueante (v0.40.0, 31 tools, 135 testes)

**Mudança:** as tools de escrita `promote_fix`, `resolve_review`,
`build_translation_patch`, `build_offset_patch`, `build_nsis_installer` e
`import_canva_texture` aceitam `dryRun: true` e devolvem `preflight` (checks
padronizados em `src/preflight.js`) + `planned`, sem gravar arquivos, eventos ou
registrar ferramentas. `resolve_needs_review` internamente usa `resolveNeedsReview`,
que ganhou `options.dryRun` e devolve `wouldRemove`/`wouldRemoveTotal` quando
simula. `promote_fix` valida a regex do `normalizer_patch` antes de gravar.
As tools longas no servidor MCP passam por `runToolInWorker`
(`src/worker-run.js` + `src/worker-entry.js`): a função roda numa
`worker_threads.Worker` e o `spawnSync` não bloqueia o event loop nem o stdio;
erros são propagados com a mesma mensagem.

**Verificado:** `npm test` 135/135 (teste 135 cobre dryRun das 6 tools, propagação
de erro do worker e lista de tools longas ligadas ao worker no `index.js`).
Nenhum arquivo em `projects/` foi alterado; 31 tools e v0.40.0 mantidas.

**Próximo passo:** converter os `spawnSync` internos em `spawn` assíncrono com
progresso MCP (notificações) para lotes muito longos; `dryRun` nas demais tools
(`translate_texture(s_batch)`, `translate_video`, `patch_font` já têm).

## ✅ Correções P0 de robustez (v0.40.0, 31 tools, 134 testes)

**Mudança (sem tool nova):** `detect_engine` normaliza separadores no Windows
(RPG Maker `www/data/system.json` deixa de escapar), só reconhece `.assets` de
verdade (não `*.assets.bak`) e não cria projeto para engine `unknown`.
`extraction_coverage` calcula `orphansTotal` antes de cortar a lista (antes
relatava no máximo 100), casa caminho relativo/sufixo do JSONL e não trata
`.exe`/`.dll` como superfície de texto. `extract_archive` extrai ZIP em Node
puro (`zlib`, sem PowerShell) com bloqueio de path traversal/zip slip, reconhece
`.pak` que é ZIP por magic e não registra ferramenta para `.pck`/`.rpa`.
`smoke_test_game` só aprova com `Player.log` não vazio (`logEmpty:false`),
procura log recente no LocalLow e expõe `logDir`/`logFile`/`exitCode`.
`apply_patches` separa regras por camada/engine/id (id duplicado não colide),
só considera "já aplicado" replace literal específico (>=3 chars, sem `$1`),
reporta linhas JSONL inválidas e ids duplicados, e não escreve eventos em
dry-run. `review_translation` roda a cascata em dry-run por padrão
(`autoPatches:true` grava em `03_translated/`). `texture_glossary_build`
pré-valida manifesto/scripts/workflow com `toolTextureGlossaryValidate` (export
antes órfão); `review_translation` aceita `pairs` sem `source` obrigatório e
`backTranslateSample` no schema.

**Verificado:** `npm test` 134/134 (testes 133–134 novos cobrem os 7 P0).
Nenhum arquivo em `projects/` foi alterado; 31 tools e v0.40.0 mantidas.

**Limitação:** as correções são de robustez/segurança; execução longa continua
síncrona (`spawnSync`) — migrar para job assíncrono fica para o próximo ciclo.

## ✅ Documentação, playbooks e travas de execução (v0.40.0, 31 tools, 132 testes)

**Mudança:** `AGENTS.md` virou manual de roteamento (145 linhas, teto 250) com
Tabela de Gatilhos, PRÉ-VOO de 4 linhas e as regras críticas; detalhes longos
foram para `core/CAPABILITIES.md`, `engines/unity/CAPABILITIES.md`,
`CHANGELOG.md` e os 7 playbooks de 1 página em `playbooks/` (`traducao_lote`,
`traducao_texturas`, `traducao_videos`, `qa_visual_jogo`, `build_e_release`,
`novo_jogo_e_extracao`, `correcao_bug`). O servidor envia `instructions` no
handshake MCP e cada uma das 31 tools tem descrição com quando usar + armadilha
em `src/tool-catalog.js`. `PROJECTS_ROOT` centraliza a raiz
`F:\AutoLocalize-MCP\projects` no JS e no Python (mesma env
`AUTOLOCALIZE_PROJECTS`); `init_project` aceita `slug` e recusa separador, drive
ou `..` (sem tool nova de importação; projeto externo é copiado para a raiz e
normalizado por `init_project`). `visual_qa_capture` recusa `background` +
`launchGame` no Windows 11 sem `forceBackground:true` (use `mode:"rdp"` +
`setup_qa_session.py up/down`) e devolve `cleanupReminder`; respostas críticas
trazem `nextReminder`; `translate_video` devolve `vramNotes` (8 GB);
`continue_batch.py --register`/`progress_tracker.init_batch` gravam
`continue.json` automaticamente.

**Verificado:** `npm test` 132/132 (testes 127–132 novos: teto/termos do
AGENTS.md, playbooks e roteamento, descrição/citação de toda tool, PROJECTS_ROOT
+ slug seguro, trava Windows 11 do QA visual + selftest Python, nextReminder e
vramNotes). Nenhum arquivo em `projects/` foi alterado; lógica de extração,
tradução, inpainting, vídeo, QA e build mantida (só campos aditivos).

**Limitação:** projeto externo ainda é importado manualmente para
`PROJECTS_ROOT/<slug>` antes do `init_project`; não há tool de importação
dedicada (decisão desta rodada).

## ✅ Heap `#US` remontado (pós-v0.40.0, Bloody Spell, 24/12/2026)

**Sintoma:** capturas do usuário no Bloody Spell mostravam textos sem tradução
("Do you dare to challenge my hand speed?", "消耗化魂契残页*1 / 按A开始游戏",
"需要'Transfiguration 2' runeskill") e a varredura achou mais literais `#US`
(passivas/eventos Rogue, minigames, PvP, tutorial, colecionáveis, avisos) que não
cabiam nas folgas por literal.

**Correção:** `scripts/unity-dll-strings.py apply` **remonta o heap `#US` inteiro
em ordem** (cada literal vira entrada original ou traduzida, cauda zerada) e
reescreve todos os tokens `ldstr` `0x70xxxxxx`; o total só precisa caber no mesmo
`size`. Prefixo comprimido do `#US` corrigido para corpo >= 0x80 e `us_strings`
conta refs numa varredura (apply real ~2,3 s). Mapa
`projects/bloodyspell/05_review/dll_strings_pt.json` ampliado de 78 para 610
entradas e 21 registros novos em `03_translated/assets_ui_labels.jsonl` (3
rótulos de `resources.assets`, 2 ocorrências de cada um dos 9 diálogos em
`sharedassets0.assets`).

**Ordem dos rótulos (24/12/2026):** a injeção de `assets_ui_labels` rodava antes
do patch de fonte e das texturas extras; o loop de `fontExtraAssets` recopiava o
pristino sobre `sharedassets0.assets` e apagava os 18 rótulos já aplicados. O
bloco foi movido para depois desses passos (o injetor cai para busca pelo texto de
origem quando o `id`/offset envelhece), antes de `prefab_props` (que só toca
`resources.assets`).

**Verificado:** selftest do script OK (inclui prefixo longo e remontagem);
dry-run no DLL pristino `applied=610, missing=0, tooLong=0, noRoom=0, ok=true`;
teste direto dos 18 rótulos no `sharedassets0.assets` final: `applied=18,
overflow=0, missed=0`; `npm test` 126/126. Rebuild/aplicação/instalador: ver
`STATUS.md`.

**Rótulo `巫狰之心` em `sharedassets24.assets` (24/12/2026):** o arquivo é
referenciado por `globalgamemanagers` e 139 `sharedassets*` (faz parte do pacote
base). O rótulo vive em dois `MonoBehaviour` (`path_id` 708 e 717), slot
`u32+UTF-8` de 12 B (`0x00a796b4`, `0x00a7991c`). O `build_offset_patch` passou a
trazer para `_backup_jogo_original/` e `06_build/patch/` uma tabela `.assets` de
`assets-ui` que não é gerada por `fontExtraAssets`/`textureExtraAssets`/
`resources.assets`, partindo do pristino do backup a cada build; o backup só é
criado do jogo se o arquivo ainda tiver o texto de origem de todos os registros.
Tradução de 12 B `Coração Wu` (o `Coração Wuzheng` do DLL tem 17 B e não cabe;
`sizePreserved`, `overflow=0`, `missed=0`). Diff de 2 trechos de 12 B; pacote
85.562 entradas em 151 arquivos, instalador com 151 `.pat`.

**Verificado:** teste direto no pristino (`applied=2`, `sizePreserved`, segunda
passada sem reescrita); build `ok=true` (`sharedassets24.assets` 2/2); backup
`aac202db…`; jogo restaurado e patch aplicado (`applied 85562`, `failed 0`,
`--verify-only` 85562 unchanged; `sharedassets24.assets` do jogo = build
`5e049098…`, 2× `Coração Wu`, 0× `巫狰之心`); auditoria read-only 148 assets:
`mismatched 0`, `missing 0`, `cjk 1` (só `Dialog_en 30002`), `pendingNotInjected
1049` iguais a antes; instalador NSIS `830d8850d37ccf52cbe3cf1a6bd8a2c9`
(151 `.pat`).

**Limitação:** heap `#US` fixo de 311.240 B (margem ~1,7 KB).

## ✅ Heap `#US`: reescrita só de operandos `ldstr` (pós-v0.40.0, Bloody Spell, 25/12/2026)

**Sintoma:** o menu de configurações do Bloody Spell mostrava "Idioma" no
seletor de idioma e "高" em Qualidade. O `output_log.txt` do jogo tinha
`MissingMethodException: System.Collections.Generic.List<System.String>` em
`wlh.UI_SettingDetail.InitSetting()`: o `SetListQuality()` chama
`List<string>.RemoveRange` e aborta antes de escrever os valores, então as
`Text` ficam com os textos cozidos da cena.

**Causa:** o `scripts/unity-dll-strings.py` do remount (24/12) varria todo byte
`0x70` do DLL e reescrevia qualquer sequência de 4 bytes igual a um token antigo
de `ldstr`, inclusive dentro dos streams de metadados/dados: o `#Strings` virou
`RemoveRan\x8de` (7 nomes atingidos: `buf1`, `VertexShakeB`, `inhV`,
`dataForSync_enemyPrefab`, `Fl_zhaohuangege`, `RemoveRange`,
`rogue_zidongbaoqijiange`) e 2 bytes do `#~` foram trocados.

**Correção:** a reescrita agora só aceita operandos `ldstr` reais (opcode `0x72`
imediatamente antes do token), em seções de código (`IMAGE_SCN_CNT_CODE`, via
`pe_sections`) e fora dos streams de metadados (`skip_ranges`); `us_strings` só
conta refs precedidas de `0x72`; o `apply` exige após gravar: streams
`#~/#Strings/#GUID/#Blob` idênticos ao pristino, mesmo número de entradas no
heap e todo `ldstr` apontando para dentro do heap novo; o selftest cobre token
sem `0x72`, `ldstr` dentro de `skip_ranges` e `code_ranges`.

**Verificado:** selftest ok; saída no DLL pristino `applied 610, relocated 608,
ok true, verify ok`; 176.868 bytes fora do `#US` diferentes do pristino = todos
operandos `ldstr` (`0x72` + token); streams de metadados idênticos; `npm test`
135/135; build `ok true` (85.554 entradas, 151 arquivos, DLL
`3b3ce61a0db1f49227866079d7e76036`); jogo restaurado do backup e patch aplicado
(`applied 85554, failed 0, problems []`; `--verify-only` 85554 unchanged); 151
arquivos do jogo = build; `RemoveRange` intacto. `validate_patch(syncManifest:
false)` manteve a dívida conhecida do projeto (erros em tabelas XML e
`pendingNotInjected 1049`; artefato `mismatched 0`, `missing 0`, `cjk 1`,
fontes ok, `fontMetricDrift 0`). Instalador NSIS recompilado em 25/12 após
confirmação do usuário: 151 `.pat` (79.564.076 B), 25.662.761 B, MD5
`93aa647ebdf848ceb142bb3fb84a89a5`, cópia em `06_build/release/`; os `.pat`
1/146–151 aplicados aos pristinos em pasta temp deram os MD5 do build (DLL
`3b3ce61a…`). ZIP `release/bloodyspell_PTBR_v1.0.zip` regenerado (25.440.148 B, MD5
`d397e7741fb08a32b8a970fb8343b9f4`, com o exe novo) e `release/LEIA-ME.txt` /
`POST.md` atualizados com o MD5 novo e os números atuais (151 arquivos, 610
textos no DLL, 133 rótulos em assets, 882 falas de cena em 42 cenários, 2.125
rótulos em 143 cenas, 22 imagens, 156 tabelas/14.425 registros).

## ✅ HUD com Pausar/Continuar + `continuar_traducao.bat` automático por projeto (v0.39.0, 31 tools, 112 testes)

> v0.39.1: lock do HUD com PID reciclado pelo Windows (processo vivo que não é
> Python) passa a ser tratado como órfão em `ensure_hud`/`ensureHud`/`prepare`.
>
> v0.39.2: `visual_qa_capture` com `mode: "rdp"` + `rdpPort` (sessão RDP
> paralela de QA via runner em `127.0.0.1:47731`; o Desktop oculto do Windows 11
> recusa `SetCursorPos`/`SendInput`) e correção do `ReleaseDC` sem `argtypes`.

Lote longo agora pausa e retoma sem pedir ao agente. O botão **Pausar/Continuar**
do HUD grava `{"action": "pause"|"resume"}` em `<progress>.control.json`; os
trackers JS (`src/progress-tracker.js`) e Python (`scripts/progress_tracker.py`)
marcam `canPause: true`, terminam o item atual, gravam `status: "paused"` e
seguem só no `resume` (tempo pausado não entra em itens/min/ETA; `health()` e
`progressHealth()` conhecem `paused` e pausado não fecha a janela). Cada projeto
ganha `projects/<slug>/continuar_traducao.bat` automaticamente (`createProject` e
lotes com `projectSlug`), apontando para `scripts/continue_batch.py <slug>`: ele
lê `projects/<slug>/continue.json` (`command`, `title`, `cwd`; tokens `{python}`,
`{root}`, `{slug}`, `{project}`), não deixa dois lotes vivos no mesmo projeto,
limpa pausa/lock órfãos (ex.: depois de desligar o PC) e roda o comando. No
Gujian, `continue.json` chama `projects/gujian-1/work/run_mt_hy_all.py` (loop sem bash,
mesmos marcadores `=== START`/`=== END`/`ALL DONE`, retomada por `src` já em
`pt_all_mt.jsonl`). Teste 112 cobre controle pause/resume (Python com thread,
JS com processo filho), health `paused`, criação do `.bat` e launcher real;
`npm test` 112/112. A janela em si não foi vista visualmente pelo agente.

## ✅ Auditoria v0.40.0 — correções de risco técnico e isolamento de dados (v0.40.0, 31 tools, 126 testes)

Auditoria completa das Fases 1–7 sem tocar vídeo nem QA visual. Correções
principais: `think: false` segue padrão em todas as chamadas de lote (com retry
sem a chave `think` em HTTP 400); dados de jogo (falantes, glossário base,
homófonos) saem do núcleo e passam a viver em
`projects/<slug>/language_pack.json` (`loadLanguagePack`, com aviso em log
quando o arquivo falta) — `gujian-1`, `xuan-yuan-sword-gate-of-firmament-ptbr`
receberam o pacote e `bloodyspell` foi conferido; `translate_texts` ganha
`task` (`ui`/`literary`), `validate_patch` ganha `syncManifest` com padrão
`false` (auditoria somente-leitura; promoção de `injected` e mudança de
`translation` só com `--sync-manifest`/`--resync-manifest` explícitos),
`translate_video`/`patch_font`/`apply_glossary` expõem `reuseAss`/`scan`/
`allowResize`/`projectSlug`, e o registro `occurrence` chega ao QA e ao
manifesto. QA estrutural, write-back XML e o pipeline 2 fases/passe único
respeitam `translate: false` com CJK (sem sair vazio e fora do `cjkResidual`);
`selectGlossaryTerms` continua detectando termo CJK pela origem mesmo quando ele
não aparece literalmente no pivô EN. Também entram: pausa não bloqueante no
tracker JS, launcher com lock exclusivo, `progress_tracker.py` com retry de
escrita atômica no Windows, HUD com estado `missing`/fallback sem Pillow,
`parseTableXml` robusto, `restorePlaceholders` em passe único, versão/testes
sincronizados em `package.json`/`src/index.js`/docs e documento
`AUDITORIA_v0.40.0.md`. Verificado: `npm test` 126/126 e os 4 selftests Python;
a validação real de vídeo/Unity fica para a rodada separada.

## ✅ HUD também em fluxo Python — `progress_tracker.py` abre a janela (v0.38.0, 31 tools, 111 testes)

O lote em massa `hy-mt1.5` roda por script direto (`projects/gujian-1/work/mt_hy.py`), fora
do MCP, e por isso não abria o HUD. `scripts/progress_tracker.py` agora tem
`ensure_hud(progress_path)` (espelho do `ensureHud` do JS): chamado no
`Progress.__init__`, dispensa a janela se já houver lock vivo, remove lock
órfão (PID morto), dispara `scripts/progress_hud.py` destacado com stdio
fechado (`pythonw.exe` do venv → `python.exe` → PATH) e grava falha de spawn em
`<progress>.hud.log`. `AUTOLOCALIZE_NO_HUD=1` continua desligando só a janela.
O `mt_hy.py` passou a usar `Progress` em `projects/gujian-1/logs/progress.json`,
então o HUD aparece em todos os lotes de MT (e nos fluxos de textura, que já
usavam o tracker Python). Locks órfãos de `bloodyspell`/`xuan-yuan` removidos.
Teste 111 cobre `ensure_hud` (abre, lock vivo, lock órfão, erro de spawn);
`npm test` 111/111.

## ✅ Modo CPU retirado — `qwen3-vl-8b-gpu` é o único perfil (v0.37.0, 31 tools, 110 testes)

O 8B Q4_K_M ocupa ~5,6 GB de VRAM e cabe inteiro nos 8 GB da RTX 2060 Super,
então o perfil `qwen3-vl-8b-cpu` (`num_gpu 0`) e a alternância `LLM_MODE`
saíram: `config/llm.json` agora tem só `{"model": "qwen3-vl-8b-gpu"}`,
`config/ollama/Modelfile.gpu` é o único Modelfile e `resolveLlmMode`/
`normalizeLlmMode`/`LLM_MODE`/`CONFIG.llmMode` foram removidos de
`src/config.js`, `src/translation-guide.js` e `scripts/translation_prompt.py`.
`LLM_MODEL` (env) ou `"model"` em `config/llm.json` ainda forçam outro perfil;
`LLM_MODE` é ignorado. O modelo segue padrão para texto e imagem, mas toda
revisão de tradução é manual pelo agente (§0.2 do `AGENTS.md`). Teste 14 confere
o perfil único e que `LLM_MODE` não muda mais o modelo; `npm test` 110/110.

## ✅ Modelo padrão passa a ser Qwen3-VL-8B-Instruct (v0.36.0, 31 tools, 110 testes)

`qwen3-vl:8b-instruct-q4_K_M` (6,2 GB) substitui o `qwen3-vl:30b-a3b-instruct`
como modelo único de texto e visão do MCP. Escolha medida no benchmark de 100
textos e 12 imagens: 89/100 textos exatos contra 87/100 do 30B, 0,96 s/str
contra 5,83 s/str, 59,4 tok/s contra 13,2 tok/s, 5,62 GB de VRAM (o 30B rodava
em CPU com 0 MB); na visão, 11/12 imagens exatas contra 12/12, 3,59 s/img
contra 30,98 s/img. Perfis em `config/ollama/`: `qwen3-vl-8b-cpu` (padrão,
`num_gpu 0`, RTX livre) e `qwen3-vl-8b-gpu` (`num_gpu 99`, modo
`LLM_MODE=hibrido`: o 8B cabe inteiro nos 8 GB). `config/llm.json`,
`src/config.js`, `scripts/translation_prompt.py` e as referências de
`ocr_and_style.py`, `unity-translate.py` e `video_pipeline.py` atualizados;
testes 14 confere os nomes novos e a alternância por `LLM_MODE`.

## ✅ Modelo único Qwen3-VL-30B-A3B-Instruct — `qwen3-vl-30b-cpu` / `hibrido` (v0.35.0, 31 tools, 110 testes)

> Substituído na v0.36.0 pelo `qwen3-vl:8b-instruct-q4_K_M` (perfis
> `qwen3-vl-8b-cpu`/`qwen3-vl-8b-gpu`) — ver entrada acima.

`qwen3.5:9b` e `qwen3-vl:8b` saíram: texto e visão usam o mesmo modelo
multimodal MoE `qwen3-vl:30b-a3b-instruct` (Q4_K_M, 18 GB, Ollama). Perfis em
`config/ollama/`: `qwen3-vl-30b-cpu` (padrão: `num_gpu 0`, `num_thread 12`,
`num_ctx 8192`, `temperature 0.3` — RTX 2060 Super fica com 0 MB) e
`qwen3-vl-30b-hibrido` (`num_gpu 8`: offload parcial conservador). Alternar sem
editar código: `LLM_MODE=cpu|hibrido` (env, prioridade) ou `"mode"` em
`config/llm.json` (padrão `cpu`). `think: false` segue em todas as chamadas de
lote. Resolvido em `src/config.js` (`resolveLlmMode`/`resolveLlmModel`,
`CONFIG.llmMode`/`llmModel`) e no espelho `scripts/translation_prompt.py`;
`TRANSLATE_MODEL`/`VISION_MODEL`/`UI_MODEL`/`GLOSSARY_MODEL` valem o mesmo
perfil.

## ✅ Auditoria visual automática em segundo plano — `visual_qa_capture` (v0.34.0, 31 tools, 110 testes)

Nova 31ª tool (`scripts/qa/visual_qa_capture.py` + `src/visual-qa.js`):
`mode: "folder"` (padrão seguro, lê PNG/JPG de `05_review/screenshots/`),
`window` (HWND do jogo já aberto, `PrintWindow(PW_RENDERFULLCONTENT)` sem roubar
foco) ou `background` (só com `launchGame: true`: Desktop virtual oculto via
`CreateDesktopW`, modo janela para Unity `-screen-fullscreen 0 -popupwindow`,
fallback fora da tela `x=-32000, y=-32000` com foco só na captura, teclas por
`PostMessageW`; processo/Desktop fechados em `finally`). `launchGame: false` é o
padrão e `validateVisualQaOptions` recusa `background` sem ele. PaddleOCR
(`enable_mkldnn=False`) + heurísticas classificam `E_VISUAL_BLACK_SCREEN`,
`E_VISUAL_CJK_RESIDUAL`, `E_VISUAL_MISSING_GLYPH`, `W_VISUAL_EN_LEAK` (fora do
glossário `translate:false`), `W_VISUAL_EDGE_CLIP`, `W_VISUAL_GLYPH_GAP` e
`W_VISUAL_LOW_CONTRAST` (info); saída em `05_review/visual_qa/<timestamp>/`
(anotados + `visual_qa_report.json`); error/warning em `needs_review.json`
(`type: "visual"`, idempotente), eventos `stage: "05_review"` e `STATUS.md`
regenerado. `--selftest` offline (10 checks, sem carregar modelo) e teste 110
(`npm test` 110/110). Rodado em `folder` no projeto Bloody Spell com imagens
sintéticas (3 frames, 6 achados: 1 erro + 5 avisos).

## ✅ OCR paralelo com cache e tradução automática do vídeo (v0.33.6, 30 tools, 109 testes)

No caminho automático (sem `--reuse-ass`), o OCR roda em processos paralelos
(`AUTOLOCALIZE_OCR_WORKERS`, `AUTOLOCALIZE_OCR_CHUNK`) com o mesmo PaddleOCR e
checkpoint por frame em `ocr_detect_cache.json` (escopo por vídeo/tamanho/mtime,
ROI, idioma, confiança, passo e largura; rerun sai do cache). `_ocr_bbox_ok`
descarta caixas fora do frame ou altas demais (>12% da altura) que viravam
falso positivo; o modo band refina tempos e bbox dos blocos do OCR com
`detect_source_run` (`timing: "ocr_source_runs"`). A tradução automática estava
quebrada: o `--lang ch` do OCR ia direto para `unity-translate.py
--source-lang ch`, que só aceita `en|zh|es|ja` e saía sem traduzir; novo
`source_lang_of` converte o código (`ch`→`zh`, `en`→`en`). Relatório grava
`secondsOcr` e `secondsTranslation`. Rodada completa sem `--reuse-ass` no vídeo
de 35 s: OCR frio 1751,5 s (~29 min), tradução 19,3 s, band 216,4 s (37,4 s +
0,0 s + 178,8 s, 0 chamadas, 49 acertos); 10/10 cues com frames iguais ao
validado, 0 resquícios em 39 frames. Self-test do pipeline com 17 checks.

## ✅ Cache das detecções da tarja e medida do tempo extra (v0.33.5, 30 tools, 109 testes)

`band_detect_scope`/`load_band_detect_cache`/`save_band_detect_cache` guardam as
caixas do PaddleOCR em `band_detect_cache.json` por vídeo (tamanho/mtime),
dimensões e ROI; `detect_source_run`, `find_band_residuals` e
`check_band_residual.py` reaproveitam o cache (e o verificador nem carrega o
modelo quando todos os frames estão em cache). O `inpaint_report.json` grava
`secondsSourceRuns`, `secondsResidual`, `secondsRender`, `detectorCalls` e
`detectionCacheHits`. Rodada completa no vídeo de 35 s: cache vazio 350,5 s
(alinhamento 65,7 s + verificação 90,3 s + render 194,5 s; 49 chamadas ao
detector); cache preenchido 230,8 s (alinhamento 37,6 s, verificação 0,0 s,
render 193,1 s; 0 chamadas, 49 acertos); 0 resquícios nos dois fluxos. Teste 109
confirma que a segunda chamada de `detect_source_run` sai do cache sem detector.

## ✅ Tarja alinhada aos runs reais da legenda original (v0.33.4, 30 tools, 109 testes)

A tarja deixou de depender do offset do `.ass` + `BAND_PAD` para o tempo: em
`--reuse-ass`, `detect_source_run` acha a bbox do texto original num frame âncora
com o detector do PaddleOCR e rastreia o padrão de glifos (top-hat +
`matchTemplate`, correlação ≥0,5) para trás e para frente, parando no primeiro
frame em que o texto some. O bloco passa a usar `start_frame`/`end_frame` reais
desse run e a bbox medida no run; `band_cues` usa `pad=0` por padrão, então o
vão entre falas fica sem tarja e não há sobreposição. `BAND_PAD` só permanece
como fallback quando o run não pode ser medido (`timing: "fallback"`), e o
relatório grava `timing`/`alignedBlocks`. `transition_fade_frames` agora inclui
os vizinhos de fora (`s-1`/`e+1`) para pegar texto que escape da janela; o
filtro de geometria descarta caixas estreitas/altas (`largura < 1,2× altura`,
silhueta do cenário no frame 589 do vídeo real). Teste
109 valida o detector real, a cobertura e o run real (bloco com folga 0..4 →
run 1..3 com fade a 35% incluído e frames vazios fora).

## ✅ Teste automático de zero resquício da legenda fora da tarja (v0.33.3, 30 tools, 109 testes)

`transition_fade_frames(cues)` escolhe as pontas do fade (`start_frame`,
`end_frame`), o começo/fim do bloco real (`block_start`, `block_end`) e os
vizinhos das transições; `find_band_residuals` roda o detector de texto do
PaddleOCR na faixa inferior desses frames e devolve qualquer caixa que não fique
inteira dentro de uma tarja ativa (falsos positivos altos de nuvem/corte de cena
são descartados por geometria: altura 0,8–12% da altura, largura ≥2% da largura,
score ≥0,35 e começo na metade de baixo da ROI). O pipeline roda esse verificador antes do render e **aborta** se
houver resquício, gravando `residualChecked`/`residualHits` no
`inpaint_report.json`; `scripts/video/check_band_residual.py --work-dir` repete a
conferência num trabalho já existente e grava `residual_report.json` (saída 1 se
houver hit). Teste 109 valida seleção, contenção e detecção real com PaddleOCR em
frames sintéticos (texto coberto, texto fora e fade a 35% de opacidade); 109/109.
Rodado também no vídeo validado de 35 s: 0 resquícios fora das tarjas.

## ✅ `translate_video` validada: zero resquício da legenda original é regra fundamental (v0.33.2, 30 tools, 108 testes)

O usuário aprovou o resultado no vídeo de 35 s (10 tarjas, 732 frames, sem
nenhum resquício da legenda original). A regra virou invariante do modo `band`:
`validate_band_coverage(cues)` confere que a bbox de cada fala original fica
inteira dentro do retângulo da tarja antes do render e aborta com erro explícito
se escapar (por 1 px que seja); o `inpaint_report.json` grava
`originalCovered: true`. `band_layout` passou a aceitar bbox de até 94% da
largura / 34% da altura (os mesmos limites da tarja), então a cobertura não é
cortada pelo clamp antigo de 86% / 30%. Self-test e teste 108 cobrem a regra
(tarja que deixaria o original visível é recusada); 108/108. Validação final no
vídeo de 35 s: `source_35s_PTBR.mp4` MD5
`735f7da4868be4a17ab72dbadd428ad9`.

## ✅ Tarja do vídeo: corte no fim real do bloco e tarja mais enxuta (v0.33.1, 30 tools, 108 testes)

No teste do vídeo de 35 s, uma frase inglesa larga aparecia dos dois lados da
tarja nova por 4 frames: em falas coladas o cue seguinte entrava 6 frames antes
(no fade) e o anterior era cortado 6 frames antes do fim do próprio bloco.
`band_cues` agora mantém o cue anterior até `block_end` e só inicia o próximo em
`block_start`; a folga da tarja caiu de `0,85*fs`/`0,45*fs` para
`0,55*fs`/`0,30*fs` (25 px lateral e 14 px vertical a 1080p), ainda cobrindo toda
a bbox com margem. Com `--reuse-ass`, `detect_source_bbox` passa a medir a bbox
nos frames em que a tarja realmente aparece (`start_frame..end_frame`), então o
fade que pega o resto da fala anterior também fica coberto. Teste 108 cobre o
corte em falas coladas e o self-test confirma 100%; vídeo de 35 s regerado e
conferido nos frames de transição sem inglês visível.

## ✅ Vídeo por tarja opaca (`band`) — padrão do `translate_video` (v0.33.0, 30 tools, 108 testes)

O inpainting por IA não entregou o resultado esperado no vídeo real (texto
residual, perda de arte atrás da legenda e tempo alto), então o motor padrão do
`translate_video` passa a ser a **tarja opaca** (`inpaintEngine: "band"`, ou
`videoMode: "band"`): retângulo `#0A0A0C` opaco com canto arredondado (12 px),
filete branco a 10% e texto PT-BR branco centralizado em Segoe UI 46 px
proporcionais à altura, com higienização de caracteres não suportados (`～`,
`─`, `\N`, controles). A tarja é dimensionada pela bbox do texto original com
folga (`band_layout`), os cues ganham margem de fade de 6 frames e nunca se
sobrepõem (`band_cues`). Roda em CPU com Pillow + ffmpeg: a trava `cuda_info`
fica só para `lama`/`propainter`, que continuam disponíveis como motores legados.
`--reuse-ass` e `dryRun` seguem iguais; com `--reuse-ass` a bbox original vem de
`detect_source_bbox` (detector do PaddleOCR em amostras da fala).
`inpaint_report.json` grava `engine: "band"`, nº de blocos/cues e tempos. Teste
108 cobre `validateVideoOptions` com padrão `band` (e `lama`/`propainter`),
geometria/higienização/sem sobreposição e geração de frames com tarja sem CUDA.

## ✅ Vídeo com legenda queimada — `translate_video` (v0.32.1, 30 tools, 108 testes)

Vídeo de jogo com legenda "assada" na imagem não passa por nenhuma superfície de
texto, então ficava em chinês. A 30ª tool roda cinco etapas isoladas de VRAM:
frames (ffmpeg/RAD), OCR temporal na faixa inferior a cada frame e limiar 0,35
(cobre o fade-in/fade-out), agrupado em falas, tradução pelo pipeline híbrido,
inpainting **só nos segmentos com fala** (ROI recortada, 9 frames de contexto e
máscara propagada para a janela inteira; frame sem legenda é cópia direta) com
**LaMa TorchScript** (`big-lama.pt` via
`torch.jit.load`, ~0,3 s por recorte) e ProPainter como alternativa temporal, e
render do `.ass` PT-BR queimado com remux do áudio. Sem CUDA o pipeline aborta
em vez de rodar na CPU. O build leva o
resultado como `replace_file`. Teste 108 cobre o agrupamento do OCR, o `.ass` com
acentos e o registro das 30 tools. Também aceita `.unt` (o vídeo real do jogo:
ASF com WMV3/WMA) — esses contêineres saem em `.mp4`.

## ✅ Falas de cena do tutorial (level*) — feito (v0.31.8, 29 tools, 107 testes)

As falas gravadas dentro dos `level*` (cerca de 900 ocorrências em 26 fases)
ficaram em chinês porque não são TextAsset nem tabela: são strings
`u32 + utf-8 + NUL` dentro de MonoBehaviour, com slot de bytes fixo. O passo novo
extrai cada slot, traduz para PT-BR e injeta no build regravando o `u32` e
preenchendo o resto com NUL — o objeto mantém o tamanho e a legenda não desloca
para o lado. Fala que não cabe vira `E_INJECT_SIZE_MISMATCH` (com o texto e o
tamanho do slot na mensagem) em vez de gravar pela metade; um passe de
condensação com orçamento em bytes deixa a maioria caber.

## ✅ Atualizar de uma versão anterior da tradução — feito (v0.31.7, 29 tools, 106 testes)

Instalar o pacote novo sobre um jogo que já tinha a tradução anterior saía com
código 2 (e o rollback apagava o único backup do jogador): o `.pat` do VPatch
casa por CRC e o arquivo traduzido por outro pacote não é o original nem o texto
novo, então o primeiro arquivo recusava. O laço de aplicação agora, ao receber
recusa e achando o original em `_Backup_Traducao`, restaura esse arquivo do
backup e reaplica o mesmo `.pat` uma única vez (`$R8` conta os restaurados); sem
backup continua restaurando tudo e abortando com a mensagem de "Verificar
integridade". Teste 87 confere o bloco no `.nsi` gerado.

## ✅ Acentuado de cabeça para baixo nas dicas — feito (v0.31.5, 29 tools, 106 testes)

"atr ás" e "botões" continuavam com o acentuado 180° fora da letra (o "ã" de
"chão" saía como um borrão acima do "a"). A comparação da célula do acentuado
com a letra base no atlas mostrou que as letras originais (`flipped = True`) são
gravadas giradas 90° no sentido **horário** — `pack_glyphs` girava no
anti-horário, o que troca largura/altura igualmente mas inverte o desenho em
180°. Agora o giro segue a letra base (`rotate(-90)`), o teste 93 confere a
orientação por pixel e o rebuild refaz os glifos a partir do `.assets` pristino.
As dicas do tutorial vêm dos literais do `Assembly-CSharp.dll`: `defense: F`,
`defense: LB`, `defense: ` e `defense:  ` entraram em `dll_strings_pt.json`
como `defesa: …`.

## ✅ Rótulo de dificuldade no texto do menu — feito (v0.31.4, 29 tools, 106 testes)

O menu de seleção de dificuldade lê a tabela de UI, e o encurtamento do slot
havia virado `Duro`/`Averno`. O texto do menu é `Difícil`/`Inferno` (e
`setting/difficultyInfo_diyu` já fala "o Difícil"), então as duas chaves voltaram
ao texto do menu. Como o en original é `Hard`/`Hell` (4 colunas) e a caixa real é
a mesma lista em que `Paraíso` (7 colunas) aparece inteiro, o orçamento passou a
ser medido por chave: `05_review/ui_width_allow.json` (`{key, columns, why}`) +
`--allow` no `unity-ui-width-scan.py`, com `columns_budget`/`allowed_keys` no
relatório. Sem o arquivo, o orçamento global continua. Verificado com `npm test`,
`build_offset_patch` (relatório `ok`, `allowed_keys` preenchido) e
`validate_patch`.

## ✅ Contagem de regras e staleness do `apply_patches` — feito (v0.31.3, 29 tools, 106 testes)

`apply_patches` reportava 405 regras com 393 linhas no `patches.jsonl` do
projeto: as 12 extras são as camadas `core` (11) e `engines/unity` (1). Agora a
resposta traz `rules` como soma e `rulesByLayer` com a quebra por camada, e a
mensagem do evento mostra a mesma conta. O `W_STALE_PATCH` passou a ser decidido
**depois** da passagem das tabelas `03_translated/tables/*.xml`: o "já aplicado"
conta o texto novo no XML, então as regras corrigidas na última rodada
(P045/P085/P090 e as demais) deixam de ser acusadas e o build não acumula aviso
novo. `translations.jsonl` (histórico do modelo) saiu da cascata. Verificado com
`npm test` (106/106), `apply-detail` (`stale: []`, `hits 0`, `applied 0`) e
`build_offset_patch` + `validate_patch`.

## ✅ Nomes de enum do metadado no build — feito (v0.31.2, 29 tools, 106 testes)

`LeftButton`/`RightButton` não são literais `#US`: vêm de
`InputControlType.ToString()`, na heap `#Strings` do metadado. O rename virou
etapa versionada: `scripts/unity-dll-metadata.py` (`apply`/`selftest`) +
`project.json -> dllMetadata` + `05_review/dll_metadata_pt.json`, rodando no
`build_offset_patch` a partir do pristino do backup, mesmo tamanho em bytes e
evento `I_DLL_METADATA`. Rebuild limpo não devolve mais o inglês ao tutorial.

## ✅ Acento deitado no jogo — feito (v0.31.1, 29 tools, 106 testes)

O atlas das fontes bitmap deste jogo guarda o glifo rotacionado 90° e com
`flipped = True`; o `patch_font` gravava em pé com `flipped = False` e todo
acentuado saía deitado ("ch8o"). Correção em `scripts/unity-patch-font.py`:
célula girada, `uv` pela célula, `vert` pela tela, `vert.y` alinhado ao fundo da
letra base e `flipped = True`.

## ✅ HUD que não fica pendurado — feito (v0.31.0, 29 tools, 106 testes)

Se o lote falhasse **depois** do pipeline (QA, escrita das tabelas) o
`progress.json` seguia `running` e a janela ficava aberta para sempre; se o
processo morresse, ninguém fechava nada.

- **`pid` no estado** (`src/progress-tracker.js` e `scripts/progress_tracker.py`):
  a janela sabe quem está escrevendo o arquivo.
- **Guarda de saída**: exceção não tratada/`exit` do processo do lote grava
  `status: "error"` + `active: false` (handler síncrono em `process.once("exit")`
  no JS e `atexit` no Python) — nada de "running" eterno.
- **Detecção na janela** (`scripts/progress_hud.py`): `health()` classifica em
  `running`/`dead`/`stalled`/`done`; pid morto → grava `error` no arquivo e fecha
  em 8 s; `updatedAt` parado por mais de `--stall-seconds`
  (env `AUTOLOCALIZE_HUD_STALL`, default 300 s) → mostra `PARADO` e fecha (o
  arquivo continua `running`, porque o lote pode estar só lento).
- **`finish` no fim de verdade**: em `translate_texts` ele passou para depois do
  QA/memória/tabelas, e todo o trecho final roda em `try/catch` (idem
  `translate_texture`/`translate_textures_batch`); erro ali vira `error`.
- **Teste 106**: `--dry-run` com pid morto/`updatedAt` velho, `mark_failed`
  regravando o arquivo, processo que sai com `exit(7)` e erro na escrita da
  tabela (XML que é diretório) terminando em `status: error`.

## ✅ Diálogo de 1 linha: 102 colunas, tom wuxia e condensação — feito (v0.30.0, 29 tools, 105 testes)

O teste em jogo (9 capturas, `temp/shots/erros-blood/`) mostrou a legenda do
`Dialog` **sem quebra de linha**, com `[E] Avançar`/`[Q] Fim` à direita: falas de
105–212 colunas invadiam os botões e as acima de ~125 cortavam as duas bordas
(`Sem Rosto:` → `Rosto:`); o polimento também soltou gíria (`tá`, `pra`) e calque
(`Não é má` para 不错).

- **Orçamento por superfície**: `qa_limits.slot` ganhou `singleLine: true` e
  `severity: "error"`; `visibleWidthRaw` conta o prefixo `Falante: ` e o
  `05_review/qa_limits.json` do projeto fixa `Dialog.content` em **102** colunas.
  O core mantém 300 (caixa que quebra linha) — a camada do projeto vence.
- **Prompt de Fase 2**: `[LIMITE] corpo da fala: no máximo N caracteres`
  (N = 102 − prefixo) + regras 15–17 (wuxia sem gíria, concisão obrigatória,
  sujeito/perspectiva fiéis ao `[ZH]`).
- **Condensação**: `buildCondensePrompt` + `enforceLineBudget` — até 3
  tentativas encadeadas + uma tentativa extra com “faltam N caracteres” (até 4
  chamadas) quando a fala passa do teto e, para o que o 12B erra por poucos, o
  corte determinístico `shrinkToBudget` (aposto → frase → trecho, em fronteira de
  palavra, com tags `<color>` e glossário preservados).
- **Registro**: `05_review/qa_rules.json` (`informal-register` com lookarounds
  Unicode e calque `Não é má`, ambos `error`) e normalizadores `Pra→Para`,
  `pra→para`, `tá→está`, `Não é má→Nada mal`. `apply_patches` passou a aplicar a
  cascata também em `03_translated/tables/*.xml` (era o buraco: a memória era
  corrigida e o XML injetado não).
- **Teste 105**: 102 passa / 103 reprova (prefixo conta), coloquialismo e calque
  como erro, `maxChars` no prompt e condensação com `dialogCondensed=1`.

## ✅ HUD de progresso ao vivo (`progress.json` + janela nativa) — feito (v0.29.0, 29 tools, 104 testes)

Lote de tradução demorado não mostrava nada: 1.200 falas em três fases (rascunho,
unload, polimento) e um lote de texturas com OCR/LaMa/gate/render ficavam sem
sinal visível — só o fim. Agora `translate_texts`, `translate_texture` e
`translate_textures_batch` mantêm `projects/<slug>/logs/progress.json` (legado:
`temp/workspace/progress.json`) com **escrita atômica** (`.tmp` + rename) e
abrem **uma** janela nativa por lote:

- **`src/progress-tracker.js`**: `percentOf`/`ratePerMinute`/`etaSecondsFor`,
  tracker com `setStage`/`tick`/`finish`/`fail`, lock `progress.json.hud.pid`
  (PID vivo) e disparo de `scripts/progress_hud.py` com `detached: true`,
  `stdio: "ignore"`, `child.unref()` — o MCP continua stdio puro.
- **Texto**: Fase 1 (rascunho) vale metade do lote, depois
  `Descarregando VRAM (keep_alive: 0)` e Fase 2 (polimento) fecham `current`;
  cada janela publica `previewSource`/`previewTarget` da última fala.
- **Textura**: `scripts/progress_tracker.py` (espelho Python) escreve as etapas
  `OCR da textura` → `Inpaint LaMa` → `Gate anti-sobreposição` → `Render PT-BR`,
  com `previewImagePath` na `*_clean.png`/`*_pt.png`; o lote avança por arquivo.
- **`scripts/progress_hud.py`**: tkinter + ttk, 540×360 no canto inferior
direito, tema escuro, badge do modelo na GPU, barra suave, itens/min, ETA,
prévia lado a lado (Original/PT-BR) ou miniatura (PIL opcional), toggles
`Sempre no topo`/`Manter aberto`, leitura a cada 300 ms e fechamento 8 s após
`completed`/`error`. `--dry-run`/`--selftest` para headless.
- **Testes 103/104**: `progress.json` íntegro durante o lote (sem `.tmp`),
  `%`/itens/min/ETA, `status: completed`, prévia, nenhuma janela sob
  `AUTOLOCALIZE_NO_HUD=1`; `--selftest`/`--dry-run` do HUD e o caminho headless
do processo.

Próximo passo conhecido: ETA da Fase 1 é meia-barra (uma unidade por rascunho),
então o número serve de orientação, não de promessa.

## ✅ Arquitetura híbrida + trava de glossário + memória x tabela — feito (v0.28.0, 29 tools, 102 testes)

O diálogo 12002 do Bloody Spell provou que traduzir **do inglês** perde o original:
`这些魔物为什么可以毫发无伤地通过师门结界？` virou `Como esses monstros atravessam o
selo?` — `毫发无伤` (ileso), `师门` (nossa seita) sumiram, `结界` (barreira) virou
`selo` e a capacidade (`可以`) virou passado. O glossário tinha
`enchantment -> barreira mágica` e nada foi aplicado. Correções na tool:

- **Guarda anti-eco (v0.28.1)**: o gemma 12B às vezes devolve o bloco de entrada
  inteiro (`[ZH] … [PIVOT_EN] … [RASCUNHO_MT] …`) e isso passava no QA quando a
  origem já era CJK (o `cjkResidual` era só contado). Agora `usableTranslationBody`
  recusa eco de prompt e CJK, cai para o rascunho e depois para o reparo, e nada
  disso entra no XML ou na memória; o falante do pivô acima de 24 caracteres
  também deixou de virar string vazia.

- **Roteamento híbrido**: Fase 1 `ali6parmak/hy-mt1.5:latest` (ZH fiel, temp 0.1)
  → `keep_alive: 0` → Fase 2 `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M` (diálogo/lore,
  temp 0.3, `num_ctx 3072`) ou `qwen3.5:9b` (UI curta/controles/`MsgTips`/
  `UITable`/glossário). `gemma3:12b` oficial (8,2 GB) saiu do disco: não cabe nos
  8 GB da RTX 2060 Super junto com nada.
- **`E_GLOSSARY_MISS`**: termo obrigatório (origem CJK curada ou `mandatory: true`)
  presente na origem ZH ou no pivô EN tem de reaparecer como alvo, alias ou
  palavra de conteúdo (`barreira mágica` aceita `barreira`/`barreiras`);
  `translate:false` fica fora. Glossário legado de palavra comum em EN não vira
  erro (sujeito oculto do ZH criaria falso positivo).
- **Write-back + auditoria**: aprovado na memória é gravado no XML da tabela por
  `(id, field, ocorrência)`; `review_translation` e `build_offset_patch` comparam
  memória x XML (`W_TABLE_SYNC_DIVERGENCE`, `table_sync_report.json`), porque o
  build injeta o XML inteiro e nunca o valor que só vive na memória.
- **Retradução seletiva**: `tableFilter`/`ids`/`forceRetranslate` e
  `pairTables: true` pareando `Dialog.xml` (ZH, manda no sentido) com
  `Dialog_en.xml` (EN, apoio) por `(id, field, ocorrência)`.
- **`locate_text_surfaces`/`plan_extraction`**: o pareamento vira regra explícita
  do projeto (`primaryLang`/`pivotLang` em `project.json` + passo no plano).

## ✅ Legendas dos dropdowns do Modo Foto + caixa da dica — feito (v0.27.6, 29 tools, 98 testes)

Depois das cores, sobraram dois detalhes no painel do Modo Foto: as legendas de
`Feminina`/`Masculina`/`Dança` mostravam `默认` (chinês) mesmo com as opções em PT,
e a linha de atalhos ficava encostada no slider `Olhos Y`. A legenda **não** é o
`m_Options` do dropdown: é um rótulo do prefab com o texto cozido, e `默认` (6 B)
não cabia no slot (`u32+texto` de 6 B) para virar `Padrão` (7 B). O
`unity-scene-labels.py` passou a usar os 0..3 bytes de **padding NUL** do slot
alinhado (regravando o `u32`, sem mudar o tamanho do arquivo) e as três legendas
entraram em `03_translated/assets_ui_labels.jsonl`. Para a dica, o tamanho/posição
não vêm de string: `05_review/prefab_props.json` leva a `m_AnchoredPosition` do
`RectTransform` (980×80, texto centralizado) e `scripts/unity-prefab-props.py`
aplica o typetree no build, 20 px abaixo — a caixa sai de baixo do slider sem
mexer na fonte.

## ✅ Reflow das listas de opções (cores do "Outros" no Modo Foto) — feito (v0.27.5, 29 tools, 96 testes)

A lista de cores do painel `Outros` (`Cor fundo`: None/Red/Blue/…) tem itens com
só **4 bytes** de campo (`align4(4+len)-4`), e nomes PT como `Vermelho` (8 bytes)
não cabem nesse item. Reescrever só aquele item empurraria as opções seguintes,
então o `patch_lists` ganhou o **reflow**: quando algum item precisa crescer, a
lista inteira é reescrita em sequência — cada item com o próprio trailer de 12
bytes preservado e padding NUL — e a operação só é aceita se o **total da lista
ficar idêntico** ao original (outro item encurta na mesma medida). O relatório
traz `relocated` (id antigo → id novo) e a auditoria do
`unity-textasset-patch.py` segue esses ids para conferir o texto injetado.
`None` → **Nada** (4 B) compensa `Red` → **Vermelho** (8 B); as demais cores
(Amarelo, Verde, Roxo, Rosa, Preto, Branco, Azul) cabem no lugar.

## ✅ Listas de opções com padding NUL (poses/danças/músicas do Modo Foto) — feito (v0.27.4, 29 tools, 95 testes)

As listas de opções do `Dropdown` do Unity serializam a string como
`u32 + texto` **alinhado a 4 com NUL**, e não com espaços como as linhas da
tabela. O `read_item` do `photo_option_lists` só aceitava espaço, então essas
listas nunca eram encontradas: o jogo ficava com `默认`, `休闲待机1`, `宅舞1`
em chinês dentro do Modo Foto. Agora o leitor aceita os dois paddings e devolve a
capacidade real (`align4(4+len)-4` para string do Unity, `len` para slot de
tabela); o `patch_lists` grava o novo tamanho e completa até a capacidade, então
a opção seguinte continua no mesmo offset e o objeto não muda de tamanho.
Extração e reinjeção usam o mesmo caminho (`kind=photo-option`), agora lendo as
listas de pose/dança/música. O teste 62 passou a esperar a capacidade alinhada e
o 95 cobre o padding NUL, o tamanho preservado e o slot de tabela sem inflar.

## ✅ `patch_font` numa cópia pristina, com o resultado como base — feito (v0.27.2, 29 tools, 94 testes)

O reset por objeto da v0.27.1 não funcionava: `set_raw_data` só alimenta a
escrita, o typetree do UnityPy relê do buffer do arquivo, e o atlas do
`resources.assets` do build continuava dobrado (`verified 8/15`). O
`build_offset_patch` agora copia o `.assets` do `_backup_jogo_original` para
`06_build/font_src/` (com o `.resS` do jogo), roda `patch_font --out-dir
06_build/font_out` e usa o resultado como **base** do `06_build/patch`, reinjetando
o texto traduzido por cima (`unity-textasset-patch.py --src font_out`). Fonte
extra é recopiada do backup antes de patchear. Nada de reescrever `Font`/atlas
dentro do mesmo `SerializedFile`. Na v0.27.3 o reset por objeto (`--reset-from`,
reposicionamento do `EndianBinaryReader` e reload do `.assets`) foi removido do
script por ser caminho morto — o build não depende mais dele.

## ✅ `patch_font` do pristino, sem dobrar atlas e idempotente — feito (v0.27.1, 29 tools, 93 testes)

O `build_offset_patch` roda `patch_font` no mesmo `06_build/patch` a cada build.
Rodando em cima do arquivo já patchado, os mesmos 26 acentos eram reinjetados e o
atlas bitmap crescia/duplicava (2048×2048 → 2048×4096 com a imagem original nas
duas metades), então **todo texto dessas fontes saía invisível** — foi assim que o
painel do Modo Foto ficou em branco sem uma palavra. Agora: `--reset-from`
devolve `Font` e atlas ao pristino antes de injetar (tabela de UI e rótulos
traduzidos ficam); sem folga o glifo é **recusado** (`noRoom`) em vez de crescer,
e `--allow-resize` só aceita o atlas maior depois de conferir com tinta que as
UVs antigas continuam em cima do desenho (`scale`/`shift`); cada fonte reporta
`idempotent`, então a segunda passada devolve bytes idênticos.

## ✅ DLL do editor da Oficina — feito (v0.26.0, 29 tools, 91 testes)

O `'1.主角音效'` que sobrava em chinês no editor não estava no assembly do jogo:
`GameServer_Data/Managed/Assembly-CSharp.dll` tem heap `#US` próprio. Entrou
`project.json -> dllExtra` (lista de DLLs extras, mapa
`05_review/dll_strings_extra_pt.json`, mesmo `unity-dll-strings.py apply`), o
caminho do diff da árvore deixou de prefixar `BloodySpell_Data` em arquivos de
fora da pasta do jogo e o `.pat` só nasce quando o DLL muda. **Limite medido:**
nos dois assemblies não existe folga (2 bytes no fim do `#US`, zero entrada sem
`ldstr`), então a realocação não tem doador e só cabe tradução com o mesmo
número de caracteres (`'1.主角音效'` → `'1.Sons'`, `'音效'` → `'FX'`, `'无'` →
`'—'`); a lista de monstros do editor continua em chinês até existir um doador
ou crescer o stream (fora do escopo atual).

## ✅ Instalador por VPatch — feito (v0.25.0, 29 tools, 91 testes)

O `.exe` deixa de depender de Python/PyInstaller: o build roda `GenPat.exe`
(do próprio NSIS) de `_backup_jogo_original` para `06_build/patch`, gera
`<n>.pat` + `patches.ini` como payload (~80 MB no Bloody Spell, contra 1,2 GB
do applier) e o `.nsi` aplica com `vpatch::vpatchfile`. `OK` substitui o
arquivo; `OK, new version already installed` segue adiante; qualquer outra
resposta restaura o backup e aborta com `SetErrorLevel 2`, sem `MessageBox`
em modo silencioso. Instalador medido: 433 MB → ~85 MB.

## ✅ Instalador sem Python — feito (v0.24.0, 29 tools, 91 testes)

Portar o applier para NSIS puro não é viável: `FileOpen` só aceita `r|w|a`
(sem leitura/escrita aleatória) e os trechos cobrem 144 arquivos / 9,48 GB —
uma cópia byte a byte seriam bilhões de instruções. A solução foi empacotar o
próprio `unity-offset-patch.py` com PyInstaller (`tools/portable/aplicar_patch.exe`,
7,35 MB, sem reimplementar a lógica); o payload do instalador leva o binário e
o NSIS o executa, com `py -3` só como último recurso. Ciclo real repetido com
PATH sem Python: 148/148 aplicados e 148/148 restaurados.

## ✅ Ícone do jogo no instalador — feito (v0.23.4, 29 tools, 91 testes)

O `.nsi` saía sem `MUI_ICON` porque `icone_do_jogo` (a) iterava
`DIRECTORY_ENTRY_RESOURCE` como lista — é o diretório raiz — e (b) tentava
`Image.open` no blob do `RT_ICON`, que é um DIB cru. Agora os `RT_ICON` são
lidos por `pefile` e os blobs originais são montados num `.ico` multi-tamanho
(16→256), com `Icon`/`UninstallIcon` e `MUI_ICON`/`MUI_UNICON`; sem `pefile`,
.NET/PowerShell extrai o ícone associado. `pefile` instalado no `tools/env`.

## ✅ Desinstalador restaura o backup — feito (v0.23.3, 29 tools, 90 testes)

Teste real numa cópia da pasta do jogo (148 arquivos, 10,3 GiB): a instalação
passou (148/148 aplicados, 148/148 no `_Backup_Traducao`), mas o
`Desinstalar_Traducao.exe /S` deixou **0/148 restaurados** e apagou o backup. O
idioma `IfFileExists ... +2 0` pulava o `CopyFiles` exatamente quando o backup
existia. Agora `bloco_restauracao` usa `${If} ${FileExists}` e a seção
`Uninstall` aborta (mantendo o backup) se alguma cópia falhar; teste 87 confere
os dois no `.nsi` e o teste real foi repetido até 148/148 restaurados.

## ✅ Créditos com fonte única (`core/credits.json`) — feito (v0.23.2, 29 tools, 90 testes)

Autor padrão e catálogo de ferramentas estavam escritos três vezes (JS, espelho
Python e script do instalador) e a entrada do NSIS, duas. Agora
`core/credits.json` guarda `defaultAuthor`, `tools` e `stageTools`;
`src/project-manager.js`, `scripts/project_paths.py` (com `normalize_credits` na
mesma regra do JS: dedupe por `name` e preenchimento pelo catálogo) e
`scripts/build-nsis-installer.py` leem o mesmo arquivo. Teste 90 falha se o
literal do autor ou `Nullsoft & NSIS` reaparecer em `src/`/`scripts/`.

## ✅ Erro de slot stale fecha sozinho — feito (v0.23.1, 29 tools, 89 testes)

`build_translation_patch` emitia `E_INJECT_SIZE_MISMATCH` quando o `overflow`
passava de zero, mas build limpo nenhum fechava o erro: `build_nsis_installer`
seguia bloqueado (exigindo `force`) por um erro de build antigo. Agora o build
com `overflow == 0` emite o mesmo código como **info** com `auto_fixed: true` e
o `validate_patch` repete a prova ao reabrir o `.assets` do pacote
(`mismatchedTotal == 0`, sem CJK, campo `overflowClosed`). Bloody Spell:
14.661/14.661 registros injetados, 143 cenas com `overflow 0`, erro de 29/11
fechado e gate liberado sem `force`.

## ✅ Instalador NSIS (gate de release) + créditos dinâmicos — feito (v0.23.0, 29 tools, 88 testes)

`scripts/setup_nsis.py` acha/instala o `makensis` (MAKENSIS_PATH/NSIS_DIR → PATH
→ `Program Files` → `tools/nsis`, com winget ou pacote portátil);
`scripts/build-nsis-installer.py` gera o `.nsi` (`Unicode true`, utf-8-sig) com
créditos, Steam via `libraryfolders.vdf`, `_Backup_Traducao` dinâmico e
`Desinstalar_Traducao.exe`, compila com `/V2` e calcula MD5 em streaming.
A tool 29 `build_nsis_installer` é o gate final: bloqueia com erro aberto e
nunca é acionada pelos builds de trabalho. `project.json -> credits` registra
tradução, revisão e cada ferramenta de terceiro usada no pipeline.
Bloody Spell: instalador gerado a partir de `06_build/offset_patch` (148
arquivos, sem descartar nada do patch ativo).

## ✅ Textura de tela inteira fora do `resources.assets` — feito (v0.22.0, 28 tools, 85 testes)

**Sintoma:** a tela de créditos (`Equipe` → imagem com os nomes) não pode ser
traduzida por string: é uma `Texture2D` com tudo assado, e não estava no
`resources.assets` — o override só varria esse arquivo, então nem trocá-la nem
acrescentar créditos era possível.

**Correção:** `project.json` → `textureExtraAssets` (lista de `.assets` do jogo) e
`unity-texture-override.py --assets` aceitando repetição. O `build_offset_patch`
roda o override nesses arquivos **depois** do `patch_font` (a fonte inline
reescreve o `.assets`; sobrescrever antes perderia a troca) e marca cada um como
`replace_file`. O relatório mostra `credits_en (sharedassets0.assets)`.

**Regra:** imagem com texto assado fora do `resources.assets` é textura também —
liste o `.assets` em `textureExtraAssets` e desenhe o PNG do projeto.

## ✅ Literal do DLL maior que o original (realocação do `ldstr`) — feito (v0.21.0, 28 tools, 85 testes)

**Sintoma:** no menu Cenas da Oficina o nome da cena de treino continuava
"1.试炼场"; o texto é o literal `'.试炼场'` do `Assembly-CSharp.dll`, com 4
caracteres — "Treino" não cabe e o applier recusava a tradução.

**Causa:** o heap `#US` referencia string por offset no token (`0x70xxxxxx`), então
crescer um literal deslocaria todos os seguintes. Não havia folga livre (refs=0).

**Correção:** `unity-dll-strings.py apply` realoca. Uma tradução **mais curta** do
mesmo mapa deixa de ser preenchida com espaços (passa a declarar só o texto), e o
texto novo vira uma entrada `#US` completa na folga; os operandos `ldstr` do
literal antigo são reescritos para o novo offset. Sem folga, `noRoom` e o literal
continua no original — nunca escreve por cima de outro. Bloody Spell: `.试炼场` →
`.Treino` (16 bytes numa folga de 54).

**Regra:** literal curto do DLL não é beco sem saída — realoque o token.

## ✅ Glifo no cmap com célula vazia (acento "em branco") — feito (v0.20.1, 28 tools, 85 testes)

**Sintoma:** no menu da Oficina `ô/ã/â/ç/õ` não aparecem — "Dem nio", "Irm o"
— enquanto `ê/á/é` desenham normalmente. O espaçamento já estava certo.

**Causa:** a fonte `迷你简雪君` recebeu glifos do doador `STXINGKA`, que lista
esses acentuados no `cmap` com **contorno vazio**. O `patch_font` copiou o
contorno vazio e remapeou o `cmap` para ele: a letra "existe" (tem avanço), mas
não desenha. `font_coverage` conferia só o `cmap`, então o build voltava `ok`.

**Correção:** `merge_glyphs_into_ttf` exige contorno real do doador
(`ttf_glyph_ink`), testa as outras fontes do próprio `.assets` como doador de
reserva (o ARIAL tem os 5 acentos), reescreve glifo vazio já existente no alvo e
recusa gravar célula vazia; `patch_ttf_font` reporta `glyphSources`,
`emptyGlyphs` e conta glifo vazio como `missing`. `validate_patch` passa a
acusar `fontCoverage.blankGlyphs` (issue `font-glyph-missing`).

**Regra:** "está no cmap" não quer dizer "aparece na tela" — só contorno conta.

## ✅ Texto desenhado na textura dos prompts de interação — feito (v0.20.0, 28 tools, 84 testes)

**Sintoma:** "Hold down [E] to pick up", "Hold down [E] to end the enemy" e
"[Q] 结束" continuam no original com todo o resto traduzido.

**Causa:** não são texto. Varredura em `resources.assets`, `sharedassets*`,
`level*`, `TextAsset`, UITable, StreamingAssets e DLL: zero ocorrências. As frases
estão **assadas na imagem** das `Texture2D` `jianqi`/`jianqi_en`/`jianqipc*`/
`qiehuan*`/`fuhuo*` (700×180), `jieshu*` (137×46) e `zhongjieji*` (999×338).

**Correção:** `04_textures/ui/<NomeDaTexture2D>.png` redesenha a textura na
resolução original preservando o ícone da tecla (recorte com folga de 6 px,
"Segure" / "para pegar|vender|reviver" / "[Q] Fim", Segoe UI Light branca com
contorno e 26 px de respiro do ícone). `scripts/unity-texture-override.py` casa por
`m_Name`, troca `tex.image` e zera `m_StreamData` (atlas inline); o
`build_offset_patch` chama o script depois do `patch_font` e devolve `uiTextures`
(16 texturas no Bloody Spell). Varredura dos 143 `level*` com rótulos: **0**
rótulos/dicas ainda em inglês ou chinês.

**Regra:** texto que aparece na tela mas não existe em superfície nenhuma é
textura — exportar, redesenhar e substituir por override; não perder tempo
caçando string.

## ✅ Varredura de fontes + fonte do menu da oficina — feito (v0.19.2, 28 tools, 83 testes)

- **`patch_font --scan`**: percorre todos os `.assets` do jogo (resources,
  `sharedassets*` e `level*`) e devolve por fonte tipo, cobertura PT-BR, célula
  vazia e acento com avanço ≥1,5× a letra base (`maxRatio`). No Bloody Spell:
  210 arquivos, 42 fontes em 8 arquivos (5 no cliente, 1 no servidor dedicado).
- **Fonte do menu da oficina = `迷你简雪君`** (TTF em `sharedassets0.assets`): sem
  `ô/ã/â/ç/õ` e acentos em célula de 1 em — era o "Dem nio" e o "Ess ê ncia".
  `fontExtraAssets` passou a incluir `sharedassets0.assets` e `fontDonors` usa o
  `STXINGKA` do próprio jogo como doador, mantendo o traço caligráfico.
- **Métrica depois do merge**: glifo mesclado herda o `hmtx` do doador; doador CJK
  devolvia 1 em e o vão voltava. `patch_ttf_font` normaliza de novo depois do
  merge (`metricDriftMerged`).
- **`patch_font` sozinho agora enxerga `fontExtraAssets`** (antes só o build de
  offsets corrigia `sharedassets*`).
- **Verificado**: build 1401 entradas/148 arquivos/4 full files (zip 612 MB,
  `cb104e8da8107096ef2ebc5bbd6ea425`); apply 1401/1401, 0 problemas; MD5 jogo =
  build nos 4 `.assets`; `validate_patch` `ok:true` (`fontMetricDrift` 0 em 14
  fontes, cobertura 1.0); nova varredura do jogo: **0 drift** no cliente.

## ✅ AGENTS.md sem detalhe de engine — feito (v0.19.1, 28 tools, 82 testes)

- O protocolo ficou só com as regras de ordem, tamanho e veredito do build;
  o porquê por superfície (rótulo `UILabel` no `.assets`, acento bitmap/TTF e
  métrica de célula CJK, `fontExtraAssets`, tabela `zh/en/ja`, literais do DLL)
  foi para `engines/unity/CAPABILITIES.md` §5, com ponteiro em cada item
  (19b-quater, 19b-quinquies, 19c, 19d, 20, 21). §2 e §6 também perderam
  detalhe de layout/medição.
- Nada de permanente saiu: as 7 etapas, a ordem do build, Git, sincronização de
  docs (4 arquivos + `package.json`) e `project_journal` com `scope` seguem no
  arquivo. `AGENTS.md` 468 → 390 linhas; catálogo da engine 44 → 117.

## ✅ Catálogo de capacidades + `scope` no diário + docs enxutos — feito (v0.19.0, 28 tools, 82 testes)

- **Catálogos**: `core/CAPABILITIES.md` (etapa/problema → tool → entrada/saída →
  regra crítica) e `engines/unity/CAPABILITIES.md` (sintoma/superfície → script →
  como funciona/restrição), densos e versionados; o `AGENTS.md` §0 passou a mandar
  ler só `AGENTS.md` → catálogos → `projects/<slug>/RESUMO.md`.
- **`project_journal(scope)`**: `project` (padrão) | `global` | `engine:<nome>`, gravado
  no `fixes.jsonl`; entrada antiga sem o campo é lida como `project` sem reescrever
  o diário. `RESUMO.md` etiqueta o escopo em cada correção e ganhou a seção
  “Descobertas reutilizáveis (`global` / `engine:*`)”, lembrando que mapas do jogo
  (`ui_table_pt.json`, `dll_strings_pt.json`) continuam isolados.
- **Docs enxutos**: histórico de versões/validações migrou do `STATUS.md` (775
  linhas) para o novo `CHANGELOG.md`; o `STATUS.md` ficou com estado atual,
  arquitetura ativa, resumo das capacidades e limitações.
- **Verificado**: `npm test` 82/82 (testes 81/82: scope gravado/lido com fallback e
  renderização do resumo), `RESUMO.md` do Bloody Spell regerado sem perda.

## ✅ Acento com célula CJK no TTF embutido (intro/diálogo) — feito (v0.18.8, 28 tools, 80 testes)

- **Causa**: a intro e o diálogo do Bloody Spell não usam fonte bitmap e sim o TTF
  `simkai` embutido no `resources.assets`. No `hmtx` dele `á é í ó ú`/`à ê ü`
  avançam **1 em** (~2× a letra base) e o glifo fica centrado na célula: vão de um
  lado e do outro (`atr á s`, `fam í lia`, `Disc í pulo`). `ã/â/ç` já estavam em
  0,5 em, por isso só parte dos acentuados abria vão — o texto no binário estava
  certo (UTF-8 limpo, sem espaço).
- **Correção**: `patch_font --rebuild-accents` (projeto com `fontRebuildAccents`)
  normaliza TTF também: `normalize_ttf_metrics` move o contorno do acentuado pelo
  delta do bearing e reescreve o `hmtx` para o avanço/bearing da letra base. O
  relatório passa a trazer `metricDrift`/`fixedMetrics` para TTF e a operação é
  idempotente. Só entra acento que avança ≥1,5× a base (fonte latina intocada).
- **Verificado**: `npm test` 80/80 (novo teste do TTF sintético com `á`/`í` de 1 em
  → volta ao avanço da base, idempotente); `simkai`: 12 acentos normalizados,
  `metricDrift` 0; Arial/msyh do jogo sem drift (nenhum byte alterado).
- **Próximo**: rodar o build/reapply e conferir no jogo a intro e uma legenda;
  se outra tela usar `迷你简雪君`/`STXINGKA`/`STXINWEI` (sharedassets0, mesmo
  defeito), incluí-las em `fontExtraAssets` — custa o `.assets` inteiro no pacote.

## ✅ Rótulos UILabel de prefab no `.assets` + auditoria lê as opções do Modo Foto — feito (v0.18.7, 28 tools, 79 testes)

- **Build**: `build_offset_patch` injeta os registros de `03_translated/*.jsonl`
  cuja `table` termina em `.assets` (rótulos `UILabel` de prefab, `kind=assets-ui`)
  direto no `resources.assets` do build, por `id`, **antes** do `patch_font` — o
  atlas embutido muda offsets, então o offset da extração só vale naquele ponto.
  O manifesto passa a declarar esses registros `injected: true`
  (`assetsLabelsManifestSynced`, evento `I_ASSETS_LABELS`). No Bloody Spell: 106
  registros do Modo Foto, 0 overflow, tamanho do `.assets` preservado.
- **Auditoria**: passou a ler as listas de opções (`photo_option_lists`) dos
  `path_id` citados no manifesto e a procurar o slot nos `.assets` (e não só nos
  `level*`) quando o offset do manifesto envelhece; `--sync-manifest` também
  promove `injected: false` → `true` para o que o binário comprova
  (`structure.syncedInjected`).
- Resultado: `pendingNotInjected` **285 → 0** no Bloody Spell. As 179 opções do
  Modo Foto nunca estiveram faltando: `translation == source` e o texto já estava
  no binário — a auditoria é que não relia essa superfície.

## ✅ Rótulo de cena: fonte única, `id` re-derivado e `missed` por causa — feito (v0.18.6, 28 tools, 79 testes)

- **Fonte única por `(cena, texto de origem)`**: o build deduplica os registros de
  todos os `03_translated/*.jsonl` antes de chamar `unity-scene-labels.py`. O mesmo
  rótulo em `tutorial_labels.jsonl` e `scene_labels_extra.jsonl` era aplicado duas
  vezes pelo `--all-matches`; a segunda passada não achava mais o EN e entrava em
  `missed` (30 dos 32 de `level4`). Duplicata com tradução **diferente** não passa
  calada: vale a primeira (arquivos em ordem alfabética) e o build emite
  `W_SCENE_LABEL_CONFLICT`. Dados do Bloody Spell já limpos:
  `scene_labels_extra.jsonl` 91 → 27 (as 64 chaves de `level4`/`level48` ficam só em
  `tutorial_labels.jsonl`, zero conflito de texto).
- **`id` re-derivado gravado de volta**: o relatório da cena devolve o offset de
  cada rótulo aplicado/inalterado (`offsets`) e o build reescreve só o token `id`
  da linha correspondente (`table` + `source`) nos `.jsonl` — evento
  `I_SCENE_IDS_SYNCED`. Sem isso o `0x...` salvo envelhecia a cada build.
- **Auditoria com fallback por texto**: quando o offset do manifesto não aponta
  mais para o rótulo, `slot_by_text` acha o slot pelo texto da tradução
  (`u32` + UTF-8 + padding) em vez de reprovar o registro como `missing`.
- **`missed` por causa**: `alreadyTranslated` (origem fora da cena e tradução já no
  slot — build repetido sobre cena traduzida) ≠ `notFound` (o dado se perdeu).

## ✅ `validate_patch` relê rótulos de `.assets` e de cena — feito (v0.18.5, 28 tools, 79 testes)

- A auditoria do artefato passou a abrir os `level*` do build e a ler o slot direto
  no offset do manifesto (`slot_text`: `u32` + UTF-8) quando a varredura por âncora
  não devolve o rótulo. Um pacote saudável do Bloody Spell volta a `ok:true` (era
  `ok:false` por 2.407 registros `label` já traduzidos no binário).
- Veredito separado por causa, sem esconder nada: `missing`/`mismatched` bloqueiam;
  `injected: false` → `structure.pendingNotInjected` + `manifest-pending`
  (`W_MANIFEST_PENDING`); tabela sem leitor → `manifest-unverified`
  (`W_MANIFEST_UNVERIFIED`). `--sync-manifest` alinha o manifesto ao binário
  (`structure.syncedManifest`) e aspas tipográficas não contam mais como CJK.
- Próximo passo conhecido: injetar os 285 rótulos `UILabel` de prefab
  (`resources.assets`, `injected: false`) para zerar `pendingNotInjected`.

## ✅ Fontes: glifo que existia na tabela mas sumia na tela — feito (v0.18.1, 28 tools, 77 testes)

## ✅ Rótulos de cena injetados pelo build — feito (v0.18.4, 28 tools, 79 testes)

- `build_offset_patch` lê todos os `03_translated/*.jsonl`, filtra `table` de cena
  (`level*`) e chama `unity-scene-labels.py --all-matches`: o offset é re-derivado
  pelo texto de origem, então id velho ou frase repetida na cena não impede a
  aplicação. Fecha o buraco do `scene_labels_extra.jsonl` (91 registros) que só era
  injetado por script manual.

## ✅ Métrica de acento auditada no artefato — feito (v0.18.3, 28 tools, 78 testes)

- `validate_patch` mede `advance`/`vert.x` de cada acentuado contra a letra base nas fontes
  bitmap do `.assets` empacotado (`artifact.fontMetricDrift`) e emite `W_FONT_METRIC_DRIFT`
  (issue `font-metric-drift`) com receita de `patch_font`. Antes só a presença do glifo era
  conferida, então acento com métrica CJK ("Ess ê ncia") passava como aprovado.
  Bloody Spell no build atual: 28 fontes, `drift` 0.

## ✅ Fontes fora do resources.assets (`sharedassets1/2`) — feito (v0.18.2, 28 tools, 77 testes)

- Menus (`LUBIANJIANTI_big26`) e tela de carregamento (`load`) usam `Font` bitmap que mora em
  `sharedassets1/2.assets`, não no `resources.assets`: á com avanço 26 vs 14, bearing +6 e **ã
  inexistente** ("Ess ê ncia", "Dem nio", "andar n o"). O `build_offset_patch` agora roda
  `patch_font` nesses arquivos (`project.json: fontExtraAssets`) e os entrega inteiros.

Sintoma: "4.Pequeno Dem nio" (ô vazio) e "3.Essê ncia" (ê fora do estilo) nos
rótulos de cena. Causa: o atlas das fontes mora no `resources.assets.resS`
(3,8 GB, fora do pacote), então o glifo escrito no `.resS` copiado desaparecia
quando o build apagava a cópia; o `CharacterInfo` continuava existindo, com
célula vazia. Somavam-se dois defeitos de injeção: `uv.y` espelhado e
empacotamento sem quebra de linha (atlas 256 px gerava `uv.x` > 1). Correção:
medir a tinta de cada célula, gravar `uv.y = H - y`, quebrar linha no atlas,
embutir o atlas no `.assets` (`m_StreamData` zerado) e `--rebuild-accents` para
redesenhar os acentuados que vieram da célula CJK.

## ✅ Memória por projeto: diário de correções + RESUMO.md — feito (v0.18.0, 28 tools, 77 testes)

O teste no jogo mostrou que as correções e o porquê delas se perdiam entre
sessões/rebuilds: o `STATUS.md` é regerado a cada etapa e só traz contagens, e
os mapas do projeto (`ui_table_pt.json`, `dll_strings_pt.json`, listas de
rótulos) não têm histórico. Entrou a tool 28, `project_journal`: `add` grava
`{ts, project, stage, area, problem, cause, fix, files, verification, next}` em
`projects/<slug>/logs/fixes.jsonl` (append-only, evento `I_JOURNAL_ENTRY`) e
regenera `projects/<slug>/RESUMO.md` com as correções (mais recente primeiro),
inventário de `03_translated/*.jsonl` e `05_review/*.json` (entradas/tamanho),
build atual (MD5) e próximo passo; `list` devolve as últimas e `summary` só
reescreve. O `STATUS.md` aponta para o resumo e nunca apaga o diário. AGENTS
§0.1 torna obrigatório ler o `RESUMO.md` ao abrir o projeto e registrar toda
correção verificada. `npm test` 79/79.

## ✅ Literais do DLL, fontes no pacote e UI sem abreviação — feito (v0.17.0, 27 tools, 75 testes)

O teste no jogo mostrou três buracos: dicas de carregamento em inglês, popup
`Archive sync succeeded!` e atalhos `' Next`/`' End` (literais C# em UTF-16 no
heap `#US` do `Assembly-CSharp.dll`, fora de `TextAsset`/tabela/rótulo); acentos
quebrados (`Essê ncia`, `Dem nio`) porque o atlas bitmap não tem `â ã ç ô õ` e
guarda os existentes na célula CJK; e rótulos abreviados (`Contr.`, `Inim.`).
Entraram `scripts/unity-dll-strings.py` (`list`/`apply`, reescrita no mesmo
tamanho com `verify`), o mapa `05_review/dll_strings_pt.json` (15 literais), o
`patch_font` automático dentro do `build_offset_patch` e a entrega por
`replace_file` (`files/` com o `resources.assets` de 754 MB, +79 MB do atlas
inline) — o applier confere `orig_md5`, copia e é idempotente. A tabela de UI
voltou a usar palavras completas (`Controles`, `Inimigo`, `Equipamento`,
`Ordenar`, `Habilidade passiva`) em 37 entradas. `npm test` 75/75.

## ✅ Largura da tabela de UI (rótulo cortado) — feito (v0.27.0, 29 tools, 92 testes)

O rótulo da tabela de UI é desenhado numa caixa fixa do prefab: a tradução não
ganha espaço quando cresce, e uma chave mais larga que a original aparece cortada
no jogo (`Teclado` → `Tecado`) sem nenhum aviso — o QA cobria só `Dialog` e
`MsgTips`. `scripts/unity-ui-width-scan.py` (o antigo `temp/cmp_ui_lengths.py`,
promovido) compara o `.assets` pristino com o do build chave por chave, em
colunas visíveis, e falha acima de `--max-ratio 1.6`/`--max-delta 3`
(`--min-columns 4` ignora rótulos curtos). O `build_offset_patch` roda o scanner
logo depois da tabela, grava `06_build/offset_patch/ui_width_report.json`, expõe
`uiWidth` e emite `E_UI_TABLE_WIDTH` (erro aberto que o gate do instalador
recusa); `validate_patch` reprova com o mesmo código. Primeiro passe no Bloody
Spell: 328 chaves comparadas, 12 reprovadas (`Adv/notes02` 16→30 colunas,
`msg/net/cantCreateRoom` 18→30, `gamerMsg/05` 12→22).

## ✅ Tabela de UI do `.assets` (menu/opções em PT) — feito (v0.16.0, 27 tools, 73 testes)

O menu principal, as opções e os minigames não saem de `TextAsset` nem de
rótulo de cena: vêm de uma tabela `MonoBehaviour` `zh/en/ja` no
`resources.assets`. Com o jogo em inglês, a tradução da coluna ZH ficava
invisível. `scripts/unity-l10n-table.py` passou a ler e reescrever essa tabela
(`05_review/ui_table_pt.json`, 319 chaves), preservando o tamanho do objeto
para não deslocar os outros offsets; o `build_offset_patch` aplica o mapa antes
do diff. Verificado no jogo: `Oficina`, `Ranking`, `Ajustes`, `Fechar jogo` e
`Entrar` no lugar de `Workshop`, `Leaderboard`, `Options`, `Quit Game`, `Play`
— 1578 trechos e 144 arquivos com MD5 igual ao build.

## ✅ Patch de offsets byte-exato + jogo achado sozinho — feito (v0.15.0, 27 tools, 72 testes; ver v0.16.0)

O `emit` passou a aceitar `--build-dir`/`--orig-dir`: diff arquivo a arquivo
contra o jogo pristino (144 arquivos no Bloody Spell, 1.524 trechos, **208 KB**),
incluindo o padding de 4 bytes que o serializador acrescenta no fim do
`resources.assets`. O applier localiza a instalação na Steam pelo registro +
`libraryfolders.vdf` (`.bat` sem prompt), reescreve o arquivo quando o tamanho
muda e aceita `--game`, `--list-games`, `--game-dir` e `--steam-root`.
Verificado no jogo real: 1.524/1.524 trechos aplicados, 0 falhas e **144/144
arquivos com MD5 igual ao build**.

## ✅ Patch de offsets (entrega de ~120 KB) — feito (v0.14.8, 27 tools, 71 testes; ver v0.15.0)

O `emit` agora sonda o `.assets` de origem: amostras de texto ZH e de texto
traduzido decidem entre `pristino`, `ja-traduzido`, `duvidoso` e
`irreconhecivel`. Fora de `pristino`, o manifesto não é escrito e o comando sai
com código 3 e instrução de restaurar pela Steam (`--force` para insistir).

`build_offset_patch` distribui só os trechos que mudam: rótulos de cena com
`offset` + slot lido do arquivo do jogador (padding de espaço, sem depender do
original em disco) e diff exato do `resources.assets` (pristino → pacote). O
applier verifica cada trecho antes de escrever e aborta em instalação de outra
versão. No Bloody Spell: 6.496.927.369 bytes → **118.897 bytes** (1.054 entradas,
102 arquivos), com o `.assets` aplicado byte-idêntico ao build
(`3b804259165288ea30fcc36be2cdee59`).

## ✅ Tradução em 2 fases + 3 blindagens — feito (v0.14.7, 27 tools, 70 testes)

O laboratório `temp/translation_lab` validou o pipeline sequencial na RTX 2060
Super (8 GB) e ele passou a ser o padrão de `translate_texts`.

- **2 fases**: `<falante>：` fora antes da máscara; rascunho fiel com
  `ali6parmak/hy-mt1.5:latest` (`temperature 0.1`); descarga explícita
  (`keep_alive: 0`); polimento com `qwen3.5:9b` (`temperature 0.3`,
  `num_ctx 3072`) em janelas do mesmo `table/id` (`windowSize` 6).
- **Blindagens**: homófono `这一代`→`这一带` + glossário base ZH
  (controles/entidades); `<color=...>` sempre na Fase 2, bordas internas limpas
  e termo devolvido para dentro da tag; sujeito oculto em 1ª pessoa.
- **Estrutura**: `__PH_n__` restaurados, reparo estrito + `segment_split` do
  `\n`, CJK contado, aliases case-insensitive, telemetria com fases/unload.
- **Testes 63–65** (68 no total): fluxo draft→unload→polish, janelas por id,
  guarda de token único, bordas de tag e glossário base.
- **Smoke real**: 6 IDs críticos do Bloody Spell, 0 CJK, tokens/tags 100%,
  22,9 s, unload ok.
- **Limitações**: o guard de tag cobre termo presente no glossário; nomes de
  item fora do glossário (ex.: `化魂契残页`) ainda saem literais.

## ✅ Rótulos serializados de cena no pipeline — feito (v0.14.3, 26 tools, 63 testes)

Texto de `UILabel` dentro de `level*` não é `TextAsset` nem tabela
`MonoBehaviour`: sem extrair, o build seguinte perde tutorial/dicas de tela.

- **`scripts/unity-scene-labels.py`**: varre as faixas próximas de componentes
  de UI (`UnityEngine.UI.*`, `TMPro.*`, `NGUI`) e extrai `u32 + utf-8` como
  registros `table=<cena> / id=0x<offset> / field=label / kind=scene-label`;
  filtro por frase/atalho descarta pinyin, prefab/osso, nome de tipo e CJK.
- **Extração**: `unity-extract-all.py --scene-labels` (passo 2 do
  `plan_extraction`), resume por arquivo mantido.
- **Reinjeção**: mesmo número de bytes (padding de espaços), validação de
  prefixo/`source`, `applied`/`unchanged`/`missed`/`overflow`, cópia para
  `06_build/patch/<rel>`, backup, `injected` no manifesto e `artifact.scenes`.
- **Teste 60**: extração (2 rótulos, decoy fora), plano com a flag, build com
  padding no mesmo tamanho, overflow preservando o original e manifesto.
- **Validado**: 32 rótulos/cena no Bloody Spell; round-trip da cena inglesa
  reproduz o MD5 do arquivo em jogo (`level4`, `level48`).
- **Varredura em lote (v0.14.4)**: `find_labels` acha o prefixo `u32` com uma
  regex C sobre a faixa (antes era laço byte a byte) e a checagem de vizinhança
  usa `bisect`; cena **sem nenhuma** marca de componente de UI devolve lista
  vazia em vez de varrer o arquivo inteiro (lá só havia nome de objeto/prefab).
  As 199 cenas do Bloody Spell levam ~3 min (antes ~2 h).
- **Limitações**: rótulo de uma palavra e texto com parênteses ficam fora do
  filtro; cena sem âncora de UI não rende rótulo (por desenho, não por perda:
  sem componente de UI não há `UILabel` serializado).

## ✅ Dicas de carregamento no pipeline — feito (v0.14.5, 26 tools, 64 testes)

As dicas (`提示：…`) ficam no mesmo slot `u32 + utf-8` das cenas, mas em `zh`:
`label_like` as descarta por CJK, então a extração não as registrava e a
tradução só existia no script avulso `temp/apply_loading_tips.py`.

- **`find_tips` + `tip_records`** (`scripts/unity-scene-labels.py`): varredura do
  blob inteiro pelo prefixo `提示`, validando o `u32` anterior e o decode do
  slot; emite `kind=loading-tip`, `node=tip`, `field=label`, `table=<cena>`,
  `id=0x<offset>`, `data_off`.
- **`scene_records`**: rótulos + dicas em ordem de offset; é o que
  `unity-extract-all.py --scene-labels` grava (sem flag nova). `--no-tips`
  desliga só as dicas.
- **Build**: caminho existente (`03_translated/loading_tips.jsonl` → injecao no
  slot com padding, backup, `injected` no manifesto); nada de tool nova.
- **Teste 61**: âncora de UI + rótulo + dica numa cena sintética — extração
  (1+1), `--no-tips` (1), patch no mesmo tamanho sem `提示` e `applied=1`.
- **Limitações**: dica já traduzida não é re-extraída (perdeu o prefixo `提示`);
  o build a reinjeta pelo `id/source` do JSONL, então o registro original não se
  perde enquanto o slot existir.

## ✅ Listas de opções do Modo Foto + rótulos encurtados — feito (v0.14.6, 26 tools, 65 testes)

As opções do Modo Foto (poses, danças, músicas, filtros, cores) são arrays em
`MonoBehaviour` no formato `u32 + utf-8 + padding4 + 12 bytes`; ficavam fora de
`TextAsset` e de tabela chave→idioma, então um build completo as perdia. Os
rótulos de tabela encurtados (`photo_mode_labels.jsonl`) também não chegavam ao
build (iam para o caminho de `TextAsset`).

- **`scripts/photo_option_lists.py`**: `find_lists` (cadeia `align4(fim)+12`,
  recuo ao primeiro item, mínimo 3) + `list_records` (`table`,
  `id=<path_id>:0x<offset>`, `field=option`, `kind=photo-option`, `slot`, `list`)
  e `patch_lists` (mesmo campo, padding de espaços, `overflow`/`missed`).
  `skip_tabular` descarta objetos que são `UITable`.
- **Extração**: `unity-extract.py:monobehaviour_records` tenta as opções quando
  o objeto não é tabela; sem flag nova no `plan_extraction`.
- **Build**: `unity-textasset-patch.py` separa `photo-option` (`group_values`) e
  injeta por offset no objeto, com verificação recarregando o `.assets`;
  `keyed-row`/`photo-mode-label` voltam para a tabela (`ui_<lang>`).
- **Teste 62**: lista sintética de 4 opções + tabela — extração, patch com
  padding, `overflow`, id ausente e os três destinos.
- **Validado**: 179 opções + 4 rótulos no `resources.assets` do Bloody Spell,
  183/183 injetados, tamanho preservado.
- **Limitações**: lista com menos de 3 itens fica fora do detector; o `id`
  depende do `path_id`, então um `.assets` reescrito por outro writer pode mudar
  o par `path_id`/offset.

## ✅ Glifos PT-BR nas fontes Unity — feito (v0.14.1–v0.14.2, 26 tools, 62 testes)

Fecha a causa nº 1 de `☐` em tradução de jogo asiático: fonte do jogo sem os
acentos.

- **`scripts/unity-patch-font.py`** (UnityPy + Pillow, `fontTools` opcional):
  charset PT-BR + varredura de `03_translated/`, `--donor-font`, `--font-names`,
  `--charset`, `--apply`/`--dry-run`, `--include-tmp`, JSON no stdout/arquivo com
  fontes, tipo, `missing`/`injected`/`stillMissing` e MD5 dos arquivos gravados.
- **TTF embutida**: merge de contornos + `hmtx` + `cmap` do doador com
  `scaleUpem` e expansão de glifo composto, mantendo o conjunto original
  (fallback de substituição só para fonte pequena cujos codepoints o doador já
  cobre — nunca troca uma CJK inteira).
- **`Font` bitmap**: acha faixa livre no atlas, desenha com Pillow e insere
  `index/uv/vert/advance`; sem espaço, expande a altura para a próxima potência
  de 2 e reescala todos os UVs.
- **TMP**: `m_GlyphTable`/`m_CharacterTable`/`m_FaceInfo` + atlas (experimental,
  opt-in).
- **Tool `patch_font`** (26ª): `projectSlug?`, `gameDir?`, `donorFont?`,
  `fontNames?`, `charset?`, `includeTmp?`, `dryRun?`; emite
  `I_FONT_PATCHED`/`W_FONT_MISSING_GLYPH` e atualiza o `STATUS.md`. Grava
  apenas em `06_build/` (com `.bak` e `.resS`), nunca no `gameDir`.
- **`validate_patch`** passa a devolver `artifact.fontRecommendation` e
  `suggestedAction` na issue `font-glyph-missing` pedindo `patch_font`.
- **Testes 56–58**: CLI/dry-run + charset, injeção sintética
  (`missing` → `ok`, atlas expandido) e guardas de `gameDir`/`06_build`.
- **Métricas de acento (v0.14.2, teste 59)**: antes de injetar, `advance` e
  `vert.x` de todo acentuado já presente voltam aos da letra base (bitmap,
  TTF `hmtx`, TMP `m_Metrics`) e o glifo novo nasce já alinhado — rebuild não
  regride o ajuste; `fixedMetrics` no JSON e idempotente.
- **Limitações**: TMP sem fixture real; SDF multi-channel customizado e fontes
  protegidas/ofuscadas podem exigir ajuste manual; sem `fontTools` não há merge
  (só substituição segura de fonte pequena).

## ✅ Telemetria, patches declarativos e promote_fix — feito (v0.14.0, 25 tools, 58 testes)

- **`src/logger.js`**: `logs/events.jsonl` append-only com schema fixo
  (`ts, project, engine, stage, severity, code, target, message, auto_fixed,
  suggested_action`), espelho em `logs/errors.jsonl`, `openIssues`/`auto_fixed`
  e códigos padronizados (`E_CJK_RESIDUAL`, `E_FIELD_DIVERGENCE`,
  `E_ALIAS_DRIFT`, `E_INJECT_SIZE_MISMATCH`, `W_STALE_PATCH`,
  `W_FONT_MISSING_GLYPH`, `I_FIX_PROMOTED`, ...).
- **STATUS.md derivado**: consolida eventos + `build_manifest.json` — strings
  extraídas/traduzidas, registros injetados, erros abertos por severidade, top
  erros abertos e MD5 do último build (`syncProjectStatus` regenera).
- **`src/patcher.js`**: cascata determinística
  `core/patches.global.jsonl` → `engines/<engine>/patches.engine.jsonl` →
  `projects/<slug>/05_review/patches.jsonl`, com `match{table,id,field,regex,flags}`
  e `*` como curinga,
  `dryRun`, idempotência (detecta “já aplicado”) e `W_STALE_PATCH` quando
  `expected_hits > 0` e nada casa. Roda antes de `review_translation` e do build.
- **`src/promote.js` (`promote_fix`)**: `glossary_alias` (merge de aliases),
  `normalizer_patch` (`expected_hits` calculado nos dados atuais), `qa_rule`
  (checagem ou supressão por `checkType` + `pattern`/`when`) e `engine_adapter`
  (fixture em `tests/fixtures/<engine>/` + entrada no ROADMAP). Sempre emite
  `I_FIX_PROMOTED` e atualiza o STATUS.
- **Normalizadores de literalidade** (v0.14.7+): `GLOBAL_P005..P011` no
  `core/patches.global.jsonl` (`skill(s)`, `buff(s)`, `boss`, `dungeon(s)`) e
  `PROJ_P001..P005` no patching do projeto (`灵虚教` → `Seita Lingxu`,
  `Faceless:`/`Invisível:` → `Sem Rosto:`, prefixo `Nome:`); aplicados também
  nas tabelas `03_translated/tables/*.xml`, que o patcher não cobre.
- **QA declarativo**: `core/qa_rules.json` + `engines/<engine>/qa_rules.json`
  (+ override do projeto) consumidos pelo `review_translation`, com supressão de
  falso positivo sem alterar código.
- **AGENTS.md reescrito para v0.14.0+**: 7 etapas (superfícies → extração →
  texturas condicionais → glossário → tradução → patches/QA/promoção → build e
  auditoria pós-build), tabela de códigos e a regra permanente de sincronizar
  `AGENTS.md` junto com os outros três documentos.
- **Testes 52–55** (58/58): telemetria + STATUS, cascata/idempotência/staleness,
  `promote_fix` nos quatro `fixType`s e fixture em `tests/fixtures/`.

## ✅ Pipeline estruturado 01–06 — feito (v0.13.0, 23 tools, 54 testes)

Fecha os P0/P1 do diagnóstico de tradução (`relatorio_traducao_e_ferramenta_2`):
as etapas deixaram de operar sobre strings planas.

- **01 superfícies**: `locate_text_surfaces` enumera `TextAsset` + tabelas
  `MonoBehaviour` (formato, idioma, `path_id`, bytes, slot ativo, grupos
  paralelos) e grava `textSurfaces`/`uiLang` no `project.json`; `plan_extraction`
  usa o mapa e escolhe o par primário/pivô. `monobehaviour_table.py` lê/escreve
  tabela chave→idioma. `unity-extract*.py` ganharam branch tabular + `--ui-lang`.
- **02 glossário**: candidatos por campo/domínio com `minCount` 1 p/ nomes
  próprios; `aliases` e `translate:false` no schema, com normalização automática
  pós-tradução (teclas `LB`/`LT`/`Shift` e siglas ficam intactas).
- **03 tradução**: registros estruturados `{table,id,field,source,pivot}`, lote
  por `id` (irmãos `name`/`description`/`detail` juntos), prompt bilíngue
  zh+en (pivô só estrutural), retomada em `translate_resume.json` e memória
  `sha1(table\0field\0source)` sem quebrar o `sha1(source)` legado.
- **04 texturas**: `textureAssessment` marca OCR em lote como `skip` quando a UI
  é 100% textual e não há textura de menu candidata.
- **05 QA**: severidade `error`/`warning`/`info` com `error` bloqueando; CJK e
  pontuação chinesa, `description`×`detail`, descrição duplicada e `keys`/`keys2`;
  inglês residual com fronteira Unicode, `translate:false` ignorado e
  `length-blowup` só em campo visual por largura visível (ideograma = 2 colunas,
  sem tags/prefixo de falante) contra o orçamento medido do slot
  (`core/qa_limits.json`: 50 colunas por linha × 6 linhas = 300, do painel
  `tishikuang` 640×244 px e avanço de glifo 12,76 px); `validate_patch` reextrai o `.assets` do
  pacote e confere glifos PT-BR.
- **06 build**: reinjeção nativa de `TextAsset` (XML compacto + padding no mesmo
  tamanho) e `UITable`, árvore `patch/`, backup, MD5, `LEIA-ME_PTBR.txt` e
  `build_manifest.json` (`table→id→field→{hash,qa_status,injected,occurrences}`);
  `STATUS.md` derivado do manifesto.
- **Validado no Bloody Spell**: 69 superfícies, 330 rótulos de UI, 12.583 strings
  em 10 tabelas, `overflow 0`, MD5 `5d87a547…` igual ao artefato já testado no
  jogo, auditoria `ok` (0 CJK / 0 divergência / fonte cobre acentos).
- Pendente: `patch_font` (injeção de glifos) e parser genérico de `MonoBehaviour`.

## ✅ P0 — feito (v0.2.0, 8 tools, 10/10 testes)
- `detect_engine(gameDir)` — Unreal / Unity / Godot / RPG Maker / Ren'Py / CryEngine / .pak genérico
- Placeholders protegidos (`{0}`, `%s`, `<color>`, `\n`) + `apply_glossary` + `glossary.json`
- `validate_patch(workDir)` — tags quebradas, arquivos vazios, alerta de acentos
- `analyze_unknown_format` (bridge REA) — evidências locais + receita, REA profundo se `REA_MCP_URL`
- `tools/`: unrpa, unrpyc, GodotPckTool, RPGMakerDecrypter, UnrealLocres, QuickBMS.exe, venv `tools/env` + UnityPy 1.25.4

## ✅ Texturas internas — feito (v0.8.0, pipeline 100% interno, sem pasta externa)
- `scripts/textures/`: `setup_comfy_models.py` (auto-download `big-lama.pt` p/ `C:\ComfyUI\models\inpaint\` + check da API),
  `comfy_inpaint_workflow.json` (LaMa leve p/ 8GB VRAM), `ocr_and_style.py` (PaddleOCR + estilo + fallback `qwen3-vl:8b` + `validate_clean`),
  `texture_pipeline.py` (DDS/Alpha -> OCR -> inpaint -> gate -> render PT-BR -> reempacote), `batch_processor.py` (checkpoint/resume).
- Gate anti-sobreposição em 2 níveis (Python + testes): render bloqueado sem `clean_validated=true`.
- `src/textures.js` interno; env `COMFYUI_DIR` / `COMFYUI_URL`; glossário em `temp/workspace/texture_glossary.json`.
- Nenhuma referência restante a `F:\translate_game_texture`, `TEXTURE_TOOL_DIR`, `TEXTURE_TOOL_PYTHON`.

## ✅ Inpaint ponta a ponta — feito (v0.10.1, textura real)
- `setup_comfy_models.py` baixa `big-lama.pt` (196 MB) da release oficial do IOPaint (o repo HF anterior devolvia 404/401).
- Workflow corrigido para o nó real `LaMaInpainting` (`image`/`mask`, `dilate: 0`) e upload multipart válido (`type=input`).
- PaddleOCR 3.7 (PaddlePaddle 3.3.1): `enable_mkldnn=False` no CPU + parsing `rec_texts/rec_polys`.
- RGBA composto sobre a cor opaca dominante antes do inpaint; gate rejeita `*_clean.png` uniforme.
- Render com `anchor="lt"` (texto não desce mais abaixo da bbox).
- Teste real: botão “Confirm” da Bellatia → “Confirmar” em `04_textures/pt/`, 54 s; `npm test` 37/37.

## 🧪 Comparativo de inpaint — feito (v0.10.1, medido em 2 rodadas)
- Mesmo botão/máscara (32,5% da área) para todas as configs.
- **Crop+Stitch + LaMa** (`mask_blend_pixels: 4`): 4,0 s, pincel íntegro, sem emenda → **melhor**.
- Crop+Stitch + MAT: 4,0 s, bom com emenda sutil. Com blend 32 (padrão) o OCR relê “rea/em:te”.
- MAT: 2,0 s · LaMa: 4,5 s · ambos sem fantasma, miolo mais liso.
- LaMa+Refiner: 4,0 s, saída idêntica ao LaMa (≤4/255 em 5 px); precisou de 2 patches locais.
- Fooocus denoise 1,0 / 0,45 / 0,55 / 0,65: 36–61 s, alucina cor em todas → descartado para UI plana.
- Instalado: `comfyui-inpaint-nodes`, `ComfyUI-Inpaint-CropAndStitch`, `comfyui_lama_with_refiner`;
  modelos `MAT_Places512_G_fp16`, `fooocus_inpaint_head.pth`, `inpaint_v26.fooocus.patch`, `sd_xl_base_1.0`.

## ✅ Decisão aplicada — feito (v0.11.0)
- Workflow padrão = `InpaintCropImproved` → `LaMaInpainting` → `InpaintStitchImproved`
  (`mask_blend_pixels` 4, `mask_expand_pixels` 2); fallback LaMa puro via
  `TEXTURE_DISABLE_CROP_STITCH=1` (`comfy_inpaint_workflow_direct.json`).
- `build_text_mask()` no pipeline: máscara dos traços (não a bbox) + dilatação.
- RGBA: inpaint sobre branco e descomposição `(C − (1−α)·branco)/α` antes do render.
- `en_NewGame.png` (antes falhava): gate `clean: true`, OCR `[]`, “Novo Jogo”, 56 s;
  regressão do botão verde “Confirmar” OK (55 s); `npm test` 37/37.
- Descartados e **apagados**: SDXL 1.0, patch/head do Fooocus e
  `comfyui_lama_with_refiner` (7,8 GB liberados).
- Pendente: `--inpaint-model` (MAT como opção) e lote real de texturas.

## ✅ Lote real 1 na Bellatia — feito (v0.11.1, 10 texturas)
- **5/10 passaram no gate**; 5 em `05_review/` (motivos no `STATUS.md` §6.2).
- Passam bem: botão chapado, aba, botão com ícone, stamp de 2 linhas, texto com
  arma em fundo preto, pincel P&B.
- Falham/falso positivo: texto-chama (texto É a arte → clean preto), efeito
  luminoso com tipografia, mapa 4K com nomes pintados, botão com emblema (gate
  leu “ERS” no ícone).
- Corrigido: glossário do projeto agora é mesclado ao de textura; OCR em 2 blocos
  (“See”/“Result”) resolvido com entradas por palavra.
- Tempo: ~10 s/textura pequena; mapa 4K ~6 min; lote ≈ 11 min com 1 ComfyUI.
- Pendente: whitelist de ícones no gate e fluxo manual para texto-arte.

## ✅ Gate v2 — feito (v0.11.2)
- Falso positivo do emblema resolvido: deteccao fora dos poligonos originais é
  ignorada e OCR de baixa confianca sem relacao com o texto original vira
  `ignored` (“ERS” conf 0,61).
- Falso negativo do logo resolvido: máscara cresce 22% abaixo das letras (sombra/
  extrusao 3D) e o gate compara a estrutura na máscara salva (bordas nitidas
  sobreviventes) em vez de igualdade de pixel.
- Auto-fit do render passou a considerar largura (não corta “Treinamento”).
- Revalidaçao nos 10 PNGs: 8 passam, 2 reprovam de verdade (MissionBig, WorldMap).
- Pendente: tratar texto-arte (glow) e mapa 4K como fluxo manual.

## 🧪 FLUX.1 Kontext dev (GGUF Q4 + T5 FP8) para texto-arte — testado (v0.11.3)
- Dependências baixadas (~11,2 GB): `flux1-kontext-dev-Q4_K_S.gguf`, `t5xxl_fp8_e4m3fn`,
  `clip_l`; VAE `ae.safetensors` reusado.
- “Iniciar Coleta” no `T_Text_RequestStart`: estilo de letras 3D laranja preservado ✅ (576 s).
- “1ª Batalha” no `T_Text_No1BattleStart`: perdeu o ordinal (“The Bst Battle Start”) ❌ (888 s).
- 8 GB: ~10–15 min/textura e licença não comercial → serve como ferramenta pontual
  para arte com palavras comuns, com retry/seed e checagem de OCR; não para lote.
- Não integrado ao pipeline; harness em `temp/compare/run_kontext.py`.

## ❌ Qwen-Image-Edit-2511 — descartado e removido (v0.11.5)
- Estilo laranja 3D e ordinal “1ª” bons, porém erra vogais (“Inidar”, “Inanar”,
  “Batalho”) e leva 245–552 s/textura → inviável para lote.
- Apagados: pesos (Q3_K_S 8,7 GB + encoder FP8 8,8 GB + LoRA Lightning 8 steps
  0,8 GB), `temp/compare/run_qwen_edit.py`, resultados, PNGs e logs — **18,3 GB
  liberados**.
- VAE órfão `qwen_image_vae` (0,24 GB) também apagado — total **18,6 GB
  liberados**; nenhum peso Qwen ficou no ComfyUI.

## ✅ Arquitetura de texturas no pipeline oficial — feito (v0.12.0, 21 tools, 41 testes)
- Núcleo visual centralizado em `ocr_and_style.py`: `build_mask_refined` (traços AND
  polígono do OCR, margem 20% na base, dilatação ímpar `max(5,min(13,d))`),
  `select_blocks` (manchete ≥75% da maior altura), `classify`/`background_metrics`
  (`ui_clean`/`art_phrase`/`art_title`), `sample_art_style` (gradiente interno,
  contorno quantizado, sombra, grão) e `render_styled_text` (supersampling 2×,
  stroke 4,2% da fonte, anel 2×, halo, word-wrap).
- `texture_pipeline.py`: `--style-mode` (auto/UI/arte), dilate 13 em arte e 6 em UI,
  `render_ui` + `render_translation` despachando por perfil, `accept_gate` para
  `degenerate-clean` só em arte com fundo escuro/plano; JSON com perfil e estilo.
- `batch_processor.py`: `--style-mode` por textura, `.done` com
  `caminho<TAB>perfil`, `summary.json` com o retorno completo.
- Tools MCP: `styleMode` em `translate_texture` e `translate_textures_batch`
  (`src/textures.js` + `src/index.js`).
- `test_texture_lab.py` importa o núcleo (sem cópias duplicadas).
- Bug: limiar adaptativo empatava com o pico quando os glifos dominavam o recorte
  → máscara vazia; agora cai para metade do pico.
- `npm test` **41/41** (4 novos testes sem GPU). Pendente: rodada com GPU/ComfyUI em
  texturas reais depois da consolidação.

## ✅ Multi-projeto isolado — feito (v0.10.0, 21 tools, 37 testes)
- `projects/<slug>/` com `01_extracted` … `06_build`; `_active.json` + `_shared/shared_glossary.json` (75 termos).
- `src/project-manager.js` + espelho `scripts/project_paths.py`; o Python lê a semente de `_shared/shared_glossary.json` (sem lista duplicada) e não escreve `STATUS.md` (só o JS). Caminhos e conteúdo testados por paridade.
- Tools `init_project`, `select_project`, `list_projects`; `projectSlug` opcional em extração, glossário, tradução, QA, textura, lote, Canva, build, patch e smoke; `detect_engine(gameDir, projectSlug?)` registra o projeto.
- Semente vai para `glossary-draft.json`; `glossary.json` aprovado nasce vazio. `STATUS.md` atualizado nas etapas principais.
- Fila única `05_review/needs_review.json` (`type/reason/path/original/current`, idempotente) e `translation_memory.json` por `sha1` só com pares aprovados (reuso sem re-traduzir).
- `--project-slug` em `texture_pipeline.py`, `batch_processor.py`, `unity-extract*.py` e `raw-strings-sweep.py`.
- Fallback legado `temp/workspace` quando não há projeto ativo; `migrateLegacy` copia sem mover.

## ⏳ P1 — próximo (fontes + atlas + difusão opcional)
- `patch_font` — a **verificação** de cobertura já existe (`unity-validate-build.py`
  lê `Font.m_CharacterRects`/cmap TTF e acusa `missing`); falta injetar glifos que
  faltem no atlas (causa nº1 de ☐ em mods PT-BR).
- Atlas de sprites (UI packada) + SD1.5/FLUX-inpaint opcional no ComfyUI para fundos complexos (LaMa segue padrão)
- ~~`translate_batch(lista)` com checkpoint/resume~~ → **feito** em `translate_texts`
  estruturado (`translate_resume.json`, lote por `id`); falta só o resume do lote
  de **texturas** em milhares de imagens (hoje via `.done` do `batch_processor`).

## 🔮 P2 — avançado
- Parsers nativos Unity (I2)/Godot/Ren'Py dentro das tools (hoje delegam p/ tools/)
- Patch diferencial xdelta (mod de 50MB -> ~2MB)
- Preview in-game automático + `npm run` unificado

## ⏳ Adaptadores de engine promovidos

<!-- engine-adapters:start -->
- `tamsoft` · TAMSOFT_CAT — Formato Tamsoft .cat (TextBank.cat com 2 tabelas TEXT e AvsScript.cat com children EN/JA) mapeado à mão; agora tem adapter oficial extract/apply em slot fixo com round-trip (fixture: tests/fixtures/tamsoft/TAMSOFT_CAT.json)
- `flexi` · FLEXI_PCK0_V16 — Engine Flexi 3.0 (Snail/JiangHu Studio): pacotes .package PCK0 v16 com indice em texto claro e payload zstd; texto em res/text/chineses/*.idres (UTF-8 chave=valor) e atributos XML em res/share/res/skin/res/ini; UI com Width/Height em XML de skin (alargar caixas para PT-BR). (fixture: tests/fixtures/flexi/FLEXI_PCK0_V16.json)
<!-- engine-adapters:end -->
