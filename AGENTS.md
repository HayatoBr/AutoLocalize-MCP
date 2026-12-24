# Regras de Execução Autônoma — AutoLocalize-MCP (v0.24.0+)

O usuário **não** fará revisão manual de glossário nem edição de strings: ele só
roda o teste final dentro do jogo. Execute o pipeline abaixo do início ao fim,
**sem pausas**, usando as 31 tools estruturadas do `AutoLocalize-MCP`.

> **Regra permanente de Git (v0.14.7+):** ao concluir qualquer correção, melhoria
> ou integração e confirmar `npm test` **100%**, rode `git status`, faça `git add`
> **somente** dos arquivos versionáveis do MCP (`src/`, `scripts/`, `core/`,
> `engines/`, `config/`, `tests/`, `AGENTS.md`, `README.md`, `STATUS.md`,
> `ROADMAP.md`, `package.json`), `git commit` e `git push` para o GitHub **no
> mesmo fluxo**, sem esperar pedido manual. `config/llm.json` é versionável
> (configuração padrão do MCP). Nunca inclua `projects/`, `temp/`, `node_modules/`
> nem binários de jogo.
>
> **Regra permanente de sincronização (v0.14.7+):** toda alteração em tools,
> parâmetros, schema de evento, camadas de patch ou etapas do pipeline **deve
> atualizar `AGENTS.md` no mesmo passo**, junto com `README.md`, `STATUS.md` e
> `ROADMAP.md`. Versão, nº de tools e nº de testes precisam bater nos quatro
> arquivos + `package.json`. Traduzir um jogo **não** altera esses documentos:
> eles descrevem o MCP, não o projeto em `projects/<slug>/`.
>
> **Regra permanente de memória do projeto (v0.18.0+):** toda correção feita
> (build, normalizer, fonte, mapa, entrega, patch de offsets) termina com
> `project_journal(projectSlug, problem, cause, fix, files, verification,
> scope)` — `scope` é `"project"` (padrão, só este jogo), `"global"` (vale para
> todo jogo) ou `"engine:unity"` (vale para a engine) —, que grava
> `projects/<slug>/logs/fixes.jsonl` (append-only) e regenera
> `projects/<slug>/RESUMO.md`. Ao abrir um projeto já existente, leia o
> `RESUMO.md` **antes** de decidir qualquer coisa: é ele que guarda o porquê
> das decisões, os mapas do projeto e o último build — o `STATUS.md` só tem
> contagens e é regerado a cada etapa.
>
> **Regra permanente de aplicação no jogo:** toda correção termina com o pacote
> atual **aplicado na instalação do usuário** para ele testar na hora —
> `npm test` 100%, build refeito e
> `aplicar_patch.py apply --manifest 06_build/offset_patch/patch_offsets.jsonl
> --game-dir "<jogo>"`. Se a instalação estiver com um patch antigo, o applier
> recusa os arquivos inteiros por MD5: restaure do
> `06_build/_backup_jogo_original` os arquivos listados em `full_files`
> (`resources.assets`, `sharedassets*`) e aplique de novo; `--verify-only`
> confirma (`applied: 0`, `failed: 0`, `problems: []`). Nunca abra o jogo nem
> compile o `.exe` sem pedido.

## 0. Onde ficam as coisas

```text
CHANGELOG.md                       histórico de versões/validações (não precisa reler)
core/                              regras universais (versionadas no repo)
  CAPABILITIES.md                  catálogo: etapa/problema -> tool -> regra crítica
  glossary.base.json               termos globais promovidos (promote_fix)
  patches.global.jsonl             normalizadores PT-BR (cascata camada 1)
  qa_rules.json                    QA declarativo (cascata camada 1)
  qa_limits.json                   orçamento de largura medido do slot (colunas)
  credits.json                     fonte única dos créditos: autor padrão, catálogo de
                                   ferramentas e ferramentas por etapa (JS e Python leem daqui)
engines/<engine>/                  regras estruturais por engine (camada 2)
  CAPABILITIES.md                  catálogo: sintoma/superfície -> script -> restrição
  patches.engine.jsonl
  qa_rules.json
projects/<slug>/
  project.json                     name, engine, sourceLang, textSurfaces, uiLang
  01_extracted/  02_glossaries/  03_translated/
  04_textures/   05_review/patches.jsonl   06_build/
  logs/events.jsonl               telemetria append-only (fonte do STATUS.md)
  logs/errors.jsonl               espelho só dos eventos severity=error
  logs/fixes.jsonl                diário de correções (project_journal, append-only, com `scope`)
  RESUMO.md                       resumo/contexto gerado (o que o STATUS não mostra)
  STATUS.md                       gerado pelo MCP (nunca editar à mão)
```

### 0.0 Leitura de abertura (contexto mínimo)

Ao iniciar ou abrir **qualquer** projeto, leia só isto, nesta ordem:

1. `AGENTS.md` (este protocolo enxuto);
2. `core/CAPABILITIES.md` + `engines/<engine>/CAPABILITIES.md` (catálogo
   etapa/problema → tool/script → restrição);
3. `projects/<slug>/RESUMO.md`, se o projeto já existir (o porquê das decisões,
   mapas locais e último build).

Não é preciso reler o histórico de versões: ele mora em `CHANGELOG.md`. O
`projects/<slug>/STATUS.md` só tem contagens e é regerado a cada etapa.

### 0.1 Memória do projeto (`project_journal`)

O `STATUS.md` é derivado do build e só responde "quanto foi injetado". O que se
perde entre sessões é o **porquê**: qual string foi encurtada e por quê, qual
mapa cobre a tabela de UI, qual fonte precisou de glifo, qual patch reescreve o
`.assets` inteiro. Por isso:

1. `project_journal(projectSlug, action: "add", problem, cause, fix, files,
   verification, area, next, scope)` — uma entrada por correção, com o problema
   (o sintoma exato: "Essê ncia", "Tip: em inglês"), a causa (fonte sem `â`/`ã`,
   literal no DLL, slot de cena), a verificação (comando/arquivo e resultado) e o
   **escopo**: `"project"` quando vale só para este jogo, `"global"` quando é
   descoberta universal, `"engine:<nome>"` quando é da engine. O `RESUMO.md`
   mostra a etiqueta em cada correção e repete o que é reutilizável numa seção
   própria (mapas do jogo, como `ui_table_pt.json`/`dll_strings_pt.json`,
   continuam isolados no projeto);
2. o mesmo comando regenera `RESUMO.md`: correções da mais recente para a mais
   antiga, inventário de `03_translated/*.jsonl` e `05_review/*.json` (entradas e
   tamanho), build atual (MD5) e próximo passo;
3. `action: "list"` devolve as últimas entradas; `action: "summary"` só
   reescreve o arquivo (use depois de mexer nos mapas na mão).

O diário é append-only e nunca é apagado por rebuild, `project_status` ou
`resolve_review` — é a fonte da verdade contra "perdemos tudo que foi
corrigido".

### 0.2 Modelo de LLM local (v0.37.0)

Texto e visão usam **um único modelo** multimodal: `qwen3-vl:8b-instruct-q4_K_M`
(6,2 GB) via Ollama, com um só perfil criado de `config/ollama/Modelfile.gpu`:

- `qwen3-vl-8b-gpu` (**padrão e único**): `num_gpu 99` — o 8B Q4_K_M ocupa
  ~5,6 GB de VRAM e cabe inteiro nos 8 GB da RTX 2060 Super, sem offload
  parcial; `num_thread 12`, `num_ctx 8192`, `temperature 0.3`.

O modo CPU foi retirado (v0.37.0): o perfil `qwen3-vl-8b-cpu` (`num_gpu 0`) e a
alternância `LLM_MODE` saíram da config, do código e dos testes. `LLM_MODE` é
ignorado se ainda estiver no ambiente.

O 8B substituiu o `qwen3-vl:30b-a3b-instruct` (v0.36.0): no benchmark de 100
textos ele fez 89/100 (30B: 87/100) em 0,96 s/str (30B: 5,83 s/str), 59,4 tok/s
(30B: 13,2 tok/s) e 5,62 GB de VRAM; na visão, 11/12 imagens exatas (30B: 12/12)
em 3,59 s/img (30B: 30,98 s/img).

Recriar o perfil depois de atualizar o modelo base:
`ollama create qwen3-vl-8b-gpu -f config/ollama/Modelfile.gpu`.

Sem alternância de modo: a chave `"model"` em `config/llm.json` (padrão
`qwen3-vl-8b-gpu`) ou `LLM_MODEL=<nome>` (env, tem prioridade) força outro
modelo. `src/config.js` (`resolveLlmModel`, `CONFIG.llmModel`) e
`scripts/translation_prompt.py` (`resolve_llm_model`, espelho) são a fonte
única; `TRANSLATE_MODEL`, `VISION_MODEL`, `UI_MODEL` e `GLOSSARY_MODEL` valem o
mesmo perfil. Todas as chamadas de lote enviam `think: false` (padrão do
`ollamaGenerate`; `think: true` só com opção explícita). Em HTTP 400 de
rota/modelo que não reconhece o campo, o pedido é reenviado **sem a chave
`think`**. O rascunho (Fase 1) e o polimento (Fase 2) NÃO seguem
`config/llm.json`/`LLM_MODEL`: vêm de `TRANSLATE_DRAFT_MODEL` e
`TRANSLATE_POLISH_MODEL` (env) ou dos campos `draftModel`/`polishModel` de
`translate_texts`; `"model"` em `config/llm.json` afeta só
`translateModel`/`translateUiModel`/`translateGlossaryModel`. A configuração
completa de variáveis está na tabela `Config` do `README.md`.

**Revisão é manual (regra do agente):** o `qwen3-vl-8b-gpu` é o padrão da
ferramenta para imagem e texto, mas toda saída de tradução — inclusive a MT em
massa e os rascunhos `hy-mt1.5` — é revisada à mão pelo agente antes de entrar
no build; nenhuma saída de modelo entra no jogo sem essa revisão.

## 1. Inicialização e Mapeamento de Superfícies

1. `init_project(gameDir, projectName, sourceLang, tone)` — cria a estrutura
   isolada em `projects/<slug>/` (inclui `logs/`) e define o projeto ativo.
2. `detect_engine(gameDir, projectSlug)` — identifica a engine e registra o
   executável em `project.json`.
3. `locate_text_surfaces(gameDir, projectSlug)` — enumera `TextAsset` e tabelas
   `MonoBehaviour` (ex.: `UITable`), detecta formato, idioma, `path_id`, bytes e
   slot ativo; grava `textSurfaces`, `uiLang` e o `textureAssessment` em
   `project.json` e emite `I_SURFACES_LOCATED` em `logs/events.jsonl`.
4. Leia `logs/events.jsonl` antes de prosseguir: se houver `W_LOCATE_ERRORS`,
   trate os arquivos que falharam antes de extrair.

## 2. Extração Estruturada Sem Perda (texto)

