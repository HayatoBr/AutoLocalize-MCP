# Auditoria v0.40.0 — Documento de Correções

Data: 22/12/2026
Base: v0.39.2 → v0.40.0 (31 tools, 126 testes)
Escopo: 21 arquivos alterados no working tree (+1.783 / −514 linhas) + `AUDITORIA_v0.40.0.md` (novo)
Fora do escopo da auditoria: `scripts/video/*`, `src/visual-qa.js`, `scripts/qa/*`.
Validação real posterior (23/12/2026): `scripts/video/video_pipeline.py`, `src/video.js` e `scripts/unity-validate-build.py` foram corrigidos e revalidados (seção 10).

Este documento lista cada problema encontrado na auditoria e a correção aplicada.
Cada item segue o formato: **problema → correção → arquivo**.

---

## 1. Tradução em duas fases (`src/translate.js`)

1. **Pausa bloqueava o servidor MCP.** O laço de pausa do tracker usava `sleepSync`, travando o event loop.
   → Novo `tickAsync`/`waitIfPausedAsync` no tracker; `progressTick` em `translate.js` chama o tick assíncrono.
2. **`think: false` fixo quebrava modelos/rotas sem esse campo (HTTP 400).**
   → O padrão foi mantido em `think: false` (evita latência extra, consumo de `num_ctx: 3072` e fuga de raciocínio em modelos Qwen3); `think: true` só é enviado com opção explícita. Em HTTP 400, o pedido é reenviado **sem a chave `think`**. Teste 122 cobre os dois casos.
3. **Memória de tradução gravava string com CJK residual.**
   → `rememberApproved` ignora tradução com resíduo CJK (salvo `translate: false`).
4. **Pivô `[PIVOT_EN]` ia com tags cruas e o modelo copiava o markup.**
   → O pivô agora passa por `maskStructure`, como o `[ZH]`.
5. **Eco de prompt `[ATUAL]` não era detectado.**
   → `PROMPT_ECHO_RE` passou a incluir `[ATUAL]`.
6. **Telemetria de CJK/estrutura contava antes dos reparos.**
   → `cjkResidual`, `structureFailed` e `dialogShrunk` são calculados sobre o texto final (depois de glossário e teto de linha). `dialogShrunk` passou a ser inicializado.
7. **Teto de linha contava o prefixo do falante duas vezes e podia deixar o prefixo no corpo.**
   → O orçamento e o corte usam só o corpo (prefixo removido antes). O parse da resposta remove `N|` e o prefixo do falante. A condensação passou a usar prompt próprio (`CONDENSE_SYSTEM_PROMPT`), não o de polimento.
8. **Reparo de glossário e teto de linha ignoravam um segundo conjunto de configuração.**
   → `applyGlossaryRepair` e `enforceLineBudget` usam `repairCfg`.
9. **`translate_resume.json` guardava erro bloqueante de QA, CJK ou eco de prompt.**
   → Esses pares saem do resume. Retomada com CJK/eco é reprocessada. Tradução válida continua no resume.
10. **`usableTranslationBody` recusava `translate: false` com CJK (texto original permitido).**
    → `translate: false` é aceito.
11. **Glossário perdia a marca `mandatory`.**
    → `normalizeGlossaryEntry`, `toolTranslateTexts` e `toolReviewTranslation` preservam `mandatory: true`.
12. **Dados de um jogo (falantes, glossário base, homófonos) estavam no núcleo e vazavam para outros projetos.**
    → Novo `loadLanguagePack` lê `projects/<slug>/language_pack.json`. `ZH_HOMOPHONE_FIXES`, `SPEAKER_PTBR` e `DEFAULT_GLOSSARY_ZH` do núcleo ficaram vazios; só controles genéricos permanecem. O glossário do projeto e o pacote do projeto têm prioridade. Projetos ZH existentes sem o arquivo receberam o pacote: `gujian-1` e `xuan-yuan-sword-gate-of-firmament-ptbr` (cada um com 4 falantes, 10 termos de glossário base e 1 homófono: `这一代` → `这一带`); `bloodyspell` já tinha o pacote e foi conferido sem chaves ausentes. Quando o arquivo falta ou está inválido, `loadLanguagePack` emite aviso explícito em log (`console.warn`) e devolve pacote vazio, sem quebrar projetos EN. Teste 123 cobre os dois casos.
