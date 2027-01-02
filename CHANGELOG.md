# AutoLocalize-MCP — CHANGELOG

Histórico detalhado (versões e validações de arquitetura). O **estado atual**
consolidado fica em `STATUS.md`; as capacidades vigentes em
`core/CAPABILITIES.md` e `engines/<engine>/CAPABILITIES.md`.

## Histórico de versões

**Pós-v0.40.0 (Menu Sistema: Carregar Jogo, Configurações e Controles; 31 tools, 136 testes — 02/01/2027):**
- **Carregar Jogo (`form_setting.xml`, `form_archive_new.xml`):** o card do save usava as posições chinesas (x 880..1600) e os textos PT-BR se sobrepunham; agora os campos usam a área livre à direita da miniatura (x 470..1640) em 3 linhas: Personagem/nome/Dificuldade/Meridianos/Nível 0/`<Salvamento manual 1>` (Top 44 e 108) e Horário de salvamento/`2022.01.03`/Tempo de jogo/`999 horas e 99 minutos` (Top 176); miniatura restaurada em 350×193; `<手动存档1>` traduzido.
- **Configurações (`form_setting.xml`, `interface.idres`):** o padrão de `ui_widen.json` `^lab_[a-z0-9_]*sname...` moved `lab_resname` (rótulo "Resolução:") para x 540, sobre o valor; o padrão agora é `^lab_(ff|img|ph|resolution|win)sname(_on|_cpy)*$` e `lab_resname` volta a Left 82/Width 214. Descrições do painel (`mltb_notice` 630×250, font_normal_22) reescritas em PT-BR e com `<br>` em fim de palavra (`ui_image_notice_1..8`, `ui_sound_notice_1..2`, `ui_op_notice_1..19`), sem cortar palavras.
- **Controles:** `keyboard_transfer.xml` entrou no `XML_RULES` (`property@ShowName`) em `scripts/flexi-text.mjs`; nomes das teclas traduzidos (`Cima/Baixo/Esquerda/Direita`, `Esquivar / levantar`, `Pular`, `Trocar arma`, `Tomar remédio`, `Quebra-armadura`, `Execução / ataque ao chão`, `Toque: Absorção Estelar / Segure: Exército`, `Toque: 4 golpes / Segure: carga`, `Toque: salto leve / Segure: forte`, `Bloquear alvo`, `Habilidade 1/2`, `Ataque Feroz`) e `lab_keyname` Width 594 para caber antes do ícone da tecla. Títulos fixos `移动控制`/`功能控制` do `fx_game_logic.dll` (UTF-16LE) trocados in-place por `Andar`/`Funções` (mesmo tamanho de bytes, backup do DLL original em `06_build/_backup_jogo_original/`).
- **Build e instalação:** `res_2.package` 278.646.887 B, md5 `1586da445324222f639dde35d5a7ae7e`, 247 arquivos, 27.318 registros, verify 7.815/7.815, 0 CJK em `interface.idres`; `res_2` instalado em `wlz2/01_client/res/` (md5 igual ao build) e DLL do jogo atualizado; `npm test` 136/136; jogo não foi aberto.

**Pós-v0.40.0 (Poder interno, Menu Missão e glifo "í" nativo; 31 tools, 136 testes — 01/01/2027):**
- **Glifo "í" (`scripts/flexi-font-patch.py`, `res_1.package`):** o "í"/"ì" nativo do `SGktjw.ttf` já tem o desenho certo (i sem pingo + acento da fonte), só estava centralizado no em (avanço 256). Agora o glifo existente é deslocado para o centro do avanço base e recebe o avanço base (66); antes o doador YaHei esticado na caixa estreita do "i" virava um bloco largo. `res_1.package` 847.453.303 B, md5 `969ca2e1e90f8d4a42706dd2b1df1197`, 8 TTF, verify 5.872/5.872.
- **Poder interno (`form_martial_mana.xml`, `form_martial_mana_tips.xml`):** botão `Cultivo` (`btn_upgrade`) Left 347→430, `lbl_need_cultivation` Width 290/Font 18; nome da lista `lbl_list_mana_name` Left -207/Width 320/Font 18 (volta para a direita do ícone) e nível `mtb_mana_level` Left 87/Width 130/Font 18; barra inferior `groupbox_1` Width 900 com textos encurtados ("Arraste o ícone para equipar", "Segure para entrar nos meridianos") e ícones/textos em sequência (mouse 190, texto 222, F 530, texto 574, Font 22); "Praticar acupontos 0/1" com espaço. Tooltip: descrições com `<br>` em fim de palavra (principal, auxílio e histórico, 508 px), `mtb_desc_xuedao` Font 16/Height 60, `mtb_desc_hit` Height 128, `gb_main` Height 708.
- **Menu Missão (`form_task.xml`, `quest.idres`):** ícones de estado `lbl_state_1..3` Left 388/Top 18 (direita do botão, fora do texto); `mltb_desc` Height 520; 402 descrições `task_desc_*`/`desc_task_*` re-quebradas com `<br>` em fim de palavra a 690 px com `WDJH_SH24` (altura real 26 px).
- **Build (`scripts/flexi-build.mjs`):** um edit explícito agora é registrado mesmo quando o valor é igual ao original, para cancelar a troca automática da mesma prop (ex.: `Font` → `_fitNN`). `res_2.package` 278.646.947 B, md5 `c15e8a8a2fc32ddecbfeb1f2c4f409bc`, 246 arquivos, 27.296 registros, 2.850 alterações, verify 7.815/7.815, 0 CJK em `interface.idres`; `res_1` e `res_2` instalados no jogo (md5 iguais ao build), `npm test` 136/136; jogo não foi aberto.

**Pós-v0.40.0 (Menu Meridianos: tarja dos botões maior; build preserva textos de runtime; 31 tools, 136 testes — 01/01/2027):**
o usuário mostrou a lista de meridianos com os nomes PT-BR passando da tarja e pediu para avaliar aumentá-la.

- **Tarja dos meridianos (`res_2_1.package`):** o motor desenha `NormalImage/FocusImage/CheckedImage` do `RadioButton` no tamanho nativo da imagem (167x38; a tarja escura pintada cobre só 106 px), então alargar o controle no XML não aumentava a tarja. `gui/jinmai/btn_anniu_1/2/3.png` refeitos (canvas 250x38, tarja esticada à direita: branca 0..249, foco 17..242, normal 30..228), mantendo o início à esquerda e o mesmo traço. `06_build/packages/res_2_1.package` 779.044.988 B, md5 `49a403de394b08d7b3b954b9e0cd48f7`, 15 PNG (12 do menu + 3 dos meridianos), `verifyPackage` 6.398/6.398.
- **Controles (`05_review/ui_widen.json`):** `RadioButton_mai_1..7` com `Width=250` nas 3 formas (`form_jingmai.xml`, `form_stage_main/form_jingmai/form_jingmai.xml`, `form_stage_main/form_well/form_jingmai.xml`); `Left` mantido (o texto fica no mesmo ponto).
- **Build (`scripts/flexi-build.mjs`):** o alargamento deixa de fora só controles de imagem (com `BackImage/NormalImage/...`, entity `Button` ou nomes `item/icon/img/button/background/bg/...`); textos de runtime sem placeholder continuam a receber o fator (ex.: `mltbox_detail` 520→576). Um `edit` explícito agora substitui o edit automático da mesma prop (antes os dois usavam os offsets do texto original e podiam corromper o valor).
- **Build e instalação:** `res_2.package` 278.643.817 B, md5 `d93f5674c3b68236232737103387441a`, 246 arquivos, 27.296 registros, 2.815 alterações, `verifyPackage` 7.815/7.815, 0 CJK em `interface.idres`; XML conferido (Golpes: ícones 136/178, `Background` 1920, `mltbox_detail` 576×236, `lbl_name` 20/620/18; meridianos `RadioButton_mai_*` Width 250). `res_2_1` e `res_2` instalados em `wlz2/01_client/res/` (md5 iguais ao build). `npm test` 136/136. Jogo não foi aberto.

**Pós-v0.40.0 (Menu de Golpes: glifos ausentes nas fontes, ícones, nome e descrições; 31 tools, 136 testes — 01/01/2027):**
o usuário apontou, no Menu de Golpes, ícones aumentados, nomes de habilidade em coluna vertical fora da tarja, palavras cortadas nas descrições e textos com estouro.

- **Causa do texto vertical (fontes):** o patch de acentos (`scripts/flexi-font-patch.py`) só injetava caracteres com decomposição NFD; `–` (U+2013, 294 traduções), `º` (71), `ª` (15) e `ạ` (6) não existiam no `SGktjw.ttf` -> o motor desenhava glifos errados empilhados em coluna (nomes `… – …` do Golpes) e estouros. O script agora também copia `ª º – — aspas …` do doador `wrya.ttf` com escala uniforme (`upm` destino/doador) e avanço proporcional; `ạ` (vietnamita) virou `a` nas traduções. `06_build/packages/res_1.package` 847.453.119 B, md5 `aa2b65b5be7c0aebc04d47caed3f9082`, `verifyPackage` 5.872/5.872.
- **Ícones (`scripts/flexi-build.mjs`):** o alargamento automático pegava todo controle de entidade de texto mesmo sem `Text/HtmlText`: ícones do Golpes 136→184, `groupbox_skill_itemF` 178→240, `Background` 1920→2592. Agora só controles com `Text`/`HtmlText` entram no alargamento/medição; ajustes de controles de runtime continuam em `edits`. `res_2.package` 278.643.023 B, md5 `26f930dfef794313494147f2d0c70d0b`, 236 arquivos, 27.296 registros, 2.181 alterações, `verifyPackage` 7.815/7.815, 0 CJK em `interface.idres`.
- **Nome da habilidade (`form_skill_new.xml`):** `lbl_name` em `font_normal_18`, `Left=20`, `Width=620`; 9 nomes acima de ~600 px encurtados (`model:"manual"`). "Tipo de habilidade"/"Modo de liberação" em `font_normal_20` e a tradução `长按鼠标左键` encurtada para "Segure o Botão Esquerdo do Mouse".
- **Descrições:** 330 textos de `skill.idres` (`desc_*` e `*_Details` das 4 armas) receberam `<br>` em fim de palavra medido no `SGktjw` corrigido (576 px; 1ª linha de `desc_*` desconta o prefixo "Descrição da habilidade: "); `mltbox_detail` 18 px/236 px, `mltbox_Desc` 18 px/180 px (`ViewRect` acompanha), linhas de tipo/liberação/dano e desbloqueio reposicionadas.
- **Instalação:** `res_1` e `res_2` novos copiados para `wlz2/01_client/res/` (md5 iguais ao build). `npm test` 136/136. Jogo não foi aberto.

**Pós-v0.40.0 (correções de estouro de texto a partir do vídeo do 2º teste do Wushu Chronicles 2; 31 tools, 136 testes — 01/01/2027):**
o usuário gravou o 2º teste (290 s) e pediu para focar nos estouros de texto da UI e depois traduzir as texturas de menu em chinês.

- **Análise do vídeo (290 s, 1920x1080):** acentos e abas já corretos; restam: descrições de habilidade (`form_skill_new.xml`) cortadas na borda do painel (a caixa alargada passava do pai de 660 px), linha "Melhorar requer/Atualizar" sobreposta, texto de missão (`form_task.xml`) cortado na borda do painel, descrições longas do painel de Poder interno (`form_martial_mana_tips.xml`) cortadas do mesmo modo, valores e setas das opções (`form_setting.xml`, `lab_*sname` 520..936 contra setas em 564/760) sobrepostos, descrição à direita (`mltbox_notice`, 1301+774 > 1920) cortada na tela, dica da tela de carregamento (`form_loading_stage.xml`, `AutoSize`) saindo da tela, rótulos de atributos do personagem (`form_equip.xml`, 70–80 px para PT) sobrepostos.
- **Build (`scripts/flexi-build.mjs`):** novo ajuste por medição. `scripts/flexi-font-metrics.py` gera `engines/flexi/ui_font_metrics.json` (avanços de `sgktjw.ttf`/`fzcy_gbk.ttf`, acento = letra base). O build lê as definições de fonte de `res_font*.xml/.fonts` do pacote e: (1) mede o texto estático já traduzido e alarga só até o necessário, limitado ao primeiro ancestral com largura ≥ 200 px e ao irmão à direita na mesma linha (fim das sobreposições criadas pelo fator 1.35); (2) se não cabe, troca `Font` por variante menor da mesma família ou por entrada sintética `<fonte>_fitNN` (0.85/0.75/0.65, mesmo estilo) acrescentada ao `res_font_new.fonts`; (3) `AutoSize` fica fora. `factor` e `edits` (qualquer prop, inclusive `Font`) continuam para textos de runtime.
- **Projeto (`05_review/ui_widen.json`):** 14 edições das abas + 36 novas: fontes das descrições de habilidade (26→20, Desc 20→18, tipo/Dano/liberação 26→22, desbloqueio 24→18, nome 28→24), linha de melhoria (`Text_shengji` 22 px em 168/160, `Text_need` 20 px em 118/166, `mltbox_item_num` 18 px), missão (`gb_desc` 614→760, `mltb_desc` 748 + ViewRect, `mtb_rumor_content` 481), `mltbox_notice` (1270/630, 22 px), opções do sistema (setas 516/800, rótulos de valor 540/256), dica de carregamento (`WRYH20_O_BLACK`).
- **Build e instalação:** `06_build/packages/res_2.package` 278.642.986 B, md5 `bbd8d2c45e5c2393613d3c9a9f0d2c81`, 254 arquivos, 27.296 registros, 4.110 controle/edição, 100 reduções de fonte (31 por família + sintéticas), `verifyPackage` 7.815/7.815, 0 CJK em `interface.idres`; `res_1` md5 `56e1453e18609866a2cbbd9581e3e75b` e `res_2_1` md5 `ce8453ff9d601021a51171c9a925a387` recopiados; os 3 em `wlz2/01_client/res/` com md5 iguais ao build. Originais em `06_build/_backup_jogo_original/`. `npm test` 136/136. Jogo não foi aberto.
- **Dica da tela de carregamento (`form_loading.xml`, `systeminfo.idres`):** o texto fica no `MultiTextBox` `mltbox_text` (1024 px, fonte `SGktjw_JZ`, `<center>`), sem quebra de linha; o que passa da largura do contêiner é cortado no meio da frase. As 6 dicas PT-BR mais longas (`loading_002/003/004/007/009/021`) foram reescritas mais curtas (`model:"manual"`), medindo a largura pela tabela de avanços: a maior agora ocupa ~1070 px previstos contra o limite visível de ~1505 (ponto do corte), folga de ~30%.
- **Aviso de missão aceita (`form_tasktip.xml`):** o aviso "Você aceitou a missão …" saía da tarja e cortava no fim. A tarja `gb_main` e o `mltbox_1` tinham 516 px (fonte `font_normal_24`), e o texto PT-BR com nome da missão chega a ~1100 px previstos (pior caso `task_5356`; o do print, "Acordando de uma ressaca", ~520 px). `05_review/ui_widen.json`: `gb_main` Left 378 / Width 1200; `mltbox_1` Width 1200 e `ViewRect=0,0,1200,54` (a tarja fica centrada em ~978 e todo aviso cabe em uma linha).
- **Atributos do Personagem (`form_equip.xml`):** os 5 rótulos do rodapé (`lbl_name_ws*`, 120 px, fonte `font_normal_24`) cortavam no fim ("Energia Interna" ~156 px; "dano de poder externo" era "外功伤害" mal traduzido) e ficavam em branco sobre o fundo claro, aparentando cinza. `05_review/ui_widen.json`: `Width=140`, `Left` reajustado para manter o centro, `Font=font_normal_20` (o texto maior agora tem ~130 px) e `ForeColor=255,44,34,26` (marrom-escuro de alto contraste); tradução de `外功伤害` corrigida para "Dano externo".
- **Dica do item (`itemtips_common.ui`/`itemtips_weapon.ui`):** o build só tratava `res/skin/**.xml` como skin, então as dicas de item (`.ui`, também XML de skin) nunca eram alargadas; o nome do item tinha caixa de 286 px (`font_normal_26`) e cortava ("Treinamento em Lutas Curtas"); a linha de característica (`mltbox_detail`, 400 px, `font_normal_20`) quebrava no meio da palavra porque o MultiTextBox quebra por caractere ("máxi/ma"). `scripts/flexi-build.mjs`: `isSkin` inclui `res/skin/form_equip/itemtips_*.ui`. `05_review/ui_widen.json` (+34 edições): dica de 503→653 px, caixas de conteúdo 400→600 com `ViewRect` acompanhando, nome em caixa de 425 px com fonte 20, linhas de atributo da arma 190→240 (`ViewRect` 240). Traduções: 504 textos de item (`_Prop`/`_Des`) receberam `<br>` em fim de palavra medido (limite 520 em/20 px, tag `<font>` fechada e reaberta em cada quebra) e 41 nomes de equipamento/livro/receita acima de 404 px foram encurtados (`model:"manual"`).
- **Pendente:** texturas de menu com CJK queimado (aviso de abertura, painel "基础操作", título "奇经八脉", rótulos verticais do inventário, lista de teclas em chinês que vem de dados em runtime) e rótulos de atributos de `form_equip.xml` em caixas de 70–80 px, onde o irmão à direita impede o alargamento.

**Pós-v0.40.0 (correções de UI a partir do vídeo do 1º teste do Wushu Chronicles 2: acentos nas fontes, abas/descrições e menu principal; 31 tools, 136 testes — 01/01/2027):**
o usuário gravou o 1º teste no jogo e pediu a análise do vídeo e as correções de UI.

- **Análise do vídeo (167 s, 1920x1080):** quase todo defeito vinha das fontes de UI: em `SGktjw.ttf` (usada por todas as fontes do PC via `res_font_pc.xml` e por `font_normal_*`) os glifos acentuados existentes (`á é í ó ú ê`) tinham avanço de largura cheia (256/256 em vez de ~101) ou não existiam (`ç ã â ô õ` e maiúsculas acentuadas `Á À Â Ã É Ê Í Ó Ô Õ Ú Ç`) -> no jogo saía "Resolu o", "c mera", "M úsica", "Inten es", texto estourando e quebrando no meio da palavra, colunas de glifos perdidos e botões cortados. Também achados: abas do menu principal (`form_main_function.xml`) sobrepostas e rótulos em PT errados (`中` -> "Chinês" na qualidade de textura, `招式` -> "golpe", `内功` -> "poder interno", `任务` -> "missão", `操作` -> "Operação", `退出` -> "[Sair]", `壹 贰 叁` -> "Um Dois Três" nos níveis), `MultiTextBox` nunca alargado (descrições de habilidade/missão cortadas) e `ViewRect` sem acompanhar o novo `Width`.
- **Fontes (`scripts/flexi-font-patch.py`, `scripts/flexi-font-build.mjs`):** o patch injeta os glifos acentuados do doador `fonts/wrya.ttf` (Latin-1 U+00A1..U+00FF + travessões/aspas/reticências) em `SGktjw.ttf`, `SGdbs_GBK.ttf`, `sghtjw2.ttf` e `sgshjw.ttf` (`font/` e `fonts/`), redesenhando o glifo composto do doador na caixa do glifo base do destino e com avanço igual ao do base (`á` = 101 como `a`); `fzcy_gbk.ttf` e `sgszjw.ttf` ficam fora (o `hmtx` truncado em 2 bytes faz o `fontTools` falhar no save). `06_build/packages/res_1.package` 847.461.116 B, md5 `56e1453e18609866a2cbbd9581e3e75b`, 8 TTF trocados, `verifyPackage` 5.872/5.872.
- **Build (`scripts/flexi-build.mjs`):** `MultiTextBox` entra nos controles de texto alargados; `ViewRect="l,t,w,h"` acompanha o novo `Width`; novo bloco `edits` em `05_review/ui_widen.json` (`{file, name, prop, value}`) aplicado depois do fator. `05_review/ui_widen.json` criado com as 14 edições das abas de `form_main_function.xml` (Left 40..1240, Width 196). `res_2.package` 278.639.054 B, md5 `7268fbd29869fcd785bd223777540455`, 272 arquivos, 27.296 registros, 5.944 controles alargados, `verifyPackage` 7.815/7.815, 0 CJK em `interface.idres`.
- **Textos (`03_translated/flexi_translations.json`):** 21 itens manuais: `中` -> `Médio`, `低` -> `Baixo`, `退出` -> `Sair`, `招式` -> `Golpes`, `内功` -> `Poder interno`, `任务` -> `Missão`, `收藏` -> `Coleção`, `存档` -> `Salvar jogo`, `操作` -> `Controles`, `升级需要：` -> `Melhorar requer:`, `升级需要{@0:xiuwei}修为`, `技能简介:{@0:detail}` -> `Descrição da habilidade: …`, `长按技能图标升级` -> `Segure para melhorar`, `读取`/`加载` -> `Carregar`, numerais `壹..玖` -> `1..9`.
- **Texturas do menu principal (`res_2_1.package`):** os 4 botões (`gui/dl/crwl|fyzq|jhmz|gysl_1/2/3.png`, 269x52, caligrafia chinesa queimada) refeitos com PIL na fonte de pincel do jogo (`stxingka.ttf`): Novo Jogo, Continuar, Segredos, Sair. `06_build/packages/res_2_1.package` 779.042.212 B, md5 `ce8453ff9d601021a51171c9a925a387`, 12 PNG trocados.
- **Instalação:** originais em `06_build/_backup_jogo_original/` (`res_1` md5 `1c4764b7278041765e78bb8e1b961be6`, `res_2` md5 `c7cc11a0a2c2b8dd1cbcd15f1f4de490`, `res_2_1` md5 `4e9a05efbda1a9929842f5594edb8785`); os 3 pacotes novos copiados para `wlz2/01_client/res/` (md5 iguais aos do build). **Atenção:** o `flexi-build` lê `res/` do jogo como origem — restaure o backup antes de rebuildar. `npm test` 136/136. Jogo não foi aberto.
- **Pendências visuais (texturas com CJK queimado):** tela de aviso (`gui/xinshou/DEMO_1.png`? a confirmar), painel de ajuda "基础操作" e ícones de categoria de arma (`gui/wdjh_zhaoshi/gc|fc|zc.png`), título "奇经八脉" (`gui/neigongnew/neigong_001.png`), "暂无存档" e painéis de tutorial (`gui/xinshou/yindao_*.png`).

**Pós-v0.40.0 (revisão do lote PT-BR do Wushu Chronicles 2, correções e instalação no jogo para o 1º teste; 31 tools, 136 testes — 01/01/2027):**
o usuário pediu revisão do texto traduzido e aplicação no jogo para o primeiro teste.

- **Revisão:** amostra estratificada + varredura dos 17.856 itens achou 728 traduções com nome duplicado (`Seita Seita Lótus Branco`, `Cidade Cidade Wushuang`, `Forte do Forte do Dragão e do Tigre`) causadas por `normalize_aliases`, que substituía o alias dentro do próprio alvo; 45 itens ruins (36 com marca `⟧`, 4 com prefixo `1] `, 3 em loop, 3 vazamentos do prompt, 1 em inglês) e nomes curtos errados (`镖`→`Espada`, `镖头`→`Cabeçalho`, `百战奇谋`, `通神散`, `人迎`, `狷`, `传闻道具` variando entre `Rumor de Item`/`Rumores de itens`). Reparo determinístico de 728 itens, 60 re-traduzidos com o lote (57 ok, 3 vazios resolvidos à mão) e 22 escritos à mão. Auditoria final: 0 CJK fora de placeholder, 0 vazio, 0 marca/loop/prompt/inglês.
- **Script (`scripts/flexi-translate.py`):** `normalize_aliases` não substitui o alias quando o alvo já está no texto (e ignora alias maior que o alvo); `valid` rejeita `⟦`/`⟧` soltos, vazamento do prompt, prefixo `N] ` e loop de n-grama que o original não repete; `clean_line` remove `^\d+\] `; `_loop_grams` ignora tags.
- **Build e instalação:** `06_build/packages/res_2.package` 278.639.486 B md5 `a83b571ff48ebbf1bc1af04dffa17256`, 272 arquivos, 27.296 registros, 5.678 controles alargados em 179 XML, `verifyPackage` 7.815/7.815, 0 CJK em `interface.idres`. Original guardado em `06_build/_backup_jogo_original/res_2.package` (md5 `c7cc11a0a2c2b8dd1cbcd15f1f4de490`) e pacote copiado para `wlz2/01_client/res/res_2.package` (md5 igual, `probe` 7.815 entradas v16). `npm test` 136/136. Jogo não foi aberto nesta rodada.

**Pós-v0.40.0 (lote PT-BR do Wushu Chronicles 2 concluído + roteamento por complexidade no `translate_texts`; 31 tools, 136 testes — 01/01/2027):**
o usuário pediu para conferir o texto e o processo do lote e, se aprovado, aplicar o roteamento testado na tool de tradução.

- **Lote concluído (`scripts/flexi-translate.py`):** 17.856/17.856 fontes únicas em `03_translated/flexi_translations.json` (`hy-mt1.5` 8.561, `qwen3:8b` 7.435, `qwen3-vl-8b-gpu` 1.748 das primeiras rodadas, regra 88, segmentos 18, manual 6). Revisão automática: 0 CJK fora de placeholder, 0 vazio, 0 tag `<...>`/`{...}`/`\n` perdida; 40 "faltas" de token são os numerais `十<br/>一` → `11` (regra) e 76 números do original viraram texto por extenso. Revisão manual dos textos complexos longos (`<s>`) e dos objetivos com `<font>`.
- **Falhas residuais e fallback:** 24 itens (0,13%) falhavam com tag/placeholder derrubado pelo modelo, palavra CJK sobrando (`粽子`, `连胜`) ou truncamento. `flexi-translate.py` ganhou `restore` tolerante (`⟦N⟧`/`[N]`/`{N}`), regra determinística para numeral CJK e texto só de tags (`<手动存档1>`), CJK permitido dentro de placeholder (`{@0:唐门高手}`), `num_predict` proporcional ao tamanho no retry solo e `translate_segments` (traduz só o texto entre tags, sem mostrar tag ao modelo; `<br>` volta em fronteira de palavra e item numerado mantém `1.`). Pesquisa manual de 6 textos (nomes e objetivos com duas tags `<font>`). `qwen3:8b`/`hy-mt1.5` estouraram contexto em `祭司布莱特`.
- **Build:** `06_build/packages/res_2.package` 278.640.246 B, md5 `c8d6a7a74ecef9f739a32658dcbd1132`, 272 arquivos, 27.296 registros aplicados, 5.678 controles alargados, `verifyPackage` 7.815/7.815, 0 CJK residual em `interface.idres`; nada instalado no jogo.
- **Roteamento na tool (`src/translation-guide.js`, `src/translate.js`, `src/config.js`, `src/index.js`):** `COMPLEX_MODEL = "qwen3:8b"` (`CONFIG.translateComplexModel`, env `TRANSLATE_COMPLEX_MODEL`, opção `complexModel` de `translate_texts`) e `isComplexSource(source, entries)` (tag `<...>`, placeholder `{...}` ou termo CJK do glossário). No pipeline de 2 fases, a janela de polimento com item complexo usa o modelo complexo (o resto segue gemma3-12b no literário e qwen3-vl-8b-gpu na UI); os reparos da linha usam o mesmo modelo da janela e `pipeline.complexRouted` conta os itens roteados. Testes 63 e 99 ajustados/ampliados; `npm test` 136/136.