5. `plan_extraction(gameDir, projectSlug)` e execute **todos** os passos
   recomendados (`unity-extract-all.py` com `--ui-lang`, `raw-strings-sweep.py`,
   `extract_archive` quando houver container), gravando registros canônicos
   `{table, id, field, node, source, pivot, kind}` em `01_extracted/`.
   O passo de `level*` leva **`--scene-labels`**: rótulos `UILabel` serializados
   na cena (`kind=scene-label`, `table=<cena>`, `id=0x<offset>`, `field=label`)
   e as **dicas de carregamento** (`kind=loading-tip`; `--no-tips` desliga só
   elas), que o build reinjeta pelo mesmo caminho
   (`03_translated/loading_tips.jsonl` → slot com padding). Sem isso o build
   seguinte perde dicas de tutorial/tela. Listas de opções em `MonoBehaviour`
   que **não** são tabela chave→idioma saem como `kind=photo-option`
   (`photo_option_lists`); a string do `Dropdown` do Unity usa padding **NUL**
   (a linha de tabela usa espaço) e a tradução cabe em `align4(4+len)-4` bytes,
   sem mudar o tamanho do objeto. Item que **precisa crescer** (ex.: `Red` com
   4 bytes para `Vermelho`) dispara o **reflow**: a lista inteira é reescrita em
   sequência (trailer de 12 bytes preservado por item, padding NUL) e só é aceita
   se o total da lista ficar idêntico — outro item encurta na mesma medida; o
   relatório devolve `relocated` (id antigo → id novo) e a auditoria segue esses
   ids. Formato e restrição de cada superfície:
   `engines/<engine>/CAPABILITIES.md`.
6. `extraction_coverage(gameDir, jsonlFiles, projectSlug)` — 100% ou órfãos;
   órfãos emitem `E_EXTRACT_TRUNCATED` (erro aberto) e **bloqueiam** a tradução
   até o sweep resolver.
7. `clean_map` nos arquivos extraídos para descartar identificadores técnicos
   (paths, nomes de cena, variáveis internas) antes do glossário.

## 3. Texturas Condicionais

8. Respeite o `textureAssessment`:
   - `skip` (UI 100% textual, sem textura de menu candidata): **não** rode OCR.
   - Havendo texturas candidatas (UI, botões, abas, placas, tutoriais ≤ 2048px —
     ignore mapas 4K e partículas/chama sobre preto), rode
     `texture_glossary_build(manifestPath, apply: true, projectSlug)` e depois
     `translate_textures_batch(manifestPath, projectSlug, styleMode: "auto")`.
9. Um lote de texturas barrado no gate entra em `05_review/`; o build de texto
   não precisa esperar por ele, mas registre no relatório final.

## 4. Glossário por Domínio (curadoria autônoma, sem pausa)

10. `build_glossary(texts, sourceLang, projectSlug)` gera
    `02_glossaries/glossary-draft.json` agrupado por campo/domínio
    (`character`, `item`, `attribute`, `equipment`, `controls`, `ui`, `dialog`).
11. Grave o glossário aprovado em `02_glossaries/glossary.json` (e
    `texture_glossary.json`, se houver texturas):
    - remova lixo técnico e variáveis;
    - unifique personagens/golpes/itens com **`aliases`** (o texto é normalizado
      automaticamente após a tradução);
    - marque `translate: false` em teclas (`LB`, `LT`, `Shift`) e siglas;
    - para texturas, inclua entradas por palavra individual (o OCR quebra frases).
12. Prefira `promote_fix(fixType: "glossary_alias")` para acrescentar/ajustar um
    termo: a regra fica registrada em vez de virar edição solta.

## 5. Tradução Estruturada em Lote

13. `translate_texts(records, projectSlug, sourceLang, pivotLang, pipelineMode?, task?)` com
    os registros `{table, id, field, source, pivot}` (`task` opcional `ui`/`literary`
    força o roteamento de modelos; sem ele, `classifyTranslationTask` decide):
    - **pipeline em 2 fases é o padrão** (`pipelineMode: "2phase"`):
      1. `<falante>：` sai do texto **antes** de mascarar (`splitSpeakerLine`);
         o modelo recebe só o corpo e o nome canônico PT-BR volta no fim;
      2. `draftModel` (default `ali6parmak/hy-mt1.5:latest`, `temperature 0.1`)
         traduz ZH + pivô EN de forma fiel, gravando `translate_resume.json`;
      3. descarga explícita de VRAM (`keep_alive: 0`) do modelo de rascunho;
      4. `polishModel` (`temperature 0.3`, `num_ctx 3072`) reescreve janelas de
         até `windowSize` (6) falas **do mesmo `table/id`**, com **roteamento
         híbrido** (`classifyTranslationTask`, pelo `table`/`field` do lote):
         diálogo/lore/itens → `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M`;
                  UI curta/controles/`MsgTips`/`UITable` → modelo único `qwen3-vl-8b-gpu`
         (perfil de `qwen3-vl:8b-instruct-q4_K_M`, ver §0.2). `draftModel`/`polishModel` explícitos vencem; string solta
         e curta conta como UI. Nunca carregue os dois modelos grandes juntos:
         a Fase 1 é descarregada antes da Fase 2;
    - `pipelineMode: "single"` faz um passe único; também é o fallback
      automático quando um gerador é injetado (teste/offline não distingue modelos);
    - **4 blindagens**: saída com eco de prompt (`[ZH]`/`[PIVOT_EN]`/
      `[RASCUNHO_MT]`) ou CJK residual num projeto de origem ZH é recusada por
      `usableTranslationBody` e cai para o rascunho/reparo (nunca vai para o XML
      nem para a memória; o nome do falante do pivô até 60 chars (`SPEAKER_NAME_MAX`) também é
      preservado; sobra `__PH_n__` alucinada vira espaço); homófonos e glossário
      base do projeto vêm de `projects/<slug>/language_pack.json` (lido por
      `loadLanguagePack`; ex.: `这一代` → `这一带` no [ZH] antes da Fase 1) — o
      núcleo não guarda termos de jogo, só controles genéricos; toda linha com
      `<color=` passa pela Fase 2, com bordas internas limpas
      (`<color=...> texto </color>` → `<color=...>texto</color>`) e o termo do
      glossário devolvido para dentro da tag se o modelo a esvaziar; sujeito
      oculto vira 1ª pessoa do singular no prompt de polimento;
    - validação estrutural pós-Fase 2: tokens `__PH_n__` restaurados, reparo
      estrito e `segment_split` para `\n` (posição reconstruída, não adivinhada),
      CJK residual contado, aliases normalizados e telemetria `I_TRANSLATE_BATCH`
      com fases, unload e reparos;
    - **reparo dirigido por glossário**: fala que perdeu termo obrigatório recebe
      **uma** chamada com a lista `origem => alvo` e a dica de posição (termo que
      vem antes de `<color>` qualifica o nome da tag e não entra nela); só é
      aceita se `glossaryMisses` concordar (`pipeline.glossaryRepairs`);
    - **teto de UMA linha** (`qa_limits.slot.singleLine`): o prompt de polimento
      recebe `[LIMITE] corpo da fala: no máximo N caracteres` (N = `maxColumns`
      − prefixo `Falante: `) e, se o corpo final ainda passar, até 3 condensações encadeadas + uma de
      “faltam N caracteres” (`buildCondensePrompt`, até 4 chamadas) e, se o 12B
      ainda errar o alvo, um corte determinístico (`shrinkToBudget`, em
      fronteira de palavra, preservando `<color>`/glossário). Só é aceito o que
      couber, sem eco/CJK e sem perder termo obrigatório
      (`pipeline.dialogOverBudget`/`dialogCondensed`/`dialogShrunk`);
    - idioma original manda no sentido; o pivô (`en`) só apoia a estrutura;
    - campos irmãos do mesmo `id` (`name`, `description`, `detail`) ficam no
      mesmo lote, impedindo descrições contraditórias;
    - memória contextual `sha1(table\0field\0source)` + retomada automática
      (`translate_resume.json`): reexecutar não recolhe tokens de novo;
    - **trava do glossário (`E_GLOSSARY_MISS`, determinística)**: termo
      obrigatório (origem CJK curada ou `mandatory: true`) presente na origem
      ZH/pivô EN tem de reaparecer na tradução como alvo, alias ou palavra de
      conteúdo (`barreira mágica` aceita `barreira`/`barreiras`); sinônimo não
      autorizado (`结界` → `selo`) bloqueia o QA e vai para a fila. Glossário
      legado de palavra comum em EN não entra (sujeito oculto do ZH seria falso
      positivo), `translate:false` também não;
    - **write-back memória → tabela**: toda tradução aprovada é gravada em
      `03_translated/tables/*.xml` por `(id, field, ocorrência)` (é esse XML que
      o build injeta; a memória sozinha nunca chega ao jogo).
      `writeTables: false` desliga;
    - **retradução seletiva**: `tableFilter`/`ids` recortam o lote e
      `forceRetranslate: true` ignora memória e retomada só desses registros;
      `pairTables: true` lê `01_extracted/tables/<Tabela>.xml` (ZH, manda no
      sentido) + `<Tabela>_en.xml` (EN, apoio) por `(id, field, ocorrência)`
      mesmo em projeto nascido com `sourceLang: "en"`.
14. Cada lote emite `I_TRANSLATE_BATCH` / `W_TRANSLATE_QA` em `logs/events.jsonl`.

## 6. Patches Declarativos, QA e Promoção

15. `apply_patches(projectSlug, dryRun?)` aplica a cascata
    `core/patches.global.jsonl` → `engines/<engine>/patches.engine.jsonl` →
    `projects/<slug>/05_review/patches.jsonl` sobre `03_translated/` — os `.jsonl`
    **e** as tabelas `03_translated/tables/*.xml` (valor de atributo e corpo de
    `<content>`), que é o que o build injeta. É **idempotente** nos dois: o
    "já aplicado" conta o texto novo presente no `.jsonl` **ou** no nó do XML,
    então a regra que já cumpriu o papel não vira aviso. A contagem de regras é
    a soma das três camadas e vem quebrada em `rulesByLayer`
    (`global`/`engine`/`projeto`) — Bloody Spell: `405 = 11 + 1 + 393`; use essa
    quebra, nunca o `wc -l` de um arquivo só. `translations.jsonl` é histórico do
    modelo, não superfície, e fica fora da cascata. `expected_hits > 0` com 0
    ocorrências e sem o texto novo em nenhum lugar emite `W_STALE_PATCH`; a
    regra deve ser corrigida, ter `expected_hits` zerado (continua ativa, sem
    cobrar ocorrência) ou ser removida.
    Normalizadores de literalidade embutidos (v0.14.7+): `GLOBAL_P005..P011`
    (`skill(s)`, `buff(s)`, `boss`, `dungeon(s)` → PT-BR) na camada global e
    `PROJ_P001..P005` (`灵虚教` → `Seita Lingxu`, `Faceless:`/`Invisível:` →
    `Sem Rosto:`, prefixo `Nome:` do pipeline antigo) na camada do projeto.
    Roda automaticamente antes de `review_translation` e do build.
