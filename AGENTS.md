# Regras de Execução Autônoma — AutoLocalize-MCP (v0.19.0+)

O usuário **não** fará revisão manual de glossário nem edição de strings: ele só
roda o teste final dentro do jogo. Execute o pipeline abaixo do início ao fim,
**sem pausas**, usando as 28 tools estruturadas do `AutoLocalize-MCP`.

> **Regra permanente de Git (v0.14.7+):** ao concluir qualquer correção, melhoria
> ou integração e confirmar `npm test` **100%**, rode `git status`, faça `git add`
> **somente** dos arquivos versionáveis do MCP (`src/`, `scripts/`, `core/`,
> `engines/`, `tests/`, `AGENTS.md`, `README.md`, `STATUS.md`, `ROADMAP.md`,
> `package.json`), `git commit` e `git push` para o GitHub **no mesmo fluxo**,
> sem esperar pedido manual. Nunca inclua `projects/`, `temp/`, `node_modules/`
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

## 0. Onde ficam as coisas

```text
CHANGELOG.md                       histórico de versões/validações (não precisa reler)
core/                              regras universais (versionadas no repo)
  CAPABILITIES.md                  catálogo: etapa/problema -> tool -> regra crítica
  glossary.base.json               termos globais promovidos (promote_fix)
  patches.global.jsonl             normalizadores PT-BR (cascata camada 1)
  qa_rules.json                    QA declarativo (cascata camada 1)
  qa_limits.json                   orçamento de largura medido do slot (colunas)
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
   O passo de `level*` leva **`--scene-labels`**: os rótulos de `UILabel`
   serializados na cena (`u32 + utf-8`, fora de `TextAsset`/`MonoBehaviour`)
   saem como `table=<cena>`, `id=0x<offset>`, `field=label`, `kind=scene-label`
   — sem isso o build seguinte perde as dicas de tutorial/tela. A mesma
   varredura pega as **dicas de carregamento** gravadas no slot das cenas
   (texto `zh` com prefixo `提示`, `kind=loading-tip`, mesmo `table`/`id`/
   `field`); `--no-tips` desliga só elas. O build as reinjeta pelo mesmo
   caminho (`03_translated/loading_tips.jsonl` → slot com padding), então um
   build do zero não perde a tradução das dicas.
   Os `MonoBehaviour` que **não** são tabela chave→idioma passam por
   `photo_option_lists.find_lists`: listas de opções no formato
   `u32 + utf-8 + padding4 + 12 bytes` (Modo Foto: poses/danças/músicas, filtros,
   cores) saem como `table=<MonoBehaviour>`, `id=<path_id>:0x<offset>`,
   `field=option`, `kind=photo-option` — objeto que é `UITable` é ignorado (as
   linhas têm a mesma forma e já saem por `monobehaviour_table`).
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

13. `translate_texts(records, projectSlug, sourceLang, pivotLang, pipelineMode?)` com
    os registros `{table, id, field, source, pivot}`:
    - **pipeline em 2 fases é o padrão** (`pipelineMode: "2phase"`):
      1. `<falante>：` sai do texto **antes** de mascarar (`splitSpeakerLine`);
         o modelo recebe só o corpo e o nome canônico PT-BR volta no fim;
      2. `draftModel` (default `ali6parmak/hy-mt1.5:latest`, `temperature 0.1`)
         traduz ZH + pivô EN de forma fiel, gravando `translate_resume.json`;
      3. descarga explícita de VRAM (`keep_alive: 0`) do modelo de rascunho;
      4. `polishModel` (default `qwen3.5:9b`, `temperature 0.3`, `num_ctx 3072`)
         reescreve janelas de até `windowSize` (6) falas **do mesmo `table/id`**;
    - `pipelineMode: "single"` faz um passe único; também é o fallback
      automático quando um gerador é injetado (teste/offline não distingue modelos);
    - **3 blindagens**: homófono `这一代` → `这一带` no [ZH] antes da Fase 1 +
      glossário base ZH (controles/entidades, o projeto vence); toda linha com
      `<color=` passa pela Fase 2, com bordas internas limpas
      (`<color=...> texto </color>` → `<color=...>texto</color>`) e o termo do
      glossário devolvido para dentro da tag se o modelo a esvaziar; sujeito
      oculto vira 1ª pessoa do singular no prompt de polimento;
    - validação estrutural pós-Fase 2: tokens `__PH_n__` restaurados, reparo
      estrito e `segment_split` para `\n` (posição reconstruída, não adivinhada),
      CJK residual contado, aliases normalizados e telemetria `I_TRANSLATE_BATCH`
      com fases, unload e reparos;
    - idioma original manda no sentido; o pivô (`en`) só apoia a estrutura;
    - campos irmãos do mesmo `id` (`name`, `description`, `detail`) ficam no
      mesmo lote, impedindo descrições contraditórias;
    - memória contextual `sha1(table\0field\0source)` + retomada automática
      (`translate_resume.json`): reexecutar não recolhe tokens de novo.
14. Cada lote emite `I_TRANSLATE_BATCH` / `W_TRANSLATE_QA` em `logs/events.jsonl`.

## 6. Patches Declarativos, QA e Promoção

15. `apply_patches(projectSlug, dryRun?)` aplica a cascata
    `core/patches.global.jsonl` → `engines/<engine>/patches.engine.jsonl` →
    `projects/<slug>/05_review/patches.jsonl` sobre `03_translated/`. É
    **idempotente**;    `expected_hits > 0` com 0 ocorrências emite `W_STALE_PATCH`
    (regra obsoleta) e a regra deve ser corrigida ou removida.
    Normalizadores de literalidade embutidos (v0.14.7+): `GLOBAL_P005..P011`
    (`skill(s)`, `buff(s)`, `boss`, `dungeon(s)` → PT-BR) na camada global e
    `PROJ_P001..P005` (`灵虚教` → `Seita Lingxu`, `Faceless:`/`Invisível:` →
    `Sem Rosto:`, prefixo `Nome:` do pipeline antigo) na camada do projeto.
    Atenção: `apply_patches` cobre só os `.jsonl` de `03_translated/`; as tabelas
    `03_translated/tables/*.xml` (o que o build injeta) precisam da mesma regra
    aplicada ao valor de atributo e ao corpo de `<content>`. Roda
    automaticamente antes de `review_translation` e do build.
16. `review_translation(projectSlug)` — severidade `error` bloqueia o build;
    verifica CJK residual/pontuação chinesa, `description`×`detail`, descrição
    duplicada entre ids distintos e formatação de teclas. Consome
    `core|engines/<engine>|05_review/qa_rules.json`, inclusive regras
    `suppress: true` para falsos positivos conhecidos. O `length-blowup` compara
    a **largura visível** (ideograma = 2, latino = 1, sem tags/`\n`/prefixo) com o
    orçamento medido de `core|engines/<engine>|05_review/qa_limits.json`
    (`maxColumns` = total, `maxLineColumns` = só palavra que não quebra) —
    Bloody Spell: painel `tishikuang`
    640×244 px, avanço 12,76 px, passo de linha 35 px ⇒ 50 colunas por linha ×
    6 linhas = 300. Sem slot medido, cai no fallback 1,6x latino / 2,2x CJK.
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
    `--sync-manifest` (usado pelo `validate_patch`) atualiza a entrada do manifesto
    quando o binário já tem tradução válida (sem CJK) e o manifesto ficou para trás
    — cada caso sai em `structure.syncedManifest`; texto vazio ou CJK no binário
    continua sendo `mismatched`. Aspas tipográficas (`“ ” ‘ ’`) deixaram de contar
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
19b-quater. **Rótulos UILabel de prefab no `.assets` (v0.18.7).** Os rótulos
    `UILabel` que não moram em cena (`level*`) e sim dentro de um `.assets`
    (`kind=assets-ui`, 106 no Bloody Spell/Modo Foto) ficavam `injected: false`
    no manifesto para sempre. Agora o `build_offset_patch` os injeta também:
    - lê os `03_translated/*.jsonl` cuja `table` termina em `.assets` e injeta por
      **`id`** (offset da extração), não por texto — `--all-matches` num `.assets`
      de 767 MB atingiria textos iguais em tabelas de outro idioma;
    - roda **antes** do `patch_font`, porque o atlas embutido muda o tamanho do
      objeto de fonte e desloca todos os offsets seguintes;
    - exige `sizePreserved` e `overflow == 0`; no fim marca os registros no
      `build_manifest.json` (`injected: true`, `injectedBy: offset_patch`) e emite
      `I_ASSETS_LABELS`.
    A auditoria acompanha: lê as **listas de opções** (`photo_option_lists`) dos
    `path_id` citados no manifesto, procura slot de `.assets` pelo texto da
    tradução (`slot_by_text`) quando o offset do manifesto envelheceu (`file_paths`
    cobre `.assets` e `level*`) e, com `--sync-manifest`, promove
    `injected: false` → `true` quando o binário comprova o texto
    (`structure.syncedInjected`). Isso zera `pendingNotInjected` sem fingir
    injeção: as opções do Modo Foto têm PT igual à origem e nunca tiveram o que
    reescrever — a auditoria é que não relia a superfície.
19b-quinquies. **Acento com célula CJK no TTF embutido (v0.18.8).** Nem todo texto
    acentuado do jogo vem de fonte bitmap: a intro e o diálogo do Bloody Spell usam
    o TTF `simkai` (dentro do `resources.assets`, `m_FontData`). Fonte chinesa
    guarda `á é í ó ú`/`à ê ü` em **1 em** (~2× o avanço de `a`) com bearing
    deslocado; o glifo é desenhado centrado na célula e a palavra abre vão dos dois
    lados (`atr á s`, `fam í lia`, `Disc í pulo`). `ã/â/ç` já vêm em 0,5 em — é por
    isso que só parte dos acentuados quebra. Diagnóstico: `hmtx` do acentuado
    contra a letra base (`ttf_accent_drift`, no relatório do `patch_font` como
    `metricDrift`). Correção: `patch_font` com `--rebuild-accents` move o contorno
    do acentuado pelo delta do bearing e reescreve o `hmtx` para o
    avanço/bearing da base (`normalize_ttf_metrics`, `fixedMetrics` no relatório),
    idempotente. Regra: só entra acento que avança **≥1,5×** a base — bearing
    próprio de fonte latina (Arial `í` 569 x `i` 455) é desenho, não defeito, e
    não pode ser reescrito. Antes de culpar o build, conferir se o texto no
    binário está certo (é) e se a fonte do texto é bitmap (`m_CharacterRects`) ou
    TTF (`m_FontData`).
19c. **Tabela de UI do `.assets` (menu/opções/minigames).** Boa parte do que o
    jogador vê fora do diálogo não é `TextAsset` nem rótulo de cena: é uma
tabela `MonoBehaviour` serializada no `resources.assets`, com uma string por
idioma (`zh`/`en`/`ja`; layout `[u32 len][chave][pad4][0][0][count]` + strings
`u32 len + utf8 + pad4`). Com o jogo em inglês, traduzir só a coluna ZH não
muda nada na tela. `scripts/unity-l10n-table.py` lê (`dump`) e reescreve
(`apply --column 1`) essa tabela a partir de
`05_review/ui_table_pt.json` (chave → PT); o `build_offset_patch` aplica o mapa
sobre `06_build/patch/<Data>/resources.assets` antes do diff, e a reescrita
    **preserva o tamanho do objeto** (padding) para não deslocar os offsets das
demais tabelas. Chave sem tradução no mapa continua em inglês; não abrevie
    (`Contr.`, `Inim.`) para caber — a coluna cresce sem deslocar nada porque a
    reescrita recria o objeto e a árvore é comparada inteira no emit. Sangue do
    patch: `Oficina`, `Ajustes`, `Ranking`, `Entrar`, `Controles`, `Inimigo`.
19d. **Literais do `Assembly-CSharp.dll` + fontes no mesmo pacote.** Três
    superfícies ficavam fora de `TextAsset`/tabela/rótulo de cena: as 11 dicas da
    tela de carregamento (`Tip: …`), o popup `Archive sync succeeded!` e os
    atalhos do tutorial (`' Next`/`' End`) são literais C# em UTF-16 no heap
    `#US` da metadata; e o atlas bitmap do jogo não tem `â ã ç ô õ`, com os
    acentos existentes na célula CJK ("Essê ncia", "Dem nio").
    `scripts/unity-dll-strings.py list|apply` reescreve os literais **no mesmo
    tamanho** (o token `ldstr` é offset absoluto no `#US`, então crescer
    deslocaria todos os seguintes; a sobra vira espaço) a partir de
    `05_review/dll_strings_pt.json`; `apply` recusa tradução mais longa e confere
    relendo o arquivo (`verify`). O `build_offset_patch` copia o DLL **pristino**
    para `06_build/_backup_jogo_original/Managed/`, aplica o mapa no build e roda
    `patch_font` sobre `06_build/patch/<Data>/resources.assets` (com o `.resS`
    ao lado, removido depois). Como o atlas bitmap passa a ser inline, o
    `resources.assets` cresce (~79 MB no Bloody Spell) e vai **inteiro** em
    `files/` como `replace_file` — um diff por trecho viraria o arquivo todo.
    O emit **recusa** origem não pristina (sonda de amostras ZH × traduzidas no
    `.assets`; status `ja-traduzido`/`duvidoso`/`irreconhecivel` → exit 3, sem
    manifesto), porque backup de jogo já patchado gera patch inútil para quem tem
    o original. `--force` gera mesmo assim e marca `forced: true` no relatório.
    **Atlas (v0.18.1) — três defeitos que faziam o acento sumir em jogo**
    ("Dem nio", "Essê ncia"): (1) `CharacterInfo` existente com **célula vazia**
    no atlas contava como glifo presente; agora toda célula é medida pela tinta e
    vazia entra na injeção (`blank` no relatório); (2) `uv.y` era gravado
    espelhado (`H - (y + h)`) e o glifo caía fora da célula — o correto é
    `H - y` com altura negativa; (3) atlas estreito (256 px) recebia todos os
    glifos numa linha e `uv.x` passava de 1 — o empacotador quebra linha
    (`layout_rows`). O atlas modificado é **embutido** no `.assets`
    (`inline_texture` zera `m_StreamData`), porque ele mora no
    `resources.assets.resS` (3,8 GB), que não viaja no pacote: injetar no
    `.resS` copiado e apagá-lo no fim era o que deixava o glifo sem pixel.
    `--rebuild-accents` (ou `project.json: fontRebuildAccents`) redesenha os
    acentuados já existentes que vieram da célula CJK; o build do projeto lê
    essa flag sozinho.
    **Outros `.assets` com fonte (v0.18.2):** nem toda `Font` mora no
    `resources.assets`. Bloody Spell tem `LUBIANJIANTI_big26` (menus) e `load`
    (tela de carregamento) em `sharedassets1/2.assets`, com á de avanço 26 vs 14
    e **ã inexistente** — era o que ainda abria "Ess ê ncia" / "Dem nio" depois
    do conserto do `resources.assets`. `project.json: fontExtraAssets` lista
    esses arquivos: o `build_offset_patch` copia o pristino, roda `patch_font`
    (com `--rebuild-accents`) e entrega o `.assets` inteiro (`--full-file`),
    porque o atlas embutido muda o tamanho do arquivo.
20. **`validate_patch(projectSlug)` depois do build** — reextrai o `.assets`
    empacotado e confirma contagem/estrutura, ausência de CJK e cobertura de
    glifos (`ç ã õ á é …`) nos arquivos de fonte do jogo
    (`W_FONT_MISSING_GLYPH` quando faltar, com `suggestedAction` recomendando a
    tool de correção).
    **Métrica dos acentuados (v0.18.3):** o mesmo `validate_patch` mede
    `advance`/`vert.x` de cada acentuado contra a letra base nas fontes bitmap
    do `.assets` empacotado (`accent_metric_drift`, a mesma regra do
    `patch_font`) e devolve `artifact.fontMetricDrift`
    (`status`, `fonts`, `drift`, `sample`, `suggestedAction`). Acento com
    célula CJK vira a issue `font-metric-drift` → evento
    `W_FONT_METRIC_DRIFT` (aviso: o texto está certo, o desenho não —
    "Ess ê ncia"), com receita de `patch_font`; glifo presente mas métrica
    errada deixava de ser pego porque `fontCoverage` só olhava presença.
21. **Glifo ausente = `patch_font` imediato, sem pausar.** Desde a v0.17.0 o
    `build_offset_patch` já roda `patch_font` sobre o `.assets` do build (é o que
    põe `â ã ç ô õ` e a métrica da letra base no pacote entregue); rode a tool
    manualmente só para o preview de `06_build/` fora do pacote. Se o
    `validate_patch` devolver `artifact.fontCoverage.status` `partial`/`missing`
    (issue `font-glyph-missing`), rode `patch_font(projectSlug)` — a tool chama
    `scripts/unity-patch-font.py`, injeta os acentos nas fontes do jogo (TTF
    embutida, `Font` bitmap ou TMP com `includeTmp: true`) e grava o `.assets`
    patchado **só** em `06_build/` (nunca no `gameDir`). Antes de injetar, a tool realinha
    `advance`/`vert.x` de todo acento já presente ao da letra base e faz o
    glifo novo nascer com essa métrica em vez da do doador (`fixedMetrics` no
    relatório/evento), então repetir o build não desfaz o ajuste. Reexecute
    `validate_patch` para confirmar cobertura completa; se `stillMissing`
    persistir, passe `donorFont` com uma `.ttf`/`.otf` que tenha os glifos e
    repita — só então registre a limitação (SDF multi-channel customizado ou
    fonte protegida/ofuscada podem exigir ajuste manual).
22. `smoke_test_game(projectSlug)` se o executável for acessível e seguro.
23. Relatório final lendo `projects/<slug>/STATUS.md` (métricas + erros abertos),
    `logs/errors.jsonl` e `06_build/build_manifest.json`: informe o caminho exato
    do pacote em `06_build/`, o MD5 e os avisos que exigem observação visual no
    jogo.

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
| `E_INJECT_SIZE_MISMATCH` | tradução maior que o slot do `.assets` |
| `W_STALE_PATCH` | regra declarativa sem ocorrências (obsoleta) |
| `W_FONT_MISSING_GLYPH` | fonte do jogo não cobre acento usado |
| `W_FONT_METRIC_DRIFT` | acento presente com `advance`/`vert.x` de célula CJK (espaço no meio da palavra) |
| `I_FIX_PROMOTED` | correção promovida para glossary/patch/qa_rule/adapter |
| `I_FONT_PATCHED` | `patch_font` injetou glifos nas fontes (com `stillMissing` vazio) |

`auto_fixed: true` fecha o erro correspondente (`openErrors` do `STATUS.md`).
