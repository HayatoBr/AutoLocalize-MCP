# AutoLocalize-MCP — STATUS

**Versão:** 0.40.0 · **Tools MCP:** 31 · **Testes:** 136/136 (`npm test`, sem GPU)

> Histórico detalhado por versão/validação: `CHANGELOG.md`.
> Capacidades vigentes: `core/CAPABILITIES.md` + `engines/<engine>/CAPABILITIES.md`.
> Protocolo de trabalho: `AGENTS.md`.

## Estado atual

> **Workspace:** cada projeto guarda o trabalho em `projects/<slug>/work/`
> (`bloodyspell/work/{raiz,x,ilspy}`; `gujian-1/work/` com `raiz/`). `temp/` só
> tem pastas/arquivos de teste do MCP (`workspace`, `evidence`, `fake-*`, etc.);
> `temp/gujian` não existe mais (conteúdo em `projects/gujian-1/work/`).
**Bloody Spell (release v1.4 com o selo `Novo` do equipamento afastado — 31/12/2026):** o usuário pediu para recompilar o instalador na v1.4. `build_nsis_installer` (offset, versão 1.4; dryRun ok, 0 erros abertos) gerou `bloodyspell_PTBR_setup.exe` 25.692.847 B MD5 `6b4aae1680fb64b144ec578822eddfe2` (207 arquivos, 87.038 entradas, 207 `.pat` = 79.714.953 B, `PATCH_VERSION "1.4"`); `LEIA-ME.txt` 6.216 B MD5 `eb3291e1fd30dd892e757bd78771937b`, `POST.md` 6.373 B MD5 `0748e9632cb64d1449fc2b245e4c3173`, ZIP `bloodyspell_PTBR_v1.4.zip` 25.470.720 B MD5 `e129c413ea5abeb67a66c26c85436e10` (CRC exe `e0b23a78`, LEIA-ME `93b09837`) com a novidade do selo `Novo` afastado nos equipamentos (mantém v1.3/v1.2/v1.0, 614 textos na DLL). `work/x/verify_zip_v14.py` ok; `work/x/check_installer_pat_v14.py` 6/6 MD5 = `06_build/patch` (inclui `level191` `0a66396233ac9d71c168c964920707d9`). `npm test` 136/136; sem erros novos em `logs/errors.jsonl`. Jogo não aberto nesta rodada. Open: usuário publicar o ZIP v1.4/POST.md.

**Bloody Spell (selo `Novo` do equipamento afastado do nome do item — 31/12/2026):** o usuário validou a v1.3 no jogo e reportou o selo `Novo` sobre o nome dos equipamentos. Em `level191`, o nome é o `Label` do `Toggle` (241x54 em `x=80` do `Text (N)`, centro 310 do `slot root`) e o selo `text new` ficava em `x=186` (centro 416, caixa 378..454); `work/x/gen_tips_props_3012.py` passou a gerar 18 props novas: 9 selos `x 186→210` (caixa 402..478, `size.x 76` mantido) e 9 `Toggle` do nome `x 80→50` (caixa 155,5..400,5); pior caso `Fantasia de Gata -...` termina em 396 (Arial 26) contra selo em 402. `work/x/audit_equip_3112.py` confere no build e no jogo. `npm test` 136/136; build ok (87.038 entradas, 207 arquivos; `patch_offsets.jsonl` 16.198.278 B MD5 `009aefeede3913fa347f9101f92d640c`; `props_report` level191 347/347, level0 155/155, sharedassets191 6/6, `missed` 0; `level191` `0a66396233ac9d71c168c964920707d9`, `resources.assets` `2ce3d62743532395c22cfea0663f28d7`, `sharedassets0` `0701c2514abb45b8c79c1c752d4fee6a`); `validate_patch`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`; jogo restaurado (207 arquivos), aplicado (`applied 87038`, `failed 0`, `problems []`) e `--dry-run`: 87038 `unchanged`; jogo = build. Jogo não aberto nesta rodada. Open: usuário validar no jogo; o instalador/ZIP v1.3 fica anterior (recompilar só a pedido).

**Bloody Spell (release v1.3 com o HUD do tutorial em PT — 31/12/2026):** o usuário pediu para recompilar o instalador na v1.3. `build_nsis_installer` (offset, versão 1.3; dryRun ok, 0 erros abertos) gerou `bloodyspell_PTBR_setup.exe` 25.691.331 B MD5 `79c86700eee5a39e16332582f8b5f837` (207 arquivos, 87.029 entradas, 207 `.pat` = 79.714.787 B, `PATCH_VERSION "1.3"`); `LEIA-ME.txt` 6.028 B MD5 `dcd1db3b979fe61be863007fc593a3ab`, `POST.md` 6.220 B MD5 `b35014d2b817a83bddd3a27a157dddd7`, ZIP `bloodyspell_PTBR_v1.3.zip` 25.469.283 B MD5 `d00ffc187574cf29ff099919cee35a80` (CRC exe `11b50f53`, LEIA-ME `f3233f3f`) com as novidades do tutorial (`ataque: X X X`, `Esquiva: LT/Shift`, `Pulo: espaço`, `Dardo: B B B`, dica `Ao equipar`, 614 textos na DLL). `work/x/verify_zip_v13.py` ok; `work/x/check_installer_pat_v13.py` 6/6 MD5 = `06_build/patch` (inclui `BloodySpell_Data/Managed/Assembly-CSharp.dll` `9fff5068e7740954e77b38697d77a785`). `npm test` 136/136; sem erros novos em `logs/errors.jsonl`. Jogo não aberto nesta rodada. Open: usuário publicar o ZIP v1.3/POST.md e validar no jogo o HUD do tutorial.

**Bloody Spell (tutorial: HUD em PT completo — 30/12/2026, 4ª rodada):** o usuário viu `attack: X X X` em inglês e `Esq.: LT` abreviado no tutorial com controle. Os avisos vêm dos literais `#US` do `Assembly-CSharp.dll` (não dos rótulos de cena). `05_review/dll_strings_pt.json` agora tem `attack: X X X`→`ataque: X X X`, `Dodge: `→`Esquiva: `, `Dodge: LT`→`Esquiva: LT`, `Dodge: Shift`→`Esquiva: Shift`, `Jump: space`→`Pulo: espaço`, `dart: B B B`→`Dardo: B B B` e a dica de equipar habilidade traduzida (614 entradas; heap `#US` 309.475/311.240 B; `verify ok`). `scripts/unity-dll-strings.py`: verificador de tokens antigos ignora offsets `>= heap_size` (falso positivo de byte `0x70` dentro de token novo). `npm test` 136/136; build ok (87.029 entradas, 207 arquivos; `patch_offsets.jsonl` 16.196.820 B MD5 `da0f6b976bf3bd203f66496a3f15093b`; `Assembly-CSharp.dll` `9fff5068e7740954e77b38697d77a785`, `resources.assets` `2d9bdeff2897195dd12b6de5926753cd`, `sharedassets0` `6e2c95c2b60b0cbcbdc44c380417c963`, `level4` `a2e330373803f03958d4e082306d443a`, `level48` `ee6fdcc92e0346931f5dac0dc720bfbb`); `--resync-manifest` 0 entradas, mismatched 0; `validate_patch`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`, `fontMetricDrift` 0; jogo restaurado (207 arquivos), aplicado (`applied 87029`, `failed 0`, `problems []`) e `--dry-run`: 87029 `unchanged`; DLL do jogo sem `attack: X X X`/`Dodge: `/`Esq.:` e com `ataque: X X X`/`Esquiva: LT`/`Esquiva: Shift`/`Pulo: espaço`. Release v1.2 anterior a esta correção. Jogo não aberto nesta rodada. Open: usuário validar no tutorial; recompilar instalador v1.2 só a pedido.