13. **Limite de nome do falante divergia entre funções (24 vs 60).**
    → Constante `SPEAKER_NAME_MAX = 60` usada em `PREFIX_RE`, `pivotSpeakerName` e no formato do prompt.
14. **`shrinkToBudget` parava no primeiro ponto antes de 12 colunas e não tentava os cortes seguintes.**
    → `break` trocado por `continue`.
15. **`fixHighlightTags` usava `indexOf` e podia editar a ocorrência errada em texto repetido.**
    → Edições por índice, aplicadas de trás para frente.
16. **`selectGlossaryTerms` tinha regra diferente para termo capitalizado.**
    → Comparação única com `wordBoundaryRegex(..., "iu")` no pivô. Termos com origem CJK continuam sendo detectados pela origem (`sourceText.includes`), mesmo ausentes do pivô EN, sem duplicar entradas; teste 124 cobre o caso.
17. **`length-blowup` no fallback mostrava o total de colunas no lugar da linha mais larga.**
    → Usa `ptWidest`.
18. **Mensagens de QA citavam o Bloody Spell (botões `[E] Avançar/[Q] Fim`) e prompts citavam wuxia/nomes do jogo.**
    → Textos genéricos; o tom vem do projeto.
19. **`normalizeSourceText` só aceitava padrões fixos.**
    → Aceita homófonos do pacote do projeto (`pattern`, `flags`, `to`, `reason`), com regex ou texto.

## 2. Guia de tradução e QA (`src/translation-guide.js`)

1. **Checagem de CJK deixava passar kana e pontuação chinesa e se isentava em projetos `zh`/`ja`.**
   → Novo `CJK_RESIDUAL_RE`/`hasResidualCjk` (ideogramas, kana, pontuação CJK; aspas curvas “ ” ‘ ’ não contam). `checkLiteralness` usa a mesma regra.
2. **Lista de resíduo em inglês dava falso positivo em projetos não-ingleses (`continue` é verbo PT-BR).**
   → A lista só vale para `sourceLang === "en"`.
3. **Mascaramento e checagem de placeholders usavam regex diferentes.**
   → Novo `MASK_STRUCTURE_RE` unificado (inclui `%1$s`, `{x}`, `\t`, `\n`).
4. **Código morto:** `CJK_CHAR_RE`, `CJK_ANY_RE`, `cjkCount`, `EN_LEFTOVERS_NON_EN` e a checagem repetida de `pair.errors` em `rememberApproved` foram removidos. `finalizePipelineItem` devolve só o texto.

## 3. Tabelas XML (`src/tables.js`)

1. **`parseTableXml` quebrava com `>` dentro de atributo, aspas simples, CDATA, comentários, PI e tags rich-text (`<color=...>`).**
   → Tokenizador próprio (`scanTags`) com aspas, CDATA, comentário, PI e declaração. Tags rich-text não abrem campo.
2. **Filho autofechado não marcava o pai como container; fechamento órfão deixava frames na pilha; `id` depois de `name` não virava dono do nó.**
   → `hasChild` para qualquer filho, corte da pilha em `stack.length = idx`, todos os atributos lidos antes de emitir, `id` próprio tem prioridade.
3. **`applyTableUpdates`:** campo agora compara sem caixa (mantém a grafia do XML); sem `occurrence`/`source` cai no primeiro nó; com `source` sem match continua `missed`; nó não é editado duas vezes na mesma chamada.
4. **`tableNameParts` tratava qualquer sufixo de 2 letras como idioma.**
   → Allowlist `LANG_CODES` (`en`, `zh`, `pt-br`, `zh-cn`, …).
5. **`syncTranslationsToTables` gravava no XML tradução vazia, com CJK ou com placeholder trocado.**
   → Bloqueia os três casos (`pairBlockedQa`, `pairPlaceholdersMismatch`), salvo `translate: false` para CJK (literal preservado), conta `blocked` e reporta tabela ausente como `missingFile` (antes pulava em silêncio).
6. **`auditTableSync` escondia divergência quando não havia `occurrence`.**
   → Sem ocorrência, só casa quando existe um nó no grupo. Passou a reportar `missingFiles` e `missingNodes`. Tabela com `.xml` no nome é normalizada.
