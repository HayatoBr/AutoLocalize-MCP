# Playbook — Tradução em lote (texto)

Leia `AGENTS.md` e o `projects/<slug>/RESUMO.md` antes de começar.

## Regra de ouro

Use `translate_texts` (tool oficial) com **`projectSlug`**. Ele grava o HUD em
`projects/<slug>/logs/progress.json`, o `continue.json` e o
`continuar_traducao.bat` do projeto. Nunca crie um script paralelo em `temp/`
para substituir a tool.

## Fluxo

1. Confirme o projeto ativo (`select_project` ou `projectSlug` explícito).
2. Rode `apply_patches` -> `build_glossary` -> revise `02_glossaries/glossary.json`
   (o glossário aprovado nasce vazio; teclas/siglas = `translate: false`, aliases
   unificam personagens/itens).
3. `translate_texts(records, projectSlug, sourceLang, pivotLang, pipelineMode: "2phase", task?)`:
   - rascunho `hy-mt1.5` (temp 0.1) -> `keep_alive: 0` -> polimento roteado
     (`gemma3-12b` para diálogo/lore/itens; `qwen3-vl-8b-gpu` para UI curta,
     controles, `MsgTips`, `UITable`);
   - `think: false` é padrão; pausa/retomada vêm do HUD (`progress.json.control.json`);
   - write-back em `03_translated/tables/*.xml` é o que o build injeta.
4. Rode `review_translation`; para cada `error`, promova a causa com
   `promote_fix` (normalizer/alias/qa_rule/adapter) e repita `apply_patches`.
5. A revisão é **manual do agente** — nenhuma saída de modelo vai ao jogo sem ela.
6. Finalize com `project_journal(..., scope)`.

## HUD, pausa e retomada

- `projects/<slug>/logs/progress.json` é escrito atomicamente (`.tmp` + rename)
  pelo tracker JS e por `scripts/progress_tracker.py` (`Progress` chama
  `ensure_hud` e grava `canPause: true`).
- `AUTOLOCALIZE_NO_HUD=1` desliga só a janela e é proibido fora de teste.
- Lote Python direto (autorizado só com justificativa) é obrigatório usar
  `Progress` de `scripts/progress_tracker.py` (não imprima progresso no stdio do
  MCP) + `continue.json` + `continuar_traducao.bat`.
- Para registrar/retomar um lote:
  `python scripts/continue_batch.py <slug> --register <script.py> [args...]`
  grava `continue.json`; `continue_batch.py <slug>` recusa segundo lote vivo,
  limpa pausa/lock órfãos e roda o comando.
- `init_batch(slug, title, command)` em `progress_tracker.py` cria o
  `continue.json` e o `.bat` sem abrir outro processo.

## Armadilhas

- Sem `projectSlug` não há HUD nem histórico no projeto.
- Memória `translation_memory.json` sozinha não chega ao jogo: vale o XML.
- `tableFilter`/`ids`/`forceRetranslate`/`pairTables` servem para retradução
  seletiva; `pairTables` lê ZH (origem) + `_en.xml` (pivô).
- `E_GLOSSARY_MISS` bloqueia termo obrigatório ausente na tradução.
- `translate: false` preserva literal (inclusive CJK) e fica fora do QA de CJK.

## Próximo passo

`apply_patches` -> `review_translation` -> `build_offset_patch` ->
`validate_patch(syncManifest: false)` (playbook `build_e_release`).