**Pós-v0.40.0 (adapter Flexi 3.0/PCK0 v16 + Wushu Chronicles 2: extração de .idres/XML, glossário wuxia PT-BR, tradução em lote e alargamento de caixas de texto; 31 tools, 136 testes — 31/12/2026):**
pedido do usuário: nova tradução PT-BR para Wushu Chronicles 2 (Steam, `wlz2`, engine Flexi 3.0), extrair `.idres` e XML com texto exibido, montar glossário, preparar a tradução e alargar as caixas de texto para caber o PT-BR.

- **Adapter Flexi (`engines/flexi/CAPABILITIES.md`, `promote_fix` `FLEXI_PCK0_V16`):** `scripts/flexi-package.mjs` (probe/list/extract/selftest; `parsePackage`/`readEntry`/`buildPackage`/`verifyPackage`) lê e reescreve `.package` PCK0 v16 (índice em texto claro, payload zstd quando `csize != dsize`, cru quando iguais; entradas não alteradas copiadas byte a byte). `scripts/flexi-text.mjs` decodifica UTF-8/GBK (heurística por declaração e bytes inválidos), extrai `.idres` (`chave=valor`, comentários `//`) e atributos XML da allowlist `XML_RULES` (telas em `res/skin`, menus `res/share/npc_menu`, atributos/talentos/buffs/itens/escolas, face/título/mapa em `res/ini`), ignora comentários/notas de editor (struct, ai, guide, colunas, #text) e aplica traduções por offset (reescrita XML com escape).
- **Extração (`scripts/flexi-extract.mjs`):** 44 pacotes/89.465 entradas varridos; 27.098 registros CJK em `01_extracted/**/*.jsonl` (15.428 `chineses` + 752 `chinesesyy` + 11.118 XML; 17.661 fontes únicas), 171 arquivos com texto, 0 erros; `01_extracted/coverage.json`; arquivos GBK alterados são convertidos para UTF-8 com declaração atualizada.
- **Glossário (`02_glossaries/glossary.json`):** 127 entradas curadas (43 personagens em pinyin, 22 facções/lugares, 62 termos de wuxia/gameplay), tom `wuxia` adicionado a `TONE_PROFILES` (JS e Python); `build_glossary` gerou `glossary-draft.json` (rascunho inferior ao curado, não aplicado).
- **Tradução em lote (`scripts/flexi-translate.py`):** A/B de modelos (`logs/ab_test.json`, 12 limpos + 16 complexos por modelo) escolheu `hy-mt1.5` para a fila limpa (12/12, 5,17 GB) e `qwen3:8b` para a fila complexa (tags/glossário, tags 5/5, 5,46 GB); `qwen3-vl-8b-gpu` fica só para QA visual; `translategemma:4b` derruba tags (0/5) e não entrou. Duas filas em lotes de 16 (sem trocar de modelo por item), proteção de tags/placeholders, glossário obrigatório com retry e dica, HUD/`progress.json` via `progress_tracker.py`, estado incremental `03_translated/flexi_translations.json` e `continuar_traducao.bat`/`continue.json` (retomada por `continue_batch.py wushu-chronicles-2`). Corrigido `parse_numbered` (não aceitava `[1] texto` sem pontuação, o formato do próprio prompt: todo lote caía em retry solo com ~12% de falhas; depois do conserto, ~293 itens/min e 0 erros nas primeiras centenas).
- **Largura/UI (`scripts/flexi-build.mjs`):** `widenSkinXml` multiplica `Width` dos controles de texto dos XML de `res/skin` (padrão 1.35, limite no primeiro ancestral que comporta o controle, `Left`/`Right` deslocados conforme âncora; `05_review/ui_widen.json` para ajuste fino); relatório `06_build/ui_widen_report.json`; build grava `06_build/packages/res_2.package` + `build_report.json` (verificado: 7.815 entradas relidas ok, 0 ruins) e não instala no jogo.
- **Verificação:** `npm test` 136/136; `flexi-package.mjs selftest` ok; extração sem `\ufffd` (0 mojibake); build `res_2.package` aplicou 1.306 registros/204 arquivos e alargou 5.678 controles em 179 XML de skin; `verifyPackage` 7.815/7.815. Tradução completa segue em segundo plano (HUD + retomada); nada instalado no jogo.

**Pós-v0.40.0 (release v1.4 do Bloody Spell: instalador NSIS, ZIP, LEIA-ME e POST com o selo `Novo` do equipamento afastado; 31 tools, 136 testes — 31/12/2026):**
o usuário pediu para recompilar o instalador na v1.4 com o ajuste do selo `Novo` nos equipamentos.

- **Release v1.4:** `build_nsis_installer` (modo offset, versão 1.4; `npm test` 136/136; dryRun ok, 0 erros abertos) gerou `bloodyspell_PTBR_setup.exe` 25.692.847 B (24,5 MB), MD5 `6b4aae1680fb64b144ec578822eddfe2`, 207 arquivos / 87.038 entradas, 207 `.pat` = 79.714.953 B, `PATCH_VERSION "1.4"` no `.nsi`; copiado para `06_build/release/`. `work/x/update_release_v14.py` gerou `LEIA-ME.txt` 6.216 B MD5 `eb3291e1fd30dd892e757bd78771937b` e `POST.md` 6.373 B MD5 `0748e9632cb64d1449fc2b245e4c3173` com a v1.4 e as novidades (selo `Novo` afastado do nome nos equipamentos; mantém v1.3/v1.2/v1.0; 614 textos na DLL); ZIP `bloodyspell_PTBR_v1.4.zip` 25.470.720 B (24,3 MB) MD5 `e129c413ea5abeb67a66c26c85436e10` (exe CRC `e0b23a78`, LEIA-ME CRC `93b09837`). `work/x/verify_zip_v14.py` ok (`testzip` None, exe/LEIA-ME do ZIP = release, sem placeholders nem números antigos, com 207/87.038/614/v1.4/novidades). `work/x/check_installer_pat_v14.py`: 6/6 `.pat` de amostra em pasta temp (level0, level191, sharedassets191.assets, resources.assets, GameServer DLL e `BloodySpell_Data/Managed/Assembly-CSharp.dll`) = MD5 de `06_build/patch` (`level191` `0a66396233ac9d71c168c964920707d9` com o selo em x=210; DLL principal `9fff5068e7740954e77b38697d77a785`). Jogo não aberto nesta rodada.

**Pós-v0.40.0 (selo `Novo` do equipamento do Bloody Spell afastado do nome do item; 31 tools, 136 testes — 31/12/2026):**
o usuário validou a v1.3 no jogo e reportou que o selo `Novo` dos equipamentos cobria o nome do item (`Cabeça de Tigre`, `Bonsai de Yilong`, `Chapéu Sem Rosto`, `Fantasia de Gata -...`).

- **Causa:** em `level191`, o nome do item é o `Label` do `Toggle (N)` (fs 26, centralizado, `Toggle` 241x54 em `x=80` do `Text (N)`, centro em x=310 do `slot root`); o selo `text new (N)` (`al=0`, texto a partir da borda esquerda da caixa) estava com centro em x=416 (caixa 76: 378..454), então os nomes PT-BR (mais longos que os ingleses) o alcançavam (pior caso `Fantasia de Gata -...`, Arial 26 = 232 un, fim em 426).
- **Correção:** `work/x/gen_tips_props_3012.py` agora gera 18 props novas em `05_review/prefab_props.json` para o `level191`: os 9 selos `text new` do equipamento vão de `pos.x 186 → 210` (centro 440, caixa 402..478, texto 402..457; `size.x 76` mantido) e os 9 `Toggle` do nome (filhos dos `Text` do `slot root`, 241x54) vão de `x 80 → 50` (caixa 155,5..400,5, centro 280); o rótulo do slot (alinhado à esquerda, termina em ~154) não é tocado. Pior caso com a fonte Arial 26 (`Fantasia de Gata -...` = 232 un): nome fim em 396, folga de 6 un até o selo (402); o painel `Panel equip info` começa em 502. `work/x/audit_equip_3112.py` confere os 9+9 no build e no jogo.
- **Verificação:** `npm test` 136/136; sem entradas novas em `logs/errors.jsonl`. Build ok: 87.038 entradas, 207 arquivos; `patch_offsets.jsonl` 16.198.278 B MD5 `009aefeede3913fa347f9101f92d640c`; `props_report` level191 347/347, level0 155/155, sharedassets191 6/6 `inplace`, `sizePreserved`, `missed` 0; `level191` `0a66396233ac9d71c168c964920707d9`, `resources.assets` `2ce3d62743532395c22cfea0663f28d7`, `sharedassets0` `0701c2514abb45b8c79c1c752d4fee6a`, `sharedassets191`/`sharedassets1`/`sharedassets2`/`Assembly-CSharp.dll` iguais; `validate_patch(syncManifest:false)`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`, `fontCoverage` ok, `fontMetricDrift` 0. Auditoria `audit_equip_3112.py`: build = jogo (9 Toggles em x=50, 9 selos em x=210 com `size.x 76`). Jogo restaurado do backup (207 arquivos), aplicado (`applied 87038`, `failed 0`, `skipped 0`, `problems []`, `files_replaced 4`, `files_touched 207`) e `--dry-run`: 87038 `unchanged`, 0 problemas. O jogo não foi aberto nesta rodada. Release v1.3 fica anterior a este ajuste (recompilar só a pedido).

**Pós-v0.40.0 (release v1.3 do Bloody Spell: instalador NSIS, ZIP, LEIA-ME e POST com o HUD do tutorial em PT; 31 tools, 136 testes — 31/12/2026):**
o usuário pediu para recompilar o instalador na v1.3 com a correção do tutorial (4ª rodada), que o release v1.2 não tinha.

- **Release v1.3:** `build_nsis_installer` (modo offset, versão 1.3; dryRun ok, 0 erros abertos) gerou `bloodyspell_PTBR_setup.exe` 25.691.331 B (24,5 MB), MD5 `79c86700eee5a39e16332582f8b5f837`, 207 arquivos / 87.029 entradas, 207 `.pat` = 79.714.787 B, `PATCH_VERSION "1.3"` no `.nsi`; copiado para `06_build/release/`. `LEIA-ME.txt` 6.028 B MD5 `dcd1db3b979fe61be863007fc593a3ab` e `POST.md` 6.220 B MD5 `b35014d2b817a83bddd3a27a157dddd7` com a v1.3 e as novidades (HUD do tutorial: `ataque: X X X`, `Esquiva: LT`/`Esquiva: Shift`, `Pulo: espaço`, `Dardo: B B B`; dica `(Ao equipar, dê 2 cliques no atalho e 2 na habilidade)`; 614 textos na DLL; mantém v1.2/v1.0); ZIP `bloodyspell_PTBR_v1.3.zip` 25.469.283 B (24,3 MB) MD5 `d00ffc187574cf29ff099919cee35a80` (exe CRC `11b50f53`, LEIA-ME CRC `f3233f3f`). `verify_zip_v13.py` ok (`testzip` None, exe/LEIA-ME do ZIP = release, sem placeholders nem números antigos, com 207/87.029/614/v1.3/novidades). `.pat` de amostra em pasta temp (level0, level191, sharedassets191.assets, resources.assets, GameServer DLL e `BloodySpell_Data/Managed/Assembly-CSharp.dll`) = 6/6 MD5 = `06_build/patch` (DLL principal `9fff5068e7740954e77b38697d77a785`; status `vpatch` só registrado no último item pelo quirk conhecido do mini instalador, critério do script ajustado para conferir pelo MD5). `npm test` 136/136; sem erros novos em `logs/errors.jsonl`. Jogo não aberto nesta rodada.

**Pós-v0.40.0 (tutorial do Bloody Spell: `attack: X X X` do HUD traduzido; `Esquiva: LT/Shift`, `Pulo: espaço` e `Dardo: B B B` por extenso; guarda no verificador do heap `#US`; 31 tools, 136 testes — 30/12/2026, 4ª rodada):**
o usuário viu no tutorial com controle `attack: X X X` em inglês e `Esq.: LT` abreviado, e pediu para traduzir outros textos em inglês do tutorial e usar as palavras completas (alargando a caixa se preciso).

- **Causa:** os avisos do tutorial são literais UTF-16 do heap `#US` do `Assembly-CSharp.dll`; `attack: X X X` não estava em `05_review/dll_strings_pt.json` e `Dodge: `→`Esq.: `, `Dodge: LT`→`Esq.: LT`, `Jump: space`→`Pulo: esp.` e `dart: B B B`→`Dardo: BBB` estavam abreviados. As caixas não são o limite (o HUD já comporta o texto): o limite é o heap `#US` (311.240 B), que aceita traduções maiores por remonte realocando os tokens `ldstr`.
- **Correção:** mapa da DLL com `attack: X X X`→`ataque: X X X`, `Dodge: `→`Esquiva: `, `Dodge: LT`→`Esquiva: LT`, `Dodge: Shift`→`Esquiva: Shift`, `Jump: space`→`Pulo: espaço`, `dart: B B B`→`Dardo: B B B` e a dica `(When equipped, you need to double-click the shortcut box first, and then double-click the skill)`→`(Ao equipar, dê 2 cliques no atalho e 2 na habilidade)` (614 entradas; heap 309.475/311.240 B; `verify ok`). `scripts/unity-dll-strings.py`: o verificador de tokens `ldstr` antigos dava falso positivo quando um byte `0x70` dentro do operando de um token novo formava um token aparente fora do heap; agora só acusa offsets `< heap_size`.
- **Verificação:** `npm test` 136/136; build ok (87.029 entradas, 207 arquivos; `dll_report` 614/614, `verify ok`; cenas `level4`/`level48` 64/64, 0 overflow, 0 missed; `patch_offsets.jsonl` 16.196.820 B MD5 `da0f6b976bf3bd203f66496a3f15093b`; `resources.assets` `2d9bdeff2897195dd12b6de5926753cd`, `sharedassets0` `6e2c95c2b60b0cbcbdc44c380417c963`, `Assembly-CSharp.dll` `9fff5068e7740954e77b38697d77a785`, `level4` `a2e330373803f03958d4e082306d443a`, `level48` `ee6fdcc92e0346931f5dac0dc720bfbb`, `level0`/`level191`/`sharedassets191`/`sharedassets1/2`/`sharedassets24` iguais); `--resync-manifest` 0 entradas, mismatched 0; `validate_patch`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`, `fontMetricDrift` 0; jogo restaurado (207 arquivos), aplicado (`applied 87029`, `failed 0`, `problems []`, `files_replaced 4`, `files_touched 207`) e `--dry-run`: 87029 `unchanged`; DLL do jogo = build e sem `attack: X X X`/`Dodge: `/`Esq.:` (tem `ataque: X X X`, `Esquiva: LT`, `Esquiva: Shift`, `Pulo: espaço`). Release v1.2 fica anterior a esta correção (recompilar só a pedido). Jogo não aberto nesta rodada.

**Pós-v0.40.0 (selo `Novo` das conquistas afastado do contador; release v1.2 do Bloody Spell: instalador NSIS, ZIP, LEIA-ME e POST; 31 tools, 136 testes — 30/12/2026, 3ª rodada):**
o usuário validou o selo `Novo` inteiro e pediu para afastá-lo dos números de progresso nas conquistas, depois recompilar o instalador na v1.2 com as melhorias gravadas no LEIA-ME.

- **Conquistas:** em `sharedassets191.assets` e `level191` (`achieveCell`), `Text (4)` (selo `Novo`, Arial 30 = 71 un de tinta) ficou com caixa 88 e `pos.x 1273 → 1304` (+31); o contador `Text (3)` (caixa 148, centro 1181) termina em 1255, então a tinta do `Novo` ocupa 1268,5..1339,5 (folga ~13 un) e não cobre mais `250/250`/`6000/6000`. `work/x/gen_tips_props_3012.py` atualizado (`NOVO_CONQUISTA_X = 1304,0`); `prefab_props.json` regerado (level191 329 props, sharedassets191 6 props).
- **Build/validação:** build ok (87.036 entradas, 207 arquivos; `patch_offsets.jsonl` 16.197.572 B MD5 `14550486b4e7403c2f5525f928cfae48`; `props_report` 155/155, 329/329, 2/2, 6/6 `inplace` 0 `missed`; `resources.assets` `1760584b6d2598cd88ed21ba189f1f70`, `level0` `06d0e720837d364cae591e77bbea6f94`, `level191` `81f816e4ca40cdb0722e6da94f965bc6`, `sharedassets0` `0d41c6a6f78f6409502fbec8648f0189`, `sharedassets191.assets` `f2d76bb8df6d37a1effd637310a766ff`, `sharedassets1/2`/`sharedassets24`/DLLs iguais); `--resync-manifest` 0 entradas, mismatched 0; `validate_patch`: `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true` (cjk 0/missing 0/mismatched 0/unverified 0), `fontMetricDrift` 0; auditoria: `Text (4)` 88 em `pos.x 1304` no build e no jogo; jogo restaurado (207 arquivos), aplicado (`applied 87036`, `failed 0`, `problems []`, `files_replaced 4`, `files_touched 207`), `--dry-run` 87036 `unchanged`; `npm test` 136/136; sem erros novos em `logs/errors.jsonl`.
- **Release v1.2:** `build_nsis_installer` (modo offset, versão 1.2; dryRun ok, 0 erros abertos) gerou `bloodyspell_PTBR_setup.exe` 25.692.793 B (24,5 MB), MD5 `a5b9db4e1df62928d99f4528e6828858`, 207 arquivos / 87.036 entradas, 207 `.pat` = 79.714.616 B, `PATCH_VERSION "1.2"` no `.nsi`; copiado para `06_build/release/`. `LEIA-ME.txt` 5.886 B MD5 `e9a91e76809536dcd6b9402ff94f21ba` e `POST.md` 6.045 B MD5 `12d4278370ecc5f92a5ea9f2127eae0d` com a v1.2 e as novidades (rodapés `Direcional`/`Ordenar`, setas `← → ↓`, selo `Novo` sem corte nem sobreposição); ZIP `bloodyspell_PTBR_v1.2.zip` 25.470.578 B (24,3 MB) MD5 `779874f936b856d53d427ce4eda76a37` (exe CRC `80013182`, LEIA-ME CRC `bca28a71`). `verify_zip_v12.py` ok (`testzip` None, exe/LEIA-ME do ZIP = release, sem placeholders nem números antigos, com 207/87.036/v1.2/novidades). `.pat` de amostra em pasta temp (level0, level191, sharedassets191.assets, resources.assets, GameServer DLL) = 5/5 MD5 = `06_build/patch` (status `vpatch` só registrado no último item pelo quirk conhecido do mini instalador). Jogo não aberto nesta rodada.

**Pós-v0.40.0 (rodapé `Panel btn tips` do Bloody Spell: `Direcional`/`Ordenar`, caixas 160 e ícones a cada 228; selos `Novo` alargados; setas `←` `→` `↓` nas habilidades; 31 tools, 136 testes — 30/12/2026):**
o usuário validou o afastamento dos rodapés e pediu textos melhores, o selo
`Nov` inteiro e setas no lugar de `Esq.`/`Dir.`/`Baixo` nas habilidades.

- **Rodapés:** `ui_table_pt.json`: `tips/directions` `Direção` → `Direcional` e
  `equip/sort` `Ordem` → `Ordenar`. `work/x/gen_tips_props_3012.py` regerou
  `prefab_props.json`: painel `800→930` (`pos.x += 65`, borda esquerda fixa),
  ícones em `x=37+228*rank` (37/265/493/721), Text `120→160` com centro por
  chave do botão (OK 61,7; Voltar 79,2; Direcional 106,7; Ordenar 95,0;
  Atualizar 98,4; padrão 106,7).
- **Selos `Novo` (`level191`):** caixas `56→76` (equipamento e unit intro),
  `60→84` (tag da habilidade, borda direita fixa, `pos.x 29,18→17,18`) e
  `63→88` (conquistas, centro fixo).
- **Habilidades com controle:** `rune/left` `Esq.` → `←`, `rune/right` `Dir.`
  → `→`, `rune/down` `Baixo` → `↓` (glifos presentes nas fontes do jogo).
- **Largura:** `ui_width_allow.json`: `tips/directions` com 10 colunas e
  `equip/sort` com 7 colunas.
- **Verificação:** `npm test` 136/136; build ok (87.033 entradas, 206 arquivos;
  `patch_offsets.jsonl` 16.196.983 B MD5 `4d839767d9bfe7c055f2473fc2c682e6`;
  `props_report_level0/191`: 155/155 e 327/327 aplicados, modo `inplace`,
  `sizePreserved`, 0 `missed`; `ui_width_report`: ok, 0/328;
  `resources.assets` `ae46f21ba7c38a53f995b4f44764d545`, `level0`
  `06d0e720837d364cae591e77bbea6f94`, `level191`
  `973694354647a40c0ae70f559c9d5410`; `sharedassets1/2` e DLL iguais aos
  anteriores; auditoria dos 36 painéis (painel 930, ícones 68 em
  37/265/493/721, 145 rótulos com caixa 160 e centro por chave) e dos selos
  `Novo` (76/84/88) sem problemas; `build_manifest.json` ressincronizado do
  binário (`--resync-manifest`: 5 entradas, mismatched 0; MD5
  `e48d148d7bf1cf9cfc01042c1874b497`); `validate_patch(syncManifest:false)`:
  `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`
  (cjk 0, missing 0, mismatched 0, unverified 0; 15474/14266),
  `uiTableWidth` ok (0/328), `fontMetricDrift` 0; jogo restaurado do backup
  (206 arquivos; 0 MD5 divergentes), pacote aplicado (`applied 87033`,
  `failed 0`, `problems []`, `files_replaced 4`, `files_touched 206`) e
  `--dry-run`: `applied 0`, `unchanged 87033`, `failed 0`, `problems []`;
  `resources.assets`, `level0` e `level191` do jogo = build. O jogo não foi
  aberto nesta rodada.

**Pós-v0.40.0 — correção (selos `Novo` do Bloody Spell nos prefabs de `sharedassets191.assets`; 31 tools, 136 testes — 30/12/2026, 2ª rodada):**
o usuário testou e os selos `Nov` continuavam cortados nas habilidades e nas
conquistas. Causa: `UI_Rune` e `UI_Standard`/`UI_Achievement` instanciam
`prefabCell` de `sharedassets191.assets` (`Btn rune cell`, `achieveCell`,
`Btn unitIntro cell`), não as células da cena `level191`; o `Text` é
`UnityEngine.UI.Text` com `HorizontalOverflow=Wrap` e `VerticalOverflow=Truncate`,
então caixa menor que o texto quebra a linha e trunca em `Nov` (Arial 28 =
66 un > 60; Arial 30 = 71 un > 63/61,6; antes o vício só apareceu na cena).

- **Prefabs:** `sharedassets191.assets` copiado do jogo (pristino) para
  `_backup_jogo_original/BloodySpell_Data` e `patch/BloodySpell_Data`;
  `work/x/gen_tips_props_3012.py` agora também gera props para
  `sharedassets191.assets` em `05_review/prefab_props.json`: `Text setting tag (1)`
  (habilidades) 60→84 (`pos.x 29,18→17,18`, borda direita fixa), `Text (4)`
  (conquistas) 63→88 (centro fixo), `Text (1)` (unit intro) 61,6→84
  (`pos.x −74,1→−85,3`, borda direita fixa); retratos 114,1 mantidos.
- **Verificação:** build ok (87.036 entradas, 207 arquivos; `sharedassets191.assets`
  no pacote; `patch_offsets.jsonl` 16.197.524 B MD5
  `c5864be02ccbb357d36fc05fe5019b63`); `props_report`: level0 155/155, level191
  328/328, resources.assets 2/2 e sharedassets191.assets 5/5 (todos `inplace`,
  `sizePreserved`, 0 `missed`); MD5 build = jogo: `sharedassets191.assets`
  `4544a60139fa5e454ad46dc8c8048754`, `resources.assets`
  `ab856f9fdb2a52421374df33a06eaa2c`, `level0`
  `06d0e720837d364cae591e77bbea6f94`, `level191`
  `6dec16dbe086da89feee09a306a3bc36`, `sharedassets0.assets`
  `0c5a861598b3f360bc426ec5736b67a3`, `sharedassets1/2`
  `7aecd66dd0dd0dc6c5483e63f842cc30`/`bd5f3cfaafb16a8bcc5ae4c5014acb48`, DLL
  `53c22e435118ea90d2b755e395004bd8`; `build_manifest.json` ressincronizado
  (`--resync-manifest`: 0 entradas, mismatched 0; MD5
  `e48d148d7bf1cf9cfc01042c1874b497`); `validate_patch(syncManifest:false)`:
  `ok:true`, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true`
  (cjk 0, missing 0, mismatched 0, unverified 0; 15474/14266), `uiTableWidth`
  ok, `fontMetricDrift` 0; auditoria `work/x/audit_shared191.py`: selos
  84/88/84 no build e no jogo (Arial: `Novo` 66<84, 71<88, 71<84); jogo
  restaurado do backup (207 arquivos), pacote aplicado (`applied 87036`,
  `failed 0`, `problems []`, `files_replaced 4`, `files_touched 207`) e
  `--dry-run`: `applied 0`, `unchanged 87036`, `failed 0`, `problems []`;
  `npm test` 136/136. Jogo não aberto nesta rodada.

**Pós-v0.40.0 (rodapé `Panel btn tips` do Bloody Spell: caixas de texto 120 e botões afastados em todos os menus de `level191`/`level0`, `Dir.` → `Direção`; `prefab_props` in-place para cenas; 31 tools, 136 testes — 29/12/2026):**
o usuário validou o teste do rodapé no menu de equipamento e pediu o mesmo
layout nos outros menus, com a palavra inteira em `Dir.`.

- **Mudança:** `src/tools.js` aplica `05_review/prefab_props.json` também às
  cenas `level*` (depois dos rótulos e falas de cena);
  `scripts/unity-prefab-props.py` grava **in-place** (só os bytes dos campos;
  tamanho/offsets preservados; cai em `sf.save()` se o offset não bater).
  `05_review/prefab_props.json`: `level191` (24 painéis, 290 props) e `level0`
  (12 painéis, 143 props) — Text de cada ícone `67,5→120` com borda esquerda
  fixa, ícones `x=37+200*rank` (37/237/437/637) e painel `555→800`.
  `ui_table_pt.json`: `tips/directions` `Dir.` → `Direção`;
  `ui_width_allow.json`: `tips/directions` com orçamento de 8 colunas (caixa
  alargada).
- **Verificação:** `npm test` 136/136; build ok (87.021 entradas, 206 arquivos;
  `patch_offsets.jsonl` 16.194.615 B MD5 `03bd85ed3f332ada9846fbeb6f6c111b`;
  zip `bloodyspell_PTBR_offsets.zip` 615.350.040 B MD5
  `5c5899d7a9d30bc64c5874ebdd81984d`; `resources.assets` do build
  `b2590537813ff222de3ef3b29d105d62`; `sharedassets0.assets`
  `5520de222b1906959dc3e5770d339ee6`; `sharedassets1/2` e DLL iguais aos
  anteriores; `level0` `b365169ab06bafaf6a7d52c4112248d7`, `level191`
  `430ced2405b3264627bcfed01ba89bbd`); `props_report_level0/191`:
  143/143 e 290/290 aplicados, modo `inplace`, `sizePreserved`, 0 `missed`;
  auditoria dos 36 painéis: painel 800, Text 120 e espaçamento 200;
  `build_manifest.json` ressincronizado do binário (`--resync-manifest`: 1
  entrada, mismatched 0); `validate_patch(syncManifest:false)`: `ok:true`,
  0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok:true` (cjk 0,
  missing 0, mismatched 0, unverified 0), `uiTableWidth` ok (0/328),
  `fontMetricDrift` 0; jogo restaurado do backup (206 arquivos; 0 MD5
  divergentes), pacote aplicado (`applied 87021`, `failed 0`, `problems []`,
  `files_replaced 4`, `files_touched 206`) e `--dry-run`: `applied 0`,
  `unchanged 87021`, `failed 0`, `problems []`; `level0`, `level191` e
  `resources.assets` do jogo = build. O jogo não foi aberto nesta rodada.

**Pós-v0.40.0 (instalador NSIS, ZIP, LEIA-ME e POST do Bloody Spell recompilados com as revisões de 27–28/12; 31 tools, 136 testes — 28/12/2026):**
com o `validate_patch` ok, o usuário autorizou o release. Pré-voo ok no
`build_nsis_installer` (modo offset, v1.0; 0 erros abertos); instalador
recompilado: 206 `.pat` = 79.707.603 B, `bloodyspell_PTBR_setup.exe`
25.686.506 B (24,5 MB), MD5 `3a3c7f85ccd6b40eaeb90e3c29b25e14`, NSIS v3.10,
`game.ico`, 206 arquivos/86.733 entradas; copiado para `06_build/release/`.

- **`update_release_2812.py`:** confere o exe contra `installer.json` e gera
  `LEIA-ME.txt` (5.407 B, MD5 `60fbaa95793a2c376dd4cd7b9e89eafc`), `POST.md`
  (5.597 B, MD5 `1a3d3c0a252f4cd056a0099dca5fbd0a`) e o ZIP
  `bloodyspell_PTBR_v1.0.zip` (25.464.077 B / 24,3 MB, MD5
  `ffee876f4f20e77ea10d726fa3163627`; itens exe 25.686.506 B CRC `a189a729` +
  `LEIA-ME.txt` 5.407 B CRC `e9352339`). Texto: 28/12/2026, 206 arquivos,
  86.733 entradas, 3.530 falas de cena em 99 cenários, 2.125 rótulos em 143
  cenas, 612 textos na DLL, 133 rótulos de assets, novidades = revisão manual
  das falas de cena (569 fontes) e dos diálogos (570 fontes) + ajustes de
  tabelas.
- **Verificação:** `verify_zip_2812.py`: `testzip` None; extraído em temp, exe e
  LEIA-ME do ZIP = release; sem placeholders nem números antigos
  (151/85.554/882/42/610/86.727). `check_installer_pat_2812.py` (pasta temp,
  sem tocar no jogo): `.pat` 1/148/6/114/201/202/203/204/205/206 aplicados ao
  pristino dão os 10 MD5 de `06_build/patch` (o `result.txt` do mini instalador
  registra só o último item, quirk conhecido). O jogo não foi aberto.

**Pós-v0.40.0 (8 erros restantes do `validate_patch` do Bloody Spell zerados: comentários CJK em `equipment_en`/`weaponSkill_en`, falsos positivos 'No'/'Continue' e alvo 'runa' em `item_en`/`MsgTips_en`/`runeSkill_en`; 31 tools, 136 testes — 28/12/2026):**
o `validate_patch` acusava 8 erros: `cjk-residual` em `equipment_en` (comentário XML em
chinês) e `weaponSkill_en` (skill comentada em chinês); `glossary-divergence`
'No'→'Não' em `equipment_en` (6x, «No norte há uma beldade…», português correto) e
em `weaponSkill_en` (5x, «No Ar …», idem); 'Continue'→'Continuar' em `weaponSkill_en`
(«Continue chutando…», idem); e 'rune'→'runa' em `item_en` (comentário «rune skill
book»), `MsgTips_en` (11 chaves `rune_*` de script) e `runeSkill_en` (32 tags
`<rune>` do parser), sem o alvo `runa` no arquivo.

- **Correções (`work/x/apply_fix_tabelas_2812.py --apply`):** comentários XML
  em chinês traduzidos (3); «No norte» → «Ao norte» (60161/60162/60163,
  description+detail); «No Ar …» → «Aéreo …» (skills 10008 keys/keys2, 30007,
  40008, 50009); «Continue chutando…» → «Siga chutando…» (40006);
  `MsgTips_en` `rune_sureLearn` → «Confirmar aprendizado da runa?»;
  `runeSkill_en` id 0 `title` «Nenhum» → «Sem runa» (tags `<rune>` e chaves
  `rune_*` intactas). 14 regras novas em `05_review/patches.jsonl`
  (`PROJ_P529`–`PROJ_P542`); backups `work/x/*.pre_fix_2812.xml.bak`.
- **Verificação:** `npm test` 136/136; build ok (86.733 entradas, 206 arquivos;
  `patch_offsets.jsonl` 16.149.174 B MD5 `b21a7393f86a3d9586a18aee7dbf2ced`;
  `resources.assets` do build `6b51b6a99bd11cb915839029dc7fb123`, `sharedassets0.assets`
  `ca6cfdb098ae0bf43f6d137921fba291`, `sharedassets1`/`sharedassets2` e DLL iguais
  aos anteriores); `build_manifest.json` ressincronizado do binário
  (`--resync-manifest`: 14 entradas, mismatched 0); `validate_patch(syncManifest:false)`:
  **`ok: true`**, 0 erros, 1 aviso (`manifest-pending` 1049), `artifact.ok: true`
  (cjk 0, missing 0, mismatched 0, unverified 0), fontMetricDrift 0, uiTableWidth ok;
  jogo restaurado do backup (206 arquivos; 0 MD5 divergentes), pacote aplicado
  (`applied 86733`, `failed 0`, `problems []`) e `--verify-only` limpo (`applied 0`,
  `unchanged 86733`). O jogo não foi aberto.

**Pós-v0.40.0 (escopo 2 concluído no Bloody Spell: 570 fontes de `Dialog_en.xml` revisadas e aplicadas, 118 achados/137 registros; dívidas de `validate_patch` em `Dialog_en` fechadas; 31 tools, 136 testes — 28/12/2026):**
o usuário validou os Lotes 1–2, pediu a revisão dos Lotes 3–4 e a aplicação de todas as
correções aprovadas, fechando as dívidas `cjk-residual` (#343) e
`glossary-divergence` (`Start`→`Iniciar`, #216).

- **Revisão (Lotes 1–4, 570/570 fontes):** 118 problemas = 34 (L1) + 34 (L2) +
  28 (L3) + 22 (L4). Padrões alinhados às falas de cena: Seita Wanfa, Seita Lingxu,
  Contrato de Almas, Fornalha Wanfa, Sombra, sangue espiritual, deus Caos/Deus
  Maligno, Homem maduro, Bloody Spell (falas do produtor), retindências `...`.
  Achados gravados em `work/x/revisao_dialog_table_l1..l4.py`; relatório em
  `05_review/revisao_dialog_table_relatorio.md` e progresso em
  `05_review/revisao_dialogos_progresso.md`.
- **Aplicação (`work/x/apply_revisao_dialog_table.py --apply`):** 137 registros
  (77 `dialog id`) alterados em `03_translated/tables/Dialog_en.xml`; 135 regras
  ancoradas e idempotentes em `05_review/patches.jsonl` (`PROJ_P394`–`PROJ_P528`);
  `translation_memory.json` (52 por hash + 2 com `table=Dialog_en`) e
  `translate_resume.json` (10) sincronizados; comentários XML chineses traduzidos
  (34); backups em `work/x/*.pre_revisao_lotes.*`. Depois: 618 registros, 570
  fontes, 5 multi-variante (eram 24), 0 overflow, 0 CJK (era 1, #343 «Yejin:
  ！！！» → «Yejin: !??»), máximo 102 colunas; `Start` → `Iniciar` em #216.
- **Verificação:** `npm test` 136/136; build oficial ok (86.733 entradas, 206
  arquivos; `patch_offsets.jsonl` 16.149.174 B MD5
  `d4a4db7103fcdf26267ea170b358dfaf`; `resources.assets` do build
  `fc8774c0c0c1f6522017672faf9b1593`, `sharedassets0.assets`
  `373257055e4791a17b8f1163a098e7f3`, `sharedassets1`/`sharedassets2` e DLL iguais
  aos anteriores); `build_manifest.json` ressincronizado do binário
  (`--resync-manifest`: 37 entradas, mismatched 0); `validate_patch(syncManifest:false)`:
  `artifact.ok:true` (cjk 0, missing 0, mismatched 0, unverified 0; 0 fontMetricDrift;
  uiTableWidth ok) e sem achados em `Dialog_en`; restam 8 erros fora de `Dialog_en`
  (`equipment_en` cjk + 'No' 6x; `item_en` 'rune'; `MsgTips_en` 'rune' 11x;
  `runeSkill_en` 'rune' 64x; `weaponSkill_en` cjk + 'Continue' + 'No' 5x) e o aviso
  `manifest-pending` 1049; jogo restaurado do backup (206 arquivos; 0 MD5
  divergentes), pacote aplicado (`applied 86733`, `failed 0`, `problems []`) e
  `--verify-only` limpo (`applied 0`, `unchanged 86733`); textos novos conferidos em
  `BloodySpell_Data/resources.assets` do jogo. O jogo não foi aberto.

**Pós-v0.40.0 (revisão manual completa das falas de cena do Bloody Spell (4 lotes, 293 achados) aplicada; escopo 2 `Dialog_en.xml` Lote 1 revisado; 31 tools, 136 testes — 27/12/2026):**
o usuário pediu revisão manual linha a linha das 569 fontes únicas de falas de cena
(3.530 registros, 99 cenas) em 4 lotes de 150 e, depois de validar, aplicar as
correções aprovadas (D1–D8) e seguir para o escopo 2 (`Dialog_en.xml`).

- **Lotes 1–4 (569/569 fontes):** 293 achados = 69 na tradução nova + 39
  variantes antigas divergentes (198 registros, Lote 1) + 185 nas fontes antigas
  (Lotes 3–4). Decisões D1–D8: 苏夜锦 → `Yejin`; 灵虚队长 → `Capitão Lingxu`;
  `Pessoa Estranha` mantido; 邪魂钩 → `Gancho de Alma`; #049 mantido; antigos
  alinhados à nova final; #296 `Discípulo da Seita Wanfa: Irmão Su! Você veio!`;
  中年男子 → `Homem maduro`.
- **Aplicação (`work/x/apply_revisao_dialogos.py`):** 1.940 registros alterados em
  `03_translated/scene_dialogs.jsonl` (1.256 novos: 468 sugestões + 788 `Su Ye
  Jin`→`Yejin` + `Comandante Lingxu`→`Capitão Lingxu`; 198 antigos alinhados; 317
  antigos do Lote 3; 169 do Lote 4); tags divergentes 34→0, 0 overflow, 0 CJK,
  0 resíduos. Glossário: 中年男子 → `Homem maduro` (alias `Homem de meia-idade`).
- **Verificação:** `npm test` 136/136; build oficial ok (86.733 entradas, 206
  arquivos; 99/99 cenas `ok:true`; `patch_offsets.jsonl` 16.149.174 B MD5
  `911a059c1bec22249e47d02661fe6938`; zip 615.334.548 B MD5
  `868754a45ad9d59ba738249ca01774d6`; `resources.assets`
  `35fe2707a91c3e5b3aebd6c8e197f84c`; `sharedassets0.assets`
  `fb289160a143d4d7defb75bbd3f20081`); `validate_patch(syncManifest:false)` sem
  regressão (mesma dívida: 10 erros em tabelas XML, cjk 1, pendingNotInjected
  1049; mismatched 0, missing 0); jogo restaurado do backup (206 arquivos; 0
  divergências) e aplicado (`applied 86733`, `failed 0`, `problems []`);
  `--verify-only`: `86733 unchanged`, `failed 0`; textos novos conferidos em
  `level10`/`level22`/`level46`. O jogo não foi aberto.
- **Escopo 2 (`Dialog_en.xml` × `Dialog.xml`):** índice com 570 fontes únicas
  (618 registros, 24 multi-variante, 0 overflow de 102 colunas, 1 CJK #343);
  Lote 1 (001–150) revisado com 35 problemas em
  `05_review/revisao_dialog_table_relatorio.md`; arquivo ainda não editado.

**Pós-v0.40.0 (revisão das falas de cena novas do Bloody Spell: 40 fontes corrigidas; 31 tools, 136 testes — 27/12/2026):**
o usuário pediu para revisar os textos recém-traduzidos nas falas de cena e corrigir
só os casos claros de tradução literal ou fora do tom. Das 341 fontes novas
(2.646 registros), 40 tinham problema claro: `Mestre Su!` para 师兄 (`Irmão Su!`),
fala trocada de pessoa em `Lu Tinghan` (`ele aparece sozinho` → `você veio se
entregar`; `já seria um espírito` → `você já seria espírito`), ordem invertida em
`executado e arrastado` (os guardas arrastaram para executar), `Seita Lingxu
invadiu a seita`/`estar fora na seita`, calques (`morte estranha` → `causa da
morte incerta`, `Você é o resultado`, `não quero visitar este lugar sempre`,
`besta` ambíguo com “fera” em 箭弩 → `balestra`, `arte proibida de espíritos` →
`domar espíritos`, `se separaram` → `se dissolveram`, `teimosia` →
`persistência`, `invencível` → `não ser derrotado`, `Medo!` → `Credo!`, `né` →
`não`, `não passe` → `ninguém entra`, `X... Xiao Li...` → `Xi... Xiao Li...`,
`Irmão?` para 师弟 → `Caçula?`, `Quem é?` → `Você é...?`, `Selo de Sangue`
onde Tio Li fala do jogo → `Bloody Spell`), mantendo `Oi!`/`ponto de save` por
causa do slot. 40 fontes, 184 registros em 23 cenas; o resto ficou igual e os
registros antigos prefixados com `\x01` não foram tocados. Build oficial ok:
86.727 entradas, 206 arquivos; 99/99 cenas `ok:true`, `applied 3530`;
`patch_offsets.jsonl` 16.148.805 B MD5 `0ad67d02b72e679a7bfcac56a2b51175`; zip
`615.328.848 B` MD5 `d140be693a5a5f5f47e6b27d9441ca15`; `resources.assets`
`21d9d0f1dd97ec21cf7fcc5332c5cab4`, `sharedassets0.assets`
`c79c6bed7a5022b01117d800cbef546a`, `level2`
`187d2c800fe9c4c90d84af8b857b02f5`, `level10`
`0312fbd8e14bb55e86090ea407194086`. `npm test` 136/136;
`validate_patch(syncManifest:false)` sem regressão (mesma dívida: 10 erros em
tabelas XML, cjk 1, pendingNotInjected 1049; mismatched 0, missing 0,
fontCoverage ok, fontMetricDrift 0). Jogo restaurado (206 arquivos; 0
Divergências MD5) e aplicado (`applied 86727`, `failed 0`, `problems []`);
`--verify-only`: `86727 unchanged`, `failed 0`; 206 arquivos do jogo = patch e
184 registros novos presentes nas 23 cenas (em `level4`/`level48` um slot de
`无面：敌人攻击时按住...LB...` mantém a tradução antiga do build por
deduplicação da mesma fonte). O instalador NSIS/ZIP de 27/12 ficam anteriores a
esta revisão; o jogo não foi aberto.

**Pós-v0.40.0 (instalador NSIS recompilado e ZIP de release regenerado com as correções de 26–27/12 do Bloody Spell; 31 tools, 136 testes — 27/12/2026):**
o usuário confirmou ("Pode recompilar o instalador NSIS e regenerar o ZIP de
release, LEIA-ME e POST com as correções de hoje, sem abrir o jogo"). Antes do
build: `npm test` 136/136; o `E_INJECT_SIZE_MISMATCH` aberto de 27/12 00:05
(transitório, com as 55 cenas ainda fora do backup/patch) foi fechado com evento
`auto_fixed` referenciando o build final (99/99 cenas `ok:true`, `overflow 0`,
`missed 0`); `dryRun` do `build_nsis_installer` ok (0 erros abertos, modo
`offset`, v1.0). `build_nsis_installer` recompilou o instalador (206 `.pat` =
79.707.349 B; 25.691.646 B; MD5 `788f182f2c085833a373bf9d9de08bfc`; NSIS v3.10;
`game.ico`; créditos 3 ferramentas), copiado para `06_build/release/` com o
mesmo MD5. `.pat` de amostra (índices 1, 148, 6, 114 = DLL, `level50`, `level100`,
`level2`, e 201–206 = `resources.assets`, `sharedassets0/1/2/24`, DLL do
GameServer) aplicados ao pristino em pasta temp reproduziram os MD5 do
`06_build/patch` (o `result.txt` do mini instalador registra só o último item,
quirk já conhecido; todos os 10 arquivos finais conferem por MD5).
`update_release_2712.py` conferiu o exe contra `installer.json` e regenerou
`release/LEIA-ME.txt` (5.319 B, MD5 `1411d4b36997f53f205c49aee50c8c72`),
`release/POST.md` (5.510 B, MD5 `606245b7a9e711708b70aa7782066a18`) e o ZIP
`release/bloodyspell_PTBR_v1.0.zip` (25.469.187 B, 24,3 MB, MD5
`64d5387d6c8c1be275490269dd76e0b9`; itens `bloodyspell_PTBR_setup.exe`
25.691.646 B CRC `6bab63b9` + `LEIA-ME.txt` 5.319 B CRC `5f90d0c4`; `testzip`
None; extraído em temp, exe e LEIA-ME do ZIP com MD5 iguais aos de release).
Textos atualizados para 27/12/2026: 206 arquivos, 86.727 entradas, 3.530 falas de
cena em 99 cenários, 612 textos na DLL, backup ~15,5 GB (requisito ~17 GB). O
jogo foi restaurado e aplicado em 27/12 (`applied 86727`, `--verify-only`
limpo); nesta rodada o jogo não foi aberto.

**Pós-v0.40.0 (falas de cena restantes do Bloody Spell traduzidas; 31 tools, 136 testes — 26/12/2026):**
o usuário pediu para traduzir as falas de cena que ainda estavam sem tradução e
apareciam no jogo. `01_extracted/scene_dialogs.jsonl` tinha 3.530 registros em 99
cenas; `03_translated/scene_dialogs.jsonl` cobria só 900 (42 cenas). Traduzi as
335 fontes únicas restantes (2.630 registros: `Su Ye Jin`, `Sem Rosto`, `Fang
Li`, `E-Long`, `Tio Li`, `Xiao Li`, `Texto na parede` etc.; 0 estouros de bytes,
0 CJK residual, tags `<color>` preservadas) e anexei os registros a
`03_translated/scene_dialogs.jsonl` (3.530 registros). 55 das 99 cenas
(`level*` com 2–37 falas: `level100–108`, `level120–150`, `level165–195` etc.)
existem no jogo mas não estavam no `_backup_jogo_original` nem no
`06_build/patch`; copiei-as do jogo (pristinas, 5.549,7 MB) para as duas árvores
(backup passou de 151 para 206 arquivos; 198 `level*`). Build oficial ok: 86.727
entradas, 206 arquivos; 99/99 cenas com `ok:true`, `applied 3530`, `overflow 0`,
`missed 0`; `patch_offsets.jsonl` 16.148.805 B MD5
`02da9672f049781775a3f44dcc552907`; `resources.assets`
`d5f25e82e44d0fdde96d78e4a443bdc1`, `sharedassets0.assets`
`eb3ff9c241f6f99c830c19f8890c525b`, `sharedassets1/2` iguais,
`Assembly-CSharp.dll` `53c22e435118ea90d2b755e395004bd8`; zip 615.328.285 B MD5
`3ab2e018e6cdbfad080cdd90c2803e68`. `npm test` 136/136;
`validate_patch(syncManifest:false)` sem regressão (mesma dívida: 10 erros em
tabelas XML, cjk 1, pendingNotInjected 1049; mismatched 0, missing 0,
fontCoverage ok, fontMetricDrift 0). Jogo restaurado do backup (206 arquivos; 0
MD5 divergentes) e pacote aplicado (`applied 86727`, `failed 0`, `problems []`,
`files_touched 206`); `--verify-only`: `applied 0`, `unchanged 86727`, `failed 0`;
MD5 no jogo = build (`level2` `379e38849e289f3493fd22d0a0775e1c`, `level10`
`cc0097cb5e5210d24aab920c1b232dd0`, `level171` `da784be8a434d86319016cba0e870495`,
`level100` `6ea4e98d4802ee2be22f7d48ce4d78f4`, `level52`
`f376caf6f554ad3e955deed36613c917`). Observação: a frase `门派弟子：誓死守卫门派…`
também aparece 9x por cena como `m_Text` de `Text` (fora das 3.530 falas
extraídas); esses `Text` não fazem parte da superfície de falas. Instalador NSIS,
ZIP de release, LEIA-ME e POST continuam os de 25/12. O jogo não foi aberto nesta
rodada.

**Pós-v0.40.0 (correções das fotos de 26/12 no Bloody Spell: tutorial, equipamentos, puzzle e Studio; 31 tools, 136 testes — 26/12/2026):**
o usuário reportou textos em inglês e chinês e estouro de texto nas fotos do jogo.
Correções nos dados do projeto (`projects/bloodyspell/`, fora do git):
(1) DLL `#US`: `' and '` → `' e '` e `' at the same time when hit'` →
`' ao mesmo tempo ao ser atingido'` (tutorial do controle: "Onda de Explosão: X e
A ao mesmo tempo ao ser atingido"; `'Blast Wave: Press '` já estava no mapa); mapa
com 612 entradas, `tooLong`/`noRoom`/`missing` vazios.
(2) `equipment_en.xml`: 13 nomes encurtados (`Espada de Bronze` → `Espada Bronze`,
`Vara de madeira` → `Vara de Pau`, `Chapéu do Sem Rosto` → `Chapéu Sem Rosto`,
`Bota do Sem Rosto` → `Bota Sem Rosto`, `Armadura do Sem Rosto` → `Traje Sem
Rosto`, `Elmo/Armadura/Manoplas/Botas da Sombra Púrpura` → `Elmo/Armadura/Luvas/Botas
Púrpuras`, `Máscara/Vestimenta/Luva/Sapatos ... da Seita Lingxu` → `Máscara
Noturna`/`Veste Noturna`/`Luva Noturna`/`Sapatos Noturnos`) e 22 descrições de
efeito encurtadas; `Vida < 30%: +100% de Crítico` virou `Vida até 30%: +100%
Crítico` (`<` é inválido em atributo XML). Largura medida com a fonte `simkai`
do build (alvo ≤ 396 px @23 px; antes 408–852 px, corte já visível no EN).
(3) `UITable`: `tips/directions` `Direção` → `Dir.`; `littleGame/HRD/rule` e
`littleGame/HRD/intro_joy` encurtados para caber nas 5–6 linhas visíveis
(~390–428 px nativos).
(4) `scene_dialogs.jsonl`: +18 falas do Studio (`美术/动画/程序/策划` →
`Arte/Animação/Programação/Design`) em `level2/6/12/28` e +1 em `level28`
(`Pessoa Estranha: Tem vinho para desinfetar minha ferida?`), todas dentro do
`strlen` do slot. `build_manifest.json` sincronizado nos 20 registros alterados
(`translation` + `hash`). Build oficial ok (85.567 entradas, 151 arquivos;
`patch_offsets.jsonl` 15.656.098 B MD5 `34f16797842a3aa3a5e919d7712cd694`;
`resources.assets` `5324f7fca58f3f4c39fe19a41a0917e2`, `sharedassets0.assets`
`395ed2a300e6f35599382695b72396ed`, `sharedassets1.assets`
`7aecd66dd0dd0dc6c5483e63f842cc30`, `sharedassets2.assets`
`bd5f3cfaafb16a8bcc5ae4c5014acb48`, DLL
`53c22e435118ea90d2b755e395004bd8`, zip 615.116.418 B MD5
`701c1516f3b583e7beb9910e9b9c1675`). `npm test` 136/136;
`validate_patch(syncManifest:false)` sem regressão (mesma dívida: 10 erros em
tabelas XML, cjk 1, pendingNotInjected 1049; mismatched 0, missing 0,
fontCoverage ok, fontMetricDrift 0). Jogo restaurado de `_backup_jogo_original`
(151 arquivos) e pacote aplicado (`85567 applied`, `failed 0`, `problems []`);
`--verify-only`: `85567 unchanged`, `failed 0`; MD5 no jogo = build. Instalador
NSIS, ZIP de release, LEIA-ME e POST continuam os de 25/12 (aguardam confirmação
explícita). O jogo não foi aberto nesta rodada.

**Pós-v0.40.0 (organização do workspace: trabalho de cada jogo em `projects/<slug>/work/`; 31 tools, 136 testes — 25/12/2026):**
os arquivos de trabalho do Bloody Spell estavam em `temp/` (raiz) e em
`temp/gujian/x` (pasta do Gujian 1), e o `temp/gujian` ficava fora de
`projects/gujian-1`. Agora ficam em `projects/bloodyspell/work/` (`raiz/`: 1.259
arquivos que estavam soltos em `temp/`; `x/`: 110 scripts/logs que estavam em
`temp/gujian/x` + as pastas `uvb24`, `uvb_manifest_test`, `vpatch_check`,
`zipcheck`, `l50test`; `ilspy/`: fonte decompilada) e `projects/gujian-1/work/`
(conteúdo de `temp/gujian` + `raiz/` com 23 arquivos do Gujian que estavam em
`temp/`). `temp/` fica só com pastas/arquivos de teste do MCP (`temp/workspace`,
`temp/evidence`, `fake-*`, `p0-*`, `teste.zip`, `nsis_io_test*`, `vpatch_*`,
`probe*.exe`, `syscall_test*`, `ui_obj.bin`, `styled-out.png`).
`projects/gujian-1/continue.json`, 168 arquivos do Gujian (scripts/docs internos)
e as menções a `temp/gujian` em README/STATUS/ROADMAP/CHANGELOG/scripts passaram
a apontar para o novo caminho. Nenhum tool/parâmetro mudou; `work/` não é
versionado.

**Pós-v0.40.0 (falas de cena dos `level*`: `u32` original preservado + padding de espaço; 31 tools, 136 testes — 25/12/2026):**
o `scripts/unity-scene-dialogs.py` gravava `u32 = len(tradução)` no início de cada
fala (`u32 + UTF-8` em slot fixo) e enchia o resto do slot com NUL. O Unity lê o
MonoBehaviour sequencialmente pelo layout da classe: encurtar a string desloca
`heibian`, `talkobj1..6`, `xuzhangpd` e as falas seguintes. No jogo isso gerou
`A script behaviour (probably juqing_duihua?) has a different serialization
layout when loading. (Read 412 bytes but expected 700 bytes)` e crash ao entrar
em `load_xu` (`level50`): `Size overflow in allocator` e Access Violation em
`UnityPlayer.dll`. Agora o injetor mantém o `u32` original do slot e preenche o
restante com espaços (como `unity-scene-labels.py`); os `Text` dos `talkobj` são
`TextAnchor.MiddleLeft` com `HorizontalOverflow = Overflow`, então o padding não
desloca a legenda. Selftest, idempotência e fallback de build repetido ajustados.
`npm test` 136/136. Build refeito (85.554 entradas, 151 arquivos; `level50`
`18154aa89572abce3a20d71217d2a163`, `resources.assets`
`ebbacbfa91aece1e3795a4f252e0c008`, `sharedassets0.assets`
`717dd06f415cd0be330264aea8f8e566`, DLL `3b3ce61a0db1f49227866079d7e76036`;
`patch_offsets.jsonl` 15.650.472 B MD5 `9e287ebb779ecf0193fd880826bd5890`, zip
`4fb231988e35c511cf7c1eb05dda8e65`); jogo restaurado do backup e pacote aplicado
(`85554 applied`, `failed 0`, `--verify-only` limpo). Após confirmação do
usuário, o instalador NSIS foi recompilado (151 `.pat`, 79.563.375 B; 25.661.777 B;
MD5 `daa25f91db3420060f07255b080205ed`; cópia em `06_build/release/`) e o ZIP de
release foi refeito (25.439.199 B; MD5 `962b8482bf3bbf91506104cc51b2c4d3`) com
`LEIA-ME.txt` (MD5 `7f2a90bf948e0a1348feb0c4ea57a0ed`) e `POST.md` (MD5
`9924fd6bbc2fc3124587ec06668ecdf6`) atualizados.

**Pós-v0.40.0 (canal Python das texturas em UTF-8; 31 tools, 136 testes — 25/12/2026):**
`src/textures.js` definia `PYTHONIOSENCODING` (typo) em vez de
`PYTHONIOENCODING` no ambiente do Python filho. No Windows, o stdout em cp1252
falhava com `'charmap' codec can't encode characters` quando o pipeline de
textura imprimia texto chinês (ex.: `_text: "继续游戏"`), e
`translate_texture`/`translate_textures_batch` retornavam erro. Agora `runPython`
define `PYTHONIOENCODING=utf-8` e `PYTHONUTF8=1`; `runPython` foi exportado para
o teste 136, que checa a fonte sem o typo e executa um Python filho imprimindo
`继续游戏`. `npm test` 136/136. Nenhum arquivo em `projects/` foi alterado.

**Pós-v0.40.0 (remount do heap `#US` restrito a operandos `ldstr`; 31 tools, 135 testes — 25/12/2026):**
o `scripts/unity-dll-strings.py` do remount (24/12) varria todo byte `0x70` do
`Assembly-CSharp.dll` e reescrevia qualquer sequência de 4 bytes igual a um
token antigo de `ldstr`, inclusive dentro dos streams de metadados. No build
aplicado no Bloody Spell isso corrompeu 7 nomes do `#Strings` (entre eles
`List<string>.RemoveRange` → `RemoveRan\x8de`) e 2 bytes do `#~`; o jogo lançava
`MissingMethodException: System.Collections.Generic.List<System.String>` em
`wlh.UI_SettingDetail.InitSetting()` e o menu de configurações ficava com os
textos cozidos da cena ("Idioma" no seletor de idioma e "高" em Qualidade). A
reescrita agora só aceita operandos `ldstr` reais (opcode `0x72` antes do
token), em seções de código (`IMAGE_SCN_CNT_CODE`) e fora dos streams de
metadados (`pe_sections`/`skip_ranges`); `us_strings` só conta refs precedidas
de `0x72`; o `apply` confere após gravar que `#~/#Strings/#GUID/#Blob` estão
idênticos ao pristino, que o heap tem o mesmo número de entradas e que todo
`ldstr` aponta para dentro do heap novo; o selftest cobre os falsos positivos.
`npm test` 135/135. Build refeito no Bloody Spell (85.554 entradas, 151
arquivos; DLL `3b3ce61a0db1f49227866079d7e76036`), jogo restaurado do backup e
patch aplicado (`85554 applied`, `failed 0`, `--verify-only` limpo). Instalador
NSIS recompilado após confirmação do usuário: 151 `.pat`, 25.662.761 B, MD5
`93aa647ebdf848ceb142bb3fb84a89a5` (cópia em `06_build/release/`); o `.pat` do
DLL e os `.pat` 146–151 aplicados ao pristino em pasta temp reproduzem os MD5
do build. ZIP `bloodyspell_PTBR_v1.0.zip` (25.440.148 B, MD5
`d397e7741fb08a32b8a970fb8343b9f4`) e `release/LEIA-ME.txt`/`POST.md`
regenerados com o exe novo e os números atuais. Detalhes: `ROADMAP.md`.

**v0.40.0 (dryRun/pré-voo + servidor não bloqueante; 31 tools, 135 testes):**
as tools de escrita `promote_fix`, `resolve_review`, `build_translation_patch`,
`build_offset_patch`, `build_nsis_installer` e `import_canva_texture` ganharam
`dryRun: true` e `preflight` (checks padronizados via `src/preflight.js`) +
`planned`; em dry-run nada é gravado (sem glossário/patch/QA/ROADMAP/build/
ponteiro de textura) e nenhum evento/registro de ferramenta é criado.
`resolveNeedsReview` aceita `{ dryRun: true }` e devolve `wouldRemove`/
`wouldRemoveTotal`; `promote_fix` valida a regex do `normalizer_patch` antes de
gravar. No servidor MCP, as tools longas (`extract_archive`, texturas, `locate_text_surfaces`,
`plan_extraction`, `extraction_coverage`, `patch_font`, `build_translation_patch`,
`build_offset_patch`, `build_nsis_installer`, `validate_patch`, `translate_video`,
`visual_qa_capture`, `smoke_test_game`, `analyze_hardcoded_strings`) rodam via
`runToolInWorker` em `worker_threads` (`src/worker-run.js` + `src/worker-entry.js`),
então um `spawnSync` longo não trava o stdio do servidor; as funções síncronas
exportadas continuam iguais. Teste 135 novo; `npm test` 135/135.

**v0.40.0 (correções P0 de robustez; 31 tools, 134 testes):**
`detect_engine` normaliza `\` para `/` (RPG Maker `www/data/system.json` no
Windows), troca `has(".assets")` por extensão real (`*.assets.bak` deixa de ser
Unity) e não cria projeto para engine `unknown` sem `projectSlug` explícito.
`extraction_coverage` conta `orphansTotal` antes de cortar a lista (sem teto
oculto de 100), casa `file` relativo/sufixo do JSONL e classifica só arquivos
de texto (`exe`/`managed-dll` fora dos órfãos). `extract_archive` substitui o
PowerShell por extração ZIP em Node (`zlib`) com checagem de path traversal
(zip slip), detecta `.pak` que na verdade é ZIP por magic e só registra
ferramenta após extração (`.pck`/`.rpa` sem extrator não registram nada).
`smoke_test_game` não aprova log vazio/ausente (`logEmpty`), aceita
`logDir`/`logFile` no schema, procura `Player.log` recente no LocalLow e
devolve `exitCode`/`signal`/`spawnError`. `apply_patches` usa chave
camada/engine/id (id igual em camadas diferentes não colide), só prova
idempotência com replace literal específico (>=3 chars, sem `$1`/`$&`), expõe
`invalidRules`/`duplicateIds`/`duplicateRules` e não grava eventos em dry-run.
`review_translation` roda a cascata em dry-run por padrão (não altera
`03_translated/`; `autoPatches:true` grava) e o schema aceita `pairs` com
`text`/`original`/`target` e `backTranslateSample`. `texture_glossary_build`
pré-valida manifesto/scripts/workflow chamando `toolTextureGlossaryValidate`
(export que estava órfão). Testes 133–134 novos; `npm test` 134/134.

**v0.40.0 (documentação, playbooks e travas; 31 tools, 132 testes):**
reorganização sem mudar o comportamento de extração, tradução, inpainting, vídeo,
QA ou build. `AGENTS.md` passou a 145 linhas (tetorizado em 250 no teste 127) com
Tabela de Gatilhos para as 31 tools, roteamento obrigatório e PRÉ-VOO de 4 linhas;
conteúdos longos migraram para `core/CAPABILITIES.md`, `engines/unity/CAPABILITIES.md`
e `playbooks/` (7 arquivos: `traducao_lote`, `traducao_texturas`, `traducao_videos`,
`qa_visual_jogo`, `build_e_release`, `novo_jogo_e_extracao`, `correcao_bug`). Novo
`src/tool-catalog.js` descreve cada tool (quando usar + parâmetros obrigatórios +
armadilha); `src/index.js` envia `instructions` no McpServer e descrição em
todas as tools. `PROJECTS_ROOT` centraliza a raiz de projetos (JS/Python, env
`AUTOLOCALIZE_PROJECTS`), `init_project` ganha `slug` opcional e recusa
separador/drive/`..`, e `progress_tracker.init_batch`/`continue_batch.py
--register` geram `continue.json` automaticamente. `visual_qa_capture` recusa
`background`+`launchGame` no Windows 11 sem `forceBackground` (playbook manda
usar `mode:"rdp"` + `setup_qa_session.py up/down`) e devolve `cleanupReminder`;
respostas críticas ganham `nextReminder`; `translate_video` devolve `vramNotes`
para 8 GB. Testes 127–132 novos (`npm test` 132/132).

**v0.39.2:** **QA visual em sessão RDP paralela + correção do `ReleaseDC`.**
`visual_qa_capture` ganha `mode: "rdp"` e `rdpPort` (padrão 47731): o script
(`scripts/qa/visual_qa_capture.py`, `session_request`/`run_rdp`) conversa com um
runner que roda dentro de uma sessão RDP paralela de QA (usuário local `qa`,
tarefa interativa `AutoLocalizeQA`); a captura é o recorte da tela da sessão na
janela do jogo (`window_screen: true`; Direct3D não sai no `PrintWindow`), as
teclas são reais (`keybd_event`) e os cliques vão pelo runner — o console do
usuário não é tocado. `launchGame: false` continua padrão (sem ele o modo só
anexa a um jogo já aberto). Também corrige `capture_hwnd`: `user32.ReleaseDC`
sem `argtypes` estourava `OverflowError: int too long to convert` no `finally`
depois de algumas capturas. O modo `background` (Desktop virtual oculto) foi
testado no Windows 11 23H2 e não serve para jogos: o desktop inativo devolve
`ERROR_ACCESS_DENIED` em `SetCursorPos`/`SendInput`. Validado no Gujian 1
(RDP Wrapper 1.6.2 + `rdpwrap.ini` da comunidade para 10.0.22621.6060): menu
principal capturado na sessão paralela e clique em "novo jogo" funcionando.
Testes 112/112 (asserts novos no teste 110 + check 11 do selftest).

**v0.39.1:** **Lock do HUD com PID reciclado.** Depois de reiniciar o PC, o
Windows reaproveitou o PID do HUD antigo (9664: ontem `pythonw`, hoje
`conhost`); `ensure_hud`/`ensureHud` viam "PID vivo" e o HUD não abria mais.
Agora o lock só conta como vivo se o PID ainda for um processo Python
(`pid_is_python` em `scripts/progress_tracker.py`, `pidIsPython` em
`src/progress-tracker.js`, usado também no `prepare` de
`scripts/continue_batch.py`); senão é órfão e a janela abre. Testes 112/112
(selftest do tracker com 20 checks + asserts novos no teste 112).

**v0.39.0:** **HUD com Pausar/Continuar + `continuar_traducao.bat` automático por
projeto.** Lote longo pode ser pausado pelo botão do HUD e retomado depois de um
imprevisto ou de desligar o PC sem pedir ao agente. `scripts/progress_hud.py`
ganha o botão Pausar/Continuar, que grava `{"action": "pause"|"resume"}` em
`<progress>.control.json`; `health()` reconhece `paused` (PID vivo) e não conta
pausa como parado nem fecha a janela. `scripts/progress_tracker.py` e
`src/progress-tracker.js` marcam `canPause: true`, removem controle velho no
início do lote, terminam o item atual, gravam `status: "paused"` e só retomam no
`resume` (tempo pausado fica fora de itens/min/ETA; `progressHealth()` do JS
também conhece `paused`). `createProject` e todo tracker com `projectSlug` criam
`projects/<slug>/continuar_traducao.bat` (idempotente), que chama o novo
`scripts/continue_batch.py <slug>`: lê `projects/<slug>/continue.json`
(`command`, `title`, `cwd`; tokens `{python}`, `{root}`, `{slug}`, `{project}`),
recusa segundo lote com PID vivo no mesmo projeto (só garante o HUD), limpa
pausa/lock órfãos e roda o comando no console. No Gujian, `continue.json` chama o
novo `projects/gujian-1/work/run_mt_hy_all.py` (loop sem bash, mesmos marcadores de log) e o
`.bat` foi gerado. Teste 112 novo (selftests Python, filho Node para o
`resume`, `health paused`, `.bat` e launcher reais); `npm test` 112/112. A janela
do HUD não foi vista visualmente pelo agente.

**v0.38.0:** **HUD também em fluxo Python — `progress_tracker.py` abre a janela.**
O lote em massa `hy-mt1.5` (`projects/gujian-1/work/mt_hy.py`) roda por script direto, sem
passar pelas tools do MCP, e por isso não abria o HUD (não havia
`progress.json` nem `.hud.pid` no projeto). `scripts/progress_tracker.py` ganhou
`ensure_hud(progress_path)` (espelho do `ensureHud` do JS, chamado no
`Progress.__init__`): respeita lock vivo, remove lock órfão de PID morto,
localiza `pythonw.exe`/`python.exe` e dispara `scripts/progress_hud.py`
destacado (`DETACHED_PROCESS`, stdio fechado, `PYTHONIOENCODING=utf-8`); falha de
spawn grava em `<progress>.hud.log`. `AUTOLOCALIZE_NO_HUD=1` segue desligando só
a janela. `mt_hy.py` passou a usar `Progress` em
`projects/gujian-1/logs/progress.json`. Locks órfãos de `bloodyspell` (PID 23072)
e `xuan-yuan` (PID 28336) removidos. Teste 111 novo; `npm test` 111/111.

**v0.37.0:** **Modo CPU retirado; `qwen3-vl-8b-gpu` é o único perfil (texto e visão).**
O 8B Q4_K_M (~5,6 GB de VRAM) cabe inteiro nos 8 GB da RTX 2060 Super, então o
perfil `qwen3-vl-8b-cpu` (`num_gpu 0`) e a alternância `LLM_MODE=cpu|hibrido`
saíram de `config/llm.json` (agora só `{"model": "qwen3-vl-8b-gpu"}`),
`config/ollama/` (só `Modelfile.gpu`; `Modelfile.cpu` e `Modelfile.hibrido`
removidos) e do código: `src/config.js` (`resolveLlmModel`, `DEFAULT_LLM_MODEL`,
sem `resolveLlmMode`/`normalizeLlmMode`/`LLM_MODE`/`CONFIG.llmMode`),
`src/translation-guide.js`, `scripts/translation_prompt.py` (espelho),
`ocr_and_style.py`, `unity-translate.py` e `video_pipeline.py`. `LLM_MODEL` (env)
ou `"model"` em `config/llm.json` ainda forçam outro perfil; `LLM_MODE` é
ignorado. O modelo é o padrão da ferramenta para texto e imagem; a revisão de
toda tradução é manual, pelo agente (`AGENTS.md` §0.2). Teste 14 atualizado;
`npm test` 110/110.

**v0.36.0:** **Modelo padrão passa a ser `qwen3-vl:8b-instruct-q4_K_M` no lugar do
`qwen3-vl:30b-a3b-instruct`.** Benchmark nos mesmos 100 textos e 12 imagens:
8B 89/100 (30B 87/100), 0,96 s/str (30B 5,83 s/str), 59,4 tok/s (30B 13,2
tok/s), 5,62 GB de VRAM (30B 0 MB, rodava em CPU); visão 11/12 (30B 12/12) a
3,59 s/img (30B 30,98 s/img). Perfis Ollama em `config/ollama/`:
`qwen3-vl-8b-cpu` (`num_gpu 0`, padrão — RTX livre) e `qwen3-vl-8b-gpu`
(`num_gpu 99`, modo `LLM_MODE=hibrido` — o 8B cabe inteiro nos 8 GB).
`config/llm.json`, `src/config.js`, `scripts/translation_prompt.py`,
`ocr_and_style.py`, `unity-translate.py` e `video_pipeline.py` apontam para os
perfis novos; teste 14 atualizado.

**v0.35.0:** **Modelo único `qwen3-vl-30b-cpu` (Qwen3-VL-30B-A3B-Instruct) no lugar
de `qwen3.5:9b` e `qwen3-vl:8b`.** Perfis Ollama em `config/ollama/Modelfile.cpu`
(`num_gpu 0`, `num_thread 12`, `num_ctx 8192`, `temperature 0.3` — RTX 2060
Super com 0 MB) e `Modelfile.hibrido` (`num_gpu 8`, offload parcial
conservador). Alternância por `LLM_MODE=cpu|hibrido` (env) ou chave `"mode"` em
`config/llm.json` (padrão `cpu`), resolvida em `src/config.js`
(`resolveLlmMode`/`resolveLlmModel`, `CONFIG.llmMode`/`llmModel`) e no espelho
`scripts/translation_prompt.py`. Texto, UI, glossário e fallback de visão
(`ocr_and_style.py`, `textures.js`, `unity-translate.py`, `video_pipeline.py`)
usam o mesmo perfil; `think: false` nas chamadas em lote. Modelos antigos
removidos do Ollama depois do smoke test (tradução + visão).

**v0.34.0:** **31ª tool `visual_qa_capture` — auditoria visual automática em
segundo plano.** `scripts/qa/visual_qa_capture.py` + `src/visual-qa.js`. Modos
`folder` (padrão seguro; PNG/JPG de `05_review/screenshots/`), `window` (HWND do
jogo já aberto, captura com `PrintWindow(PW_RENDERFULLCONTENT)` sem roubar foco)
e `background` (só com `launchGame: true`: Desktop virtual oculto via
`CreateDesktopW`, modo janela para Unity `-screen-fullscreen 0 -popupwindow`,
fallback em `x=-32000, y=-32000` com foco só no instante da captura, teclas por
`PostMessageW(WM_KEYDOWN/WM_KEYUP)` sem `SendInput`, processo/Desktop fechados
em `finally`). `launchGame: false` é o padrão e `mode: "background"` sem
`launchGame: true` é recusado. PaddleOCR (`enable_mkldnn=False`) + heurísticas
classificam `E_VISUAL_BLACK_SCREEN`, `E_VISUAL_CJK_RESIDUAL` (conf ≥0,5),
`E_VISUAL_MISSING_GLYPH`, `W_VISUAL_EN_LEAK` (fora do glossário
`translate:false`), `W_VISUAL_EDGE_CLIP` (≤4 px da borda), `W_VISUAL_GLYPH_GAP`
(`atr á s`, `Ess ê ncia`) e `W_VISUAL_LOW_CONTRAST` (info; WCAG <3:1). Saída:
PNGs anotados + `visual_qa_report.json` em `05_review/visual_qa/<timestamp>/`;
eventos em `logs/events.jsonl` (`stage: "05_review"`, `I_VISUAL_QA_CAPTURED`/
`E_VISUAL_QA_FAILED`, erros em `logs/errors.jsonl`), achados error/warning em
`needs_review.json` (`type: "visual"`, idempotente) e `STATUS.md` regenerado.
`--selftest` 100% offline (10 checks: 7 regras, anotação/relatório, glossário,
teclas VK e trava do background). Teste 110 cobre validação, registro das 31
tools e `--selftest` (`npm test` 110/110). Rodado em `folder` no projeto Bloody
Spell com imagens sintéticas (3 frames, 6 achados: 1 erro + 5 avisos); os modos
`window`/`background` não abriram o jogo.

**v0.33.6:** **OCR paralelo com cache por frame e tradução automática de volta.**
No caminho sem `--reuse-ass`, o OCR roda com `AUTOLOCALIZE_OCR_WORKERS`
(`>1`: processos paralelos com o mesmo PaddleOCR/config) e grava checkpoint por
frame em `ocr_detect_cache.json` (`ocr_cache_scope`: vídeo/tamanho/mtime, ROI,
idioma, confiança, passo e largura) — rerun sai do cache. O filtro
`_ocr_bbox_ok` descarta caixas fora do frame/altas demais (falso positivo `7` de
38×234 px e a forma `K` de 156 px acima da legenda); o modo band agora também
refina tempos e bbox dos blocos do OCR com `detect_source_run` (a caixa do OCR é
folgada; `timing: "ocr_source_runs"`). O tradutor recebia `--source-lang ch`
(código do OCR) e falhava, deixando a legenda automática no original; novo
`source_lang_of` mapeia `ch`→`zh`/`en`→`en` antes de chamar
`unity-translate.py`. O `inpaint_report.json` grava `secondsOcr` e
`secondsTranslation`. Rodada completa sem `--reuse-ass` no vídeo de 35 s:
OCR frio (`--lang en`) 1751,5 s (~29 min, 840 frames, 785 detecções → 10 blocos),
tradução 19,3 s, band 216,4 s (alinhamento 37,4 s + verificação 0,0 s + render
178,8 s; 0 chamadas ao detector, 49 acertos, 0 resquícios em 39 frames),
`timing: "ocr_source_runs"`, `alignedBlocks: 10`, `originalCovered: true`. Os
tempos dos 10 cues são idênticos aos do `.ass` validado (74–120, 133–205,
214–267, 269–325, 330–461, 498–529, 535–564, 590–656, 665–759, 767–832); os
textos PT-BR automáticos diferem do validado (tradução nova por MT) e o `.ass`
validado traz as falas 2 e 3 trocadas em relação ao original. Self-test do
pipeline ampliado (17 checks: idioma do tradutor e filtro de caixa do OCR).

**v0.33.5:** **Cache das detecções da tarja (`band_detect_cache.json`) e medida do
tempo extra.** As caixas filtradas do PaddleOCR são cacheadas por
vídeo/dimensões/ROI (`band_detect_scope`); `detect_source_run`,
`find_band_residuals` e `scripts/video/check_band_residual.py` reaproveitam o
cache, e o verificador não carrega o modelo quando todos os frames estão em
cache. O `inpaint_report.json` grava `secondsSourceRuns`, `secondsResidual`,
`secondsRender`, `detectorCalls` e `detectionCacheHits`. Pipeline band completo
no vídeo de 35 s: cache vazio 350,5 s (alinhamento 65,7 s + verificação 90,3 s +
render 194,5 s; 49 chamadas ao detector, 0 acertos, 0 resquícios em 39 frames);
cache preenchido 230,8 s (alinhamento 37,6 s, verificação 0,0 s, render 193,1 s;
0 chamadas, 49 acertos, 0 resquícios) — 119,7 s poupados no passo band. Teste
109 valida que a segunda chamada de `detect_source_run` sai do cache sem
detector (109/109).

**v0.33.4:** **Tarja alinhada aos runs reais da legenda original.** Em
`scripts/video/video_pipeline.py`, novo `detect_source_run` acha a caixa do texto
original num frame âncora com o detector do PaddleOCR e rastreia o mesmo padrão
de glifos (top-hat + `matchTemplate`, correlação ≥0,5) para trás e para frente,
parando no primeiro frame em que o texto some. Em `--reuse-ass`, cada bloco passa
a usar `start_frame`/`end_frame` reais do run e a bbox medida nele; `band_cues`
usa `pad=0` por padrão (sem `BAND_PAD` nas pontas), então o vão entre falas fica
sem tarja e não há sobreposição. `BAND_PAD` fica só como fallback quando o run
não pode ser medido (`timing: "fallback"`); o relatório grava
`timing`/`alignedBlocks`. `transition_fade_frames` passa a incluir também os
vizinhos de fora (`s-1`/`e+1`) do run; o filtro de geometria do detector
descarta caixas estreitas/altas (`largura < 1,2× altura`, ex.: silhueta do
cenário no frame 589 do vídeo real). Teste 109 valida o run real com detector
real em frames sintéticos (bloco 0..4 → run 1..3, fade a 35% incluído, frames
vazios fora) e o self-test confirma tarja só nos frames reais; 109/109.

**v0.33.3:** **Teste automático de zero resquício da legenda original fora da
`band` nos frames de transição/fade.** Em `scripts/video/video_pipeline.py`,
`transition_fade_frames` escolhe as pontas do fade, começo/fim do bloco e
vizinhos de transição; `find_band_residuals` roda o detector de texto do
PaddleOCR na faixa inferior desses frames e devolve caixas que não ficam
inteiras dentro de uma tarja ativa (falsos positivos altos de nuvem/corte de
cena saem pelo filtro de geometria: altura 0,8–12% da altura, largura ≥2% da
largura, score ≥0,35 e começo na metade de baixo da ROI). O pipeline confere antes do render, **aborta** se houver
resquício e grava `residualChecked`/`residualHits` no `inpaint_report.json`.
Novo `scripts/video/check_band_residual.py --work-dir <video_work>` grava
`residual_report.json` e sai com 1 se achar texto fora; `--self-test` usa frames
sintéticos (texto coberto, texto fora e fade a 35%) com o detector real e é o
novo teste 109 (109/109). Rodado no vídeo validado de 35 s: 0 resquícios.

**v0.33.2:** **`translate_video` validada; zero resquício da legenda original vira
regra fundamental.** Aprovada no vídeo de 35 s (10 tarjas, 732 frames, nenhum
resquício da legenda original nas transições nem nas amostras). Em
`scripts/video/video_pipeline.py`, `validate_band_coverage(cues)` confere a bbox
original de cada fala contra o retângulo da tarja antes do render e aborta com
erro explícito se algum pixel escapar; `band_layout` passou a aceitar bbox até
94% da largura e 34% da altura (limites da própria tarja) e o relatório grava
`originalCovered: true`. Self-test e teste 108 cobrem a regra (tarja que deixaria
o texto original fora é recusada); 108/108. Vídeo validado:
`projects/video/04_textures/videos/source_35s_PTBR.mp4` (MD5
`735f7da4868be4a17ab72dbadd428ad9`).

**v0.33.1:** **Tarja do vídeo sem inglês vazando nas transições e um pouco mais
enxuta.** No vídeo de 35 s, uma frase inglesa larga aparecia dos dois lados da
tarja nova por 4 frames: em falas coladas (`block_end + 1 >= block_start`), o
cue seguinte entrava 6 frames antes (no fade) e o anterior era cortado 6 frames
antes do fim do bloco. Em `scripts/video/video_pipeline.py`, `band_cues` agora
mantém o cue anterior até `block_end` e o próximo só entra em `block_start` (ou
no respiro entre falas, como antes); a folga de `band_layout` caiu de
`0,85*fs`/`0,45*fs` para `0,55*fs`/`0,30*fs` (25 px lateral e 14 px vertical a
1080p, 82–144 px de altura contra 96–158 antes), ainda cobrindo a bbox original
com margem. Com `--reuse-ass`, `detect_source_bbox` passa a rodar nos frames em
que a tarja aparece (`start_frame..end_frame`), cobrindo o fade que pega o resto
da fala anterior ou o começo da seguinte. Self-test cobre o corte em falas
coladas e o teste 108 confere os marcadores; 108/108. Vídeo de 35 s regerado
(10 tarjas, 732 frames) e conferido nos frames de transição sem inglês visível.

**v0.33.0:** **Tarja opaca (`band`) vira o motor padrão do `translate_video`.** O
inpainting por IA não entregou o resultado esperado no vídeo real (texto
residual, perda de arte atrás da legenda e tempo alto), então `band` passa a ser
o padrão em `validateVideoOptions` (`src/video.js`) e no pipeline; `lama` e
`propainter` seguem aceitos como legado via `inpaintEngine` ou `videoMode`
(`src/index.js` com `z.enum(["band", "lama", "propainter"])`). Em
`scripts/video/video_pipeline.py`: `band_clean_text` higieniza `～`, `─`, `\N` e
controles; `band_layout` dimensiona a tarja opaca `#0A0A0C` (canto 12 px, filete
branco 10%, texto branco Segoe UI 46 px proporcionais à altura) cobrindo a bbox
original + folga e o texto medido, limitada a 94% da largura e 34% da altura;
`band_cues` dá margem de fade de 6 frames, usa runs reais de fala e corta cues
para não haver sobreposição; `render_band_frames` desenha com Pillow e o render
é ffmpeg/libx264 + remux. Sem GPU: `needs_cuda` só aciona `cuda_info` para
`lama`/`propainter`. Com `--reuse-ass`, `detect_source_bbox` mede a área do texto
original pelo detector do PaddleOCR. `inpaint_report.json` grava `engine: "band"`,
nº de blocos/cues, tempos e geometria. Teste 108 valida padrão `band`,
`lama`/`propainter`, geometria/higienização/sem sobreposição e frames com tarja
sem CUDA; 108/108.

**v0.32.3:** **Fade-in/fade-out da legenda deixa de vazar no vídeo.** A legenda
original aparecia por ~0,5 s antes de ser apagada (fade-in) e voltava por baixo
da PT-BR no fim da fala (fade-out), porque o OCR só acertava o texto com
opacidade alta. Em `scripts/video/video_pipeline.py`: OCR a cada frame
(`ocr_step` 1, era 2) com limiar de 0,35 (`OCR_MIN_CONF`, também enviado como
`text_rec_score_thresh` ao PaddleOCR); contexto do segmento de 3 para 9 frames
(`SEGMENT_PAD`); **máscara propagada** (`objeto_union`) — a união dilatada das
bboxes do segmento é desenhada em todos os frames da janela expandida, então o
LaMa limpa o começo e o fim da fala mesmo sem detecção de OCR; e `sync_cues`
coloca `Start`/`End` do `.ass` na janela mascarada, cortando a sobreposição
entre eventos consecutivos. `subtitles_extracted.json` passa a gravar `cues`,
`segmentPad` e `ocrMinConf`, e `inpaint_report.json` registra `mask_union` e
`mask_propagated` por segmento. Self-test cobre união propagada (todas as
máscaras do segmento iguais) e a sincronia sem sobreposição.

**v0.32.2:** **Coluna EN não conta como CJK na auditoria do pacote.** O
`validate_patch` reprovou o pacote do Bloody Spell com 266 “CJK” no
`artifact_audit.json`, mas todos eram texto **inglês do próprio jogo** com
pontuação de largura total (`Photo mode（p）`, `Are there escaper？`) nas colunas
de referência `Dialog_en` e `ui_en`. `scripts/unity-validate-build.py` agora
ignora essas colunas na checagem `cjk` e devolve `ignoredReference` com a
contagem. Nenhuma tabela PT-BR deixou de ser verificada.

**v0.32.1:** **`translate_video` no vídeo real do jogo (`.unt` ASF).** O vídeo do
jogo (`TrgA_01.unt`) mostrou cinco furos que os testes sintéticos não pegavam:
`.unt/.asf/.wmv` fora da lista branca (e ASF não aceita `libx264` → saída em
`.mp4`, `SAIDA_MP4`); ffmpeg 9 sem `-vsync` (`-fps_mode passthrough`, fallback
`-vsync 0`); legenda de duas linhas virava duas falas de 1 frame (agora
`merge_frame_detections` junta as linhas e o descarte de bloco com 1 frame corta
ruído de OCR); OCR em 1920 px gastava ~13 s/frame (downscale para 1280 px via
`AUTOLOCALIZE_OCR_WIDTH`, mesmo texto); e a tradução usava `--types` default
`MonoBehaviour`, que filtrava tudo (agora `--types ""` + leitura do `--map`).
**Inpainting por segmento com LaMa (v0.32.1):** o ProPainter no vídeo inteiro
levava mais de uma hora numa RTX 2060 Super (1920×378 em 816 frames) e deixava
um fantasma da legenda. Agora só os intervalos com fala (+3 frames, unidos
quando se tocam) vão à rede, recortados na ROI mínima (`roi_box`: bboxes +
margem, altura mínima 220 px, alinhada a 8 px); frame sem legenda é cópia
direta e `stitch_segment` devolve o recorte ao frame só na área mascarada.
**Motor padrão: LaMa TorchScript** — `scripts/video/lama_inpaint.py` carrega
`C:\ComfyUI\models\inpaint\big-lama.pt` com `torch.jit.load(...,
map_location="cuda").eval()`, sem subir o ComfyUI, e roda todos os segmentos numa
execução só (`--jobs`, modelo carregado uma vez, lote de 4, padding reflexivo
para múltiplo de 8). Medido no vídeo real: ~0,3 s por recorte de 632×224 (103
frames em 65 s com a carga do modelo). `inpaintEngine: "propainter"` continua
como alternativa temporal, com pré-preenchimento `cv2.inpaint` (Telea, +9 px em
escala reduzida) porque o ProPainter copiava o texto do frame de origem para
dentro do buraco. `inpaint_report.json` grava motor, dispositivo, frames
enviados/totais e tempo por segmento. Trava de CUDA: `cuda_info` aborta se
`torch.cuda.is_available()` for falso (CPU não é opção); neste PC o `tools/env`
não tem torch e a inferência usa o Python global com torch 2.5.1+cu121. Teste
108 com as novas asserções; 108/108.

**v0.31.2:** **Nomes de enum do metadado como etapa do build.** O rótulo
`Ataque leve: LeftButton (tecla Action3)` não é literal `#US`: sai de
`InputControlType.ToString()`, ou seja, da heap `#Strings` do metadado. O rename
estava só num script de `temp/` e num arquivo solto em `06_build/patch`, então um
rebuild limpo devolvia o inglês ao tutorial. Agora existe
`scripts/unity-dll-metadata.py` (`apply`/`selftest`), o mapa do projeto
`05_review/dll_metadata_pt.json` e a chave `project.json -> dllMetadata`; o
`build_offset_patch` copia o pristino do `_backup_jogo_original`, aplica os
renomes no MESMO tamanho em bytes (offset fixo na heap, `tooLong` recusa nome
maior), grava em `06_build/patch` e emite `I_DLL_METADATA`. Idempotente:
reprocessar devolve `unchanged`. Teste 106; 106/106.

**v0.31.1:** **Acento deitado no jogo.** O atlas das fontes bitmap deste jogo
guarda cada glifo **rotacionado 90°** e com `flipped = True`; o `patch_font`
desenhava o glifo em pé com `flipped = False`, então todo texto traduzido com
acento aparecia deitado/de cabeça para baixo ("ch8o" no lugar de "chão"),
enquanto as letras sem acento (do atlas original) saíam certas. Agora
`scripts/unity-patch-font.py` grava a célula girada (`rotate(90, expand=True)`),
calcula `uv.width/height` pela célula girada e `vert.width/height` pela medida na
tela, alinha `vert.y` ao fundo da tinta da letra base e marca `flipped = True`;
`layout_rows` mede a célula já rotacionada. Verificação: no `resources.assets`
do jogo, `a/á/ã/ç/é` ficam todos com `flipped = True` e a célula desrotacionada
lê o glifo correto. Teste 106; 106/106.

**v0.31.0:** **HUD que não fica pendurado e lote que sempre termina.** A janela
podia ficar aberta para sempre: se o lote falhasse depois do pipeline (QA, escrita
das tabelas) o `progress.json` continuava `running`, e se o processo morresse
ninguém gravava nada. Agora: (1) `progress.json` guarda o `pid` de quem escreve e
um guarda de saída (`process.once("exit")` no JS, `atexit` no Python) fecha o que
ainda estiver `running` com `status: "error"`; (2) `scripts/progress_hud.py` tem
`health()` (`running`/`dead`/`stalled`/`done`): pid morto → grava `error` no
arquivo e fecha em 8 s, `updatedAt` parado acima de `--stall-seconds`
(`AUTOLOCALIZE_HUD_STALL`, default 300 s) → mostra `PARADO` e fecha; (3)
`translate_texts` só chama `finish` depois de QA/memória/tabelas e todo o trecho
final roda em `try/catch` (idem as duas tools de textura), então erro ali terminou
em `error`. Teste 106; 106/106.

**v0.30.0:** **legenda de uma linha com teto e registro wuxia.** O teste no
Bloody Spell (9 capturas) mostrou que a caixa do `Dialog` não quebra linha: falas
de 105–212 colunas invadiam `[E] Avançar`/`[Q] Fim` e as de ~125+ cortavam as
bordas (`Sem Rosto:` virava `Rosto:`), além de gíria (`tá`, `pra`) e calque
(`Não é má` = 不错). Entraram: (1) `qa_limits.slot` com `singleLine` e `severity`
e `visibleWidthRaw` (conta o prefixo do falante) — o projeto fixa `Dialog.content`
em 102 colunas com erro bloqueante, o core segue medindo a caixa de 300 que
quebra; (2) `[LIMITE] corpo da fala: no máximo N caracteres` no polimento +
regras 15–17 (wuxia sem gíria, concisão, sujeito fiel ao ZH) e `enforceLineBudget`
com `buildCondensePrompt` (até 3 condensações encadeadas + `shrinkToBudget`
determinístico quando o 12B erra o alvo por poucos caracteres, tags `<color>`
e glossário preservados; `dialogOverBudget`/`dialogCondensed`/`dialogShrunk`); (3) `05_review/qa_rules.json` do projeto
com `informal-register` (lookarounds Unicode: o `\b` do JS não enxerga `á`) e
calque `Não é má`, ambos `error`; (4) normalizadores `Pra→Para`, `pra→para`,
`tá→está`, `Não é má→Nada mal` e `apply_patches` aplicando a cascata também no
corpo/atributo de `03_translated/tables/*.xml`. Teste 105; 105/105.

**v0.29.0:** **HUD de progresso ao vivo.** Lote longo (1.200 falas, 619 de
`Dialog`) não dava sinal nenhum até terminar. Entraram `src/progress-tracker.js`
e `scripts/progress_tracker.py` (espelho): gravam
`projects/<slug>/logs/progress.json` (legado `temp/workspace/progress.json`) com
escrita atômica `.tmp` + rename, `percent`, `itemsPerMin` e `etaSeconds`, e
`scripts/progress_hud.py` — janela tkinter 540×360 no canto inferior direito,
tema escuro, lendo a cada 300 ms, com badge do modelo ativo na GPU, barra,
`atual/total`, `%`, itens/min, ETA, prévia Original/PT-BR da última fala (ou
miniatura da textura via PIL), toggles `Sempre no topo`/`Manter aberto` e
fechamento 8 s depois de `completed`/`error`. O MCP dispara a janela **uma vez**
por lote com `detached: true`, `stdio: "ignore"` e `child.unref()` (lock
`progress.json.hud.pid` por PID): canal stdio intacto e lote sem esperar UI.
Fases de texto (Fase 1 → `keep_alive: 0` → Fase 2, janela concluída) e etapas de
textura (`OCR` → `Inpaint LaMa` → `Gate anti-sobreposição` → `Render PT-BR`, com
`previewImagePath`) atualizam o arquivo; `AUTOLOCALIZE_NO_HUD=1` (e `npm test`)
desliga só a janela. Testes 103/104 (104/104): arquivo atômico/íntegro durante o
lote, `%`/ETA, prévia, nenhum Tk sob a env, `--selftest`/`--dry-run` do HUD.

**v0.28.1:** **eco de prompt e falante longo.** A retradução do `Dialog` do
Bloody Spell devolveu lixo em 12 falas: o gemma 12B copiou o bloco de entrada
(`[ZH] … [PIVOT_EN] … [RASCUNHO_MT] …`) e o QA não reclamou porque a origem já é
CJK — o CJK residual era contado, não recusado —, então o texto foi escrito no
XML e na memória. Duas correções determinísticas: (1) `usableTranslationBody`
recusa corpo com rótulo de prompt ou CJK (projeto de origem não-CJK) e o item cai
para o rascunho da Fase 1 e depois para o reparo; eco nunca é gravado em
`translation_memory.json` nem lido de lá (entrada contaminada fica inerte) e a
regra 6 do prompt de polimento proíbe copiar os rótulos; (2) `pivotSpeakerName`
separa o falante do pivô sem o limite de 24 chars do `PREFIX_RE` —
`Seriously injured disciple:` tem 26 e virava string vazia, então falas de
`重伤弟子` saíam sem o nome de quem fala; o glossário do projeto ganhou os 26
falantes do `Dialog` (147 entradas) e a regra 14 passou a exigir
`consegue/conseguem` para o modal `可以/能/会`. Teste 99 cobre a recusa do eco e o
falante longo; 102/102.

Ainda no v0.28.1, duas correções que o lote do `Dialog` exigiu: (3) **reparo
dirigido por glossário** — quando o QA determinístico acusa `E_GLOSSARY_MISS`
numa fala, o item recebe UMA chamada de reparo com a lista `origem => alvo` e a
dica de posição (termo que vem antes de `<color>` qualifica o nome que está
dentro da tag, então não entra nela) e só é aceito se o mesmo QA concordar
(`pipeline.glossaryRepairs`); (4) **sobra de `__PH_n__`** que o polimento alucina
(marcador que não existe na origem) sai do texto final como espaço, em vez de ir
para o XML — cinco ids do `Dialog` tinham `... __PH_1__` no fim da fala.
`glossaryMisses` também deixou de exigir termo CJK a partir do **pivô EN**
(`old man`/`sect` em paráfrase criavam erro falso): com CJK na origem, só a
origem manda; projeto de origem EN continua usando o pivô.

**v0.28.0:** **arquitetura híbrida, trava de glossário e memória x tabela.** O
prólogo do Bloody Spell mostrou que traduzir do inglês joga fora o original:
`这些魔物为什么可以毫发无伤地通过师门结界？` virou `Como esses monstros atravessam o
selo?` (sem `ileso`, sem `nossa seita`, `结界` = `selo`), apesar de o glossário ter
`enchantment -> barreira mágica` e de a memória guardar uma versão melhor. Quatro
mudanças estruturais: (1) **roteamento híbrido** — Fase 1 `ali6parmak/hy-mt1.5:latest`
(temp 0,1) e `keep_alive: 0` entre fases; Fase 2 `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M`
para diálogo/lore/`en -> pt-BR` e `qwen3.5:9b` para UI curta, controles, `MsgTips`,
`UITable` e `build_glossary` (`classifyTranslationTask`, determinístico), porque a
RTX 2060 Super tem 8 GB e `gemma3:12b` oficial (8,2 GB) foi removido; (2)
**`E_GLOSSARY_MISS`** — termo obrigatório (origem CJK curada ou `mandatory: true`)
da origem ZH/pivô EN tem de reaparecer como alvo, alias ou palavra de conteúdo;
prefixo de falante do pivô é ignorado e `translate:false` fica fora; (3)
**write-back memória -> `03_translated/tables/*.xml`** por `(id, field, ocorrência)`
com auditoria `W_TABLE_SYNC_DIVERGENCE` no `review_translation` e no
`build_offset_patch` (`table_sync_report.json`) — antes a memória podia ter a
tradução boa enquanto o build empacotava o texto antigo; (4) **retradução
seletiva** com `tableFilter`/`ids`/`forceRetranslate` e `pairTables: true`, que
pareia `<Tabela>.xml` (ZH) + `<Tabela>_en.xml` (EN) por `(id, field, ocorrência)`
mesmo em projeto criado com `sourceLang: "en"`; `locate_text_surfaces` grava
`primaryLang`/`pivotLang` e `plan_extraction` inclui o passo do par. Prompt de
polimento ganhou a regra 14 (modal `可以/能/会` = capacidade: `conseguem
atravessar`, nunca passado). 102 testes: 99 roteamento (hy-mt1.5 -> gemma/qwen),
100 `E_GLOSSARY_MISS` (sinônimo reprova, alvo/plural/variante passa), 101
write-back + divergência detectada, 102 retradução seletiva pareada sem tocar
outras tabelas.

**v0.27.6:** **legendas dos dropdowns e caixa da dica.** As legendas de
`Feminina`/`Masculina`/`Dança` continuavam em chinês (`默认`) com as opções já em
PT: o texto exibido na caixa fechada é um rótulo do prefab (o `Dropdown` só
troca a legenda quando o valor muda), e `默认` (6 bytes) não cabia no próprio slot
de 6 para virar `Padrão` (7). O `unity-scene-labels.py` passou a usar os 0..3
bytes de **padding NUL** que o Unity deixa depois do texto (regrava o `u32` de
tamanho, mantém o tamanho da cena) — sem padding, continua recusando; as três
legendas entraram em `03_translated/assets_ui_labels.jsonl`. Para a dica de
teclas, o texto encostava no slider `Olhos Y` porque a caixa (980×80, texto
centralizado) fica em `y=76`: agora `05_review/prefab_props.json` guarda
`m_AnchoredPosition.y = 56` e o novo `scripts/unity-prefab-props.py` (chamado
pelo `build_offset_patch` depois dos rótulos) aplica o typetree, exigindo objeto
do mesmo tamanho e poucos bytes alterados, e reconfere o campo no artefato. 97
testes: o novo teste 97 cobre o slot que cresce no padding (u32 novo, arquivo do
mesmo tamanho, campo seguinte intacto) e a recusa sem padding; o teste 98 cobre a
recusa de propriedade (campo/objeto inexistente).

**v0.27.5:** **reflow das listas de opções.** A lista de cores do painel `Outros`
(`Cor fundo`: `None`, `Red`, `Blue`, `Yellow`, `Green`, `Purple`, `Pink`,
`Black`, `White`) continuava em inglês no jogo: cada item dessas listas tem no
máximo `align4(4+len)-4` bytes de campo, e `None`/`Red`/`Blue`/`Pink` têm só 4 —
`Vermelho` (8 bytes) não cabia sem empurrar as opções seguintes. O `patch_lists`
passou a ter dois caminhos: **no lugar** (quando cabe na capacidade, como antes)
e **reflow** (reescreve a lista inteira em sequência, preservando o trailer de 12
bytes de cada item e usando padding NUL), aceito **somente** se o total da lista
ficar idêntico ao original — `None` → `Nada` (4 B) compensa `Red` → `Vermelho`
(8 B). O relatório devolve `relocated` (id antigo → id novo) e a auditoria do
`unity-textasset-patch.py` segue o id novo para conferir o texto; `sizePreserved`
passou a comparar com o buffer de entrada. 96 testes: o novo teste 96 monta o
`Dropdown` de cores sintético, confere as 9 traduções, os 4 ids deslocados, a
cauda do objeto intacta e a recusa quando a lista não fecha no mesmo tamanho.

**v0.27.4:** **listas de opções com padding NUL.** O `Dropdown` do Unity grava a
string como `u32 + texto` alinhado a 4 com **NUL**, e não com espaços como as
linhas da `UITable`. O `read_item` do `photo_option_lists` recusava esse formato,
então as listas de pose/dança/música do Modo Foto nem apareciam na extração e o
jogo continuava mostrando `默认`, `休闲待机1`, `宅舞1` em chinês. Agora o leitor
aceita os dois paddings e devolve a capacidade real (string do Unity:
`align4(4+len)-4`; slot de tabela: o próprio `len`), e o `patch_lists` grava o
novo tamanho e completa com espaços até a capacidade — o leitor alinha no mesmo
ponto e a opção seguinte não sai do lugar, com o objeto do mesmo tamanho.
Também corrigido o `photo_option_records(..., asset_file=)` do
`unity-textasset-patch.py`, que quebrava a auditoria quando existia opção
injetada (o parâmetro é `source_file`). 95 testes: o teste 62 passou a esperar a
capacidade alinhada (8 para `默认`) e o 95 cobre padding NUL, tamanho preservado,
oversão recusada e slot de tabela sem inflar.

**v0.27.3:** **`patch_font` sem o reset por objeto.** Com o build partindo de uma
cópia pristina, o `--reset-from` (e a função `reset_fonts_from_pristine`, o
reposicionamento do `EndianBinaryReader` e o reload do `.assets` depois de gravar)
ficou sem uso e saiu do script: aquele caminho nunca funcionou — `set_raw_data`
alimenta só a escrita, o typetree continua lendo o buffer do arquivo, e o reset
reportava `ok` com o atlas ainda dobrado. O relatório perdeu `resetFrom`/`reset`
e o build não menciona mais reset; nada muda no fluxo (cópia pristina →
`font_out` → reinjeção de texto). 94 testes, com o teste 93 checando que o script
não voltou a carregar esse caminho morto.

**v0.27.2:** **`patch_font` roda numa cópia pristina e o resultado vira a base do
`.assets`.** O `--reset-from` da v0.27.1 não bastava: `set_raw_data` alimenta só a
escrita, o typetree do UnityPy continua lendo o objeto pelo buffer do arquivo, e
o reset reportava `ok` enquanto o atlas seguia dobrado (`verified 8/15`, com
`font_small` em 2048×4096 no pacote). Agora o `build_offset_patch` copia o
`resources.assets` do `_backup_jogo_original` para `06_build/font_src/` (com o
`.resS` do jogo, uma vez), roda `patch_font --out-dir 06_build/font_out` e usa
esse resultado como base do `06_build/patch`; os `TextAsset`/tabela traduzidos
voltam por cima com `unity-textasset-patch.py --src font_out --out <patch>` e só
depois vêm tabela de UI, rótulos, DLL e texturas. Fonte extra
(`fontExtraAssets`) é recopiada do backup antes de patchear, então nada é
patcheado duas vezes. `reset_fonts_from_pristine` passou a reler cada atlas e
devolver `verified`/`divergentes` (com `ok: false` e motivo) em vez de confiar no
que acabou de escrever. 94 testes (novo teste 94 confere a ordem cópia pristina →
`font_out` → reinjeção e que o `patch_font` não toca o arquivo do patch tree).

**v0.27.1:** **`patch_font` parte do pristino e nunca dobra o atlas sozinho.**
O `build_offset_patch` roda a injeção de glifos no mesmo `06_build/patch` a cada
build; rodando em cima do arquivo já patchado, os mesmos 26 acentos eram
reinjetados, o atlas das fontes bitmap crescia a cada rodada até 2048×4096 com a
**imagem original duplicada nas duas metades** e todo texto dessas fontes saía
invisível no jogo (o painel do Modo Foto aparecia vazio, sem uma palavra — a
fonte foi descartada como causa num teste controlado com o TTF pristino). Três
garantias: `--reset-from <pristino>` devolve `Font` e atlas ao estado original
antes de injetar (tabela de UI e rótulos traduzidos do arquivo ficam; o
`build_offset_patch` passa o pristino nos dois caminhos de fonte); `pack_glyphs`
**recusa** o glifo quando não há folga (`noRoom` no relatório) e só cresce com
`--allow-resize`, então verifica com tinta que as UVs antigas continuam em cima
do desenho (`choose_uv_map`: `scale` ou `shift`; sem tinta, descarta); cada fonte
exporta `idempotent` e a segunda passada no mesmo `.assets` devolve bytes
idênticos, sem reinjetar. `--selftest` cobre atlas sintético (folga, recusa,
conteúdo no topo ou na base). 93 testes.

**v0.27.0:** **largura da tabela de UI conferida no build e no QA.** O rótulo do
menu vive numa caixa fixa do prefab: a tradução não ganha espaço quando cresce e
uma entrada mais larga que a original sai cortada na tela (`Teclado` virando
`Tecado`) sem nada reclamar — o QA só media `Dialog`/`MsgTips`. O scanner que
estava solto em `temp/cmp_ui_lengths.py` virou `scripts/unity-ui-width-scan.py`:
abre o `.assets` pristino e o do build, reusa o parser de
`unity-l10n-table.py`, casa as linhas por chave e compara a coluna exibida
(padrão 1 = en) em colunas visíveis (ideograma = 2, latino = 1), com
`--max-ratio 1.6`/`--max-delta 3`/`--min-columns 4` e saída `--json`. O
`build_offset_patch` o roda logo depois do `apply` da tabela, grava
`06_build/offset_patch/ui_width_report.json`, devolve `uiWidth` no resultado e,
quando alguma chave passa do orçamento, emite `E_UI_TABLE_WIDTH` (erro aberto →
o gate do instalador recusa); `opts.uiWidth.fail` falha o próprio build.
`validate_patch` lê o relatório e reprova com o mesmo código (`checks.uiTableWidth`
+ `uiTableWidth` na resposta). No Bloody Spell o primeiro passe comparou 328
chaves e reprovou 12 (pior: `Adv/notes02` 16→30 colunas, `msg/net/cantCreateRoom`
18→30, `enterGame/HellMode` `Rogue`→`Modo Rogue` 5→10) — dívida real que agora
aparece. 92 testes (novo: orçamento por coluna, sem falso positivo em valor
igual ao original).

**v0.26.2:** **aviso de finalização em textura.** O `Hold down [E] to end the
enemy` continuava em inglês no jogo: não é string (varredura em `.assets`, DLL,
`TextAsset` e `level*` não acha nada), é a `Texture2D` `zhongjiejipc_en` (teclado)
e `zhongjieji_en` (botão do controle) em `resources.assets`, 999×338, com o texto
**assado na imagem** — família que estava fora do override já existente de
`jianqi*`/`qiehuan*`/`fuhuo*`/`jieshu*`. `04_textures/ui/zhongjiejipc_en.png` e
`zhongjieji_en.png` foram gerados na resolução original com o ícone recortado
e preservado (teclado nas colunas densas 302–404; controle pela caixa dos pixels
azuis) e o PT redesenhado em Segoe UI Light branca com sombra, 26 px de respiro
por lado. O `build_offset_patch` passou a devolver **23 texturas** em `uiTextures`
(`zhongjiejipc_en` e `zhongjieji_en` incluídas) e o build seguiu com 1.405
entradas em 149 arquivos, `validate_patch` exit 0. Instalador **25.350.440 B**,
MD5 `022f9c778939ed44b54ca32054548057`. Ciclo em cópia: 149/149 em 211 s,
backup 149/149, desinstalação 149/149, DLL do editor corrompido → exit 2 com
rollback 148/148 e 0 traduzidos sobrando. 91 testes. No mesmo ciclo ficou
confirmado, objeto por objeto (typetree das DLLs), que os rótulos do **Modo Foto**
já estão traduzidos no pacote (`Modo foto`, `Filtro`, `Brilho`…): o `Text` 118491 é
branco, 36 px, material e fonte originais — a tela vazia é contraste
(branco no fundo claro do estúdio), não string faltando.

**v0.26.1:** **rótulo de som colado no editor da Oficina.** O `音效` do DLL do
jogo (`05_review/dll_strings_pt.json`) era `"Áudio"` e o código concatena
`<n>.<monstro>` + `音效` sem separador, então a lista de sons mostrava
`7.CachorroÁudio`, `6.Grande DemônioÁudio`. O literal virou `" Som"` (4
caracteres, acima dos 2 do original) e o `unity-dll-strings.py apply` o
**realocou** para a folga de um doador (o mapa tem traduções mais curtas que o
original, `compacted` no relatório; `.试炼场`/`对白` continuam realocados), com
`verify: ok` e o DLL do jogo do mesmo tamanho. O nome `Homem de Pedra` do
`workshop_monster10` (`03_translated/tables/MsgTips_en.xml`) encostava no limite
do rótulo e era cortado em `12.Homem de`; virou `Golem`. Pacote e instalador
regerados: 149 arquivos, 149 `.pat`, instalador **25.302.361 B**, MD5
`d62f34367bb51dd363321e8145c82885`. Ciclo em cópia de 149 arquivos: 149/149
em 200 s, backup 149/149, desinstalação 149/149, DLL do editor corrompido →
exit 2 com rollback 148/148 e 0 traduzidos sobrando. 91 testes.

**v0.26.0:** **DLL do editor da Oficina.** O `'1.主角音效'` que sobrava em
chinês no editor da Oficina não está no assembly do jogo: o editor roda
`GameServer_Data/Managed/Assembly-CSharp.dll`, um assembly separado (10,75 MB,
5.705 literais, 331 com CJK, 326 sem mapa). Entrou `project.json -> dllExtra`:
o `build_offset_patch` copia o pristino do backup (ou do jogo), aplica
`05_review/dll_strings_extra_pt.json` com o mesmo `unity-dll-strings.py apply`
e grava em `06_build/patch`; o `.pat` do VPatch só entra se o arquivo mudar.
Também caiu um bug de caminho no diff da árvore: `build_tree_entries`
prefixava `rel` (`BloodySpell_Data`) em arquivo de fora da pasta do jogo, e o
DLL do editor virava `BloodySpell_Data/GameServer_Data/...` no manifesto; agora
usa o caminho relativo real (`GameServer_Data/...`). **Limite medido:** os dois
assemblies não têm folga (o `#US` do GameServer termina no último byte, 2 bytes
livres, e nenhuma das 5.705 entradas fica sem `ldstr`) e a realocação precisa de
um doador mais curto no mesmo mapa — que não existe — então só cabe tradução
com o mesmo número de caracteres do original: `'1.主角音效'` → `'1.Sons'`,
`'音效'` → `'FX'`, `'无'` → `'—'` (3 aplicados, tamanho do DLL preservado,
`verify: ok`). A lista de monstros do editor (`小狗`, `BOSS小鲤`, …) exige
doador/espaço e fica declarada como pendência. Pacote: **149 arquivos** (148 +
DLL do editor), 1.405 entradas, payload 242 KB + 1.195 MB de arquivo completo;
149 `.pat` = 83.423.771 B; instalador **25.296.406 B**, MD5
`0c691354d9d77045171727212be59ffc`. Ciclo numa cópia de 149 arquivos com PATH
sem Python: 149/149 aplicados em 204 s, backup 149/149, desinstalação
149/149 restaurados e, com o DLL do editor corrompido, exit 2 em 355 s com
rollback 148/148 e 0 arquivos traduzidos sobrando. 91 testes.

**v0.25.0:** **instalador por VPatch.** O payload deixa de levar o applier
(`aplicar_patch.exe`, PyInstaller) e os 1,2 GB de `files/` que viajavam
inteiros: o build gera um `.pat` por arquivo com `GenPat.exe` (vem no NSIS,
`Bin/`) a partir de `06_build/_backup_jogo_original` → `06_build/patch`, grava
`<n>.pat` + `patches.ini` no payload (79 MB no Bloody Spell, 806 s de geração)
e o `.nsi` aplica no laço com `vpatch::vpatchfile`, que confere o CRC do
original. Respostas tratadas: `OK` (substitui o arquivo via `Rename`),
`OK, new version already installed` (idempotente, soma em "já traduzidos") e
qualquer outra (restaura o backup, remove payload e sai com `SetErrorLevel 2`;
`MessageBox` só com interface, para o `/S` dos testes não travar). A restauração
virou função compartilhada (`RestaurarBackup` e `un.RestaurarBackup`) usada
pelo desinstalador e pelo rollback. Ciclo real numa cópia de 148 arquivos com
PATH sem Python: 148/148 aplicados, 148/148 no backup, 148/148 restaurados e,
com o último arquivo corrompido, exit 2 em 355 s, 147/147 restaurados e 0
arquivos traduzidos sobrando. Instalador: **25.301.065 B** (433 MB antes),
MD5 `ab1639a0f98555572bd1f8dbbec5a263`; geração dos 148 `.pat` leva ~13 min e
produz 83.165.383 B de diff. 91 testes.

**v0.24.1:** `scripts/unity-texture-override.py` perdeu `--out-dir`. Depois da
refatoração para `--assets` repetível o script grava no próprio arquivo recebido
e nunca leu a flag — opção que não faz nada confunde quem monta o comando. Os
chamadores (`src/tools.js` do `build_offset_patch`) nunca a passaram, e para
vários `.assets` um único diretório de saída nem teria semântica definida. 29
tools, 91 testes.

**v0.24.0:** **instalador sem Python.** O `.exe` chamava `py -3
"aplicar_patch.py"` via `nsExec`, então uma máquina sem Python abortava a
instalação depois de já ter copiado o backup. Portar o applier para NSIS puro
foi descartado com teste no próprio compilador: `FileOpen` aceita só `r|w|a`
(não há leitura/escrita aleatória no mesmo arquivo) e os 1.399 trechos cobrem
144 arquivos / 9,48 GB — copiar byte a byte seria inviável (`FileReadByte`
existe, mas cada byte é uma instrução). A solução foi empacotar o MESMO
`unity-offset-patch.py` com PyInstaller em `tools/portable/aplicar_patch.exe`
(7,35 MB, zero divergência de lógica): o payload do instalador leva o binário
e o NSIS executa `aplicar_patch.exe apply --manifest ... --game-dir ...`, com
`py -3` só como fallback; `installer.json` reporta `portablePatcher`. Ciclo
real repetido numa cópia da pasta do jogo com PATH sem `py`/`python`:
148/148 aplicados, 148/148 no backup e 148/148 restaurados. 91 testes.

**v0.23.4:** **ícone do jogo no instalador.** O `.nsi` saía sem `MUI_ICON` e o
`.exe` com o ícone padrão do NSIS. Não era só dependência faltando: o código
iterava `DIRECTORY_ENTRY_RESOURCE` como lista (o correto é `.entries`, o
diretório raiz) e passava o blob do `RT_ICON` para `Image.open`, mas esse blob
é um DIB cru, não um `.bmp`/`.png`. Agora `_icones_do_pe` lê os `RT_ICON`
(pefile, instalado no `tools/env`) e `_montar_ico` escreve um `.ico`
multi-tamanho com os blobs originais (16, 24, 32, 48, 64, 96, 128, 192 e
256 px, 562 KB no Bloody Spell); o `.nsi` ganhou `Icon`, `UninstallIcon`,
`MUI_ICON` e `MUI_UNICON`, e `installer.json` registra `icon`. Sem `pefile`, o
fallback usa `.NET` (`Icon::ExtractAssociatedIcon`) via PowerShell. Teste 91
monta um `.ico` sintético e confere cabeçalho/offsets: 91 testes.

**v0.23.3:** **desinstalador restaura o `_Backup_Traducao`.** O teste real do
`.exe` numa cópia da pasta do jogo mostrou que a instalação estava certa
(148/148 aplicados, 148/148 no backup) mas o `Desinstalar_Traducao.exe /S`
restaurava **0/148** e ainda apagava o backup. Causa: `bloco_restauracao`
repetia o idioma do backup (`IfFileExists ... +2 0`), que pula o `CopyFiles`
exatamente quando o arquivo **existe** — ou seja, nunca copiava de volta. Agora
a restauração usa `${If} ${FileExists}` e, se alguma cópia falhar, a seção
`Uninstall` mostra o erro e aborta **antes** de remover `_Backup_Traducao`,
`_Traducao_PTBR` e o desinstalador (antes o jogador perdia os originais).
Teste 87 passou a conferir o `CopyFiles` na seção `Uninstall` e o aborto; teste
real repetido: 148/148 restaurados, backup/payload/desinstalador/chave
removidos. 90 testes.

**v0.23.2:** **créditos com fonte única.** O autor padrão e o catálogo de
ferramentas estavam duplicados em `src/project-manager.js`
(`normalizeCredits`/`KNOWN_TOOLS`) e em `scripts/project_paths.py`
(`read_credits`/`write_credits`), e a entrada do NSIS aparecia também no script
do instalador — instalador, `LEIA-ME` e `STATUS` podiam divergir sem ninguém
notar. Agora `core/credits.json` é a única fonte (`defaultAuthor`, `tools`,
`stageTools`), lida pelo JS, pelo espelho Python (com `normalize_credits` na
mesma regra: dedupe por `name` + autor/papel/etapa vindos do catálogo) e por
`build-nsis-installer.py`; o `DEFAULT_AUTHOR` morto do script do instalador
saiu. O teste 90 compara os dois lados e falha se o literal do autor ou
`Nullsoft & NSIS` reaparecer em `src/`/`scripts/`: 90 no total.

**v0.23.1:** **erro de slot stale deixa de bloquear o release.** O build que
estoura o slot emite `E_INJECT_SIZE_MISMATCH`, mas o build seguinte — com
`overflow == 0` — não fechava nada, então `build_nsis_installer` pedia
`force: true` por causa de um erro de 29/11 que o pacote atual não reproduzia.
Agora `build_translation_patch` emite o mesmo código como **info** com
`auto_fixed: true` ao injetar tudo inteiro, e `validate_patch` repete a prova
depois de reabrir o `.assets` do pacote (`mismatchedTotal == 0`, sem CJK,
campo `overflowClosed` na resposta). Bloody Spell revalidado: 14.661/14.661
registros injetados, 143 cenas com `overflow 0`, erro de 29/11 fechado — o
gate roda sem `force`. Teste novo cobre os dois lados (overflow abre, build
ajustado fecha): 89 no total.

**v0.23.0:** **instalador NSIS como gate de release + créditos contínuos.**
Distribuir o patch para a comunidade exigia explicar cópia de pastas; agora a
29ª tool `build_nsis_installer` compila um `.exe` (NSIS 3.10, `.nsi` em
utf-8-sig com `Unicode true`) com a página de créditos, localização do jogo na
Steam (registro + **todas** as bibliotecas do `libraryfolders.vdf`), GOG e
Epic ou seleção manual, `_Backup_Traducao` que não sobrescreve backup
existente e `Desinstalar_Traducao.exe` que restaura os originais. Dois modos:
`patch` (árvore `06_build/patch`) e `offset` (manifesto + `files/` + applier,
validando a versão do jogo). `scripts/setup_nsis.py` descobre o `makensis`
(MAKENSIS_PATH/NSIS_DIR → PATH → `Program Files` → `tools/nsis`) e instala
via winget ou pacote portátil quando falta; o MD5 é calculado em blocos de
1 MiB. A tool recusa compilar com erro aberto (`force: true` insiste) e emite
`I_INSTALLER_BUILT`/`E_INSTALLER_BUILD_FAILED`; `build_translation_patch` e
`build_offset_patch` **nunca** a chamam — é gate final, acionado só quando o
usuário confirma que a tradução está consolidada. Em paralelo, o registro de
créditos passou a ser contínuo: `project.json -> credits` guarda
tradução/revisão (padrão `Lucas Daniel (Hibiki Hayato)`) e cada ferramenta de
terceiro usada na etapa (UnityPy, fontTools, PaddleOCR, ComfyUI/LaMa, NSIS…),
sem duplicar por nome, com `registerProjectTool`, `05_review/credits_extra.json`
e `extraTools`; instalador, `LEIA-ME_PTBR.txt` e `STATUS.md` imprimem a lista.
Testes novos cobrem créditos/dedupe, o `.nsi` (BOM, `Unicode true`, vdf,
backup em subpastas) e a compilação real com MD5 + gate: 88 no total.

**v0.22.0:** **textura de tela inteira fora do `resources.assets`.** A tela de
créditos é a `Texture2D` `credits_en` (2048×857, nomes assados) em
`sharedassets0.assets`, e o override só varria o `resources.assets`. Agora
`project.json` → `textureExtraAssets` lista os `.assets` extras e
`unity-texture-override.py --assets` é repetível; o `build_offset_patch` roda o
override nesses arquivos **depois** do `patch_font` (a fonte inline reescreve o
arquivo, sobrescrever antes perderia a troca) e marca cada um como
`replace_file`. Foi assim que a tela de créditos ganhou a linha da tradução
PT-BR.

**v0.21.0:** **literal do DLL maior que o original.** O menu Cenas da Oficina
mostrava "1.试炼场": o nome é o literal `'.试炼场'` (4 caracteres) do
`Assembly-CSharp.dll`, e o applier recusava traduções maiores porque o heap `#US`
é referenciado por offset no token `ldstr`. `scripts/unity-dll-strings.py apply`
passou a **realocar**: uma tradução mais curta do mesmo mapa deixa de receber o
preenchimento de espaços, o texto novo é escrito como entrada `#US` completa
naquela folga e os operandos `ldstr` do literal antigo são reescritos para o novo
offset (`relocated`/`compacted`); sem folga suficiente o literal é recusado
(`noRoom`) em vez de sobrescrever outro. O `verify` relê o arquivo, confere que o
token antigo sumiu e que o novo aponta para a tradução. Selftest/teste 74 cobrem
o caminho. Bloody Spell: `.试炼场` → `.Treino` (folga de 54 bytes veio de uma dica
encurtada).

**v0.20.1:** **acento com célula vazia.** No menu da Oficina `ô/ã/â/ç/õ` saíam em
branco ("Dem nio", "Irm o") enquanto `ê/á/é` apareciam. A `迷你简雪君` recebia os
glifos do doador `STXINGKA`, que lista esses acentuados no `cmap` **sem contorno**:
o merge copiava a célula vazia e remapeava o cmap para ela — a letra tem avanço,
mas não desenha, e `font_coverage` (que só olhava o cmap) dava `ok`. Agora
`merge_glyphs_into_ttf` só aceita doador com contorno de verdade
(`ttf_glyph_ink`), passa as outras fontes do próprio `.assets` como doador de
reserva (o ARIAL cobre os 5 acentos), reescreve glifo vazio que já exista no alvo,
recusa gravar célula vazia e devolve `glyphSources`/`emptyGlyphs`; glifo sem
contorno conta como `missing`. `validate_patch` acusa
`fontCoverage.blankGlyphs` com a issue `font-glyph-missing`. Teste 85 cobre
doador vazio ignorado, reparo do glifo vazio e recusa de inventar glifo branco.

**v0.20.0:** **texto dentro de imagem (prompts de interação).** "Hold down [E] to
pick up", "Hold down [E] to end the enemy", "to sell/revive" e "[Q] 结束" seguiam
no original mesmo com o resto traduzido: não são strings. Varredura em
`resources.assets`, `sharedassets*`, `level*`, `TextAsset`, UITable, StreamingAssets
e `Assembly-CSharp.dll` não achou nenhuma ocorrência — as frases estão desenhadas
nas `Texture2D` `jianqi*`, `qiehuan*`, `fuhuo*` (700×180) e `jieshu*` (137×46).
Novo `scripts/unity-texture-override.py`: casa o PNG de
`04_textures/ui/<NomeDaTexture2D>.png` por `m_Name`, grava `tex.image` e zera
`m_StreamData` (atlas inline, `+1,6 MB`, o `.assets` já viaja inteiro); recusa
tamanho diferente do original e é idempotente. O `build_offset_patch` roda o script
sobre o `resources.assets` do build **depois** do `patch_font` e devolve
`uiTextures` (16 texturas no Bloody Spell: "Segure [E/RT] para pegar/vender/
reviver", "[Q] Fim"), com ícone da tecla recortado e preservado. Varredura dos `level*`
pelo extrator de rótulos/dicas (mesmo do build): 143 cenas, **0** rótulos ainda em
inglês/chinês. Teste 84 cobre o atlas inline idempotente e a pasta obrigatória.

**v0.19.2:** **varredura de fontes e fonte do menu da oficina.** O menu da
Oficina (títulos de Sangue) usa o TTF `迷你简雪君` em `sharedassets0.assets`, fora do
`resources.assets`: ele não tinha `ô/ã/â/ç/õ` ("Dem nio") e guardava os acentos em
célula de 1 em ("Ess ê ncia" com vão). `patch_font` ganhou `--scan`, que percorre
todos os `.assets` (resources, `sharedassets*`, `level*`) e reporta por fonte
glifo ausente, célula vazia e acento ≥1,5× a letra base; `find_assets` passou a
incluir `fontExtraAssets` (antes só o build de offsets via esses arquivos); e
`fontDonors` escolhe o doador por arquivo, para o glifo mesclado usar um TTF do
próprio jogo (`STXINGKA`) e manter o traço caligráfico em vez de Arial. O glifo
mesclado herda o `hmtx` do doador (CJK = 1 em), então `patch_ttf_font` normaliza a
métrica **depois** do merge (`metricDriftMerged`). Bloody Spell: 22 glifos
mesclados e 49 métricas alinhadas em `迷你简雪君`/`STXINGKA`/`STXINWEI`; build 1401
entradas/148 arquivos/4 full files (zip 612 MB); apply 1401/1401; MD5 jogo = build;
`validate_patch` `ok:true` com `fontMetricDrift` 0; nova varredura: 0 drift no
cliente (só `GameServer_Data` do servidor dedicado segue original, não renderiza
UI). Testes 82 → 83.

**v0.19.1:** **AGENTS.md sem repetição de detalhe de engine.** O protocolo
carregava o porquê de cada superfície Unity (19b-quater a 19d, métrica de acento,
`fontExtraAssets`), duplicando o que o catálogo da engine já descrevia. Os blocos
viraram regras curtas com ponteiro para `engines/unity/CAPABILITIES.md` §5 (nova
seção com layout de tabela `zh/en/ja`, heap `#US`, defeitos de atlas já
corrigidos, TTF x bitmap e `fontExtraAssets`); §2 e §6 perderam o detalhe de
layout e a medição do painel. Nenhuma regra permanente saiu: 7 etapas, ordem
19b-quater → `patch_font` → cena → DLL, Git, sincronização dos 4 docs +
`package.json` e `project_journal(scope)` continuam. 468 → 390 linhas; `npm test`
82/82.
Também nesta versão: a tabela **“Resumo das capacidades”** do `STATUS.md` cobria 27
tools (faltava `init_project`), o `core/CAPABILITIES.md` não citava as 8 tools de
apoio e o identificador do servidor (`new McpServer({... version})`) ainda dizia
`0.18.4`. Corrigido: 4 + 8 + 3 + 4 + 4 + 5 = **28 tools**, catálogo com a seção
“Apoio (fora da linha principal)” e versão 0.19.1 no servidor, no `README.md` e
nos demais docs.

**v0.18.8:** acento com **métrica de célula CJK no TTF embutido**. A intro e o
diálogo do Bloody Spell usam a fonte TTF `simkai` (embutida no `resources.assets`,
`m_FontData`, sem `m_CharacterRects`): nela `á é í ó ú`/`à ê ü` estão na `hmtx` com
avanço de **1 em** (~2× o da letra base) e bearing deslocado, então o glifo é
desenhado centrado na célula e o texto abre vão dos dois lados (`atr á s`,
`fam í lia`, `Disc í pulo`); `ã/â/ç` já vinham em 0,5 em — por isso só parte dos
acentuados abria vão, e a suspeita de texto colado/espaçado no build estava
errada. `patch_font --rebuild-accents` agora normaliza TTF: move o contorno do
acentuado pelo delta do bearing e reescreve o `hmtx` para o avanço/bearing da
letra base (idempotente; acento de fonte latina fica intocado — só entra o que
avança ≥1,5× a base). Relatório ganhou `metricDrift`/`fixedMetrics` também no
TTF. No Bloody Spell `simkai`: 12 acentos normalizados, `metricDrift` 0, bytes da
fonte preservados na ordem de grandeza.
**v0.18.7:** rótulos UILabel de **prefab dentro dos `.assets`** entram no build de
offsets. Eram 106 registros `table=resources.assets / field=label` que ficavam
`injected: false` no manifesto (Modo Foto): o build agora injeta os
`03_translated/*.jsonl` cuja `table` termina em `.assets`, por `id`, **antes** do
patch de fonte (o atlas embutido desloca offsets) e marca o manifesto
(`I_ASSETS_LABELS`). A auditoria passou a ler as **listas de opções** do Modo Foto
(`photo_option_lists.list_records`, só nos `path_id` que o manifesto cita) e a
achar o slot de `.assets` pelo texto quando o offset envelhece (`file_paths`
inclui os `.assets`, não só os `level*`); `--sync-manifest` também vira
`injected: true` quando o binário já tem o texto (`structure.syncedInjected`).
Com isso `pendingNotInjected` 285 → **0** (as 179 opções sempre estiveram em PT —
`translation == source` — a auditoria é que não relia essa superfície).
Bloody Spell: `ok:true`, `missing` 0, `mismatched` 0, `unverified` 0, `cjk` 0,
`pendingNotInjected` 0, `metricDrift` 0.
**v0.18.6:** rótulo de cena com **fonte única**. O build deduplica `(cena, texto de
origem)` entre todos os `03_translated/*.jsonl`: o mesmo rótulo em
`tutorial_labels.jsonl` e `scene_labels_extra.jsonl` era aplicado duas vezes pelo
`--all-matches`, e a segunda não achava mais o EN — virava `missed` (em `level4`
30 dos 32). Duplicata com tradução divergente vira `W_SCENE_LABEL_CONFLICT` (vale a
primeira em ordem alfabética de arquivo, a ignorada sai na mensagem).
`scene_labels_extra.jsonl` perdeu as 64 chaves de `level4`/`level48` que já vivem em
`tutorial_labels.jsonl` (91 → 27 registros, zero conflito de texto). O `id` de cada
rótulo é re-derivado no build e **gravado de volta** no `.jsonl`
(`I_SCENE_IDS_SYNCED`, só o token `id` da linha que casa `table` + `source`), então
o offset salvo deixa de envelhecer. Na auditoria, quando o offset do manifesto não
aponta mais para o rótulo, o slot é achado pelo texto da tradução
(`slot_by_text`, fallback do `slot_text`). O relatório de cena separa
`alreadyTranslated` (origem fora e tradução já no slot — build repetido sobre cena
traduzida) de `missed` (`notFound`, problema real).
**v0.18.5:** `validate_patch` relê os rótulos de `.assets` e dos arquivos de cena
(`level*`) e, quando a varredura por âncora não acha o registro, lê o slot direto no
offset do manifesto (`u32` + UTF-8). Um pacote saudável do Bloody Spell volta a
`ok:true` (era `ok:false` por 2.407 registros `label` que já estavam traduzidos no
binário): `missing`/`mismatched` continuam bloqueando, o que o manifesto declara como
não injetado vai para `structure.pendingNotInjected` (issue `manifest-pending`,
`W_MANIFEST_PENDING`, 285 no BS) e tabela sem leitor para `manifest-unverified`
(`W_MANIFEST_UNVERIFIED`) — avisos com contagem. `--sync-manifest` alinha o manifesto
ao binário quando a tradução já está lá (`structure.syncedManifest`; 17 no BS, todos
rótulos de cena corrigidos antes) e aspas tipográficas deixam de contar como CJK.
Bloody Spell: `ok:true`, `missing` 0, `mismatched` 0, `unverified` 0, `cjk` 0,
`pendingNotInjected` 285, `syncedManifest` 17, `metricDrift` 0, fontes `ok`.
**v0.18.4:** `build_offset_patch` injeta os rótulos de cena de todos os
`03_translated/*.jsonl` com o slot re-derivado pelo texto de origem
(`unity-scene-labels.py --all-matches`), inclusive `scene_labels_extra.jsonl`
(`artifact.sceneLabels` por cena).
**Correção de rótulos (30/11):** `unity-scene-labels.py` passou a casar o rótulo pelo
`id` (offset) antes da busca por texto — uma dica repetida 7x no `level193` fazia todas as
gravações caírem na 1ª ocorrência. Com isso 12 rótulos de `level191`/`level0` foram
refeitos (Contr.→Teclas, Inter.→Usar, Hal. dup.→Alabarda, Ataque bás.→Ataque comum,
Zoom câm.→Zoom câmera, Menu sist.→Menu sistema, Equip. e hab.→Equip. e habil.,
Sensib. câm.→Sensib. câmera) e a auditoria no jogo fecha em **1.194/1.194 (100%)**.
**v0.18.3:** `validate_patch` mede a métrica dos acentuados (`fontMetricDrift`:
`advance`/`vert.x` vs letra base nas fontes bitmap do `.assets` empacotado) e emite
`W_FONT_METRIC_DRIFT` (issue `font-metric-drift`, aviso + receita de `patch_font`).
**v0.18.2:** `fontExtraAssets` — o build também roda `patch_font` nas `Font` bitmap de
`sharedassets1/2.assets` (menus `LUBIANJIANTI_big26`, carregamento `load`) e as entrega
inteiras (`--full-file`); antes só o `resources.assets` era tratado.
**v0.18.1:** atlas de fonte de verdade — célula vazia conta como glifo ausente,
`uv.y` deixa de sair espelhado, empacotador quebra linha em atlas estreito e o
atlas modificado é embutido no `.assets` (o `.resS` de 3,8 GB não viaja).
`--rebuild-accents` refaz os acentuados que vinham da célula CJK.
**v0.18.0:** memória por projeto. `project_journal` grava cada correção
(`problem`, `cause`, `fix`, `files`, `verification`, `next`) em
`projects/<slug>/logs/fixes.jsonl` (append-only) e regenera
`projects/<slug>/RESUMO.md` — correções da mais recente para a mais antiga,
inventário de `03_translated/*.jsonl` e `05_review/*.json` (entradas/tamanho),
build atual (MD5) e próximo passo. O `STATUS.md` passa a apontar para o resumo e
nunca toca no diário, então rebuild, `project_status`, `resolve_review` e
`Steam → Verificar integridade` não apagam mais o contexto/porquê das decisões.
Evento `I_JOURNAL_ENTRY` na telemetria; AGENTS §0.1 exige ler o `RESUMO.md` ao
abrir o projeto e registrar toda correção.
**v0.17.0:** três superfícies que ficavam fora do pipeline entraram nele.
(1) **Literais do `Assembly-CSharp.dll`**: as 11 dicas da tela de carregamento,
    o popup `Archive sync succeeded!` e os atalhos do tutorial (`' Next`/`' End`)
    são literais C# em UTF-16 no heap `#US` da metadata — nenhum extrator os
    via. `scripts/unity-dll-strings.py list|apply` reescreve no **mesmo
    tamanho** (token `ldstr` = offset absoluto no heap; sobra vira espaço) a
    partir de `05_review/dll_strings_pt.json`, com `verify` relendo o arquivo.
(2) **Fontes no pacote**: o atlas bitmap não tem `â ã ç ô õ` e guarda os
    acentos na célula CJK (`Essê ncia`, `Dem nio`); o `build_offset_patch` roda
    `patch_font` no `.assets` do build e o `.assets` cresce ~79 MB, viajando
    inteiro em `files/` como `replace_file` (o applier confere `orig_md5`).
(3) **Tabela de UI sem abreviação**: `Contr.`/`Inim.` viraram `Controles`/
    `Inimigo` (a coluna cresce sem deslocar offsets) e outras 35 entradas
    ganharam o texto completo. `npm test` 75/75; `emit`/`apply` revalidados no
    jogo real (1.379/1.379 trechos, 1 arquivo substituído, 0 falhas, 145
    arquivos com MD5 igual ao build; fontes sem glifo faltando nem métrica
    desalinhada).
**v0.16.0:** tabela de UI do `.assets` (menu/opções/minigames, `zh/en/ja`) passa
a ser traduzida: `scripts/unity-l10n-table.py` + `05_review/ui_table_pt.json`
(319 chaves), aplicada pelo `build_offset_patch` antes do diff e com o tamanho
do objeto preservado. Sem isso o jogo em inglês continuava `Play`/`Options`
mesmo com o resto em PT-BR.
**v0.15.0:** patch de offsets byte-exato — `emit --build-dir/--orig-dir` faz diff
por arquivo contra o jogo pristino (144 arquivos, 1.524 trechos, 208 KB, padding
do `.assets` reanexado) e o applier acha o jogo sozinho na Steam (`--game`,
`--list-games`, `--game-dir`, `--steam-root`). Validado no jogo real: 1.524/1.524
aplicados e 144/144 arquivos com MD5 igual ao build.
**Estado:** pipeline estruturado end-to-end — superfícies → `UITable`/`TextAsset`
(`table/id/field`) → glossário por domínio com aliases → tradução zh + pivô en →
QA com severidade → reinjeção nativa com `build_manifest.json` — validado no
Bloody Spell (12.583 strings em 10 tabelas). Em cima disso, a **v0.14.0** trouxe
telemetria (`logs/events.jsonl`), patches declarativos em cascata
(`core → engines/<engine> → projeto`) e `promote_fix` para corrigir a causa uma
vez; a **v0.14.1** fechou o outro buraco do build: `patch_font` injeta os acentos
PT-BR nas fontes Unity (TTF embutida, `Font` bitmap e TMP) sem tocar no
`gameDir`; a **v0.14.2** faz todo acento herdar `advance`/`vert.x` da letra
base (inclusive glifo novo), para o rebuild não regredir o ajuste; a **v0.14.3** extrai e reinjeta os
rótulos de `UILabel` serializados nas cenas (`scene-label`), então rebuild não
perde as traduções de tutorial; texturas 100% internas (UI limpa + texto sobre arte) com ComfyUI
subindo/descendo por chamada em GPU.


## Arquitetura e validações por versão

### 1. Arquitetura multi-projeto

```text
projects/
├── _active.json                 # slug ativo
├── _shared/shared_glossary.json # 75 termos universais (Save, Settings, HP, MP, ...)
└── <project_slug>/
    ├── project.json             # name, slug, gameDir, exePath, engine, sourceLang,
    │                            # tone, textSurfaces (path_id/idioma/bytes), uiLang
    ├── STATUS.md                # escrito SÓ pelo JS (init/select/etapas)
    ├── 01_extracted/            # JSONLs + coverage.json
    ├── 02_glossaries/           # glossary-draft.json (semente), glossary.json (vazio até revisão), texture_glossary.json
    ├── 03_translated/           # translations.jsonl + qa_report.json + translation_memory.json (sha1, só aprovados)
    ├── 04_textures/{original,clean,pt,checkpoints}/
    ├── 05_review/               # needs_review.json + patches.jsonl (+ qa_rules.json de override)
    ├── 06_build/                # mod_pt.zip/.pak, patch/, backup, build_manifest.json, smoke logs
    └── logs/                    # events.jsonl (telemetria) + errors.jsonl (só severity=error)
```

- **Resolução do diretório**: `projectSlug` da chamada → `AUTOLOCALIZE_PROJECT`
  → `projects/_active.json` → legado `temp/workspace`/`temp/translated`.
- **`src/project-manager.js`** — `slugify`, caminhos, `_active.json`, semente
  compartilhada (`loadSharedGlossary`), `initProject`, `selectProject`,
  `listProjectsDetailed`, `registerProjectForGame` (detect_engine), fila de
  revisão normalizada (`type`, `reason`, `path`, `original`, `current`), contadores
  e geração de `STATUS.md`.
- **`scripts/project_paths.py`** — espelho com as mesmas chaves; lê a semente de
  `_shared/` (sem lista duplicada), `--status` é read-only e nunca escreve
  `STATUS.md`; `add_review` usa o mesmo `id` do JS.
- **Tools de projeto**: `init_project`, `select_project`, `list_projects`
  (18 existentes + 7 = **25**: + `locate_text_surfaces`, `resolve_review`,
  `apply_patches` e `promote_fix`).
- **`projectSlug` opcional** em: `extract_archive`, `plan_extraction`,
  `extraction_coverage`, `build_glossary`, `translate_texts`, `review_translation`,
  `translate_texture`, `translate_textures_batch`, `texture_glossary_build`,
  `import_canva_texture`, `build_translation_patch`, `validate_patch`,
  `smoke_test_game` e `detect_engine`.
- **Fila unificada** `05_review/needs_review.json`: `validate_patch` (tag/placeholder/
  glossário/calque/PT-PT), `review_translation`/`translate_texts` (QA com
  severidade) e `texture_pipeline`/`batch_processor` (gate) gravam com
  `id = type|path|original|reason` (idempotente); `resolve_review` limpa os
  aprovados por `id` ou em bloco.
- **Memória de tradução**: `{version: 2, entries: {...}}`; só pares sem issues;
  `translate_texts` reaproveita e manda ao Ollama apenas o que falta. Chave
  `sha1(source)` no modo legado e `sha1(table\0field\0source)` com contexto
  (v0.13.0), para que termos curtos iguais em telas diferentes não colidam.
- **STATUS.md** atualizado em extração, glossário, tradução/QA, textura (single,
  lote, glossário, Canva), coverage, validação e build.

#### 1.1 Pipeline estruturado end-to-end (v0.13.0)

Registro canônico: `{table, id, field, node, source, pivot, kind}` (JSONL em
`01_extracted/` e `03_translated/`). Cada etapa foi refeita para carregar esse
contexto até a injeção:

| Etapa | O que mudou | Arquivos |
| --- | --- | --- |
| 01 superfícies | enumera 68 `TextAsset` + tabelas `MonoBehaviour`, classifica formato/idioma/`path_id`/bytes e grava `textSurfaces`; extração ganhou branch `UITable` com `--ui-lang` | `scripts/unity-locate-surfaces.py`, `scripts/monobehaviour_table.py`, `scripts/unity-extract*.py`, `src/extract-plan.js` |
| 02 glossário | candidatos por campo/domínio (`character`, `item`, `attribute`, `equipment`, `controls`, `ui`, `dialog`), `minCount` 1 p/ nomes próprios, `aliases` + `translate:false` e normalização pós-tradução | `src/translation-guide.js`, `src/textkit.js`, `src/translate.js` |
| 03 tradução | entrada estruturada (`{table,id,field,source,pivot}`), pareamento primário/pivô por `(base,id,field)`, irmãos (`name`/`description`/`detail`) no mesmo lote, retomada e chave contextual | `src/translate.js` |
| 04 texturas | `textureAssessment` no plano: UI 100% textual + 0 texturas candidatas ⇒ etapa de OCR `skip` | `src/extract-plan.js`, `src/textures.js` |
| 05 QA | severidades (`error` bloqueia), CJK/pontuação chinesa, `description`×`detail`, duplicata, `keys`/`keys2`, fronteira Unicode no inglês residual, `length-blowup` só em campo visual e por largura visível contra o orçamento medido em `core/qa_limits.json` (painel `tishikuang` 640×244 px + avanço 12,76 px ⇒ 50 colunas por linha × 6 linhas = 300; fallback 1,6x latino / 2,2x CJK sem slot medido); `validate_patch` audita o `.assets` do pacote e os glifos PT-BR | `src/textkit.js`, `scripts/unity-validate-build.py` |
| 06 build | reinjeção nativa (tamanho preservado, padding com espaços), árvore `patch/`, backup, MD5, `LEIA-ME_PTBR.txt` e `build_manifest.json` (`table→id→field→{hash,qa_status,injected,occurrences}`); `STATUS.md` derivado do manifesto | `src/tools.js`, `scripts/unity-textasset-patch.py`, `src/project-manager.js` |

**Validação real (Bloody Spell, projeto descartável `temp/projects-smoke`):**
`locate` = 239 arquivos varridos, 69 superfícies, 39.681 registros, 330 rótulos de
UI, 8 grupos paralelos, OCR dispensado; extração = 122.051 objetos / 66.985
strings; build com as 9 tabelas XML PT-BR + `UITable` = **12.583 strings em 10
tabelas**, `overflow 0`, `missingTables []`, MD5
`5d87a547fa570b1565d4473067113665` (idêntico ao artefato já validado no jogo);
auditoria do pacote = 1 `.assets`, 4.534 chaves, `cjk 0`, `missing 0`,
`mismatched 0`, fonte `ok` (Font asset bitmap cobre `á à â ã é ê í ó ô õ ú ü ç`).

#### 1.2 Telemetria, patches declarativos e promoção (v0.14.0)

| Camada | Arquivo | Papel |
| --- | --- | --- |
| projeto | `logs/events.jsonl` | telemetria append-only de todas as etapas |
| projeto | `logs/errors.jsonl` | espelho só de `severity: error` |
| global | `core/patches.global.jsonl` | normalizadores PT-BR universais |
| engine | `engines/<engine>/patches.engine.jsonl` | regras estruturais da engine (U+3000 etc.) |
| projeto | `05_review/patches.jsonl` | lore/personagens/itens do jogo |
| QA | `core|engines/<engine>|05_review/qa_rules.json` | checagens extras e supressão de falso positivo |
| glossário | `02_glossaries/glossary.json` / `core/glossary.base.json` | termos + `aliases` promovidos |

- **`src/logger.js`** — `logEvent`/`readEvents`/`summarizeEvents`/`openIssues`;
  schema fixo `{ts, project, engine, stage, severity, code, target, message,
  auto_fixed, suggested_action}`; `codeForIssue` mapeia kind de QA -> código
  (`E_CJK_RESIDUAL`, `E_FIELD_DIVERGENCE`, `E_ALIAS_DRIFT`, ...).
  `auto_fixed: true` fecha o erro correspondente; `syncProjectStatus` regenera o
  painel.
- **`src/patcher.js`** — `applyPatches` (cascata determinística, curinga `*`,
  `dryRun`, idempotência com detecção de “já aplicado”, `W_STALE_PATCH` quando
  `expected_hits > 0` e 0 ocorrências); roda sozinho antes de
  `review_translation` e de `build_translation_patch`.
- **Normalizadores de literalidade** — auditoria do corpus inteiro (5.639
  registros) e correção na camada declarativa: `GLOBAL_P005..P011`
  (`skill(s)`, `buff(s)`, `boss`, `dungeon(s)`) e `PROJ_P001..P005` no Bloody
  Spell (`灵虚教` → `Seita Lingxu`, `Faceless:`/`Invisível:` → `Sem Rosto:`,
  prefixo `Nome:`); as tabelas `03_translated/tables/*.xml` foram corrigidas no
  valor de atributo e no `<content>`.
- **`src/promote.js`** — `promote_fix` para `glossary_alias` (mescla aliases sem
  duplicar `source`), `normalizer_patch` (calcula `expected_hits` sobre os dados
  atuais e grava na camada), `qa_rule` (regra de QA/supressão) e `engine_adapter`
  (fixture em `tests/fixtures/<engine>/` + entrada no `ROADMAP.md`); sempre emite
  `I_FIX_PROMOTED` e atualiza o `STATUS.md`.
- **STATUS.md** agora traz `| Telemetria |` com total/erros/avisos/auto-corrigidos
  e uma seção **Erros abertos** (código + alvo + mensagem), além do MD5 do último
  build vindo do manifesto.

#### 1.3 Fontes: injeção de glifos PT-BR (v0.14.1–v0.14.2)

- **`scripts/unity-patch-font.py`** (UnityPy + Pillow + `fontTools` opcional):
  charset padrão PT-BR (`áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇºª«»—–…`) + varredura de
  `03_translated/*.jsonl`; flags `--game-dir`, `--out-dir`/`--project-slug`,
  `--donor-font`, `--charset`, `--font-names`, `--apply`/`--dry-run`,
  `--include-tmp`; JSON estruturado (`fonts`, `missing`, `injected`,
  `stillMissing`, `files` + MD5).
- **TTF embutida** (`m_FontData`): copia contorno + `hmtx` + `cmap` do doador
  (glifo composto expandido em subglifos, `scaleUpem` quando o UPEM difere),
  preservando os glifos originais — validado no `simkai` do Bloody Spell
  (28.510 → 28.540 codepoints, CJK intacto, acentos renderizando).
- **`Font` bitmap** (`m_CharacterRects` + `Texture2D`): desenha no atlas com
  Pillow, usa a faixa livre ou expande a altura para a próxima potência de 2
  reescalando os UVs; injeta `index/uv/vert/advance` ordenados. Validado no
  `font_small` do Bloody Spell: 7.756 → 7.779 rects, `font_coverage` 100% `ok`.
- **Métricas de acento (v0.14.2)**: `advance`/`vert.x` de todo acentuado já no
  `.assets` são realinhados aos da letra base antes de injetar (bitmap
  `m_CharacterRects`, TTF `hmtx`, TMP `m_Metrics`) e o glifo novo nasce com a
  métrica da letra base, não com a do doador; `fixedMetrics` no JSON/evento e
  operação idempotente. Validado no Bloody Spell: `Cenário`/`Essência` sem os
  buracos de célula CJK em 12 Font bitmap.
- **TMP** (`m_GlyphTable`/`m_CharacterTable`/`m_FaceInfo` + atlas): experimental
  (só com `includeTmp`), sem fixture real de jogo.
- **Segurança**: abre o `.assets` do jogo em leitura (com `.resS` junto, senão o
  atlas Alpha8 vem vazio) e grava só em `06_build/` espelhando a estrutura do
  jogo, com `.bak`; `validate_patch` recomenda `patch_font(projectSlug)`
  (`artifact.fontRecommendation`) quando faltar glifo.
- **Limitações**: SDF multi-channel customizado e fontes protegidas/ofuscadas
  podem precisar de ajuste manual; sem `fontTools` o caso TTF só substitui
  fontes pequenas (nunca uma CJK grande); atlas bitmap salvo inline cresce o
  `.assets` (~+4 MB por atlas 2048²).

#### 1.4 Rótulos serializados de cena (v0.14.3)

- **`scripts/unity-scene-labels.py`**: as cenas (`level*`) guardam texto de
  `UILabel` como `u32(tamanho) + utf-8`, fora de `TextAsset`/`MonoBehaviour`.
  `find_labels` varre as faixas ao redor de componentes de UI
  (`UnityEngine.UI.*`, `TMPro.*`, `NGUI`, janela de 8 KB) e filtra por frase/
  atalho (`:`), descartando pinyin, nomes de prefab/osso, nomes de tipo e
  diálogo CJK; cada rótulo vira `table=<cena>`, `id=0x<offset>`,
  `field=label`, `kind=scene-label` (com `strlen`/`data_off`).
- **Extração**: `unity-extract-all.py --scene-labels` emite esses registros no
  mesmo JSONL dos `level*` (o passo 2 do `plan_extraction` já inclui a flag).
- **Reinjeção**: `--values/--report` reescreve cada slot no mesmo número de
  bytes (padding de espaços), valida o prefixo `u32` e o `source`, reporta
  `applied`/`unchanged`/`missed`/`overflow` e emite `--emit-records` do
  resultado; `build_translation_patch` copia a cena para `06_build/patch/`,
  faz backup, marca   `injected` no manifesto e expõe `artifact.scenes`.
- **Varredura em lote (v0.14.4)**: prefixo `u32` achado por regex C na faixa
  (com `_near()` por `bisect` na vizinhança) e cena sem marca de UI devolvendo
  lista vazia; as 199 cenas do Bloody Spell varrem em ~3 min, 175 rótulos em
  22 cenas (`level0` 3, `level61` 2, `level191` 3, `level196` 18, `level198` 1,
  `level4`/`level48` 32 cada, o resto `LOD Module 2.0`, nome de módulo).
- **Validado no Bloody Spell**: 32 rótulos por cena (`level4`/`level48`), 31
  pares do tutorial casados, 0 falso positivo; reconstruindo a cena inglesa e
  reinjetando pelo pipeline novo o MD5 volta idêntico ao arquivo em jogo
  (202.719.864 B e 199.151.452 B).
- **Limitações**: rótulos de uma palavra (sem espaço/`:`) e textos com
  parênteses ficam fora do filtro (o raw sweep ainda os registra, mas sem
  `table/id/field`); cena sem nenhuma marca de componente de UI devolve lista
  vazia (sem `UILabel` não existe rótulo a extrair).

#### 1.5 Dicas de carregamento das cenas (v0.14.5)

- **Problema**: as dicas de carregamento (`提示：…`) usam o mesmo slot
  `u32 + utf-8` das cenas, mas o texto é `zh` — o filtro de rótulo descarta CJK,
  então a extração não as registrava e um build do zero perdia a tradução (no
  Bloody Spell elas só estavam em PT por um script avulso em `temp/`).
- **Extração**: `find_tips` (blob inteiro, prefixo `提示`, valida o `u32`
  anterior e decodifica o slot) e `tip_records` em
  `scripts/unity-scene-labels.py`; `scene_records` junta rótulos + dicas e é o
  que `unity-extract-all.py --scene-labels` grava (`kind=loading-tip`,
  `node=tip`, `field=label`, `table=<cena>`, `id=0x<offset>`, `data_off`).
  `--no-tips` desliga só as dicas.
- **Build**: sem tool nova — `readStructuredTranslations` já lê
  `03_translated/loading_tips.jsonl` e o passo de cena reinjeta por
  `table/id/source` com padding de espaços; faltava a extração produzir os
  registros.
- **Teste 61**: cena sintética (âncora de UI + rótulo + dica) → 1
  `scene-label` + 1 `loading-tip` com `data_off` = offset do `id`;
  `--no-tips` devolve só o rótulo; o build reescreve só o slot da dica no mesmo
  tamanho, sem `提示` no patch, cabeçalho intacto, `applied=1` e `injected` no
  manifesto.
- **Validado no Bloody Spell**: 838 ocorrências, 10 textos únicos em 94 cenas,
  com os **mesmos offsets** do `loading_tips.jsonl` (0 cena divergente, 0,1 s
  nas 94 cenas). Dica já traduzida não é reencontrada (perdeu o prefixo `提示`),
  mas o build a reinjeta pelo `id/source` do JSONL.

#### 1.6 Listas de opções do Modo Foto + rótulos encurtados (v0.14.6)

- **Problema**: as listas do Modo Foto (poses, danças, músicas, filtros, cores)
  são arrays em `MonoBehaviour` no formato `u32 + utf-8 + padding4 + 12 bytes`
  por item — fora de `TextAsset` e de tabela chave→idioma. Nenhum dos dois
  caminhos as cobria, então um build completo as perdia (estavam em PT só por
  script avulso em `temp/`); os rótulos de tabela encurtados
  (`photo_mode_labels.jsonl`) também não chegavam ao build (caíam no caminho de
  `TextAsset`).
- **Extração**: `scripts/photo_option_lists.py` — `find_lists` (cadeia de itens
  com `_next_item` = `align4(fim) + 12`, recuo para o primeiro item, mínimo 3)
  e `list_records` (`table=<m_Name ou PhotoMode>`, `id=<path_id>:0x<offset>`,
  `field=option`, `kind=photo-option`, `slot` = bytes de texto, `list` =
  `0x<offset>` do início). Objeto que é `UITable` é ignorado, porque uma linha
  de tabela tem a mesma forma (`skip_tabular`). Entra em
  `unity-extract.py:monobehaviour_records` (sem flag nova).
- **Build**: `unity-textasset-patch.py` ganhou um terceiro destino além de
  `TextAsset` e tabela: `patch_option_lists` reescreve o slot do offset no
  mesmo número de bytes (padding de espaços, u32 inalterado, objeto do mesmo
  tamanho), reporta `applied`/`overflow`/`missed` e valida recarregando o
  `.assets`. `group_values` agora separa `photo-option` por offset e roteia
  `keyed-row`/`photo-mode-label` para a tabela (rótulo encurtado volta pelo
  `ui_<lang>`).
- **Teste 62**: fixture sintética (lista de 4 opções + tabela chave→idioma) →
  `id`/`slot`/`kind`, patch preservando tamanho, `overflow` e id ausente
  reportados, extração via `structured_records`, `UITable` não virando opções e
  os três destinos do `group_values`.
- **Validado no Bloody Spell**: 179 opções em 10 `MonoBehaviour`
  (poses 35, danças 68, músicas 27, filtros/cores 49) + 4 rótulos encurtados —
  `resources.assets` patchado com **183/183 injetados**, `overflow=0`,
  `674.584.520 B` preservados.
- **Limitações**: lista com menos de 3 itens fica fora do detector (as 5 listas
  de 3 itens conhecidas entram porque têm exatamente 3); o `id` depende do
  `path_id` do objeto, então um `.assets` reescrito por outro writer pode mudar
  o par.

#### 1.7 Tradução em 2 fases + 3 blindagens (v0.14.7)

- **Pipeline padrão de `translate_texts`**: extrai `<falante>：` antes de
  mascarar (o modelo vê só o corpo; o nome canônico PT-BR volta no pós),
  mascara tags/placeholders/quebras (`__PH_n__`), faz a Fase 1 de rascunho fiel
  com `ali6parmak/hy-mt1.5:latest` (`temperature 0.1`), descarrega o modelo
  (`keep_alive: 0`) e faz a Fase 2 de polimento com `qwen3.5:9b`
  (`temperature 0.3`, `num_ctx 3072`) em janelas de até 6 falas do mesmo
  `table/id`. `pipelineMode: "single"` faz passe único e é o fallback quando
  um gerador é injetado (testes/offline).
- **Blindagem 1**: homófono `这一代` → `这一带` quando não é "esta geração"
  (`(?![人代])`) antes da Fase 1 + glossário base ZH com controles
  (`右摇杆`/`左摇杆` → analógico direito/esquerdo) e entidades (`无面`,
  `苏夜锦`, `灵虚教`, `嗜血印`, `小鲤`, `上河村`), sem sobrescrever o glossário
  do projeto.
- **Blindagem 2**: toda linha com `<color=` passa pela Fase 2; o prompt manda
  manter dentro da tag só o termo destacado; `cleanTagEdges` remove espaços
  das bordas internas e `fixHighlightTags` devolve o termo do glossário para
  dentro da tag quando o modelo a esvazia (`<color=...>e</color>` → termo).
- **Blindagem 3**: o prompt de polimento exige 1ª pessoa do singular para
  sujeito oculto (`苏夜锦：终于出来了` → "Yejin: Finalmente saí"), sem inventar
  metáfora ausente no original.
- **Estrutura/telemetria**: `structureStatus` recusa saída só com tokens,
  reparo estrito + `segment_split` reconstroem o `\n` na posição, CJK residual
  contado, aliases case-insensitive, `translate_resume.json` gravado a cada
  janela e `I_TRANSLATE_BATCH` com fases/unload/reparos.
- **Smoke real (Ollama, 22,9 s)**: `Dialog:20001#0`, `20006#0`, `11002#0`,
  `11007#1`, `11016#0` e `MsgTips:miniGame_use1Page#0` — 0 CJK, tags/`\n`/`×1`
  preservados, `unload.ok`, sem reparo pendente após o guard de tag.

### 2. Pipeline de texturas (`scripts/textures/`)

| Arquivo | Papel |
| --- | --- |
| `comfy_server.py` | ciclo por chamada: sobe com GPU, espera `/system_stats`, libera VRAM (`POST /free`) e encerra a árvore (`taskkill /T`) |
| `setup_comfy_models.py` | garante `models/inpaint/big-lama.pt` (HF), API e GPU |
| `comfy_inpaint_workflow.json` | workflow API LaMa (sem diffusion), leve para 8 GB |
| `ocr_and_style.py` | PaddleOCR (polígonos, CUDA), cor/sombra, fallback `qwen3-vl:8b`, `validate_clean()`, **núcleo visual**: `build_mask_refined` (traços AND polígono), `select_blocks` (manchete), `classify`/`background_metrics`, `sample_art_style` e `render_styled_text` |
| `texture_pipeline.py` | DDS/TGA+Alpha → perfil (`--style-mode`) → máscara poligonal → inpaint → gate → render UI ou estilizado; `--project-slug/--project-dir` resolvem `pt/`, `clean/` e a fila |
| `batch_processor.py` | lote com `.done` (`caminho<TAB>perfil`)/`summary.json` em `checkpoints/`, `clean/` e fila; `--project-slug`, `--style-mode` |

Extratores: `unity-extract.py`, `unity-extract-all.py` e `raw-strings-sweep.py`
aceitam `--project-slug` (saída em `01_extracted/`).

### 3. Regra anti-sobreposição — 3 níveis

1. **Fluxo**: `*_clean.png` nasce do inpaint antes de qualquer letra.
2. **Código**: `render_translation()` levanta `RESIDUAL_TEXT` sem
   `clean_validated=True`; residual → dilata e repete (até 2×) ou `needs_review`.
3. **Testes**: `npm test` prova o bloqueio e valida o workflow LaMa sem GPU.

### 4. ComfyUI por chamada (GPU-first)

- `translate_texture`: sobe no início, desce no fim (VRAM via `/free`).
- `translate_textures_batch`: 1 sessão por chamada de lote.
- Instância do usuário é reusada e não derrubada (`COMFYUI_SHUTDOWN=auto`).
- Flags: `--listen 127.0.0.1 --port 8188 --disable-auto-launch
  --preview-method none --gpu-only` (+ `COMFYUI_ARGS`).

### 5. Validação executada

- `npm test` — **58/58**, incluindo:
  - `init_project`/`select_project`/`list_projects` (ativo, rascunho com 75
    termos, `glossary.json` vazio, resumo e contagens);
  - dois projetos simultâneos com isolamento de glossário, traduções e fila;
  - `detect_engine + projectSlug` cria `project.json` com engine e não rouba o ativo;
  - `validate_patch` grava `type/reason/path/original` em `05_review/`;
  - memória de tradução por `sha1`, só aprovados, sem duplicar e com lookup;
  - `--project-slug` presente/parseável nos scripts Python;
  - `STATUS.md` só pelo JS (Python `--status` byte a byte read-only);
  - gate anti-sobreposição, workflow LaMa, `comfy_server`, extração sem perda;
  - **v0.12.0**: `build_mask_refined` sem vazamento de pixels claros fora do
    polígono do OCR, `select_blocks` ignorando selo/emblema, `classify` +
    `render_styled_text` (perfil e render PT-BR com contorno), `accept_gate`
    (degenerate-clean só em arte escura) e render bloqueado nos 3 perfis.
  - **v0.13.0** (12 novos, 40–51): `TextAsset` estruturado (XML/CSV/JSON com
    `id`/campo/`node`), tabela `MonoBehaviour` (`ui_en`, patch do mesmo tamanho),
    extração `UITable` ao lado do `TextAsset`, glossário por domínio com
    `aliases`/`translate:false` (inclui teclas `LB`/`Shift`), memória contextual +
    lote com irmãos e prompt primário/pivô, `translate_texts` estruturado (lote por
    `id`, retomada sem tokens), QA estrutural sem falsos positivos,
    `review_translation` com severidade + `resolve_review`, `build_translation_patch`
    com manifesto + `LEIA-ME` + `STATUS` derivado, `validate_patch` sobre o artefato,
    cobertura de glifos (cmap TTF: `ç`/`ã` presentes) e reinjeção `TextAsset` a seco.
  - **Bloody Spell (v0.13.0)**: pipeline real em projeto descartável — 69
    superfícies, 330 rótulos de UI, OCR dispensado, 12.583 strings injetadas em 10
    tabelas com `overflow 0` e auditoria `ok` (0 CJK, 0 divergência, fonte cobre
    os acentos).
  - **v0.14.0** (4 novos, 52–55): `events.jsonl`/`errors.jsonl` com schema
    completo (10 campos), `openErrors` fechando com `auto_fixed` e `STATUS.md`
    com métricas de eventos; `applyPatches` em cascata (global + projeto batendo,
    `dryRun` sem gravar, segunda execução sem alterações e sem staleness,
    `W_STALE_PATCH` para regra obsoleta); `promote_fix` com `glossary_alias`
    mesclando aliases (`Invisível`+`Oculto` sem duplicar), `normalizer_patch`
    calculando `expected_hits: 2`, `qa_rule` de engine suprimindo `keys-format`
    no `review_translation`; `engine_adapter` gravando fixture + entrada no
    `ROADMAP.md` (restaurado ao fim do teste).
  - **v0.14.1** (3 novos, 56–58): `patch_font` — CLI/`--dry-run` (charset PT-BR +
    traduções, JSON estruturado, `.assets` do jogo intocado), injeção em `Font`
    bitmap sintético (glifos `ç ã õ á é` com tinta no atlas, cobertura
    `partial` → `ok`, atlas cheio expandido 32→64 com UVs reescalados) e guardas
    da tool MCP (gameDir só leitura, nada de `.assets` em `06_build` sem fonte
    válida, evento `W_FONT_MISSING_GLYPH`, `fontPatchHint`).
  - **v0.14.2** (1 novo, 59): métricas de acento — `á` gravado com célula CJK
    (21/3) volta a 12/1 da letra base sem injetar nada, `ã` novo nasce com 12/1,
    `--dry-run` só reporta `metricDrift` sem tocar no `.assets` e a segunda
    execução não altera nada (idempotente).
  - **v0.14.3** (1 novo, 60): rótulos de cena — extração `scene-label` (ids por
    offset, decoy "Shangyi" filtrado), `plan_extraction` com `--scene-labels`,
    build reinjetando com padding no **mesmo tamanho**, `overflow` preservando
    o original, manifesto marcando `injected` só do que coube, `artifact.scenes`
    e `injection.scenes`.
  - **v0.14.4** (0 novo, 60): varredura em lote dos rótulos — prefixo `u32` por
    regex C (era laço byte a byte) e `_near()` por `bisect`; cena sem âncora de
    UI devolve vazio. 199 cenas em ~3 min (antes ~2 h), 32/32 rótulos do
    `level4`/`level48` com ids idênticos antes e depois da troca.
  - **v0.14.5** (1 novo, 64): dicas de carregamento (`提示`) extraídas no mesmo
    slot dos rótulos (`kind=loading-tip`, `--no-tips` para isolar a UI) e
    reinjetadas pelo build; fixture com âncora de UI + rótulo + dica cobre
    extração, `data_off`, `--no-tips` e patch no mesmo tamanho.
  - **v0.14.7** (3 novos, 68): pipeline 2 fases no `translate_texts`
    (rascunho → unload `keep_alive: 0` → polimento por `table/id`), falante
    extraído/restaurado, homófono e glossário base ZH, `<color>` forçado na
    Fase 2 com bordas limpas e termo devolvido para dentro, 1ª pessoa em
    sujeito oculto e `segment_split` do `\n`; testes 63–65 + smoke real dos 6
    IDs críticos (0 CJK, tokens/tags 100%).
  - **v0.14.6** (1 novo, 65): listas de opções do Modo Foto extraídas por
    `photo_option_lists` (`kind=photo-option`, `id=<path_id>:0x<offset>`) e
    injetadas pelo terceiro destino do `unity-textasset-patch.py`, com
    `photo-mode-label` de volta na tabela; fixture cobre extração, patch com
    padding, `overflow`, id ausente e os três destinos de `group_values`.
- `node --check` em todos os módulos alterados e `py_compile` nos 6 scripts — OK.
- **Ciclo real do ComfyUI** (RTX 2060 SUPER 8 GB): `--status` detectou GPU/entry/
  venv; `--start` subiu com `--gpu-only` (pid 28212) e a API respondeu; `--stop`
  encerrou a árvore e a porta 8188 ficou sem resposta.
- **Inpaint ponta a ponta (v0.10.1)** — textura real da Bellatia
  (`ocr_png/Dialog__T_Button_Ok_168x61_.png`, “Confirm”): OCR 0.9999 → máscara
  dilatada → LaMa no ComfyUI (GPU) → gate `paddleocr-recheck` `clean: true`
  (OCR da limpa `[]`) → “Confirmar” 0.9999 em `projects/bellatia/04_textures/pt/`.
  **54 s** na chamada inteira (subir + derrubar o ComfyUI incluídos).
- **Deps Python** (`tools/env`, 3m34s): paddleocr 3.7.0 + paddlepaddle 3.3.1,
  opencv, huggingface_hub 2.4, UnityPy 1.25.4. **`big-lama.pt`** 196 MB
  (205.669.692 B) baixado em ~90 s da release oficial do IOPaint.
- Correções necessárias para o teste passar: `class_type` real do nó
  (`LaMaInpainting`, `image`/`mask`, `dilate: 0`), upload multipart com
  `type=input` (o ComfyUI devolvia 500 com `mask`), PaddleOCR 3.x com
  `enable_mkldnn=False` (bug de oneDNN no Windows/CPU) e parsing
  `rec_texts/rec_polys`, RGBA composto sobre a cor opaca antes do inpaint e
  render com `anchor="lt"`.

### 6. Comparativo de inpaint e config adotada (v0.10.1 → v0.11.0, 2026-11-26)

Mesma textura (`en_NewGame.png`), mesma placa/máscara (32,5%), mesmo ComfyUI:

| Configuração | Tempo | OCR residual | Resultado visual |
| --- | --- | --- | --- |
| **Crop+Stitch + LaMa** (blend 4) | 4,0 s | nenhum | **melhor**: pincel íntegro, sem emenda |
| Crop+Stitch + MAT (blend 4) | 4,0 s | nenhum | bom, emenda retangular sutil |
| Crop+Stitch + MAT (blend 32, padrão) | 4,0 s | “rea”, “em:te” | franja colorida nas letras |
| MAT Places512 fp16 | 2,0 s | nenhum | bom, miolo liso |
| LaMa big-lama | 4,5 s | nenhum | bom, miolo liso/borrado |
| LaMa + Refiner (fplu) | 4,0 s | nenhum | **igual ao LaMa**: diff ≤4/255 em 5 px (refino sem efeito) |
| SDXL 1.0 + Fooocus, denoise 1,0 | 54–61 s | nenhum | alucinou objetos coloridos |
| SDXL 1.0 + Fooocus, denoise 0,45 / 0,55 / 0,65 | 36–51 s | 0,45 ainda lê “clow Cama” | manchas coloridas nas 3; inútil para UI plana |

- Instalado para o teste: `C:\ComfyUI\custom_nodes\comfyui-inpaint-nodes` (Acly) +
  `models/inpaint/{MAT_Places512_G_fp16.safetensors, fooocus_inpaint_head.pth,
  inpaint_v26.fooocus.patch}` + `models/checkpoints/sd_xl_base_1.0.safetensors`
  (~4 min de download a ~45 MB/s, 8,4 GB no total).
- **Depois do veredito** foram apagados: `sd_xl_base_1.0.safetensors` (6,5 GB),
  `inpaint_v26.fooocus.patch` (1,3 GB), `fooocus_inpaint_head.pth` e o custom node
  `comfyui_lama_with_refiner` → **7,8 GB liberados**. Permanecem `big-lama.pt`,
  `MAT_Places512_G_fp16.safetensors`, `comfyui-inpaint-nodes` e
  `comfyui-inpaint-cropandstitch`.
- Conclusão: **Crop+Stitch + LaMa** reconstrói melhor (contexto ampliado e emenda
  só na área mascarada); MAT puro é o mais rápido e serve de fallback. Denoise
  0,45–0,65 **não** salva o Fooocus. LaMa+Refiner é inócuo nesta escala.
- `comfyui_lama_with_refiner` precisou de 2 patches locais para rodar em GPU
  (`np.pad` em tensor CUDA em `nodes.py`; `numpy()` no retorno em `util.py`).
  Ambos marcados com `# PATCH LOCAL`.
- `ComfyUI-Inpaint-CropAndStitch` instalado; parâmetro que importa neste caso é
  `mask_blend_pixels` (32 gera franja; 4 fica limpo).
- Licença MAT: `cc-by-nc-4.0` (não comercial).
- Causa do mau resultado anterior: a máscara era a **bbox inteira** (57,9%); com
  máscara nos traços das letras (32,5%) os três limpam sem fantasma.
- Evidência: `temp/compare/comparativo-final-2x.png` + PNGs por configuração em
  `temp/compare/` e métricas em `temp/compare/results.json`.

#### 6.1 Configuração adotada no pipeline (v0.11.0)

- `comfy_inpaint_workflow.json` agora é `InpaintCropImproved` → `LaMaInpainting`
  → `InpaintStitchImproved` (`mask_blend_pixels: 4`, `mask_expand_pixels: 2`,
  saída 512). Fallback sem o pacote: `TEXTURE_DISABLE_CROP_STITCH=1` usa
  `comfy_inpaint_workflow_direct.json` (LaMa puro).
- `build_text_mask()`: máscara dos traços (mediana da borda do polígono + limiar
  de distância de cor + dilatação), com fallback para a bbox se cobrir >75%.
- RGBA: composição sobre **branco** para o inpaint e **descomposição** por pixel
  (`RGB = (C − (1−α)·branco)/α`, α ≥ 0,35) antes do render; antes a “placa” era a
  cor mediana opaca, o que tingia o pincel e escondia o texto do OCR.
- Verificado no caso que antes falhava: `en_NewGame.png` → gate `paddleocr-recheck`
  `clean: true`, OCR da limpa `[]`, “Novo Jogo” renderizado, pincel intacto, 56 s.
  Regressão do botão verde: “Confirmar”, `clean: true`, 55 s.
- `npm test` **37/37**. Não revalidado: texturas grandes, outras artes do jogo.

#### 6.2 Lote real 1 na Bellatia (v0.11.1, 10 texturas)

Manifesto `temp/workspace/manifest-bellatia-1.json` (10 artes variadas de 612 PNGs).
Resultado: **5 passaram no gate e 5 foram para `05_review/`**.

| Textura (tipo) | Gate | Observação |
| --- | --- | --- |
| `Dialog__T_Button_Ok` (botão chapado) | passou | “Confirmar” |
| `en_NewGame` (pincel P&B) | passou | “Novo Jogo” |
| `T_Tap_Active_Step1` (aba) | passou | “Etapa 1” |
| `T_Button_Refresh` (botão + ícone) | passou | “Renovar”, ícone “G” preservado |
| `T_Mark_QuestComplete` (stamp 2 linhas) | passou | “Ver Resultado” |
| `T_TextEffect_Failed` (texto + espada, fundo preto) | passou | “Desafio Falhou” |
| `T_Title_AutoDungeon` (logo ornamentado) | passou | letras douradas decorativas ficam parcialmente atrás do ornamento |
| `T_Button_Start_269x73` (botão + ícone roxo) | **falso positivo** | clean correto; OCR leu “ERS” no ícone (conf 0,61) |
| `T_Text_RequestStart` (texto-chama em fundo preto) | falhou | texto É a arte → clean preto, gate `degenerate-clean` |
| `T_Text_No1BattleStart` (idem) | falhou | idem |
| `T_Effect_MissionBigSuccess` (efeito luminoso com tipografia) | falhou | OCR leu “sans” e não viu “Success” → residual |
| `T_Bg_WorldMap` (mapa 4K, 9 nomes) | falhou | nomes ainda legíveis após inpaint |

- **Bugs corrigidos nesta rodada:** (1) o pipeline lia só `texture_glossary.json`
  e ignorava o glossário curado do projeto → agora
  `load_glossary_doc(texture_glossary, glossary.json)` mescla os dois;
  (2) OCR devolve “See”/“Result” como blocos separados → glossário ganhou
  entradas por palavra.
- Tempo: ~10 s por textura pequena; o mapa 4K sozinho levou ~6 min (OCR da
  imagem inteira + inpaint). Lote completo ≈ 11 min com 1 subida de ComfyUI.
- **Tipos de arte que ainda exigem máscara/render manual:** texto que É a arte
  (glow/chama sobre preto, aditivo), efeito luminoso com tipografia fundida,
  texto repetido em arte pintada grande (mapa) e logo ornamentado com letras
  fundidas ao ornamento.

#### 6.3 Gate v2 (v0.11.2): ícone ignorado, comparação com o original, sombra 3D

Problemas: `T_Button_Start` era **falso positivo** (OCR leu “ERS” no emblema,
conf 0,61) e o logo era **falso negativo** (letras douradas + sombra ficavam).

- **Gate em 3 camadas** (`validate_clean`): (1) deteccao fora dos poligonos
  originais = icone/emblema → ignorada; (2) dentro da area, so rejeita se o texto
  for relacionado ao original (substring ou similaridade ≥0,7) ou conf ≥0,85 —
  ruido sem relacao e registrado em `ignored`; (3) **estrutura na mascara salva**
  (`*_clean.png.mask.png`): se ≥35% das bordas nitidas do original continuam
  nitidas na limpa, reprova (`pixels-preservados`). O criterio por igualdade de
  pixel foi descartado (fundo liso dava falso positivo).
- **Máscara com margem de sombra** (`build_text_mask`): bbox cresce 6% nas
  laterais, 5% acima e **22% abaixo** antes da deteccao de tracos — a sombra/
  extrusao 3D das letras ficava fora do recorte do OCR e sobrevivia ao inpaint.
- **Auto-fit por largura** no render: palavra unica longa (“Treinamento”) era
  cortada na borda porque o loop so reduzia pela altura.
- Revalidado nos 10 PNGs: **8 passam** (Ok, NewGame, Start, Title, Tap, Refresh,
  Mark, TextEffect) e **2 continuam reprovando** (MissionBigSuccess por OCR
  “Success”; WorldMap com ratio 0,47). Sintetico: texto intacto reprova por OCR e
  por pixels (ratio 1,0); fundo limpo em gradiente passa (ratio 0,0).

#### 6.4 FLUX.1 Kontext dev (GGUF Q4_K_S + T5 FP8) para texto-arte — testado

Caso onde o texto É a arte (glow/chama sobre preto), que o inpaint não resolve.
Modelo de edição por referência (`ReferenceLatent`), 20 passos, guidance 2,5.

- Baixado em `C:\ComfyUI\models\`: `diffusion_models/flux1-kontext-dev-Q4_K_S.gguf`
  (6,4 GB), `text_encoders/t5xxl_fp8_e4m3fn.safetensors` (4,6 GB) e
  `clip_l.safetensors` (235 MB); VAE `ae.safetensors` já existia (320 MB).
  Total novo: **~11,2 GB**.
- `T_Text_RequestStart` (900×128) → “Iniciar Coleta” em letras laranja 3D no
  mesmo estilo → **funcionou** (OCR interno leu “Iniciar Colerd”, mas o visual
  está correto; 576 s).
- `T_Text_No1BattleStart` (1024×128) com “1ª Batalha” → **falhou no token**:
  saiu “The Bst Battle Start” (perdeu o “1” e o ordinal “ª”; 888 s).
- Custo real em 8 GB: **~10–15 min por textura** (6,5 GB de UNet + 4,7 GB de T5
  com offload; ~38 s/passo). Licença FLUX.1 dev/Kontext: **não comercial**.
- Veredito: **bom para palavras comuns** em português preservando o estilo;
  **não confiável para tokens curtos/ordinais/números** — nesses casos renderizar
  o número em separado ou repetir com outro seed e validar o OCR.
- Nada disso entrou no pipeline (é teste isolado em `temp/compare/run_kontext.py`,
  resultados em `temp/compare/kontext-results.json`).

#### 6.5 Qwen-Image-Edit-2511 — descartado e removido (v0.11.5)

Testado em 3 texturas: preserva bem o estilo (letras laranja 3D, brilho, fundo) e
acerta o ordinal “1ª”, mas **erra vogais** em todas (“Inidar Coleta”, “Inanar
Coleta”, “Batalho”) e leva **245–552 s por textura** com `--lowvram` em 8 GB.
Pesado e lento demais para traduzir lote → **removido do projeto**:

- pesos `qwen-image-edit-2511-Q3_K_S.gguf` (8,7 GB),
  `qwen_2.5_vl_7b_fp8_scaled.safetensors` (8,8 GB) e LoRA Lightning 8 steps
  (0,8 GB) — 18,3 GB liberados;
- harness `temp/compare/run_qwen_edit.py`, `qwen-edit-results.json`, PNGs e logs.
- O VAE órfão `qwen_image_vae` (0,24 GB) também foi apagado: nenhum modelo
  Qwen ficou no ComfyUI (total liberado: **18,6 GB**).

#### 6.6 Arquitetura de texturas incorporada ao pipeline oficial (v0.12.0)

O laboratório `scripts/textures/test_texture_lab.py` validou o fluxo
**Crop+Stitch + LaMa + tipografia estilizada** (OCR `similarity 1.0`, ~5,5 s de
inpaint, arte ao redor preservada) e o núcleo visual passou a viver no pipeline
oficial, sem cópias duplicadas:

- **`ocr_and_style.py`** — funções oficiais novas: `build_mask_refined()` (traços
  por limiar adaptativo + **AND** na máscara poligonal do OCR, margem 5% nas
  laterais/topo e 20% na base, dilatação ímpar `max(5, min(13, dilate))`),
  `select_blocks()` (manchete = blocos com altura ≥75% do maior),
  `background_metrics()`/`classify()` (`ui_clean`/`art_phrase`/`art_title` por
  luminância, desvio e contraste), `sample_art_style()` (preenchimento **interno**
  erodido, gradiente `fill_light→fill_dark` quando |Δ| ≥ 10, contorno quantizado
  saturado, sombra e grão) e `render_styled_text()` (supersampling 2×,
  `stroke = max(2, int(font.size*0.042))`, anel `stroke*2`, halo
  `GaussianBlur(0.035·size)` com alpha 85, word-wrap).
- **`texture_pipeline.py`** — `--style-mode auto|ui_clean|art_phrase|art_title`
  (padrão `auto`); `dilate` 13 em arte e 6 em UI; `render_translation()` continua
  bloqueando sem `clean_validated=True` e despacha para `render_styled_text()`
  (arte: blocos unidos numa manchete, na bbox do OCR) ou `render_ui()` (UI);
  `accept_gate()` aceita `degenerate-clean` **só** em arte com fundo escuro/plano;
  o JSON de retorno traz `style_mode`, `style_mode_requested`, `classification`,
  `source_match`, `render` e `degenerate_accepted`.
- **`batch_processor.py`** — `--style-mode` repassado a cada textura; `.done`
  grava `source<TAB>style_mode` (o resume continua comparando só o caminho) e
  `summary.json` guarda o retorno completo (perfil + estilo amostrado).
- **`src/textures.js` / `src/index.js`** — `styleMode` opcional em
  `translate_texture` e `translate_textures_batch` (validado contra os 4 valores e
  repassado como `--style-mode`); retorno inclui `style_mode`.
- **`test_texture_lab.py`** — sem cópias: importa `build_mask_refined`,
  `select_blocks`, `classify`, `sample_art_style`, `render_styled_text`,
  `fit_text`/`line_px`/`load_font`/`union_box` de `ocr_and_style.py` e `render_ui`
  de `texture_pipeline.py`.
- **Bug corrigido no caminho**: quando os glifos ocupam a maior parte do recorte,
  o percentil 72 do limiar adaptativo empata com o pico e a máscara saía vazia;
  agora o limiar cai para metade do pico nesse caso.

**Verificado (na época; hoje `npm test` 54/54):** **41/41** (37 existentes + 4 novos, sem GPU: máscara sem
vazamento para arte fora do OCR, seleção de manchete, `classify` +
`render_styled_text` renderizando PT-BR, `accept_gate` e render bloqueado nos 3
perfis); `py_compile` nos 4 scripts e `node --check` em `textures.js`/`index.js`.
**Não verificado nesta rodada:** execução com GPU/ComfyUI sobre texturas reais — a
validação visual (`T_Text_MissionBigSuccess`, OCR 1.0) é do laboratório, antes da
consolidação.