7. **`tableCjkResidual` usava regex própria (sem kana/pontuação).**
   → Usa `hasResidualCjk`.

## 4. QA e validação de texto (`src/textkit.js`)

1. **`protectPlaceholders`/`restorePlaceholders` podiam colidir com `\u0001` do texto ou reexpandir token aninhado.**
   → `\u0001` do texto vira token; restauração em passe único com validação de índice.
2. **`checkStructural` isentava CJK quando a origem tinha CJK e não levava `occurrence` nas issues.**
   → Regra única sem isenção e `occurrence` em todas as issues. `skipQa` vale também em `duplicate-description` e `keys-format`. `translate: false` é respeitado como literal preservado (mesma exceção de `usableTranslationBody`/`rememberApproved`/`syncTranslationsToTables`): os registros saem do check estrutural e o `reviewPairs` propaga `translate` do glossário; o teste 125 cobre QA, write-back XML e memória, e o teste 126 cobre o pipeline 2 fases/passe único (a marca chega ao item, o literal CJK não sai vazio e não conta em `cjkResidual`).
3. **`suppressQaIssues` e `reviewPairs` suprimiam pela chave sem `occurrence`.**
   → A chave inclui `occurrence`. Regra não suprime quando só existe outra ocorrência.
4. **Comparações de tabela/campo eram sensíveis a caixa.**
   → `columnBudget`, `ruleAppliesToRecord` e `reviewPairs` comparam sem caixa (e ignoram `.xml`).
5. **`applyGlossary` não aceitava `projectSlug` e podia substituir em cadeia.**
   → Aceita `projectSlug`. O alvo vira marcador temporário (`\u0002n\u0002`), evitando casar o termo seguinte dentro do alvo.
6. **`toolValidatePatch` só lia o topo da pasta e ignorava `tables/*.xml`.**
   → Varredura recursiva.
7. **Artefatos internos podiam gerar falso erro.**
   → Ignora `translation_memory`, `qa_report`, `translate_resume`, `artifact_audit`, `.control.json`, `.tmp`, `.lock`.
8. **Contagem de tags abertas contava tag autofechada (`<color=.../>`).**
   → Autofechada não conta.
9. **`glossary-divergence` usava `\b` do JS (falha com acentos).**
   → `wordBoundaryRegex` Unicode e contagem de ocorrências (`count`).
10. **`overflowClosed` era emitido mesmo sem nada injetado.**
    → Só com `injectedFound > 0`.
11. **Resultado não expunha campos da auditoria.**
    → Inclui `ignoredReference`, `syncedInjected`, `uiTableWidth` e `growthChecked`.
12. **`auditBuiltPackage` andava em `_backup/` e pastas antigas; passava `--sync-manifest` sempre.**
    → Pula `_backup`, `_old` e `backups`; `--sync-manifest` só com `syncManifest: true` explícito.
13. **Byte NUL cru no código** em `keyOf` foi removido e o escape `\u0000` restaurado.

## 5. Validador de build (`scripts/unity-validate-build.py`)

1. **`--manifest` ilegível, corrompido ou vazio passava em silêncio.**
   → Erro claro (exit 2); manifesto vazio com `expected` vazio reprova (exit 1).
2. **Chaves ignoravam `occurrence`.** Duas `<content>` do mesmo id se misturavam.
   → Extração e contagem mantêm `(table, id, field, occurrence)`; `manifest_entries` expande `occurrences` para contagem/relatório. A comparação (`missing`, `mismatched`, `--resync-manifest`, promoção de `injected` e CJK) é por grupo `(table, id, field)`: o manifesto guarda UMA tradução representativa + `occurrences`/`distinct`, enquanto várias `<content>` do mesmo id têm textos diferentes. `classify_missing` aceita 3 e 4 tuplas; o selftest cobre os dois casos.
3. **`--sync-manifest` podia trocar `translation` por qualquer texto sem CJK (inclusive idioma original).**
   → `translation` só muda com `--resync-manifest` explícito. `injected` só promove quando o texto encontrado é igual ao esperado e sem CJK/pontuação. `injected_synced` registra os casos. `--resync-manifest` liga `sync_manifest`.
4. **Escrita do manifesto não era atômica.**
   → Backup `.bak` + `.tmp` + `os.replace`.