16. `review_translation(projectSlug)` — severidade `error` bloqueia o build;
    verifica CJK residual/pontuação chinesa, `description`×`detail`, descrição
    duplicada entre ids distintos e formatação de teclas. Consome
    `core|engines/<engine>|05_review/qa_rules.json`, inclusive regras
    `suppress: true` para falsos positivos conhecidos. O `length-blowup` compara
    a **largura visível** (ideograma = 2, latino = 1, sem tags/`\n`/prefixo) com o
    orçamento medido de `core|engines/<engine>|05_review/qa_limits.json`
    (`maxColumns` = total, `maxLineColumns` = só palavra que não quebra) —
    exemplo medido (Bloody Spell: 50 colunas × 6 linhas = 300): `CHANGELOG.md`. Sem slot medido, cai no fallback 1,6x latino / 2,2x CJK.
    Slot com `singleLine: true` mede a fala **inteira numa linha** contando o
    prefixo do falante (`visibleWidthRaw`) e `severity: "error"` torna o
    `length-blowup` bloqueante (legenda do `Dialog`: 102 colunas). Regra de QA de
    registro/calque usa `when.table` casando a base (`Dialog` cobre `Dialog_en`)
    e lookarounds Unicode no `pattern` — `\b` do JS não reconhece `á` como letra.
17. Para cada `error`: **promova a causa**, não a string isolada.
    - padrão de texto recorrente → `promote_fix(fixType: "normalizer_patch")`
      (calcula `expected_hits` e grava na camada certa);
    - nome/termo variando → `promote_fix(fixType: "glossary_alias")`;
    - QA acusando algo aceitável → `promote_fix(fixType: "qa_rule", suppress: true)`;
    - layout/formato que o extrator não entende →
      `promote_fix(fixType: "engine_adapter", fixtureSample: {...})`.
    Depois rode `apply_patches` + `review_translation` de novo.
    A validação ignora os artefatos internos de `03_translated/`
    (`translation_memory.json`, `qa_report.json`, `translate_resume.json`, `*.lock`):
    eles carregam origem EN e texto zh de referência e nunca vão para o jogo.
18. `resolve_review(projectSlug, ids? | all?)` limpa da fila o que foi aprovado;
    itens aprovados viram `05_review/resolved.jsonl`.

## 7. Build Nativo, Auditoria Pós-Build e Entrega

> Regra universal do build + ponteiro: o comportamento por superfície
> (TextAsset, `UITable`, cena, dicas, Modo Foto, `.assets`, DLL, fontes) está
> em `engines/<engine>/CAPABILITIES.md`; aqui ficam só as regras de ordem,
> tamanho e veredito.

19. `build_translation_patch(projectSlug)` — aplica patches, reinjeta
    nativamente `TextAsset` (XML compacto, tamanho/offsets preservados) e a
    tabela `UITable`, gera `06_build/patch/`, `_backup_jogo_original/`, MD5,
    `LEIA-ME_PTBR.txt` e `06_build/build_manifest.json`
    (`table → id → field → {hash, qa_status, injected, occurrences}`).
    Reinjeta também os rótulos de cena (`kind: scene-label`): a cena inteira é
    copiada para `06_build/patch/<rel>` com cada rótulo reescrito no **mesmo
    número de bytes** (padding de espaços), backup em `_backup_jogo_original/`
    e resumo em `artifact.scenes`/`injection.scenes` (aplicados, inalterados,
    `missed`, `overflow`, tamanho preservado).
    `overflow > 0` = tradução maior que o slot: emite
    `E_INJECT_SIZE_MISMATCH`; encurte a string (ou promova um normalizer).
    **Erro de slot stale fecha sozinho (v0.23.1):** build com `overflow == 0`
    emite `E_INJECT_SIZE_MISMATCH` como **info** com `auto_fixed: true`, e o
    `validate_patch` faz o mesmo quando reabre o `.assets` do pacote e acha
    todas as strings injetadas inteiras (`mismatchedTotal == 0`, `cjk == 0`,
    campo `overflowClosed` na resposta). Sem isso um erro de build antigo
    exigiria `force: true` no gate de release mesmo com o pacote limpo.
    `missed > 0` em todas as cenas = os arquivos do jogo já foram patchados
    antes (o injetor casa o texto de origem no offset); sem os originais
    (`Steam → Verificar integridade`) não há o que reinjetar.
    O MD5 do pacote é calculado em **streaming**: o zip passa de 2 GiB e
    `readFileSync` estoura `ERR_FS_FILE_TOO_LARGE`.
19b. `build_offset_patch(projectSlug, assetsOrig?, assetsPatched?)` — gera a
    entrega leve: `06_build/offset_patch/patch_offsets.jsonl` com só o que muda
    (rótulos de cena com `offset`, slot lido do arquivo do jogador via `u32`,
    mais os trechos alterados do `resources.assets`) e o applier
    `aplicar_patch.py/.bat`, que confere o texto de origem de cada trecho antes
    de escrever e aborta se a instalação for de outra versão. Com `--build-dir`
    (árvore `06_build/patch`) e `--orig-dir` (jogo pristino/backup), o emit faz
    diff byte-exato por arquivo e reanexa o padding que o serializador cria no
    fim do `.assets`; o applier reescreve o arquivo inteiro nesse caso. O
    applier localiza o jogo sozinho (registro da Steam + `libraryfolders.vdf`,
    filtro `--game`, `--list-games`, escape `--game-dir`/`--steam-root`).
    **Rótulos de cena no build (v0.18.4):** o `build_offset_patch` reinjeta ele
    mesmo todo registro de `03_translated/*.jsonl` cuja `table` casa
    `^level\d+$` (rótulos de UI, `scene_labels_extra`, dicas) chamando
    `unity-scene-labels.py --all-matches`: o slot é **re-derivado pelo texto de
    origem** a cada build, então registro cujo `id`/offset envelheceu — ou cuja
    frase aparece várias vezes na cena — continua sendo aplicado, e planilha
    mantida fora do pipeline não se perde no próximo build. `records`,
    `applied`, `unchanged`, `overflow` e `missed` por cena saem em
    `artifact.sceneLabels` (e `scene_labels` no relatório do emit).
    Substitui distribuir a árvore inteira (~6,4 GB no Bloody Spell → ~208 KB,
    144 arquivos verificados por MD5 contra o build). Arquivo que o diff não
    representa (cresce de tamanho) sai como entrada `replace_file`, com
    `orig_md5`/`md5`, e viaja inteiro em `files/<caminho>`; o applier confere o
    MD5 do original antes de copiar e é idempotente.
19b-bis. **`validate_patch` relê os rótulos de `.assets` e de cena (v0.18.5).**
    A auditoria do artefato passou a abrir também cada `level*` do build (fora dos
    `.assets`) com o mesmo extrator de cena (`find_labels`/`find_tips`) e, para
    registro que a varredura por âncora não devolve, lê o **slot direto no offset
    do manifesto** (`u32` + UTF-8, `slot_text`). Sem isso 2.407 registros do
    Bloody Spell (`table=resources.assets`/`level*`, campo `label` já traduzido no
    binário) entravam em `missing` e um pacote saudável voltava `ok:false`.
    O veredito agora separa, sem esconder nada:
    - `missing`/`mismatched` — superfície **reliada** e o manifesto diz que
      entregou (`injected != false`): continua bloqueando;
    - `pendingNotInjected` — `injected: false` (extraído, nunca injetado, ex.:
      rótulos `UILabel` de prefab no `resources.assets`): dívida declarada, vira a
      issue `manifest-pending` (`W_MANIFEST_PENDING`), nunca erro;
    - `unverified` — tabela do manifesto sem leitor: issue `manifest-unverified`
      (`W_MANIFEST_UNVERIFIED`), nunca erro.
    `validate_patch` audita em modo somente-leitura (`syncManifest: false` por
    padrão). A promoção `injected: false` → `true` só acontece com
    `syncManifest: true` (`--sync-manifest`) quando o binário já tem o texto
    esperado, igual e sem CJK/pontuação — cada caso sai em
    `structure.syncedManifest`/`syncedInjected`; texto vazio, diferente ou CJK no
    binário continua sendo `mismatched`. Mudar `translation` no manifesto exige
    `--resync-manifest` explícito. Aspas tipográficas (`“ ” ‘ ’`) deixaram de contar
    como pontuação chinesa no `cjk`.
19b-ter. **Rótulo de cena: fonte única, `id` re-derivado, `missed` por causa
    (v0.18.6).** Quatro regras que o build de offsets e a auditoria passaram a
    seguir, para o texto de cena não se perder nem se duplicar:
    - **Fonte única por `(cena, texto de origem)`.** Os registros de todos os
      `03_translated/*.jsonl` são deduplicados antes de chamar
      `unity-scene-labels.py`. O mesmo rótulo em `tutorial_labels.jsonl` e
      `scene_labels_extra.jsonl` era aplicado duas vezes pelo `--all-matches`; a
      segunda passada já não achava o EN e entrava em `missed` (30 dos 32 de
      `level4`). Duplicata com tradução **diferente** vira
      `W_SCENE_LABEL_CONFLICT` (vale a primeira, em ordem alfabética de arquivo, e
      a mensagem diz qual foi ignorada) — não basta deduplicar em silêncio.
    - **`id` re-derivado gravado de volta.** O relatório de `--all-matches`
      devolve `offsets` (`source` → offset final de cada rótulo aplicado ou já
      igual) e o build reescreve só o token `id` da linha que casa `table` +
      `source` no `.jsonl` (evento `I_SCENE_IDS_SYNCED`). Sem isso o `0x...`
      salvo envelhece a cada build e a auditoria perde a leitura direta do slot.
    - **Fallback por texto na auditoria.** Se o offset do manifesto não aponta
      mais para o rótulo, `slot_by_text` procura o texto da **tradução** no mesmo
      layout de slot (`u32` + UTF-8 + padding) antes de classificar como
      `missing`.
    - **`missed` separado por causa.** `alreadyTranslated` = origem fora da cena e
      tradução já no slot (build repetido sobre cena traduzida); `missed` fica só
      com `notFound`, que é perda de verdade.