**Bloody Spell (selo `Novo` das conquistas afastado do contador; release v1.2 — 30/12/2026, 3ª rodada):** o usuário validou o selo `Novo` inteiro, mas nas conquistas ele cobria os números de progresso. Em `sharedassets191.assets` e `level191` (`achieveCell`), `Text (4)` ficou com caixa 88 e `pos.x 1273→1304` (+31); o contador `Text (3)` termina em 1255 e a tinta do `Novo` (Arial 30 = 71 un) ocupa 1268,5..1339,5 (folga ~13 un). `work/x/gen_tips_props_3012.py` atualizado (`NOVO_CONQUISTA_X`), `prefab_props.json` regerado. `npm test` 136/136; build ok (87.036 entradas, 207 arquivos; `patch_offsets.jsonl` 16.197.572 B MD5 `14550486b4e7403c2f5525f928cfae48`; `props_report` 155/155, 329/329, 2/2, 6/6 em modo `inplace`, 0 `missed`; `resources.assets` `1760584b6d2598cd88ed21ba189f1f70`, `level0` `06d0e720837d364cae591e77bbea6f94`, `level191` `81f816e4ca40cdb0722e6da94f965bc6`, `sharedassets0` `0d41c6a6f78f6409502fbec8648f0189`, `sharedassets191.assets` `f2d76bb8df6d37a1effd637310a766ff`); `--resync-manifest` 0 entradas, mismatched 0; `validate_patch`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`, `fontMetricDrift` 0; auditoria `Text (4)` 88 em `pos.x 1304` no build e no jogo; jogo restaurado (207 arquivos), aplicado (`applied 87036`, `failed 0`, `problems []`, `files_replaced 4`, `files_touched 207`) e `--dry-run`: 87036 `unchanged`; jogo = build. Release v1.2 (a pedido do usuário): `build_nsis_installer` offset v1.2 (dryRun ok) → `bloodyspell_PTBR_setup.exe` 25.692.793 B MD5 `a5b9db4e1df62928d99f4528e6828858` (207 `.pat` = 79.714.616 B, `PATCH_VERSION "1.2"`); `LEIA-ME.txt` 5.886 B MD5 `e9a91e76809536dcd6b9402ff94f21ba`, `POST.md` 6.045 B MD5 `12d4278370ecc5f92a5ea9f2127eae0d`, ZIP `bloodyspell_PTBR_v1.2.zip` 25.470.578 B MD5 `779874f936b856d53d427ce4eda76a37`; `verify_zip_v12.py` ok; `.pat` amostra 5/5 MD5 = `06_build/patch`. Jogo não aberto nesta rodada. Open: usuário validar o afastamento no jogo e publicar o ZIP v1.2.

**Bloody Spell (selos `Novo` nos prefabs de `sharedassets191.assets` — 30/12/2026, 2ª rodada):** o usuário testou e os selos `Nov` continuavam cortados nas habilidades e conquistas. Causa: `UI_Rune`/`UI_Standard` instanciam `prefabCell` de `sharedassets191.assets` (`Btn rune cell`, `achieveCell`, `Btn unitIntro cell`), não as células da cena `level191`; o `UI.Text` (`Wrap`/`Truncate`) quebra e trunca quando a caixa é menor que o texto (Arial 28 = 66 un > 60; Arial 30 = 71 un > 63/61,6). `sharedassets191.assets` copiado do jogo para `_backup_jogo_original` e `patch`; `work/x/gen_tips_props_3012.py` também gera `prefab_props.json` para `sharedassets191.assets` (5 props): `Text setting tag (1)` 60→84 (`pos.x 29,18→17,18`), `Text (4)` 63→88 (centro), `Text (1)` unit intro 61,6→84 (`pos.x −74,1→−85,3`); retratos 114,1 mantidos. `npm test` 136/136; build ok (87.036 entradas, 207 arquivos; `patch_offsets.jsonl` 16.197.524 B MD5 `c5864be02ccbb357d36fc05fe5019b63`; `props_report` level0 155/155, level191 328/328, resources.assets 2/2, sharedassets191.assets 5/5 em modo `inplace`, 0 `missed`; `resources.assets` `ab856f9fdb2a52421374df33a06eaa2c`, `level0` `06d0e720837d364cae591e77bbea6f94`, `level191` `6dec16dbe086da89feee09a306a3bc36`, `sharedassets0.assets` `0c5a861598b3f360bc426ec5736b67a3`, `sharedassets1/2` e DLL iguais; `sharedassets191.assets` `4544a60139fa5e454ad46dc8c8048754`); `build_manifest.json` ressincronizado do binário (`--resync-manifest`: 0 entradas, mismatched 0; MD5 `e48d148d7bf1cf9cfc01042c1874b497`); `validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true` (cjk 0, missing 0, mismatched 0, unverified 0; 15474/14266), `uiTableWidth` ok, `fontMetricDrift` 0; `work/x/audit_shared191.py`: selos 84/88/84 no build e no jogo (Arial: `Novo` 66<84, 71<88, 71<84); jogo restaurado do backup (207 arquivos), aplicado (`applied 87036`, `failed 0`, `problems []`, `files_replaced 4`, `files_touched 207`) e `--dry-run`: 87036 `unchanged`; arquivos do jogo = build. Jogo não aberto nesta rodada. Open: usuário validar os selos; instalador NSIS/ZIP/LEIA-ME/POST só com nova confirmação explícita.

**Bloody Spell (rodapé `Panel btn tips`: `Direcional`/`Ordenar`, selos `Novo` e setas nas habilidades — 30/12/2026):** o usuário validou o afastamento dos rodapés e pediu textos melhores, o selo `Nov` inteiro e setas no lugar de `Esq.`/`Dir.`/`Baixo` nas habilidades. `ui_table_pt.json`: `tips/directions` `Direcional`, `equip/sort` `Ordenar`, `rune/left` `←`, `rune/right` `→`, `rune/down` `↓`; `ui_width_allow.json`: `tips/directions` 10 colunas e `equip/sort` 7. `05_review/prefab_props.json` (regerado por `work/x/gen_tips_props_3012.py`): `level0` 155 props (12 painéis) e `level191` 327 props (24 painéis + 13 selos `Novo`) — painel `800→930` (`pos.x += 65`), ícones `x=37+228*rank` (37/265/493/721), Text `160` com centro por chave (OK 61,7; Voltar 79,2; Direcional 106,7; Ordenar 95,0; Atualizar 98,4) e selos `Novo` 56→76, 60→84 (borda direita fixa) e 63→88. `npm test` 136/136; build ok (87.033 entradas, 206 arquivos; `patch_offsets.jsonl` 16.196.983 B MD5 `4d839767d9bfe7c055f2473fc2c682e6`; `props_report_level0/191` 155/155 e 327/327 em modo `inplace`; `ui_width_report` ok 0/328; `resources.assets` build `ae46f21ba7c38a53f995b4f44764d545`, `level0` `06d0e720837d364cae591e77bbea6f94`, `level191` `973694354647a40c0ae70f559c9d5410`; auditoria 36/36 painéis e selos sem problemas; `build_manifest.json` ressincronizado do binário (5 entradas, mismatched 0; MD5 `e48d148d7bf1cf9cfc01042c1874b497`); `validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`, `uiTableWidth` ok, `fontMetricDrift` 0; jogo restaurado do backup (206 arquivos; 0 divergências), aplicado (`applied 87033`, `failed 0`, `problems []`, `files_replaced 4`) e `--dry-run`: 87033 `unchanged`; `resources.assets`/`level0`/`level191` do jogo = build. Jogo não aberto nesta rodada. Open: instalador NSIS/ZIP/LEIA-ME/POST só com nova confirmação explícita.

**Bloody Spell (rodapé `Panel btn tips` em todos os menus — 29/12/2026):** o usuário validou o teste do rodapé do menu de equipamento e pediu o mesmo layout nos outros menus, com `Dir.` por extenso. `src/tools.js` aplica `prefab_props` também para cenas `level*` (depois dos rótulos/falas) e `scripts/unity-prefab-props.py` grava in-place (só os bytes dos campos; tamanho/offsets intactos). `05_review/prefab_props.json`: `level191` (24 painéis, 290 props) e `level0` (12 painéis, 143 props) — Text `67,5→120` com borda esquerda fixa, ícones `x=37+200*rank` (37/237/437/637), painel `555→800`; `ui_table_pt.json` `tips/directions`: `Dir.` → `Direção`; `ui_width_allow.json`: `tips/directions` 8 colunas (caixa alargada). `npm test` 136/136; build ok (87.021 entradas, 206 arquivos; `patch_offsets.jsonl` 16.194.615 B MD5 `03bd85ed3f332ada9846fbeb6f6c111b`; zip `bloodyspell_PTBR_offsets.zip` 615.350.040 B MD5 `5c5899d7a9d30bc64c5874ebdd81984d`; `resources.assets` `b2590537813ff222de3ef3b29d105d62`; `sharedassets0.assets` `5520de222b1906959dc3e5770d339ee6`; `sharedassets1/2` e DLL iguais; `level0` `b365169ab06bafaf6a7d52c4112248d7`; `level191` `430ced2405b3264627bcfed01ba89bbd`); `props_report_level0/191` 143/143 e 290/290 em modo `inplace`; 36/36 painéis com painel 800, Text 120 e espaçamento 200; `build_manifest.json` ressincronizado do binário (1 entrada, mismatched 0); `validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true` (cjk 0, missing 0, mismatched 0, unverified 0), `uiTableWidth` ok, `fontMetricDrift` 0; jogo restaurado do backup (206 arquivos; 0 divergências), aplicado (`applied 87021`, `failed 0`, `problems []`, `files_replaced 4`) e `--dry-run`: 87021 `unchanged`; `level0`/`level191`/`resources.assets` do jogo = build. Jogo não aberto nesta rodada. Open: instalador NSIS/ZIP/LEIA-ME/POST só com nova confirmação explícita.

**Bloody Spell (release de 28/12/2026 recompilado):** com o `validate_patch` ok e confirmação explícita do usuário, o `build_nsis_installer` (modo offset, v1.0; dryRun ok, 0 erros abertos) gerou `bloodyspell_PTBR_setup.exe` 25.686.506 B (24,5 MB), MD5 `3a3c7f85ccd6b40eaeb90e3c29b25e14`, 206 arquivos / 86.733 entradas, 206 `.pat` = 79.707.603 B, copiado para `06_build/release/`; `LEIA-ME.txt` 5.407 B MD5 `60fbaa95793a2c376dd4cd7b9e89eafc`, `POST.md` 5.597 B MD5 `1a3d3c0a252f4cd056a0099dca5fbd0a`, ZIP `bloodyspell_PTBR_v1.0.zip` 25.464.077 B (24,3 MB) MD5 `ffee876f4f20e77ea10d726fa3163627` (itens: exe CRC `a189a729` + LEIA-ME CRC `e9352339`), com as revisões de 27/12 (falas de cena) e 28/12 (`Dialog_en.xml` + 8 erros do `validate_patch`). `verify_zip_2812.py` ok (`testzip` None, exe/LEIA-ME do ZIP = release, sem placeholders nem números antigos); `.pat` de amostra em pasta temp (DLL, level50, level100, level2, resources.assets, sharedassets0/1/2/24, GameServer DLL) = 10/10 MD5 de `06_build/patch`. Jogo não aberto. Open: nada no release atual.

**Bloody Spell (`validate_patch` zerado — 28/12/2026):** os 8 erros restantes fechados nas 5 tabelas: `equipment_en` (comentário XML em chinês traduzido; «No norte» → «Ao norte» em 60161/60162/60163 description+detail), `weaponSkill_en` (skill comentada em chinês traduzida; «No Ar …» → «Aéreo …» em 10008/30007/40008/50009; «Continue chutando…» → «Siga chutando…» em 40006), `item_en` (comentário «rune skill book» → «livro de habilidade de runa»), `MsgTips_en` (`rune_sureLearn` → «Confirmar aprendizado da runa?»), `runeSkill_en` (id 0 `title` «Nenhum» → «Sem runa»; chaves `rune_*` e tags `<rune>` intactas). 14 regras novas em `05_review/patches.jsonl` (`PROJ_P529`–`PROJ_P542`), backups `work/x/*.pre_fix_2812.xml.bak`. `npm test` 136/136; build ok (86.733 entradas, 206 arquivos; `patch_offsets.jsonl` 16.149.174 B MD5 `b21a7393f86a3d9586a18aee7dbf2ced`; `resources.assets` `6b51b6a99bd11cb915839029dc7fb123`, `sharedassets0.assets` `ca6cfdb098ae0bf43f6d137921fba291`, `sharedassets1/2` e DLL iguais aos anteriores); `build_manifest.json` ressincronizado do binário (`--resync-manifest`: 14 entradas, mismatched 0); `validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true` (cjk 0, missing 0, mismatched 0, unverified 0), fontMetricDrift 0, uiTableWidth ok; jogo restaurado do backup (206 arquivos; 0 divergências), pacote aplicado (`applied 86733`, `failed 0`, `problems []`) e `--verify-only`: `86733 unchanged`. Jogo não aberto. Open: instalador NSIS/ZIP/LEIA-ME/POST só com nova confirmação explícita.

**Bloody Spell (escopo 2 `Dialog_en.xml` revisado e aplicado — 28/12/2026):** Lotes 3–4 revisados e as 570 fontes do `Dialog_en.xml` aplicadas a pedido do usuário: 118 achados (L1 34 + L2 34 + L3 28 + L4 22) → 137 registros (77 `dialog id`) alterados em `03_translated/tables/Dialog_en.xml`, 135 regras novas em `05_review/patches.jsonl` (`PROJ_P394`–`PROJ_P528`), `translation_memory.json`/`translate_resume.json` sincronizados, 34 comentários XML traduzidos, backups em `work/x/*.pre_revisao_lotes.*`; depois: 5 multi-variante (eram 24), 0 overflow, 0 CJK (era 1, #343 «Yejin: ！！！» → «Yejin: !??»); `Start` → `Iniciar` (#216). `npm test` 136/136; build oficial ok (86.733 entradas, 206 arquivos; `patch_offsets.jsonl` 16.149.174 B MD5 `d4a4db7103fcdf26267ea170b358dfaf`; `resources.assets` `fc8774c0c0c1f6522017672faf9b1593`, `sharedassets0.assets` `373257055e4791a17b8f1163a098e7f3`, `sharedassets1/2` e DLL iguais aos anteriores); `build_manifest.json` ressincronizado do binário (`--resync-manifest`: 37 entradas); `validate_patch(syncManifest:false)`: `artifact.ok:true` (cjk 0, missing 0, mismatched 0, unverified 0, `pendingNotInjected` 1049), `fontMetricDrift` 0, `uiTableWidth` ok, sem achados em `Dialog_en`; restam 8 erros nas demais tabelas (`equipment_en` cjk + 'No' 6x; `item_en` 'rune'; `MsgTips_en` 'rune' 11x; `runeSkill_en` 'rune' 64x; `weaponSkill_en` cjk + 'Continue' + 'No' 5x); jogo restaurado do backup (206 arquivos; 0 divergências) e aplicado (`applied 86733`, `failed 0`, `problems []`); `--verify-only`: `86733 unchanged`. Relatório/progresso em `05_review/revisao_dialog_table_relatorio.md` e `revisao_dialogos_progresso.md`; jogo não aberto nesta rodada. Open: instalador NSIS/ZIP/LEIA-ME/POST só com nova confirmação explícita.

**Bloody Spell (revisão manual das falas de cena aplicada — 27/12/2026):** revisão linha a linha das 569 fontes únicas (3.530 registros, 99 cenas) em 4 lotes (`05_review/revisao_dialogos_relatorio.md`), 293 achados (69 tradução nova + 39 variantes antigas divergentes + 185 fontes antigas), D1–D8; aplicado: 1.940 registros alterados em `03_translated/scene_dialogs.jsonl` (1.256 novos + 198 antigos alinhados + 317 L3 + 169 L4), tags divergentes 34→0, 0 overflow, 0 CJK, 0 resíduos; glossário 中年男子 → `Homem maduro`. `npm test` 136/136; build oficial ok (86.733 entradas, 206 arquivos; 99/99 cenas `ok:true`); `patch_offsets.jsonl` 16.149.174 B MD5 `911a059c1bec22249e47d02661fe6938`; zip 615.334.548 B MD5 `868754a45ad9d59ba738249ca01774d6`; `resources.assets` `35fe2707a91c3e5b3aebd6c8e197f84c`, `sharedassets0.assets` `fb289160a143d4d7defb75bbd3f20081`, `sharedassets1/2` e DLL iguais aos anteriores; `validate_patch(syncManifest:false)` sem regressão (mesma dívida: 10 erros em tabelas XML, cjk 1, pendingNotInjected 1049; mismatched 0, missing 0); jogo restaurado do backup (206 arquivos; 0 divergências) e aplicado (`applied 86733`, `failed 0`, `problems []`); `--verify-only`: `86733 unchanged`. Escopo 2 (`Dialog_en.xml` × ZH): índice de 570 fontes únicas / 618 registros (0 overflow de 102 colunas, 1 CJK #343 `Yejin: ！！！`, 24 multi-variante) e Lote 1 (001–150) revisado com 35 problemas em `05_review/revisao_dialog_table_relatorio.md`; `Dialog_en.xml` ainda não editado. Open: usuário validar o Lote 1 do escopo 2; instalador NSIS/ZIP/LEIA-ME/POST de 27/12 ficam anteriores a esta revisão.

**Bloody Spell:** pacote de offsets de 26/12/2026 (206 arquivos) aplicado em
`C:\Program Files (x86)\Steam\steamapps\common\BloodySpell` (`applied 86727`,
`failed 0`, `problems []`, `files_touched 206`; `--verify-only`: `86727
unchanged`, `failed 0`) com as correcoes das fotos do usuario (tutorial do
controle na DLL, 13 nomes e 22 descricoes de `equipment_en.xml`, `UITable`
`Dir.` e puzzle em 5-6 linhas, falas do Studio) e a traducao das 335 fontes
unicas restantes de falas de cena (2.630 registros; `03_translated/scene_dialogs.jsonl`
agora com 3.530 registros em 99 cenas; 55 cenas `level*` que faltavam no backup
foram copiadas do jogo: backup com 206 arquivos / 198 `level*`). Todas as 99
cenas com `ok:true`, `applied 3530`, `overflow 0`, `missed 0`;
`build_manifest.json` sincronizado (mismatched 0). Depois, a pedido do usuario,
revisei as 341 fontes novas (2.646 registros) e corrigi 40 casos claros (184
registros em 23 cenas): `Irmão Su!`, fala trocada de pessoa em Lu Tinghan/Su Ye
Jin, ordem `arrastaram até aqui para executá-lo`, `balestra` (箭弩), `causa da
morte incerta`, `Pular ajuda a esquivar...`, `Se atacado... defender/aparar`,
`persistência`, `se dissolveram`, `Credo!`, `ninguém entra`, `Xi... Xiao Li...`,
`Caçula?`, `Bloody Spell` (jogo) em Tio Li; resto igual, registros antigos `\x01`
intactos. MD5 no build e no jogo:
`resources.assets` `21d9d0f1dd97ec21cf7fcc5332c5cab4`, `sharedassets0.assets`
`c79c6bed7a5022b01117d800cbef546a`, `sharedassets1.assets`
`7aecd66dd0dd0dc6c5483e63f842cc30`, `sharedassets2.assets`
`bd5f3cfaafb16a8bcc5ae4c5014acb48`, `sharedassets24.assets`
`5e049098ba6198ac0707b6498e1b00e3`, `Assembly-CSharp.dll`
`53c22e435118ea90d2b755e395004bd8`, `level2` `187d2c800fe9c4c90d84af8b857b02f5`,
`level10` `0312fbd8e14bb55e86090ea407194086`, `level171`
`da784be8a434d86319016cba0e870495`, `level100`
`6ea4e98d4802ee2be22f7d48ce4d78f4`, `level52`
`f376caf6f554ad3e955deed36613c917`. `patch_offsets.jsonl` 16.148.805 B, 86.727
entradas, MD5 `0ad67d02b72e679a7bfcac56a2b51175`; zip
`06_build/bloodyspell_PTBR_offsets.zip` 615.328.848 B, MD5
`d140be693a5a5f5f47e6b27d9441ca15`. `npm test` 136/136;
`validate_patch(syncManifest:false)` sem regressao (mesma divida conhecida: 10
erros em tabelas XML, cjk 1, pendingNotInjected 1049; mismatched 0, missing 0,
fontCoverage ok, fontMetricDrift 0); jogo restaurado do backup (206 arquivos; 0
divergencias), aplicado (`applied 86727`, `failed 0`, `problems []`) e
`--verify-only` (`86727 unchanged`, `failed 0`); 206 arquivos do jogo = patch.
Instalador NSIS recompilado em 27/12 antes desta revisao de textos (`mode offset`, 206
`.pat` = 79.707.349 B, 25.691.646 B, `ok:true`, MD5
`788f182f2c085833a373bf9d9de08bfc`; copia em `06_build/release/`); `.pat` de
amostra (DLL, `level50`, `level100`, `level2`, `resources.assets`,
`sharedassets0/1/2/24`, DLL do GameServer) aplicados ao pristino em pasta temp
reproduzem os MD5 do build. ZIP `release/bloodyspell_PTBR_v1.0.zip`
(25.469.187 B, MD5 `64d5387d6c8c1be275490269dd76e0b9`, exe + LEIA-ME 5.319 B),
`release/LEIA-ME.txt` (MD5 `1411d4b36997f53f205c49aee50c8c72`) e `POST.md` (MD5
`606245b7a9e711708b70aa7782066a18`) regenerados em 27/12 com o exe novo (206
arquivos, 86.727 entradas, 3.530 falas de cena em 99 cenarios, 612 textos na
DLL, backup ~15,5 GB) — esses artefatos de release ficam anteriores a esta
revisao de textos e aguardam nova confirmacao. `npm test` 136/136. Open: o
usuario testar o jogo (tutorial do controle, equipamentos, puzzle, Studio e
falas de cena, incluindo os textos revisados).

| Etapa | Pasta | O que entrega |
| --- | --- | --- |
| 01 Extração | `01_extracted/` | JSONL canônico `{table,id,field,node,source,pivot,kind}` + `coverage.json` |
| 02 Glossário | `02_glossaries/` | `glossary-draft.json` (semente) → `glossary.json` aprovado com `aliases` |
| 03 Tradução | `03_translated/` | lotes em 2 fases, memória `sha1(table\0field\0source)`, tabelas `tables/*.xml` |
| 04 Texturas | `04_textures/` | `original/clean/pt/checkpoints` + gate anti-sobreposição |
| 05 Revisão | `05_review/` | `needs_review.json`, `patches.jsonl`, regras e teto de largura medido do jogo |
| 06 Build | `06_build/` | `patch/`, `offset_patch/`, `build_manifest.json`, MD5, pacote |
| Memória | `logs/` + `RESUMO.md` | `events.jsonl`, `errors.jsonl`, `fixes.jsonl` (diário append-only) |

## Arquitetura ativa

- **Documentação e travas (v0.40.0)**: `AGENTS.md` enxuto (manual de roteamento
  com Tabela de Gatilhos e PRÉ-VOO) + 7 playbooks em `playbooks/`; toda tool
  registrada tem descrição em `src/tool-catalog.js` (quando usar + armadilha) e
  o servidor envia `instructions` no handshake MCP. `PROJECTS_ROOT` =
  `F:\AutoLocalize-MCP\projects` (única raiz, JS e Python; `init_project` aceita
  `slug` e recusa separador/drive/`..`). `visual_qa_capture` recusa
  `background`+`launchGame` no Windows 11 sem `forceBackground:true` e devolve
  `cleanupReminder` no `rdp` (`setup_qa_session.py down`); respostas críticas
  trazem `nextReminder` e `translate_video` traz `vramNotes` (8 GB).
  `continue_batch.py --register` cria `continue.json` (`init_batch`). Testes
  127–132 travam `AGENTS.md` ≤ 250 linhas, playbooks, descrição/citação de tool,
  `PROJECTS_ROOT`, trava do QA visual e lembretes.
- **Correções P0 (testes 133–134):** `detect_engine` normaliza `\` no Windows
  (RPG Maker `www/data/system.json`), não confunde `.assets.bak` com Unity e não
  cria projeto para engine `unknown`; `extraction_coverage` conta
  `orphansTotal` real (>100), casa caminho relativo/sufixo e ignora `.exe`/`.dll`
  como órfãos; `extract_archive` extrai ZIP em Node (sem PowerShell, com bloqueio
  de path traversal), detecta `.pak` ZIP por magic e não registra ferramenta em
  `.pck`/`.rpa`; `smoke_test_game` não aprova log vazio (`logEmpty`) e aceita
  `logDir`/`logFile`; `apply_patches` usa chave por camada/engine/id, só conta
  "já aplicado" com replace específico (>=3 chars), reporta JSONL inválido/ids
  duplicados e não loga em dry-run; `review_translation` roda patches em dry-run
  por padrão (`autoPatches:true` grava); `texture_glossary_build` pré-valida
  manifesto/scripts/workflow com `toolTextureGlossaryValidate` (export deixou de
  ser órfão). 31 tools e v0.40.0 mantidas.
- **Pré-voo/dryRun e execução não bloqueante (teste 135):** `promote_fix`,
  `resolve_review`, `build_translation_patch`, `build_offset_patch`,
  `build_nsis_installer` e `import_canva_texture` aceitam `dryRun` e devolvem
  `preflight` (lista de checks, `failed`) + `planned` sem gravar arquivos nem
  registrar ferramentas/logs; `normalizer_patch` valida regex antes de gravar.
  No servidor MCP, as tools longas (extração, texturas, vídeo, QA visual,
  fontes, build/instalador, validate_patch, smoke, locate/coverage) rodam em
  `worker_threads` (`src/worker-run.js` + `src/worker-entry.js`): o `spawnSync`
  fica preso no worker e o stdio do servidor não bloqueia. As funções síncronas
  exportadas continuam iguais para testes/chamadas diretas.
- **Canal Python das texturas em UTF-8 (teste 136):** `runPython` em
  `src/textures.js` define `PYTHONIOENCODING=utf-8` e `PYTHONUTF8=1` (antes havia
  o typo `PYTHONIOSENCODING`, e `translate_texture`/`translate_textures_batch`
  falhavam com `'charmap' codec can't encode` ao imprimir texto chinês no stdout
  do Windows). `runPython` ficou exportado para o teste 136.
- **Resolução do projeto**: `projectSlug` da chamada → `AUTOLOCALIZE_PROJECT` →
  `projects/_active.json` → legado `temp/workspace`/`temp/translated`.
- **Código versionado** (`core/`, `engines/<engine>/`, `scripts/`, `src/`) guarda
  toda lógica executável e catálogo reutilizável; `projects/<slug>/` guarda só
  dados do jogo (glossário, traduções, mapas medidos, `RESUMO.md`).
- **Cascata de regras**: `core/` (global) → `engines/<engine>/` → `projects/<slug>/`
  (vence); `apply_patches` idempotente, regra sem ocorrência = `W_STALE_PATCH`.
- **Tradução híbrida em 2 fases**: rascunho fiel (`hy-mt1.5`, temp 0.1) →
  descarga de VRAM (`keep_alive: 0`) → polimento contextual (temp 0.3) em janelas
  do mesmo `table/id` **roteado por tipo de texto** (ou forçado por `task`
  `ui`/`literary`): diálogo/lore/itens com `gemma3-12b-it:q3_K_M`, UI
  curta/controles/`MsgTips`/`UITable`/glossário com o modelo único
  `qwen3-vl-8b-gpu` (sem modo CPU; ver §0.2 do `AGENTS.md`); falante fora do texto,
  irmãos no mesmo lote, retomada automática (`translate_resume.json`),
  retradução seletiva por `tableFilter`/`ids`/`forceRetranslate` e pareamento
  `pairTables` (ZH origem + EN pivô). Dados do jogo (falantes, glossário base,
  homófonos) vivem em `projects/<slug>/language_pack.json`, lido por
  `loadLanguagePack` (aviso em log quando ausente; o núcleo não herda termos de
  outro projeto).
- **LLM local (`think: false`)**: todas as chamadas de lote enviam `think: false`
  por padrão; em HTTP 400 de rota/modelo que não reconhece o campo, o pedido é
  reenviado sem a chave `think`. Rascunho e polimento vêm de
  `TRANSLATE_DRAFT_MODEL`/`TRANSLATE_POLISH_MODEL` (não de `config/llm.json`).
- **Auditoria de artefato somente-leitura (v0.40.0)**: `validate_patch` expõe
  `syncManifest` com padrão `false` (`--sync-manifest` promove `injected:
  false` → `true` só com o texto esperado, igual e sem CJK; `translation` só
  muda com `--resync-manifest`). No manifesto e na auditoria, a chave carrega
  `occurrence` (`table/id/field/occurrence`).
- **Trava de glossário**: `E_GLOSSARY_MISS` (determinístico) quando termo
  obrigatório da origem/pivô não reaparece na tradução numa forma autorizada.
- **Memória x tabela**: toda aprovação faz write-back em
  `03_translated/tables/*.xml` (o que o build injeta) e `review_translation`/
  `build_offset_patch` auditam divergência (`W_TABLE_SYNC_DIVERGENCE`).
- **Registro canônico** chega até a injeção: `table/id/field/node/source/pivot/kind`.
- **Build**: `build_translation_patch` (árvore + manifesto) e `build_offset_patch`
  (entrega leve: diff byte-exato, `replace_file` com `orig_md5`, applier que
  auto-detecta a Steam). Slot nunca cresce: `overflow > 0` = encurtar.
- **HUD com lote morto (v0.31.0)**: `progress.json` guarda o `pid` do processo;
  a janela fecha e grava `status: "error"` quando esse processo morre, e fecha
  sozinha quando o `updatedAt` para de avançar por mais de `--stall-seconds`
  (default 300 s, env `AUTOLOCALIZE_HUD_STALL`). O `finish` só acontece no fim do
  lote e o pós-pipeline (QA, memória, tabelas) roda em `try/catch` — erro ali
  vira `error`, não "running" eterno.
- **Diálogo de UMA linha (v0.30.0)**: `qa_limits.slot` aceita `singleLine` +
  `severity`; `Dialog.content` do Bloody Spell tem teto de **102 colunas**
  contando `Falante: ` (erro bloqueante). O polimento recebe
  `[LIMITE] corpo da fala: no máximo N caracteres` e fala que estoura passa por até
  três tentativas de condensação + uma de “faltam N caracteres” (`buildCondensePrompt`,
  até 4 chamadas) e, se ainda passar, por um corte determinístico (`shrinkToBudget`)
  preservando tags e glossário (`pipeline.dialogOverBudget/dialogCondensed/dialogShrunk`). Tom wuxia sem gíria/calque
  passa por `05_review/qa_rules.json` e pelos normalizadores `Pra/pra/tá`; são
  válidos também sobre `03_translated/tables/*.xml`.
- **HUD de progresso (v0.29.0)**: `translate_texts`/`translate_texture`/
  `translate_textures_batch` gravam `logs/progress.json` de forma atômica e
  abrem **uma** janela nativa (`scripts/progress_hud.py`, tkinter, 300 ms) fora
  do stdio do MCP — modelo ativo, barra, `atual/total`, `%`, itens/min, ETA e
  prévia da fala/textura. `AUTOLOCALIZE_NO_HUD=1` (e `npm test`) desliga só a
  janela; o arquivo continua sendo escrito.
- **Pausar/Continuar + `.bat` por projeto (v0.39.0)**: botão no HUD grava
  `progress.json.control.json` (`pause`/`resume`); o tracker (JS/Python) para
  após o item atual em `status: "paused"` (pausa não bloqueante: `tickAsync`/
  `waitIfPausedAsync` mantêm o event loop livre; heartbeat ~30 s) e retoma no
  `resume`; a taxa/ETA de lote retomado usam `startCurrent`. Cada projeto
  recebe `continuar_traducao.bat` automático (`createProject` e lotes com
  `projectSlug`); o launcher `scripts/continue_batch.py` lê
  `projects/<slug>/continue.json`, recusa segundo lote vivo, limpa pausa/lock
  órfãos e roda o comando no console. No Gujian: `continue.json` chama
  `projects/gujian-1/work/run_mt_hy_all.py`.
- **Lock do HUD com PID reciclado (v0.39.1)**: `ensure_hud`/`ensureHud` (e o
  `prepare` do launcher) só aceitam o lock se o PID vivo ainda for um processo
  Python (`pid_is_python`/`pidIsPython`); PID reaproveitado por outro `.exe` é
  órfão e a janela abre de novo.
- **QA visual em sessão RDP paralela (v0.39.2)**: `visual_qa_capture` ganha
  `mode: "rdp"` + `rdpPort` (padrão 47731): o runner na sessão RDP do usuário de
  QA captura a janela do jogo por recorte da tela da sessão, envia teclas reais
  e cliques, sem tocar no console do usuário. Corrige `user32.ReleaseDC` sem
  `argtypes` (`OverflowError` de HDC no `finally` do `capture_hwnd`).
- **Telemetria** append-only (`logs/events.jsonl` → `STATUS.md` do projeto);
  `logs/errors.jsonl` espelha `severity=error`; `auto_fixed` fecha o erro.
- **Memória**: `project_journal` grava cada correção com `scope`
  (`project` | `global` | `engine:<nome>`) em `logs/fixes.jsonl` e regenera
  `RESUMO.md` (etiqueta de escopo por correção + seção de descobertas reutilizáveis).
- **Leitura de abertura**: `AGENTS.md` → `core|engines/<engine>/CAPABILITIES.md` →
  `projects/<slug>/RESUMO.md`.

## Resumo das capacidades

| Área | Tools |
| --- | --- |
| Projeto | `init_project`, `select_project`, `list_projects`, `project_journal` |
| Superfícies | `detect_engine`, `locate_text_surfaces`, `plan_extraction`, `extract_archive`, `analyze_hardcoded_strings`, `analyze_unknown_format`, `extraction_coverage`, `clean_map` |
| Glossário | `build_glossary`, `apply_glossary`, `promote_fix` |
| Tradução | `translate_texts`, `apply_patches`, `review_translation`, `resolve_review` |
| Texturas | `texture_glossary_build`, `translate_texture`, `translate_textures_batch`, `import_canva_texture` |
| Build/entrega | `build_translation_patch`, `build_offset_patch`, `patch_font`, `validate_patch`, `smoke_test_game`, `build_nsis_installer` |
| Vídeo | `translate_video` |
| Revisão visual | `visual_qa_capture` |

Somatório: 4 + 8 + 3 + 4 + 4 + 6 + 1 + 1 = **31 tools**, as mesmas registradas em
`src/index.js` (23 de pipeline + 8 de apoio, ver `core/CAPABILITIES.md` §4).
`translate_video` troca a legenda queimada por tarja opaca (`band`, padrão,
sem GPU, **validada** no vídeo de 35 s sem nenhum resquício da legenda original)
ou por inpainting LaMa/ProPainter legado. Regra fundamental do `band`: zero
resquício da legenda original — `validate_band_coverage` confere que a bbox
original fica dentro da tarja em todo cue antes do render, `find_band_residuals`
passa o detector do PaddleOCR nos frames de transição/fade e acusa qualquer
caixa de texto fora da tarja, e `scripts/video/check_band_residual.py --work-dir`
repete a conferência num vídeo já trabalhado; qualquer resquício aborta o lote.
`build_nsis_installer` é o **gate final de release**: nunca é chamado pelos
builds (`build_translation_patch`/`build_offset_patch` continuam sendo a
entrega de trabalho) e só roda quando a tradução está consolidada.

Detalhe de entrada/saída e regra crítica por etapa: `core/CAPABILITIES.md`.
Superfícies Unity (TextAsset, UITable, `zh/en/ja`, cena, dicas, Modo Foto, DLL,
fontes, offset patch): `engines/unity/CAPABILITIES.md`.

## Limitações conhecidas

- **Texturas grandes ainda não validadas com GPU** depois da consolidação; a
  validação visual foi feita no laboratório (textura 168×61). LaMa é estrutural.
- **Vídeo por tarja (`band`)**: a tarja cobre a legenda original e fica sobre a
  arte; os motores de inpainting (LaMa/ProPainter) ainda deixam borrão/perda
  local na faixa da legenda.
- **Placa branca fixa**: fundo não claro perde fidelidade de cor; máscara de traços
  é heurística (texto em degradê/baixo contraste pode exigir máscara manual).
- **DDS** de volta depende de `texconv` no PATH; sem ele a saída fica PNG/TGA.
- **`detect_engine` sem `projectSlug`** só registra projeto já existente (não cria
  `projects/<pasta-de-teste>` ao varrer `temp/`).
- **Glossário aprovado nasce vazio** (semente no rascunho): traduzir sem revisar
  `02_glossaries/glossary.json` perde consistência de termos.
- **Slot fixo**: `UITable`/rótulo de cena preservam tamanho — texto maior que o
  slot vira `overflow` e a string precisa encurtar.
- **Diálogo de 1 linha**: o teto de 102 colunas é
  `bloodyspell/05_review/qa_limits.json`; fala que estoura passa por até 4
  chamadas de condensação (`buildCondensePrompt`) e, se ainda passar, por corte
  determinístico (`shrinkToBudget`, preservando tags e glossário); o que ainda
  estourar fica como `E` no QA.
- **Parser de `MonoBehaviour`** cobre `UITable` + listas do Modo Foto; outros
  layouts exigem parser novo (`monobehaviour_table.py`/`photo_option_lists.py`).
- **Manifesto por `table/id/field`**: XML que repete o mesmo par em vários nós
  compartilha a chave (`occurrences`/`distinct` guardam a contagem).
- **QA semântico é heurístico** (`description`×`detail` por números/glossário) e
  regra de patch com regex errada só é pega por `W_STALE_PATCH`.
- **`qa_rules` suprime por `checkType` + pattern/when**: supressão ampla esconde
  achados do tipo inteiro.
- **Acento em fonte CJK**: bitmap e TTF são corrigidos por `patch_font`
  (`--rebuild-accents`); fonte fora do `resources.assets` entra por
  `fontExtraAssets` (custa o `.assets` inteiro no pacote) e `fontDonors`
  escolhe o doador por arquivo. `patch_font --scan` varre todos os `.assets`
  (resources, `sharedassets*`, `level*`) e reporta acento ≥1,5× a base, célula
  vazia e glifo ausente. `GameServer_Data/` (servidor dedicado) não é patchado:
  não renderiza UI.
- **Telemetria cresce append-only** (`events.jsonl` não é rotacionado).
- **HUD depende de tkinter/PIL opcional**: sem `tools/env` cai no `pythonw` do
  PATH; sem PIL a prévia de textura vira texto. A janela é acessória —
  `progress.json` é a fonte (`--dry-run`/`--selftest` para diagnóstico headless).
- **Pausa vale entre itens**: o item em andamento termina antes de o lote
  entrar em `paused`; `continue.json` é escrito pelo agente/usuário (sem ele o
  `.bat` só informa o que faltou).
- **Projetos ficam fora do git** (dados de jogo): `.gitignore` exclui `projects/`,
  `temp/`, `node_modules/`, `tools/env/` e binários de `tools/`.

## Convenção de manutenção (permanente)

Todo passo atualiza, no mesmo passo: `AGENTS.md`, `README.md`, `STATUS.md` e
`ROADMAP.md`, com (1) o que mudou, (2) o que foi verificado e o que **não** foi e
(3) limitações/pendências + próximo passo. Versão, nº de tools e nº de testes
batem nos quatro arquivos + `package.json`. Histórico detalhado vai para
`CHANGELOG.md` (o `STATUS.md` fica no estado atual).

## Próximos passos sugeridos

1. Parser genérico de tabelas `MonoBehaviour` (layout por heurística de offsets).
2. MAT como opção de inpaint (`--inpaint-model`) com fallback LaMa e licença.
3. `--ignore-region`/whitelist de ícones no gate de textura (botões com emblema).
4. Validar texturas grandes com GPU/ComfyUI reais depois da consolidação.