5. **Coluna de referência ignorava todo sufixo `_en`.**
   → Só ignora `reference: true`, `translate: false`, `ui_en`, `source_en`, `en`. Sufixo `_en` não basta (o PT também mora em `Dialog_en`).
6. **`cmap` TTF formato 4 calculava errado o glifo quando `idRangeOffset` era 0 e ignorava sub tabelas melhores.**
   → Escolha por pontuação (formato 12 preferido; plataformas Unicode/Windows primeiro). Formato 4: `idRangeOffset == 0` usa `(code + delta) & 0xFFFF`; senão usa o offset. Formato 12 limita intervalo a `0x10000` e descarta `start > end`. Removido `elif` duplicado na pontuação.
7. **OTF (CFF/CFF2) era marcado como glifo vazio.**
   → Não marca `blankGlyphs` para CFF/CFF2.
8. **Cobertura de fonte escolhia a melhor só por presença no `cmap`, sem olhar glifo vazio.**
   → Escolhe por glifos desenhados; novo status `missing`; lista `defective`; validação reprova `partial`/`missing`.
9. **Fontes com mesmo nome em arquivos/path_ids diferentes se fundiam.**
   → Deduplicação por `(file, path_id, name)`; nome inclui arquivo e path_id.
10. **Varredura de TTF/OTF repetia a cada `.assets`.**
    → `collect_fonts` (assets) separado de `collect_font_files` (uma varredura só).
11. **`slot_by_text` dava falso positivo com texto curto (`Sim`, `OK`, `1`) e podia ler fora do buffer.**
    → Sem `source` conhecido, exige mínimo de 4 bytes e checagem de limite. Com o `source` do manifesto, rótulo curto legítimo (`DOF`/`Cor` substituindo `景深`/`色彩` em slot de 6 bytes) só casa se o slot tiver exatamente o tamanho em bytes da origem.
12. **Tipos de tabela repetidos se sobrescreviam; cópias intermediárias contaminavam a auditoria.**
    → `scan_root` audita a árvore final (`patch/`, senão `offset_patch/files/`), sem `font_src`/`font_out`; `occ_seen` zera por arquivo; `table_name_for` prioriza nome presente no manifesto; `file_paths` usa a última cópia para o basename.
13. **Kana e mais pontuação CJK não contavam como CJK.**
    → `CN_PUNCT_RE` cobre `。，、；：！？（）「」『』【】《》` e kana.
14. **`slot_text` rejeitava `\r`.**
    → Aceita `\r`, `\n` e `\t`.
15. **Sem manifesto, a varredura CJK não rodava.**
    → Roda nos textos extraídos e marca `coverage.partial`.
16. **`scene_labels` era importado no topo (selftest dependia dele).**
    → Carga sob demanda.
17. **Selftest ampliado:** texto curto no fallback (com e sem `source`), `cmap` formato 4, classificação por ocorrência, grupos do manifesto e escolha da raiz final (`shortSource`, `groups`, `packageRoot`).

## 6. HUD, pausa e lotes

### `src/progress-tracker.js`

1. **Escrita atômica com `.tmp` fixo podia colidir entre processos.**
   → `.tmp` com PID e limpeza em erro.
2. **`pidIsPython` tratava "não consegui verificar" como vivo, mantendo lock órfão do HUD.**
   → Trata como órfão (mesmo fallback do Python).
3. **`ensureHud` não removia lock órfão, não logava erro de spawn e não escrevia o lock de forma atômica.**
   → Remove lock órfão, grava log em `.hud.log`, fecha descritor, grava lock por `.tmp` + rename e limpa o lock em falha.
4. **Trackers finalizados continuavam na lista global (vazamento).**
   → `WeakRef` + `FinalizationRegistry` no exit guard.
5. **Pausa bloqueava o event loop e gravava o JSON 4 vezes por segundo.**
   → `tickAsync`/`waitIfPausedAsync`; heartbeat a cada 30 s; tempo pausado entra no cálculo de decorrido.
6. **Taxa e ETA de lote retomado herdavam o que já estava feito.**
   → `startCurrent`: taxa e ETA usam só o avanço desta sessão.
7. **`continuar_traducao.bat` sem aspas no slug e `.bat` customizado podia ser sobrescrito.**
   → Slug entre aspas; só atualiza `.bat` com o marcador `rem AutoLocalize-MCP`.