19b-quater. **Rótulos `UILabel` de prefab no `.assets`** (`kind=assets-ui`, ex.:
    Modo Foto) são injetados pelo `build_offset_patch` por **`id`** (com queda para
    busca pelo texto de origem) e **depois** do `patch_font`/texturas extras,
    que reescrevem o `.assets` inteiro e apagavam os rótulos de
    `sharedassets0.assets` (`fontExtraAssets`); exigem `sizePreserved` e
    `overflow == 0`; o manifesto marca `injected: true`
    (`I_ASSETS_LABELS`) e a auditoria promove `injected: false` → `true` quando o
    binário comprova o texto. **`.assets` fora do build (pós-v0.40.0):** tabela
    `.assets` de `assets-ui` que não é gerada por `fontExtraAssets`/
    `textureExtraAssets`/`resources.assets` (ex.: `sharedassets24.assets`) é
    trazida do backup (ou do jogo, se o arquivo ainda tiver o texto de origem de
    todos os registros) para `_backup_jogo_original/` e para `06_build/patch/`, e
    cada build parte do pristino do backup; o diff do offset patch leva só os
    bytes dos rótulos. Detalhe/limites: catálogo da engine, §5.1.
    **Padding alinhado (v0.27.6):** uma tradução pode ser **maior** que o texto de
    origem se os 0..3 bytes de padding NUL do fim do slot (`u32+texto` alinhado a
    4) bastarem — é o caso de `默认` (6 B) → `Padrão` (7 B) nas legendas dos
    dropdowns do Modo Foto, que ficavam em chinês enquanto as opções já estavam em
    PT (a legenda é um rótulo do prefab, não o texto da lista). Nesse caminho o
    `u32` de tamanho é regravado e o total do arquivo não muda; sem padding NUL
    depois do texto continua sendo `overflow`.
19b-sexies. **Propriedade de prefab que não é texto** (posição/tamanho de um
    rótulo) fica em `05_review/prefab_props.json`: `{ "<arquivo>.assets": [{path_id,
    field, value}] }`, com `field` em caminho de typetree (`m_AnchoredPosition.y`).
    O `build_offset_patch` roda `scripts/unity-prefab-props.py` **depois** dos
    rótulos (o passo re-serializa o `.assets` inteiro, e os `id` de rótulo são
    offsets do estado anterior do mesmo build) e aceita só se o objeto mantiver o
    tamanho e poucos bytes mudarem; o relatório reconfere o campo no artefato e
    falha o build se não bater. Exemplo: a caixa da dica de teclas do Modo Foto
    (`anjiantishi`, 980×80, texto centralizado) desceu 20 px para sair de baixo do
    slider `Olhos Y`. Detalhe: catálogo da engine, §5.1.
19b-quinquies. **Acento com vão sem o build ter culpa.** Fonte CJK — bitmap
    (`m_CharacterRects`) **ou** TTF (`m_FontData`) — pode guardar o acentuado com
    avanço de célula (1 em) e bearing deslocado; o glifo sai centrado e a palavra
    abre vão (`atr á s`, `Ess ê ncia`). Antes de encurtar string: `patch_font` +
    `validate_patch` (`fontMetricDrift`/`fontCoverage`); só entra acento que avança
    ≥1,5× a base e fonte latina não é tocada. Diagnóstico: `patch_font --scan`
    varre **todos** os `.assets` (resources, `sharedassets*`, `level*`) e lista, por
    fonte, glifo ausente, célula vazia e acento ≥1,5× a base; fonte fora do
    `resources.assets` entra por `fontExtraAssets` e `fontDonors` escolhe o doador
    **por arquivo** (TTF do próprio jogo mantém o estilo do glifo mesclado).
    **Orientação do glifo (v0.31.3):** a orientação é **por fonte**, tirada do
    `flipped` da letra base (`o`/`a`/`e`) daquela fonte: as fontes com
    `flipped = True` guardam a célula rotacionada 90°, e as fontes com
    `flipped = False` (`font_big`, `font_daojishibig`, `tck_small`,
    `LUBIANJIANTI`) guardam a célula em pé. O injetor grava na     mesma convenção da fonte, com `uv` da célula, `vert` da tela, `vert.y` no fundo da letra base e
    `flipped` igual ao da base. **Sentido do giro (v0.31.5):** a célula
    `flipped = True` é gravada girada 90° no sentido **horário** (`rotate(-90)`);
    girar no outro sentido inverte 180° e o acentuado sai de cabeça para baixo
    ("atr ás", "botões") mesmo com a letra base certa. Com `flipped = False` a
    célula vai em pé, sem giro. Hardcodar `flipped = True` (v0.31.1) deitava os
    acentos só nas fontes de célula em pé — era o `õ` de "botões" de cabeça para
    baixo nas dicas do tutorial.
    Detalhe/causas: catálogo, §5.2.
19c. **Tabela de UI do `.assets`** (`zh`/`en`/`ja` com o jogo em inglês): traduzir
    só a coluna ZH não muda a tela — use `scripts/unity-l10n-table.py` com
    `05_review/ui_table_pt.json` (mapa **do projeto**). A reescrita preserva o
    tamanho do objeto, então não abrevie para caber. Layout: catálogo, §5.3.
    **Largura (v0.27.0):** o rótulo vive numa caixa fixa do prefab, então string
    PT mais larga que a original aparece cortada na tela (`Teclado` → `Tecado`).
    `scripts/unity-ui-width-scan.py` — chamado pelo `build_offset_patch` logo
    depois do `apply` da tabela — compara cada chave com o `.assets` pristino
    (ideograma = 2 colunas, latino = 1), grava
    `06_build/offset_patch/ui_width_report.json` e, acima de `--max-ratio 1.6` e
    `--max-delta 3` colunas, emite `E_UI_TABLE_WIDTH`: o `validate_patch` reprova
    com o mesmo código e o gate do instalador recusa. `opts.uiWidth.fail` falha o
    próprio build; `opts.uiWidth.maxRatio`/`maxDelta` ajustam o orçamento.
    **Slot medido por chave (v0.31.4):** quando o en original é mais curto que a
    caixa real do menu (`Hard` → `Difícil` na lista de dificuldade), o original
    não serve de régua. `05_review/ui_width_allow.json`
    (`{"allow": [{key, columns, why}]}`) dá o `columns` medido na tela e o
    `build_offset_patch` passa o arquivo ao scanner por `--allow`; essas chaves
    só estouram acima do slot medido (`columns_budget`/
    `allowed_keys` no `ui_width_report.json`) e as demais seguem contra o
    original. Sem o arquivo, o comportamento é o global.
19d. **Literais do `Assembly-CSharp.dll`** (dicas de carregamento, popup de sync,
    atalhos): reescrever **no mesmo tamanho** (`scripts/unity-dll-strings.py` +
    `05_review/dll_strings_pt.json`), senão os `ldstr` seguintes deslocam.
    **Literal curto demais para o PT (v0.21.0) e heap remontado:** nome de
    cena chinês (`'.试炼场'`, 4 caracteres) não cabe "Treino". O `apply` não
    depende mais de folga por literal: **remonta o heap `#US` inteiro em ordem**
    (cada literal vira uma entrada `#US` original ou traduzida, cauda zerada) e
    reescreve todos os tokens `ldstr` `0x70xxxxxx` do arquivo; o total só precisa
    caber no mesmo `size` do heap (sem fragmentação). Uma tradução mais curta do
    mapa deixa de receber preenchimento de espaços e financia as maiores
    (`relocated` no relatório = todas as entradas que mudaram; `noRoom`/`tooLong`
    recusam só quando o heap todo não fecha). O prefixo comprimido do `#US` foi
    corrigido para corpo >= 0x80 e `us_strings` conta refs numa varredura (apply
    real no Bloody Spell em ~2,3 s). **DLLs extras
    (v0.26.0):** o editor da Oficina roda `GameServer_Data/Managed/
    Assembly-CSharp.dll`, com literais próprios (`'1.主角音效'`, lista de
    monstros). `project.json -> dllExtra: ["<caminho relativo>"]` copia o
    pristino do backup (ou do jogo), aplica `05_review/dll_strings_extra_pt.json`
    e grava em `06_build/patch`; o `.pat` só entra se o arquivo mudar. **Sem
    folga não há realocação:** o heap `#US` desse DLL está lotado (2 bytes
    livres, nenhuma entrada sem `ldstr`), então só cabe tradução com o mesmo
    número de caracteres do original (`'1.主角音效'` → `'1.Sons'`, `'音效'` →
    `'FX'`, `'无'` → `'—'`); nomes de monstro em PT-BR exigem folga de doador,
    que esse assembly não tem. O emit
    recusa origem não pristina e o `.assets` que cresce viaja inteiro
    (`replace_file`). **Nomes de enum do metadado (v0.31.2):** rótulo que não é
    literal `#US` — caso de `InputControlType.ToString()` nas dicas de controle
    (`Ataque leve: LeftButton`) — sai da heap `#Strings` do metadado.
    `project.json -> dllMetadata: ["<caminho relativo>"]` +
    `05_review/dll_metadata_pt.json` (`{arquivo: {antigo: novo}}`) passam pelo
    `scripts/unity-dll-metadata.py apply` **no build**, sempre a partir do
    pristino do backup, no mesmo tamanho em bytes (offset fixo na heap),
    idempotente e com evento `I_DLL_METADATA`; o arquivo entra no pacote como
    diff de bytes. Detalhe: catálogo, §5.4 e §5.6.

20. **`validate_patch(projectSlug)` depois do build** — reextrai o `.assets`
    empacotado e confirma contagem/estrutura, ausência de CJK e cobertura de
    glifos (`ç ã õ á é …`) nos arquivos de fonte do jogo
    (**coluna de referência em inglês não conta como CJK:** registro marcado
    `reference:true`/`translate:false` ou coluna conhecida (`ui_en`, `source_en`,
    `en`) guarda o inglês do jogo, que já traz pontuação de largura total
    (`Are there escaper？`); sufixo `_en` de tabela ou campo NÃO basta — o PT
    também mora em `Dialog_en`. A checagem `cjk` os omite e devolve
    `ignoredReference` — Bloody Spell: 153 omitidos, 113 reais no PhotoMode)
    (`W_FONT_MISSING_GLYPH` quando faltar, com `suggestedAction` recomendando a
    tool de correção).
    **Glifo sem contorno:** letra que está no `cmap` mas com a célula vazia não
    desenha nada (o jogo mostra o espaço: "Dem nio", "Irm o") e `fontCoverage`
    acusa `blankGlyphs` — trate como glifo ausente e rode `patch_font`.
    **Métrica dos acentuados:** o mesmo `validate_patch` mede
    `advance`/`vert.x` contra a letra base e devolve
    `artifact.fontMetricDrift` (issue `font-metric-drift` →
    `W_FONT_METRIC_DRIFT`, com receita de `patch_font`). Detalhe: catálogo, §5.2.
