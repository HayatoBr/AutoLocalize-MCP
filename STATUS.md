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
**Bloody Spell:** pacote de offsets de 25/12/2026 (151 arquivos) aplicado em
`C:\Program Files (x86)\Steam\steamapps\common\BloodySpell` (`applied 85554`,
`failed 0`, `problems []`; `--verify-only`: `85554 unchanged`, `failed 0`) com a
correcao das falas de cena (`scripts/unity-scene-dialogs.py`: mantem o `u32`
original do slot e preenche o resto com espacos; o `u32` menor deslocava
`heibian`/`talkobj1..6`/`xuzhangpd` em `juqing_duihua` e causava o crash em
`load_xu`/`level50`). MD5 no build e no jogo: `resources.assets`
`ebbacbfa91aece1e3795a4f252e0c008`, `sharedassets0.assets`
`717dd06f415cd0be330264aea8f8e566`, `sharedassets1.assets`
`7aecd66dd0dd0dc6c5483e63f842cc30`, `sharedassets2.assets`
`bd5f3cfaafb16a8bcc5ae4c5014acb48`, `sharedassets24.assets`
`5e049098ba6198ac0707b6498e1b00e3` (rotulo `巫狰之心` -> `Coração Wu`, 2
ocorrencias; backup pristino `aac202db1ef3ed61cd8ae95ab5c95ec1`), `level50`
`18154aa89572abce3a20d71217d2a163` (pristino `350c2699b69b052790de02e7f76fdf94`),
`BloodySpell_Data/Managed/Assembly-CSharp.dll`
`3b3ce61a0db1f49227866079d7e76036` (remount do `#US` restrito a operandos
`ldstr`; `RemoveRange` e os streams de metadados intactos). `patch_offsets.jsonl`
15.650.472 B, 85.554 entradas, MD5 `9e287ebb779ecf0193fd880826bd5890`; zip
`06_build/bloodyspell_PTBR_offsets.zip` MD5 `4fb231988e35c511cf7c1eb05dda8e65`.
Instalador NSIS recompilado em 25/12 depois da correcao (`mode offset`, 151
`.pat` = 79.563.375 B, 25.661.777 B, `ok:true`, MD5
`daa25f91db3420060f07255b080205ed`; copia em `06_build/release/`); os `.pat`
principais (DLL, `level50`, `resources.assets`, `sharedassets0/1/2/24`, DLL do
GameServer) aplicados ao pristino em pasta temp reproduzem os MD5 do build. ZIP
`release/bloodyspell_PTBR_v1.0.zip` (25.439.199 B, MD5
`962b8482bf3bbf91506104cc51b2c4d3`, exe + LEIA-ME 5.122 B), `release/LEIA-ME.txt`
(MD5 `7f2a90bf948e0a1348feb0c4ea57a0ed`) e `POST.md` (MD5
`9924fd6bbc2fc3124587ec06668ecdf6`) regenerados com o exe novo. Heap `#US`
remontado (mapa 610) e 23 rotulos novos (`assets-ui`, inclui
`sharedassets24.assets`). Open: o usuario testar `load_xu`.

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