### `scripts/progress_tracker.py`

1. **`atomic_write` falhava de forma intermitente no Windows quando o HUD lia o arquivo (`PermissionError` no `os.replace`).**
   → `.tmp` único por processo + até 10 tentativas de `os.replace` (20 ms); limpeza do `.tmp` em erro. Corrigiu a falha intermitente "pausa reconhecida" no selftest.
2. **O selftest abria o HUD de verdade durante `npm test`.**
   → `hud_disabled` também desliga com `npm_lifecycle_event=test`; o selftest salva e restaura a variável.
3. **Lote com PID reciclado por outro `.exe` continuava "ativo".**
   → Novo `pid_is_runner` (`python*`, `pypy*`, `node*`); `pid_is_python` devolve `false` quando não consegue verificar.
4. **Lock do HUD não era limpo quando o spawn falhava; escrita não era atômica.**
   → `release_hud_lock` em falha; lock por `.tmp` + `os.replace`.
5. **Pausa reescrevia o progresso 4x/s; `Progress` não tinha `startCurrent`; `atexit` segurava o objeto.**
   → Heartbeat 30 s, `_elapsed` desconta a pausa atual, `current`/`startCurrent` para taxa e ETA da sessão, `weakref` no callback de saída e `atexit.unregister` em `complete`/`fail`.
6. **`.bat` de continuação sem aspas no slug e sobrescrevendo arquivo customizado.**
   → Slug entre aspas; só atualiza `.bat` com marcador.

### `scripts/progress_hud.py`

1. **HUD não voltava a acompanhar um lote que saía de `completed`/`error` para `running`.**
   → `_finalized` volta a `false` quando o estado é `running`.
2. **Estado `missing` (arquivo ainda não criado) não tinha tratamento.**
   → Mostra "Aguardando arquivo de progresso…" e não fecha.
3. **Sem Pillow, a miniatura sumia com o texto de prévia.**
   → Só troca o texto pela imagem quando `_load_thumb` carrega de fato; senão mantém o fallback de texto.

### `scripts/continue_batch.py`

1. **Dois lotes podiam iniciar juntos (checagem sem lock).**
   → Lock exclusivo atômico `logs/batch.lock` (`O_CREAT|O_EXCL`), recuperação de lock órfão, liberação só pelo dono e sempre em `finally`.
2. **Slug aceitava path traversal e `command` aceitava tipo inválido.**
   → `safe_project_dir` (sem separadores, `..`, `:`; confirma pasta em `projects/`); `validate_command` (string não vazia ou lista de strings); JSON inválido tratado.
3. **PID não numérico derrubava a checagem; PID reciclado mantinha lote ativo.**
   → `_pid_int` e `pid_is_runner`; lote ativo exige PID vivo e executor plausível (`python*`/`pypy*`/`node*`).
4. **Progresso de PID morto ficava como `running`/`paused`.**
   → `prepare` marca `status: "error"`, `active: false` e incrementa `errors`.
5. **Tokenizer de shell substituía `{token}` sem aspas quando o valor tinha espaço.**
   → `_shell_quote` (`shell=True`) coloca aspas se o valor tem espaço e ainda não está entre aspas. `SHELL_TOKEN_RE` (código morto) foi removido.
6. **`--dry` com lote ativo não devolvia JSON.**
   → Devolve JSON com `active: true`, PID e status.

## 7. Parâmetros das tools e configuração

- `validate_patch`: novo `syncManifest` (padrão `false` — auditoria somente leitura).
- `translate_video`: novo `reuseAss` (reaproveita `.ass` PT-BR validado; repassado como `--reuse-ass`).
- `patch_font`: novos `scan`, `rebuildAccents` e `allowResize`; `scan` é repassado como `--scan`.
- `apply_glossary`: novo `projectSlug` (usa o glossário do projeto).
- `translate_texts`: novo `task` (`ui`/`literary`) força o roteamento de modelos (antes era sempre automático).
- `translationRecord`: novo `occurrence`.
- `config/llm.json` + `src/config.js`: nota de que `model` afeta só `translateModel`/`translateUiModel`/`translateGlossaryModel`; rascunho e polimento vêm de `TRANSLATE_DRAFT_MODEL`/`TRANSLATE_POLISH_MODEL` ou dos campos próprios. O diff de `config/llm.json` nesta rodada é só a chave `_note`; `"model": "qwen3-vl-8b-gpu"` não mudou.
- `src/index.js`: versão 0.40.0 e comentário "4 tools" de projetos.