21. **Glifo ausente = `patch_font` imediato, sem pausar.** Desde a v0.17.0 o
    `build_offset_patch` já roda `patch_font` sobre o `.assets` do build (é o que
    põe `â ã ç ô õ` e a métrica da letra base no pacote entregue); rode a tool
    manualmente só para o preview de `06_build/` fora do pacote. Se o
    `validate_patch` devolver `artifact.fontCoverage.status` `partial`/`missing`
    (issue `font-glyph-missing`), rode `patch_font(projectSlug)` — a tool chama
    `scripts/unity-patch-font.py`, injeta os acentos nas fontes do jogo (TTF
    embutida, `Font` bitmap ou TMP com `includeTmp: true`) e grava o `.assets`
    patchado **só** em `06_build/` (nunca no `gameDir`). A tool realinha a métrica
    da letra base antes de injetar (`fixedMetrics`), então repetir o build não
    desfaz o ajuste. Reexecute
    `validate_patch` para confirmar cobertura completa; se `stillMissing`
    persistir, passe `donorFont` com uma `.ttf`/`.otf` que tenha os glifos e
    repetir — só então registre a limitação (SDF multi-channel customizado ou
    fonte protegida/ofuscada podem exigir ajuste manual).
    **Doador com célula vazia:** fonte CJK costuma listar o acentuado no `cmap`
    com contorno vazio; copiar isso cria "letra em branco" com o espaço certo.
    O merge só aceita doador cujo glifo tem contorno de verdade, tenta as outras
    fontes do próprio `.assets` como doador de reserva (ARIAL), reescreve glifo
    vazio já existente no alvo (`glyphSources`) e reporta `emptyGlyphs`. Se todas
    as fontes falharem, a fonte original é preservada — nunca grava célula vazia.
    **Fonte sempre do pristino, sem dobrar atlas, idempotente (v0.27.2):** o
    `06_build/patch` sobrevive entre builds, e rodar `patch_font` em cima do
    `.assets` já patchado reinjetava os mesmos acentos e **dobrava/duplicava** o
    atlas bitmap (2048×2048 → 2048×4096 com a imagem original nas duas metades),
    deixando todo texto daquelas fontes invisível — foi assim que o painel do
    Modo Foto ficou em branco. O `build_offset_patch` **nunca patcheia o arquivo
    do build**: copia o `resources.assets` do `_backup_jogo_original` para
    `06_build/font_src/` (com o `.resS` do jogo, uma vez), roda o `patch_font`
    com `--out-dir 06_build/font_out` e usa **esse resultado como base** do
    `06_build/patch` — os `TextAsset`/tabela traduzidos voltam por cima
    (`unity-textasset-patch.py --src font_out --out <patch>`, insumo em
    `06_build/injection_values.json`) e só então vêm a tabela de UI, os rótulos e
    as texturas. Fonte extra (`fontExtraAssets`) é recopiada do backup antes de
    patchear. Não se reescreve `Font`/`Texture2D` dentro do mesmo
    `SerializedFile`: o typetree do UnityPy lê do buffer do arquivo, então
    `set_raw_data` não aparece na leitura seguinte (o reset em memória reportava
    `ok` e o atlas continuava dobrado, e por isso o `--reset-from` foi removido
    em vez de mantido como caminho morto). Sem folga no atlas o injetor **recusa** o glifo
    (`noRoom` no relatório) em vez de crescer; `--allow-resize` é opção e, ao
    crescer, confere com tinta se as UVs antigas continuam em cima do desenho
    (`uvMap`: `scale`/`shift`) — sem tinta em nenhuma convenção, descarta o
    resultado e não grava. Cada fonte reporta `idempotent`: a segunda passada no
    mesmo `.assets` não injeta nada e devolve bytes idênticos. `--selftest` roda o
    teste de atlas sintético (folga, recusa, conteúdo no topo/base).
21b. **Texto dentro de imagem = textura, não string.** "Hold down [E] to pick
    up", "[Q] End", "to sell/revive": nenhum deles existe em `.assets`, DLL,
    `TextAsset`, UITable, StreamingAssets ou `level*` como texto — são `Texture2D`
    (`jianqi*`, `qiehuan*`, `fuhuo*`, `jieshu*`, `zhongjieji*`) com as palavras assadas na
    imagem, então a tradução nunca chega lá. `04_textures/ui/<NomeDaTexture2D>.png`
    (mesma resolução, ícone da tecla recortado com folga e preservado) substitui a
    textura no build: o `build_offset_patch` roda
    `scripts/unity-texture-override.py` sobre o `resources.assets` do build
    **depois** do `patch_font` e devolve `uiTextures`. O atlas vira inline
    (`m_StreamData` zerado) porque o `.resS` não viaja no pacote. Antes de aplicar,
    abra o PNG gerado ao lado do original exportado (fonte fina branca, respiro em
    volta do ícone, acento inteiro). **Tela de imagem inteira** (créditos) pode
    morar em `sharedassets*.assets`: `project.json` → `textureExtraAssets` lista
    esses arquivos e o override roda neles **depois** do `patch_font` (a fonte
    inline reescreve o `.assets`), marcando-os como `replace_file`. Detalhe:
    catálogo, §5.5.
22. `smoke_test_game(projectSlug)` se o executável for acessível e seguro.
23. Relatório final lendo `projects/<slug>/STATUS.md` (métricas + erros abertos),
    `logs/errors.jsonl` e `06_build/build_manifest.json`: informe o caminho exato
    do pacote em `06_build/`, o MD5 e os avisos que exigem observação visual no
    jogo.