## 8. Versão, documentação e testes

- Versão **0.40.0**, 31 tools, **126 testes** sincronizados em `package.json`, `STATUS.md`, `README.md`, `ROADMAP.md`, `src/index.js`.
- `AGENTS.md`: limite do falante (60), condensações (até 4), regra da coluna de referência (sem sufixo `_en`), pausa não bloqueante + heartbeat, launcher com lock, bloco "Auditoria v0.40.0".
- `core/CAPABILITIES.md`: descreve teto de linha com até 4 chamadas + `shrinkToBudget`.
- `package.json`: descrição atualizada (removida a menção a `--reset-from`).
- `tests/run-all.js`: 112 → 126 testes. 113–121 cobrem a auditoria F1–F7; 122–126 cobrem `think: false` + retry sem chave em HTTP 400, `language_pack.json` carregado/ausente com aviso, `selectGlossaryTerms` por origem CJK, `translate: false` com CJK no QA/write-back/memória e no pipeline 2 fases/passe único (sem vazio e fora do `cjkResidual`).

## 9. Limpeza e simplificações da revisão

- Removidos: `SHELL_TOKEN_RE`, `CJK_ANY_RE`, `CJK_CHAR_RE`, `cjkCount`, `EN_LEFTOVERS_NON_EN`, checagem de `pair.errors` em `rememberApproved`, `elif` duplicado no score do `cmap`.
- `finalizePipelineItem` devolve só o texto (sem objeto intermediário).
- `src/textkit.js`: 1 byte NUL cru removido; escape `\u0000` restaurado em `keyOf`.
- `parseTableXml`: pai marcado como container por filho autofechado; pilha cortada em `stack.length = idx` ao fechar tag.
- `artifact.syncedInjected` usa o total (`syncedInjectedTotal`).

## 10. Verificação

- `npm test`: **126/126** (exit 0).
- `scripts/progress_hud.py --selftest --progress-file temp/hud_selftest.json`: ok (`checks: 16`, `failed: []`).
- `scripts/progress_tracker.py --selftest`: ok (`checks: 21`, `failed: []`, `hudDisabled: false`).
- `scripts/continue_batch.py --selftest`: ok (`checks: 16`, `failed: []`).
- `scripts/unity-validate-build.py --selftest`: ok (`cmapFmt4: true`, `shortText: true`, `shortSource: true`, `groups: true`, `packageRoot: true`, `slot: true`, `textFallback: true`).
- Auditoria v0.40.0: sem alteração em `src/video.js`, `scripts/video/video_pipeline.py` nem em QA visual; nada foi commitado ou enviado ao GitHub nessa rodada.

### Validação real pós-auditoria (23/12/2026)

Sem tocar no build do Gujian (`projects/gujian-1/06_build/data.table` MD5 `19f89a7f21414384e7a318c7a213ee4f` inalterado) nem no build do Bloody Spell (somente leitura; `patch/BloodySpell_Data/resources.assets` MD5 `37d59b6a7fd004f59cc58410eae37cbd` e `build_manifest.json` MD5 `09ac527574267ee16af04d2580422c9e` inalterados).

**Vídeo (`scripts/video/*`)**
- Selftests: `video_pipeline.py --self-test` ok (17 checks, 2 blocos, band); `check_band_residual.py --self-test` ok (5 checks, hits 2, run [1,3], cacheHits 1); `setup_propainter.py --check-only` ok (4 pesos, torch 2.5.1+cu121, CUDA RTX 2060 SUPER; `depsMissing: ["skimage","timm"]` no `tools/env`, que não tem torch); `lama_inpaint.py --check` ok (`big-lama.pt`, CUDA); `py_compile scripts/video/*.py` ok.
- Real `.mp4`: `temp/t3/source_35s.mp4` (840 frames, 1920x1080, 24 fps) com `temp/t6/subs_validado.ass`, motor `band` em projeto temporário `projects/video_val`: `ok:true`, 10 blocos/cues, 653 frames com tarja, `residualChecked:39`, 0 resquícios, 302,9 s (`secondsBand` 174,1; `secondsSourceRuns` 56,9; `secondsResidual` 71,8; 49 chamadas ao detector, 0 cache hits). `check_band_residual.py --work-dir` revalidou 39 frames, 0 hits (39 cache hits). Saída `projects/video_val/04_textures/videos/source_35s_PTBR.mp4` (projeto temporário removido depois). Dry-run do mesmo `.mp4` após ajuste de áudio: ok, 10 blocos.
- Real `.bik` (`temp/gujian/x/video/GBLOGO.bik`, 4,4 s): a validação expôs bugs corrigidos em `scripts/video/video_pipeline.py` e `src/video.js`: (1) `to_mp4` chamava `radvideo64.exe` sem o subcomando `BinkConv` (GUI travava); agora ffmpeg primeiro e RAD como fallback; (2) extração de áudio obrigatória falhava em vídeo sem faixa de som; agora `-map 0:a:0?` e áudio opcional; (3) `translate_video` não parseava o JSON multilinha do pipeline; (4) saída `.bik` usa `binkc` com timeout e fallback para o MP4 renderizado. Teste real `translate_video` (`dryRun` + `reuseAss`): 8/8 verificações, `ok:true`, 133 frames, 30 fps, 1 bloco, 1,1 s.

**Unity (`scripts/unity-validate-build.py`)**
- A validação real no build do Bloody Spell (`projects/bloodyspell/06_build`, manifesto real, `--ui-lang en`) expôs bugs do validador v0.40.0: varredura de cópias intermediárias (`font_src`/`font_out`), `occ_seen` não zerado por arquivo, comparação de `occurrences` contra a tradução única do manifesto, nome de tabela relativo vs basename e bloqueio de rótulo curto legítimo com `source` (`DOF`/`Cor`). Corrigidos; selftest ampliado.
- Rodada real corrigida (somente leitura, `scanRoot=.../patch`, 147 assets): `ok:false`, `expectedRecords:15474`, `injectedFound:14266`, `missing:0`, `mismatched:96`, `unverified:0`, `pendingNotInjected:1049` (1048 `resources` + 1 `Dialog_en/20022/dialog`), `cjk:1` (`Dialog_en 30002 content "Yejin: ！！！"`), `fonts:ok`, `metricDrift:0/ok`.
- Os 96 mismatches são manifesto antigo (traduções em inglês em `UITable`/`Dialog_en`). `--resync-manifest` em CÓPIA (`temp/gujian/x/uvb_manifest_test/manifest_resync.json`): `syncedManifest:96`, `structure.ok:true`, `mismatched:0` (só `translation` alterado nas 96 entradas), `cjk:1` permanece (texto real do build); manifesto real e build intactos.
- Relatórios: `temp/gujian/x/unity_validate_real_fixed.json`, `unity_validate_resync.json`, `video_residual_real.json`, `teste_video_bik_dryrun.json`.
- `validar_entrega.py --selftests --npm-test`: 16/16; 4 selftests Python 15/15; `npm test` 126/126.

## 11. Arquivos alterados

```text
AGENTS.md
README.md
ROADMAP.md
STATUS.md
config/llm.json
core/CAPABILITIES.md
package.json
scripts/continue_batch.py
scripts/progress_hud.py
scripts/progress_tracker.py
scripts/unity-validate-build.py
src/config.js
src/index.js
src/progress-tracker.js
src/tables.js
src/textkit.js
src/tools.js
src/translate.js
src/translation-guide.js
src/video.js
tests/run-all.js
AUDITORIA_v0.40.0.md (novo, não rastreado)
```

Validação real pós-auditoria (23/12/2026): alterados `scripts/unity-validate-build.py`,
`scripts/video/video_pipeline.py`, `src/video.js`, `AGENTS.md`, `README.md` e
`AUDITORIA_v0.40.0.md`; relatórios e scripts de teste em `temp/gujian/x/` (fora do git).

Fora do git (`projects/`): criados `projects/gujian-1/language_pack.json` e
`projects/xuan-yuan-sword-gate-of-firmament-ptbr/language_pack.json`
(4 falantes, 10 termos de glossário base, 1 homófono); `projects/bloodyspell/language_pack.json`
conferido sem chaves ausentes. O diário `fixes.jsonl`/`RESUMO.md` de
`bloodyspell` e `gujian-1` recebeu a entrada global desta rodada.