19c. `build_nsis_installer(projectSlug?, mode?, sourceDir?, outputDir?, version?,
    translator?, reviewer?, extraTools?, extractIcon?, force?)` — **gate final de
    release**: empacota `06_build/offset_patch` (`mode: "auto"` escolhe offset
    quando existe `patch_offsets.jsonl`) ou `06_build/patch` num `.exe` NSIS com
    os créditos na tela de boas-vindas, busca automática do jogo (Steam via
    registro + **todas** as bibliotecas do `libraryfolders.vdf`, GOG, Epic) ou
    seleção manual, `_Backup_Traducao` que nunca sobrescreve backup existente e
    `Desinstalar_Traducao.exe` que restaura tudo (restauração com
    `${If} ${FileExists}` do backup e **aborto antes de apagar o backup** se
    alguma cópia falhar — `IfFileExists ... +2 0` aqui pulava a restauração
e apagava os originais, v0.23.3). Jogo já traduzido: com backup anterior o
    `.nsi` mostra `MB_YESNO` e o "Não" termina em `Quit` (fecha a janela,
    `SetErrorLevel 6`); o `_Traducao_PTBR` (cache de `.pat`) sai no próprio
    caminho e também em `.onGUIEnd`, que cobre Cancelar/fechar — o
    `_Backup_Traducao` não é tocado. Ícone (v0.23.4): `icone_do_jogo` monta o
    `.ico` dos `RT_ICON` do `.exe` do jogo (blobs originais, 16→256 px) e o
    `.nsi` recebe `Icon`/`UninstallIcon`/`MUI_ICON`/`MUI_UNICON`; sem `pefile`
    no `tools/env`, cai no `.NET` via PowerShell. O blob de `RT_ICON` é DIB
    cru — `Image.open` direto nele devolve vazio. **VPatch (v0.25.0):** o build
    gera um `.pat` por arquivo com `GenPat.exe` (vem no NSIS, `Bin/`) a partir de
    `06_build/_backup_jogo_original` → `06_build/patch`, grava `<n>.pat` +
    `patches.ini` no payload e o `.nsi` aplica com
    `vpatch::vpatchfile` (`OK` = substitui, `OK, new version already installed`
    = segue, resto = restaura o backup e aborta com `SetErrorLevel 2`). O CRC do
    `.pat` é a validação de versão; não há applier Python/PyInstaller embarcado
    nem `py -3`.     Portar o patch para NSIS puro não dá: `FileOpen` só aceita
    `r|w|a` e os trechos cobrem 9,48 GB.
    **Caminho do Steam (v0.31.6):** `HKCU\Software\Valve\Steam\SteamPath` vem
    como `c:/program files (x86)/steam` — minúsculo e com **barra normal**. O
    Windows aceita, mas `FileOpen`/`CopyFiles`/`Delete`/`RMDir` do NSIS tratam
    `/` como parte inválida do nome: a sonda `ChecarEscrita` reprovava uma pasta
    gravável ("sem permissão de escrita") e o `libraryfolders.vdf` nem era lido.
    O `.nsi` normaliza todo caminho (`NormalizarCaminho`, `/` → `\`) sobre o
    `SteamPath`, o `InstallPath` do WOW6432Node e o caminho digitado/colado à
    mão. Teste de regressão: `tests/run-all.js` (item 87) exige
    `Function NormalizarCaminho` e ≥3 chamadas no `.nsi`.
    **Atualização de versão (v0.31.7):** o `.pat` casa por CRC, então arquivo
    traduzido por um pacote ANTERIOR não é o original nem o texto novo: o
    `vpatch` recusava o primeiro arquivo e a instalação abortava com
    `SetErrorLevel 2` — o rollback restaurava tudo e ainda apagava o
    `_Backup_Traducao`, que era o único caminho de volta do jogador. No laço de
    aplicação, quando o `.pat` recusa e existe o original em
    `_Backup_Traducao` para aquele arquivo, o `.nsi` copia o backup por cima,
    reaplica o mesmo `.pat` **uma vez** e conta em `$R8` ("restaurados do backup
    e reaplicados"). Sem backup o comportamento é o anterior: restaura tudo e
    aborta com a mensagem de "Verificar integridade". Teste de regressão:
    `tests/run-all.js` (item 87) exige o marcador "restaurando o original do
    backup" e ≥5 `vpatch::vpatchfile` no `.nsi`.
    Recusa compilar com erro aberto
    em `logs/errors.jsonl`; `force: true` empacota mesmo assim e devolve os
    pendentes. `build_translation_patch` e `build_offset_patch` **nunca** chamam
    esta tool: durante a tradução a saída é `06_build/patch` ou
    `06_build/offset_patch`, e o `.exe` só nasce quando o usuário confirma no
    chat que a tradução está consolidada (builds iterativos não geram instalador).
19d. Créditos são contínuos e leves: `project.json -> credits`
    (`translator`/`reviewer` padrão) e `credits.tools` recebe a ferramenta de
    terceiro a cada etapa (UnityPy, QuickBMS, GodotPckTool, UnrealLocres,
    unrpa/unrpyc, PaddleOCR, ComfyUI/LaMa, fontTools, NSIS), **sem duplicar por
    `name`**. `registerProjectTool(slug, {name, author, role, stage})` e
    `05_review/credits_extra.json` (ou `extraTools`) registram o que foi usado
    fora do MCP (UABEA, dnSpy, RAD Video Tools…). Instalador e
    `LEIA-ME_PTBR*.txt` imprimem a lista.
    **Fonte única (v0.23.2):** autor padrão, catálogo de ferramentas e as
    ferramentas por etapa vivem em `core/credits.json` — `src/project-manager.js`
    (`DEFAULT_CREDIT_AUTHOR`/`KNOWN_TOOLS`/`STAGE_TOOLS`), `scripts/project_paths.py`
    (`DEFAULT_CREDIT_AUTHOR`/`KNOWN_TOOLS`/`normalize_credits`) e
    `scripts/build-nsis-installer.py` leem esse arquivo. **Nunca** reescreva o
    autor, a entrada do NSIS ou a lista de etapas no JS/Python: instalador,
    LEIA-ME e STATUS divergiriam. `normalize_credits` tem a mesma regra nos dois
    lados (preenche autor/papel/etapa pelo catálogo e deduplica por `name`); o
    teste 90 falha se o literal do autor ou `Nullsoft & NSIS` aparecer em
    `src/`/`scripts/`.
19e-2. **Falas de cena dos `level*` (v0.31.8).** O tutorial e os eventos guardam
    falas em chinês dentro do próprio `levelNN`, fora de TextAsset/tabela, como
    `u32 LE tamanho + utf-8 + NUL` (slot de bytes fixo; o objeto não pode
    crescer). `scripts/unity-scene-dialogs.py` extrai por varredura de bytes
    (`extract`) e injeta (`apply`) regravando o `u32` com o tamanho novo e
    enchendo o resto do slot com NUL — nunca espaços, para a legenda
    centralizada não deslocar. `03_translated/scene_dialogs.jsonl`
    (`{table: levelNN, id, source, translation}`) é a fonte; `build_offset_patch`
    roda o injetor **depois** do passo de rótulos de cena (que recopia do
    `_backup_jogo_original`) e registra     `report.scene_dialogs`; fala que não
    cabe no slot vira erro `E_INJECT_SIZE_MISMATCH` e o build não fecha.
    Como PT ocupa mais bytes que ZH, a tradução já nasce com **orçamento em
    bytes por fala** (`temp/refit-scene-dialogs.py`): rascunho com `hy-mt1.5` e
    reescrita por orçamento com o modelo de polimento (`gemma3-12b`), com o
    limite de caracteres de cada linha no prompt, duas rodadas e a dica de
    quantos bytes faltam. Só quando nem a reescrita cabe o texto perde
    cláusulas finais inteiras (nunca corte no meio da palavra). O passo de
    falas **parte sempre do pristino** antes de injetar: a árvore do build pode
    trazer o pacote anterior (falas já em PT), e injetar de novo sobre ela dava
    `missed` e deixava o texto antigo — por isso recopia o `level*` do
    `_backup_jogo_original` e reaplica os rótulos de cena daquela tabela antes
    das falas. O passo de **rótulos** ignora `kind=scene-dialog`/`field=dialogue`:
    senão o rótulo consume o slot com padding de espaço (legenda sai
    descentralizada) e o injetor de falas entra em `missed` — cada falar tem um
    dono só. Teste 107 roda o `--selftest` do injetor (cabe, overflow recusado,
    build repetido idempotente, extração acha o slot).

19f. **Vídeo com legenda queimada — `translate_video` (v0.33.6, 30ª tool; tarja opaca `band` padrão, validada).**
    `.mp4/.webm/.mkv/.bik/.unt` que trazem a legenda "assada" na imagem não passam
    por nenhuma superfície de texto (`.unt` é o vídeo do jogo: contêiner ASF com
    WMV3/WMA, igual a `.asf`/`.wmv`); a tool chama `scripts/video/video_pipeline.py`, que
    roda **cinco etapas isoladas de VRAM** com `logs/progress.json` + HUD em cada uma
    ("Extraindo frames" → "OCR Temporal" → "Traduzindo falas" →
    "Inpainting ProPainter (GPU)" → "Renderizando legenda & Remux"):
    - **frames**: ffmpeg separa PNG + áudio; `.bik` passa antes por ffmpeg num
      `.mp4` lossless temporário em `04_textures/video_work/<stem>/` (builds atuais
      já leem Bink; sem ffmpeg com Bink, cai em `radvideo64.exe BinkConv`);
    - **OCR temporal**: PaddleOCR só na faixa inferior (`roiBottomRatio`, 0.35 padrão,
      1.0 para créditos), **passo 1** (`ocr_step` 1; `--ocr-step 2` só para teste
      rápido) e limiar de confiança **0,35** (`OCR_MIN_CONF`, também enviado como
      `text_rec_score_thresh` ao PaddleOCR): no fade-in/fade-out a legenda está
      translúcida e o OCR devolve 0,35–0,5 — cortar em 0,5 perdia os primeiros e
      últimos frames da fala e o inglês vazava. A faixa é reduzida para 1280 px de
      largura antes do OCR (1920 px custa ~13 s/frame no CPU, 1280 px ~7 s com o
      mesmo texto; `AUTOLOCALIZE_OCR_WIDTH` ajusta). `merge_frame_detections` junta
      as **linhas da mesma legenda** no frame (duas detecções do mesmo frame viram
      uma fala; sem isso cada linha piscava 1 frame) e `group_detections` junta
      detecções consecutivas com texto igual/similar (≥0.85) e gap ≤4 frames em
      `[start_frame, end_frame, bbox, source_text]`; fala que aparece em **um**
      frame amostrado é ruído de OCR (`Y`, `2`) e sai fora. `merge_split_blocks`
      junta o **mesmo texto** partido em dois blocos por uma pausa de até 8 frames
      (no vídeo real o OCR perdeu 3–8 frames no meio da fala e a legenda piscava).
      Grava `subtitles_extracted.json`;
    - **tradução**: `scripts/unity-translate.py <jsonl> --map <mapa> --source-lang en
      --tone souls --batch 8 --types ""` (o script escreve um mapa
      `{origem: tradução}` e filtra por `--types`; `--types ""` aceita os registros
      de vídeo, que não têm `type`), depois `keep_alive: 0` nos modelos do Ollama —
      a GPU fica **livre antes** do ProPainter;
    - **tarja opaca (`inpaintEngine: "band"`, padrão desde a v0.33.0, sem GPU)**:
      retângulo opaco `#0A0A0C` (`BAND_FILL`), canto arredondado de 12 px
      (`BAND_RADIUS`), filete branco a 10% (`BAND_BORDER_ALPHA`) e texto PT-BR
      branco centralizado em Segoe UI 46 px proporcionais à altura
      (`BAND_FONT_RATIO`). `band_clean_text` higieniza o que a fonte não desenha
      (`\\N`, `～`→`~`, `─`→`-`, controles, largura zero). `band_cues` usa
      **exatamente os frames do run real** de cada fala (`start_frame`/`end_frame`
      do bloco, com `pad=0`; `BAND_PAD` de 6 frames só é fallback quando o run
      real não pôde ser medido), não cobre o vão entre falas (nada de tarja em
      frame vazio), descarta fala fora do vídeo e corta o cue para **não
      sobrepor** o seguinte: em falas coladas o cue anterior vai até `block_end`
      e o próximo só entra em `block_start`. A tarja segue o texto original no
      tempo real, sem depender do offset do `.ass` nem de ajuste manual de tempos. `band_layout` dimensiona a
      tarja cobrindo a bbox original + folga enxuta (`0,55*fs` lateral e `0,30*fs`
      vertical: 25 px e 14 px a 1080p) e o texto PT-BR medido, centralizada na
      bbox, limitada a 94% da largura e 34% da altura (não vira faixa gigante).
      Com `--reuse-ass` (sem OCR/bbox) `detect_source_run` acha a caixa do texto
      original num frame âncora com o detector do PaddleOCR e rastreia o mesmo
      padrão de glifos (top-hat + `matchTemplate`, correlação ≥0,5) para trás e
      para frente, parando no primeiro frame em que o padrão some; o bloco passa a
      usar os tempos reais do run (`timing: "source_runs"`, `alignedBlocks`) e a
      bbox medida no run, então o vão entre falas fica sem tarja. Se o run não
      puder ser medido, cai para `detect_source_bbox` + `BAND_PAD` (`timing:
      "fallback"`). As caixas do detector são cacheadas em `band_detect_cache.json`
      por vídeo (tamanho/mtime)/dimensões/ROI (`band_detect_scope`);
      `detect_source_run` e `find_band_residuals` reutilizam o cache (o
      verificador nem carrega o PaddleOCR quando todos os frames estão em cache) e
      o `inpaint_report.json` grava `secondsSourceRuns`, `secondsResidual`,
      `secondsRender`, `detectorCalls` e `detectionCacheHits`.
      **Sem `--reuse-ass` (v0.33.6):** o OCR roda em processos paralelos
      (`AUTOLOCALIZE_OCR_WORKERS`, `AUTOLOCALIZE_OCR_CHUNK`) com checkpoint por
      frame em `ocr_detect_cache.json` (`ocr_cache_scope`); `_ocr_bbox_ok`
      descarta caixa fora do frame/alta demais (>12% da altura) e o modo band
      refina tempos/bbox dos blocos do OCR com `detect_source_run`
      (`timing: "ocr_source_runs"`). `source_lang_of` converte o código do OCR
      (`ch`→`zh`; `en`/`es`/`ja` iguais) antes de `unity-translate.py
      --source-lang`; o relatório grava `secondsOcr`/`secondsTranslation`.
      Rodada sem `--reuse-ass` no vídeo de 35 s (`--lang en`): OCR frio 1751,5 s
      (840 frames → 10 blocos), tradução 19,3 s, band 216,4 s com cache (0
      chamadas, 49 acertos, 0 resquícios/39 frames), `ocr_source_runs` com 10
      blocos alinhados e os mesmos frames do `.ass` validado.
      **Regra fundamental (v0.33.2, validada no vídeo real): zero resquício da
      legenda original.** `validate_band_coverage(cues)` confere que a bbox
      original de cada fala fica inteira dentro do retângulo da tarja antes do
      render e **aborta** se escapar (mesmo 1 px); `band_layout` aceita bbox até
      94% da largura e 34% da altura (limites da própria tarja, sempre cobertos) e
      `inpaint_report.json` grava `originalCovered: true`. Conferido no vídeo de
      35 s (10 tarjas, 732 frames, transições e amostras sem inglês visível).
      **Verificação automática (v0.33.3+):** `transition_fade_frames(cues)` pega as
      pontas do fade (`start_frame`/`end_frame`), o começo/fim do bloco real
      (`block_start`/`block_end`) e os vizinhos de dentro e de fora de cada
      transição (`s-1`/`e+1`), para pegar texto original que tenha ficado fora da
      janela da tarja;
      `find_band_residuals` roda o detector de texto do PaddleOCR na faixa
      inferior desses frames e acusa toda caixa que não fique inteira dentro de
      uma tarja ativa (altura 0,8–12% da altura, largura ≥2% da largura, score
      ≥0,35, largura ≥1,2× a altura (descarta silhueta/objeto estreito) e começo
      na metade de baixo da ROI; o filtro descarta caixas altas e realces de
      nuvem/corte de cena). O pipeline
      roda esse verificador **antes do render** e aborta se houver resquício,
      gravando `residualChecked`/`residualHits` no `inpaint_report.json`.
      `scripts/video/check_band_residual.py --work-dir <video_work>` repete a
      conferência num trabalho existente e reaproveita `band_detect_cache.json`
      (grava `residual_report.json` com `detectorCalls`/`cacheHits`, saída 1 se
      houver hit); `--self-test` (teste 109) usa frames sintéticos com texto
      coberto, texto fora, fade a 35% de opacidade, bloco com folga para conferir
      que `detect_source_run` devolve só o run real (frames vazios de fora ficam
      sem tarja) e que a segunda chamada sai do cache sem detector.
      `render_band_frames` desenha com Pillow e copia os frames sem fala; o render
      é ffmpeg/libx264 sem `.ass`.
      Roda em **CPU**; `needs_cuda` só aciona `cuda_info` para `lama`/`propainter`.
      `inpaint_report.json` grava `engine: "band"`, nº de blocos/cues, tempos e a
      geometria de cada tarja;
    - **inpainting por segmento (legado `lama`/`propainter`)**: `expand_segments` pega só os intervalos com fala
      (**+9 frames** de contexto, `SEGMENT_PAD`, unidos quando se tocam — 9 frames
      ≈ 0,4 s a 24 fps cobrem o fade) e `prepare_segments` recorta cada um na **ROI
      mínima** (`roi_box`: união das bboxes + 14 px + 16 px de margem, altura mínima
      220 px de contexto, alinhada a 8 px). **Máscara por frame** (`mask_mode
      "glyph"`): top-hat isola o traço claro da letra (fundo preto, branco ou
      nuvem), restrito à união das bboxes, com dilatação de 5 px (`--mask-dilate`)
      para cobrir contorno/sombra — sem retângulo grande e sem máscara única
      propagada, que deixava falas de fora quando o segmento unia vários cues.
      Frame sem legenda
      é **cópia direta** e nunca entra na rede: o vídeo inteiro em 1920×378 levava
      mais de uma hora numa RTX 2060 Super. **Motor legado `lama`: LaMa TorchScript**
      (`inpaintEngine: "lama"`): `scripts/video/lama_inpaint.py` carrega
      `C:\ComfyUI\models\inpaint\big-lama.pt` com
      `torch.jit.load(..., map_location="cuda").eval()` — sem subir o ComfyUI — e
      roda todos os segmentos numa execução só (`--jobs`, modelo carregado uma
      vez), em lote de 4 e com padding reflexivo para múltiplo de 8. Medido no
      vídeo real: ~0,3 s por recorte de 632×224 (103 frames em 65 s, incluindo
      carga). `inpaintEngine: "propainter"` continua disponível como alternativa
      temporal: `prefill_segment` apaga o texto do recorte com `cv2.inpaint`
      (Telea, +9 px, em escala reduzida para ~520 px) **antes** dele, porque o
      ProPainter mistura pixels das janelas temporais no resultado e deixava um
      fantasma da legenda dentro do buraco; roda `--fp16 --subvideo_length 48
      --neighbor_length 10 --ref_stride 10 --resize_ratio 0.75 --save_frames`
      (0,75 processa e devolve no tamanho do recorte; não é downscale permanente).
      `stitch_segment` devolve o recorte ao frame original **só na área mascarada**
      (borda com 4 px de desfoque, sem `ghost_blur`), preenche o miolo com a cor
      local em fundo uniforme (preto/branco) e um `cv2.inpaint` Telea final apaga
      eco fraco de texto nos frames do segmento. `--reuse-ass <arquivo.ass>` pula
      OCR/tradução e reaproveita tradução/tempos PT-BR já validados.
      `inpaint_report.json` grava motor,
      dispositivo, GPU, frames enviados/totais e tempo por segmento. **Trava de
      CUDA (só para `lama`/`propainter`; `band` não usa): `cuda_info` aborta com
      erro explícito se `torch.cuda.is_available()` for falso — CPU não é opção
      para os motores de IA (o `tools/env` não tem torch; a inferência usa o Python
      global com torch cu121);
    - **render**: no `band`, ffmpeg codifica os frames já com a tarja (`libx264`
      CRF 16, `yuv420p`) e remuxa o áudio original; no legado, `.ass` gerado por
      `build_ass` (fonte proporcional à altura, contorno e sombra, quebra em espaço,
      acentos PT-BR) é queimado por ffmpeg e remuxado em `04_textures/videos/`;
      `.bik` é reconvertido com `radvideo64.exe binkc` se o RAD responder (timeout;
      senão mantém o `.mp4` renderizado). Os tempos do legado vêm de
      `sync_cues`: `Start`/`End` de cada evento ficam **na janela mascarada** do
      segmento (não no frame em que o OCR viu o texto) e o evento que termina é
      cortado no começo do seguinte, sem sobreposição — evitando PT-BR sobre frame
      sem máscara.
    **Contêiner**: ASF (`.unt/.asf/.wmv`) não aceita `libx264`, então a saída PT-BR
    desses três sai em `.mp4` (`SAIDA_MP4` no pipeline).
    **Ferramentas**: ffmpeg 9 removeu `-vsync`, então a extração usa `-fps_mode
    passthrough` (o `-vsync 0` fica como fallback); PaddleOCR 3.7 instancia com
    `enable_mkldnn=False` e a saída é lida de `rec_texts/rec_polys/rec_scores`
    (o 2.x continua aceito).
    **Interpretadores:** o pipeline roda no `tools/env` (PaddleOCR) e o ProPainter
    em processo próprio com o interpretador que tem `torch` (`find_torch_python`
    testa `tools/env`, `sys.executable` e `py -3`) — neste PC o `tools/env` não
    tem torch, então a inferência usa o Python global (torch 2.5.1+cu121, CUDA na
    RTX 2060 Super). `setup_propainter.py --check-only` devolve `torchPython`,
    versão do torch, GPU e VRAM.
    Parâmetros: `videoPath` (obrigatório), `projectSlug`, `sourceLang`,
    `roiBottomRatio` (0–1, padrão 0.35), `subvideoLength` (10–200, padrão 30),
    `inpaintEngine`/`videoMode` (`band` padrão | `lama` | `propainter`), `fontSize` (auto pela altura) e
    `dryRun` (para no OCR/tradução). A validação de
    parâmetro vive em `validateVideoOptions` (`src/video.js`) e é testada offline.
    **Build**: `04_textures/videos/` espelha a árvore do jogo (ex.:
    `BloodySpell_Data/Movies/intro.mp4`); `build_offset_patch` copia cada arquivo para
    `06_build/patch` e o declara `replace_file` (`--full-file`), porque um vídeo
    recodificado não é diff de bytes. LaMa e ProPainter são créditos fixos (`core/credits.json`,
    autor `sczhou`, etapa `04_textures`). Setup dos pesos e do repo:
    `scripts/video/setup_propainter.py` (`tools/propainter/`, fora do git).
    Telemetria: `I_VIDEO_TRANSLATED` (build) e `E_VIDEO_FAILED`.

19g. **Auditoria visual automática — `visual_qa_capture` (v0.34.0, 31ª tool; `launchGame: false` padrão).**
    A tool chama `scripts/qa/visual_qa_capture.py` e nunca abre o jogo sem pedido:
    `mode` `folder` (padrão seguro; lê PNG/JPG de `inputDir` ou
    `05_review/screenshots/`), `window` (acha o HWND do jogo já aberto pelo título
    ou basename do `exePath` e captura sem roubar foco), `background` (**só**
    com `launchGame: true` explícito; `validateVisualQaOptions` e o script
    recusam o contrário) ou `rdp` (v0.39.2: sessão RDP paralela de QA — o script
    fala com o runner em `127.0.0.1:<rdpPort>` (padrão 47731), que dentro da
    sessão RDP captura a janela do jogo por recorte da tela da sessão
    (`window_screen: true`; D3D não sai no `PrintWindow`), envia teclas reais
    (`keybd_event`) e cliques; o console do usuário não é tocado; sem
    `launchGame` só anexa a um jogo já aberto).
    **Setup reproduzível:** `scripts/qa/setup_qa_session.py` (`status`/`up`/`down`) +
    `scripts/qa/rdp_runner.py` + `scripts/qa/qa_client.py` (versionados). `up` (elevado) verifica/cria
    o usuário local `qa` (senha em `temp/qa/qa_pass.txt`, grupo Usuários da Área de Trabalho
    Remota), copia um Python acessível ao `qa` para `temp/qa/python` (o venv depende do perfil do
    usuário primário, que o `qa` não lê), registra a tarefa `AutoLocalizeQA` (AtLogOn, Interactive,
    runner versionado) e abre o `mstsc` minimizado; `--exe`/`--appid`/`--steam` adaptam a outro jogo.
    **Ao terminar o teste, rode `down`**: fecha o jogo, faz logoff do `qa`, fecha o `mstsc` e reabre
    o Steam no usuário primário (não pode haver duas sessões Steam ao mesmo tempo; o `up` fecha o
    Steam da sessão primária antes de abrir a sessão de QA). No `background` o exe roda num **Desktop virtual
    oculto** (`CreateDesktopW`, `AutoLocalizeQA`) em modo janela
    (`-screen-fullscreen 0 -popupwindow` para Unity); se o Desktop falhar ou a
    engine pausar fora do foco (captura preta ou idêntica após tecla), cai para
    janela fora da área visível (`x=-32000, y=-32000`) com foco apenas no
    instante da captura. Captura via `PrintWindow` com `PW_RENDERFULLCONTENT`
    (0x2), salva PNG; teclas (`keys: string[]`, ex.: `["Enter","Down"]`) vão por
    `PostMessageW` (`WM_KEYDOWN`/`WM_KEYUP`) direto no HWND, sem `SendInput` nem
    cursor físico. Processo e Desktop são fechados em `finally` (nunca deixa
    zumbi). Parâmetros: `mode`, `projectSlug`, `inputDir`, `exePath`, `rdpPort`
    (1–65535, padrão 47731, só no `rdp`), `lang`
    (OCR, padrão `ch`), `maxFrames` (1–200, padrão 10), `intervalSec` (0–120,
    padrão 2.0), `keys`, `fallbackVision` (sem OCR segue só com heurísticas de
    imagem), `dryRun` (só valida, não executa nem emite evento).
    **Inspeção:** PaddleOCR (`enable_mkldnn=False`, 3.x) + heurísticas locais
    classificam cada frame em `E_VISUAL_BLACK_SCREEN` (média de luminância
    ≤10 e desvio ≤6), `E_VISUAL_CJK_RESIDUAL` (CJK com conf ≥0,5),
    `E_VISUAL_MISSING_GLYPH` (`□ ☐ ☒ ▯ ⬜ ⬛`/U+FFFD), `W_VISUAL_EN_LEAK` (termos
    Play/Options/Settings/Workshop/Quit/Back/Continue/Confirm/Cancel/Press/Hold
    down fora do glossário `translate:false`), `W_VISUAL_EDGE_CLIP` (bbox a
    ≤4 px da borda lateral), `W_VISUAL_GLYPH_GAP` (acento solto em palavra:
    `atr á s`, `Ess ê ncia`) e `W_VISUAL_LOW_CONTRAST` (info; razão WCAG <3:1).
    Saída: PNGs anotados (Pillow; caixas vermelhas=erro, laranja=aviso, azul=info)
    e `visual_qa_report.json` em `05_review/visual_qa/<timestamp>/`. Sem
    `dryRun`, emite eventos (`stage: "05_review"`; erros espelhados em
    `logs/errors.jsonl`), grava achados error/warning em `needs_review.json`
    (`type: "visual"`, idempotente por frame+texto+código), emite
    `I_VISUAL_QA_CAPTURED`/`E_VISUAL_QA_FAILED` e regenera o `STATUS.md`.
    `--selftest` (teste 110) é 100% offline (frames/dados sintéticos; sem abrir
    jogo nem carregar modelo) e testa as 7 regras, anotação, relatório,
    glossário `translate:false`, teclas VK, args de janela e a trava de
    `background` sem `--launch-game`. Validação de parâmetro em
    `validateVisualQaOptions` (`src/visual-qa.js`).

## 8. Telemetria e códigos

Todo evento tem `{ts, project, engine, stage, severity, code, target, message,
auto_fixed, suggested_action}` e `stage` ∈ `01_extract | 02_glossary |
03_translate | 04_textures | 05_review | 06_build | promote`.

| Código | Quando |
| --- | --- |
| `E_EXTRACT_TRUNCATED` | coverage achou arquivo com texto nunca varrido |
| `E_CJK_RESIDUAL` | caractere/pontuação chinesa no texto traduzido |
| `E_FIELD_DIVERGENCE` | `description` e `detail` do mesmo `id` divergem |
| `E_ALIAS_DRIFT` | termo do glossário aparece com variante não canônica |
| `E_GLOSSARY_MISS` | termo obrigatório do glossário sumiu/trocado por sinônimo na tradução (trava do QA) |
| `W_TABLE_SYNC_DIVERGENCE` | `03_translated/tables/*.xml` diverge da memória aprovada antes do build |
| `E_INJECT_SIZE_MISMATCH` | tradução maior que o slot do `.assets` (fechado por build/`validate_patch` sem overflow, `auto_fixed`) |
| `W_STALE_PATCH` | regra declarativa sem ocorrências (obsoleta) |
| `W_FONT_MISSING_GLYPH` | fonte do jogo não cobre acento usado |
| `W_FONT_METRIC_DRIFT` | acento presente com `advance`/`vert.x` de célula CJK (espaço no meio da palavra) |
| `I_FIX_PROMOTED` | correção promovida para glossary/patch/qa_rule/adapter |
| `I_FONT_PATCHED` | `patch_font` injetou glifos nas fontes (com `stillMissing` vazio) |
| `I_UI_TEXTURE_OVERRIDE` | `04_textures/ui/*.png` substituiu `Texture2D` de prompt (`uiTextures`) |
| `E_VISUAL_*` / `W_VISUAL_*` | achados da auditoria visual (`visual_qa_capture`): tela preta, CJK residual, glifo ausente, vazamento EN, corte na borda, vão em acento, contraste baixo |
| `I_VISUAL_QA_CAPTURED` / `E_VISUAL_QA_FAILED` | auditoria visual concluída / falhou (captura ou relatório) |

### HUD de progresso (v0.29.0)

`translate_texts`, `translate_texture` e `translate_textures_batch` mantêm
`projects/<slug>/logs/progress.json` (legado: `temp/workspace/progress.json`)
com escrita **atômica** (`.tmp` + rename) por `src/progress-tracker.js` no JS e
`scripts/progress_tracker.py` nos scripts de textura, e abrem **uma** janela
nativa por lote (`scripts/progress_hud.py`, tkinter, 540×360, canto inferior
direito) disparada com `detached: true`, `stdio: "ignore"` e `child.unref()` —
o canal stdio do MCP nunca é tocado e o lote não espera a UI. Campos: `active,
taskType, projectSlug, title, stage, activeModel, current, total, percent,
itemsPerMin, etaSeconds, previewSource, previewTarget, previewImagePath,
warnings, errors, startedAt, updatedAt, status`. Atualize o arquivo a cada fase
(texto: Fase 1, `keep_alive: 0`, Fase 2, janela concluída; textura: `OCR`,
`Inpaint LaMa`, `Gate anti-sobreposição`, `Render PT-BR`) e termine com
`status: "completed"`/`"error"` + `active: false`. Lock `progress.json.hud.pid`
evita duas janelas no mesmo projeto. `AUTOLOCALIZE_NO_HUD=1` (ou `npm test`) desliga **só a janela**: o arquivo continua sendo escrito, e nenhum teste abre
Tk. Diagnóstico sem GUI: `--dry-run`/`--selftest`.

**HUD em fluxo Python (v0.38.0).** Quem abre a janela é o JS (`ensureHud`) **e**
o Python: `ensure_hud(progress_path)` em `scripts/progress_tracker.py` (espelho
do JS) roda no `Progress.__init__`, então qualquer script Python que use o
tracker (texturas e lotes diretos, ex.: a MT `hy-mt1.5` em `temp/gujian/mt_hy.py`)
também abre `scripts/progress_hud.py` destacado, com o mesmo lock
`progress.json.hud.pid`. Lock com PID morto é órfão e é removido antes de abrir;
`pythonw.exe` do venv → `python.exe` → PATH; falha de spawn não é silenciosa
(grava em `<progress>.hud.log`). `AUTOLOCALIZE_NO_HUD=1` continua desligando só a
janela.

**Pausar/Continuar e `.bat` do projeto (v0.39.0).** O HUD tem o botão
Pausar/Continuar, que grava `{"action": "pause"|"resume"}` em
`<progress>.control.json` (atômico). O tracker (JS e Python) escreve
`canPause: true`; ao ver `pause`, termina o item atual, grava
`status: "paused"`/`stage: "Pausado — aguarde Continuar no HUD"`, grava
heartbeat ~30 s (nunca 4x/s) e só volta a `running` no `resume` (tempo pausado
sai de itens/min/ETA; `control.json` é removido ao retomar e no início de cada
lote). No JS os laços assíncronos usam `tickAsync`/`waitIfPausedAsync` (o event
loop não trava na pausa; o `tick` síncrono continua para compatibilidade). Taxa e
ETA de lote retomado (`current > 0`) usam `startCurrent` (só o avanço desta
sessão).
`health()`/`progressHealth()` classificam `paused` (PID vivo) como `paused`, não
`stalled`; `dead` continua fechando em erro. `AUTOLOCALIZE_NO_HUD` não afeta a
pausa. Todo projeto criado por `createProject` e todo lote com `projectSlug`
ganha `projects/<slug>/continuar_traducao.bat`, que chama
`scripts/continue_batch.py <slug>` (python do venv ou `python` do PATH). O
launcher lê `projects/<slug>/continue.json`
(`{"title", "command": [...] | "...", "cwd"}`; tokens `{python}`, `{root}`,
`{slug}`, `{project}`), recusa iniciar se já há lote com PID vivo no
`progress.json` (PID vivo e executor plausível `python*`/`pypy*`/`node*`; só
garante o HUD), usa lock exclusivo atômico `logs/batch.lock`, valida `slug` e
`command`, marca `error` progresso de PID morto, remove `control.json`/lock
`.hud.pid` órfãos e executa o comando no console; `--dry` mostra o comando
resolvido (JSON também quando há lote ativo) e `--selftest` não abre nada. No Gujian: `continue.json` → `temp/gujian/run_mt_hy_all.py`.
(v0.39.1) O lock `.hud.pid` só conta como vivo se o PID ainda for um processo
Python (`pid_is_python`/`pidIsPython`); PID reciclado pelo Windows para outro
`.exe` é órfão e o HUD abre de novo (`ensure_hud`, `ensureHud`, `prepare`).

**Auditoria v0.40.0 (parâmetros e isolamento).** `validate_patch` expõe
`syncManifest` (default `false`: auditoria somente-leitura; `--sync-manifest`
só promove `injected` quando o texto encontrado == o esperado e sem CJK, e
`translation` só muda com `--resync-manifest` explícito); `translate_video`
expõe `reuseAss`; `patch_font` expõe `scan`/`rebuildAccents`/`allowResize`;
`apply_glossary` aceita `projectSlug`; `translate_texts` aceita `task`
(`ui`/`literary`); `translationRecord` aceita `occurrence`. Dados do jogo
(glossário base, falantes e homófonos do Bloody Spell) vivem no
`projects/<slug>/language_pack.json` do projeto ativo, lido por
`loadLanguagePack` — o núcleo não herda termos de outro projeto. Os erros
bloqueantes de QA (`placeholder-mismatch`, `cjk-residual`, vazio) não entram no
`translate_resume.json` nem no write-back XML; `restorePlaceholders` é passe
único; `parseTableXml` é consciente de aspas/CDATA/rich-text; `tableNameParts`
usa allowlist de idiomas; o HUD trata estado `missing`, mantém o fallback de
texto sem Pillow e faz `_finalized` resetar quando volta a `running`.

**Lote vivo (v0.31.0).** O `progress.json` leva `pid` (quem escreve) e a janela
não depende de o lote terminar para fechar:

- `health()` em `scripts/progress_hud.py` classifica o arquivo em `running`,
  `dead` (pid não existe mais), `stalled` (`updatedAt` parado além de
  `--stall-seconds`, env `AUTOLOCALIZE_HUD_STALL`, default 300 s) ou `done`.
  `dead` grava `status: "error"`/`active: false` no arquivo (`mark_failed`) e a
  janela fecha em 8 s; `stalled` mostra `PARADO` e fecha **sem** reescrever o
  arquivo (o lote pode estar só lento, ex.: uma geração longa do modelo).
- Guarda de saída: `createProgressTracker` registra `process.once("exit")` e
  `Progress` (Python) registra `atexit`; lote ainda `running` vira `error`
  ("processo encerrou sem concluir o lote") — nunca fica `running` eterno.
- `finish` é a **última** coisa do lote: em `translate_texts` ele vem depois de
  QA/memória/escrita das tabelas, e todo o trecho final está em `try/catch` (idem
  `translate_texture` e `translate_textures_batch`) chamando `fail` e relançando.
  Não coloque `finish` antes de trabalho que ainda pode falhar.

`auto_fixed: true` fecha o erro correspondente (`openErrors` do `STATUS.md`).
O evento que fecha precisa ter **o mesmo `code`** e o mesmo alvo de chave
(`table`/`id`/`field`); erros de superfície inteira (ex.:
`E_INJECT_SIZE_MISMATCH`, `file` no `target`) fecham com evento sem
`table`/`id`/`field`. Depois de revalidar o build, confira
`openIssues(readEvents(slug))` vazio antes de rodar `build_nsis_installer`
(sem `force`).

## 9. Testes

`npm test` (`tests/run-all.js`) roda **126 testes** sem GPU e sem rede. Os testes
1–112 cobrem projeto, extração, tradução, QA, build, fontes, vídeo, HUD e
launcher. Os testes **113–126** cobrem a auditoria v0.40.0: CJK/kana e `skipQa`,
`parseTableXml`, `validate_patch` recursivo/`occurrence`/`syncManifest: false`,
sync de tabelas, pausa assíncrona, `continue_batch.py`, `unity-validate-build.py`,
fallback do HUD, schemas e `Config`, `think: false` com retry sem a chave `think`
em HTTP 400, `language_pack.json` carregado/ausente com aviso,
`selectGlossaryTerms` por origem CJK e `translate: false` com CJK no
QA/write-back/memória/pipeline 2 fases e passe único (não sai vazio e não conta
em `cjkResidual`). O total precisa bater com `package.json`, `STATUS.md`,
`README.md`, `ROADMAP.md` e `AUDITORIA_v0.40.0.md`.
