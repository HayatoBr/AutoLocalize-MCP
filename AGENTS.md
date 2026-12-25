# Regras de Execução Autônoma — AutoLocalize-MCP (v0.40.0)

O usuário **não** fará revisão manual de glossário nem edição de strings: ele só
roda o teste final dentro do jogo. Execute o pipeline do início ao fim, **sem
pausas**, usando as 31 tools estruturadas do `AutoLocalize-MCP`. Este arquivo é
um **manual de roteamento**: detalhes longos vivem em
`core/CAPABILITIES.md`, `engines/<engine>/CAPABILITIES.md`, `CHANGELOG.md` e
`playbooks/`.

> **Git (permanente):** ao concluir correção/melhoria/integração com `npm test`
> 100%, rode `git status`, `git add` **só** dos versionáveis do MCP (`src/`,
> `scripts/`, `core/`, `engines/`, `config/`, `tests/`, `playbooks/`,
> `AGENTS.md`, `README.md`, `STATUS.md`, `ROADMAP.md`, `CHANGELOG.md`,
> `package.json`), `git commit` e `git push` no mesmo fluxo. `config/llm.json` é
> versionável. Nunca inclua `projects/`, `temp/`, `node_modules/` ou binários de
> jogo. Pergunte antes de commit/push quando o usuário pedir revisão.
>
> **Sincronia (permanente):** mudou tool, parâmetro, schema, camada de patch ou
> etapa? Atualize no mesmo passo `AGENTS.md`, `README.md`, `STATUS.md`,
> `ROADMAP.md`, `CHANGELOG.md`, `playbooks/` e `package.json`. Versão, nº de
> tools e nº de testes batem nos arquivos + `package.json`. Traduzir um jogo
> **não** altera esses documentos.
>
> **Memória (permanente):** toda correção termina com
> `project_journal(projectSlug, problem, cause, fix, files, verification,
> scope)` — `scope` = `"project"` (padrão), `"global"` ou `"engine:<nome>"` —,
> que grava `projects/<slug>/logs/fixes.jsonl` (append-only) e regenera
> `projects/<slug>/RESUMO.md`. Abra projetos existentes pelo `RESUMO.md`; o
> `STATUS.md` só tem contagens.
>
> **Aplicação no jogo (permanente):** toda correção termina com `npm test` 100%,
> build refeito e `aplicar_patch.py apply --manifest
> 06_build/offset_patch/patch_offsets.jsonl --game-dir "<jogo>"`. Se o MD5 acusar
> patch antigo, restaure do `06_build/_backup_jogo_original` os arquivos de
> `full_files` (`resources.assets`, `sharedassets*`) e aplique de novo;
> `--verify-only` confirma (`applied: 0`, `failed: 0`, `problems: []`). Nunca
> abra o jogo nem compile `.exe` sem pedido.

## 0. Raiz única, abertura e roteamento

- **Raiz oficial:** `PROJECTS_ROOT` = `F:\AutoLocalize-MCP\projects\<slug>`
  (default `<repo>/projects`; `AUTOLOCALIZE_PROJECTS` só em caso explícito).
  Nunca crie projeto dentro da pasta do jogo nem em pasta avulsa. `init_project`
  recusa slug com separador, drive ou `..` e grava só dentro de `PROJECTS_ROOT`.
- **Leitura de abertura (obrigatória):** `AGENTS.md` →
  `core/CAPABILITIES.md` + `engines/<engine>/CAPABILITIES.md` →
  `projects/<slug>/RESUMO.md` (se o projeto existir).
- **Regra de roteamento:** Antes de rodar o primeiro comando, leia o playbook aplicável em `playbooks/` por inteiro.
- **PRÉ-VOO obrigatório (4 linhas, antes de qualquer lote, textura/vídeo, QA
  visual ou build):**
  1. Playbook lido: `playbooks/<arquivo>.md`
  2. Tool/modo e parâmetros críticos: `<tool, projectSlug, ...>`
  3. Recursos ativos (HUD/VRAM/backup/continue.json): `<...>`
  4. Pós-execução/limpeza obrigatória: `<...>`
- **Proibições:** criar script paralelo em `temp/` ou fora do MCP quando há
  tool/helper oficial; `AUTOLOCALIZE_NO_HUD=1` fora de teste; rodar lote Python
  direto sem `Progress` (`scripts/progress_tracker.py`, `canPause: true`,
  `ensure_hud`, `finish`) + `continue.json` + `continuar_traducao.bat`; gravar
  progresso no stdio do MCP; tocar `projects/` ao alterar docs do MCP.
- **Modelo local:** texto e visão usam `qwen3-vl-8b-gpu` (perfil de
  `qwen3-vl:8b-instruct-q4_K_M`, ~5,6 GB, 8 GB da RTX 2060 Super, sem modo CPU);
  rascunho `hy-mt1.5` e polimento `gemma3-12b` vêm de
  `TRANSLATE_DRAFT_MODEL`/`TRANSLATE_POLISH_MODEL`; `"model"`/`LLM_MODEL` afetam
  só `translateModel`/UI/glossário. Toda saída de modelo é revisada à mão pelo
  agente antes do build. Detalhes: `core/CAPABILITIES.md` e `CHANGELOG.md`.

## 1. Tabela de Gatilhos

| Pedido/Situação | Playbook | Tool/Caminho obrigatório | Proibido/Armadilha | Conferência final |
| --- | --- | --- | --- | --- |
| Abrir jogo novo / projeto externo | `novo_jogo_e_extracao` | `init_project(gameDir, ..., slug?)` em `PROJECTS_ROOT` | slug com separador/`..`; pasta dentro do jogo | `select_project` + `STATUS.md`/`RESUMO.md` |
| Retomar ou trocar de jogo | `novo_jogo_e_extracao` | `select_project`, `list_projects` | `projectSlug` explícito vence o ativo | `projectSlug` no próximo lote |
| Registrar correção/decisão | `correcao_bug` | `project_journal(..., scope)` | editar `fixes.jsonl`/`STATUS.md` à mão | `RESUMO.md` regenerado |
| Identificar engine/superfícies | `novo_jogo_e_extracao` | `detect_engine`, `locate_text_surfaces` | ignorar `W_LOCATE_ERRORS` | `textSurfaces`/`uiLang` no `project.json` |
| Planejar/extrair texto | `novo_jogo_e_extracao` | `plan_extraction`, `extract_archive`, `extraction_coverage`, `clean_map` | pular `--scene-labels`/sweep; traduzir com órfão | cobertura 100% / `E_EXTRACT_TRUNCATED` zerado |
| Diagnóstico de strings/formato | `novo_jogo_e_extracao` | `analyze_hardcoded_strings`, `analyze_unknown_format` | reescrever no binário errado; script paralelo | `promote_fix(engine_adapter)` + doc |
| Glossário do jogo | `traducao_lote` | `build_glossary`, `apply_glossary`, `promote_fix` | traduzir sem `glossary.json` revisado | `translate:false` em teclas/siglas, aliases |
| Tradução de texto/lote | `traducao_lote` | `translate_texts(..., projectSlug)` | `AUTOLOCALIZE_NO_HUD=1`; sem HUD/`continue.json`; lotes Python sem `Progress` + `continuar_traducao.bat` | `03_translated/tables/*.xml` atualizado + `I_TRANSLATE_BATCH` |
| Patches/QA/promoção | `correcao_bug` | `apply_patches`, `review_translation`, `resolve_review`, `promote_fix` | editar string isolada; ignorar `error`; `review_translation` só grava patch com `autoPatches:true` (padrão dry-run) | `apply_patches` + `review_translation` de novo |
| Glossário de texturas | `traducao_texturas` | `texture_glossary_build` (com `projectSlug`) | OCR quebra frase: falta entrada por palavra | `02_glossaries/texture_glossary.json` revisado |
| Traduzir textura (1 ou lote) | `traducao_texturas` | `translate_texture`, `translate_textures_batch` (sempre `projectSlug`), `import_canva_texture` | `cv2.inpaint` simples; ignorar gate/`needs_review.json` | PNG em `04_textures/pt/` conferido + backup em `original/` |
| Vídeo com legenda queimada | `traducao_videos` | `translate_video` (`band`/`lama`/`propainter`) | LaMa/ProPainter sem checar 8 GB (`subvideoLength`/ROI/FP16); resquício da legenda antiga | `check_band_residual.py --work-dir` e revisão de transições/áudio |
| QA visual do jogo | `qa_visual_jogo` | `setup_qa_session.py status/up` -> `visual_qa_capture(mode: "rdp", launchGame:true, rdpPort:47731)` -> `setup_qa_session.py down` | `mode:"background"` no Windows 11 (use `mode: "rdp"`; `background` só com `forceBackground:true`); não rodar `down` | PNGs anotados em `05_review/visual_qa/<ts>/` + `needs_review.json` |
| Fontes/acentos | `correcao_bug` | `patch_font` (`scan`/`rebuildAccents`/`allowResize`/`donorFont`) | patchear `.assets` já patchado (dobra atlas) | `validate_patch`: `fontCoverage` ok, `fontMetricDrift` 0 |
| Build tree + manifesto | `build_e_release` | `build_translation_patch` | gerar instalador aqui | `06_build/build_manifest.json` + MD5 |
| Entrega leve de offsets | `build_e_release` | `build_offset_patch` | instalar/apagar backup; editar `patch/` à mão | `applied`/`failed` + `--verify-only` limpo |
| Auditoria do pacote | `build_e_release` | `validate_patch(syncManifest: false)` | usar `syncManifest:true` no fluxo normal | `ok:true`, `overflowClosed`, erros abertos zerados |
| Smoke do jogo (se pedido) | `build_e_release` | `smoke_test_game(exePath, logDir?, logFile?)` | abrir o jogo sem pedido; log vazio não aprova (`logEmpty`) | `06_build/smoke_result.json` |
| Instalador NSIS (release) | `build_e_release` | `build_nsis_installer` **após confirmação explícita** | rodar sem confirmação ou com erro aberto | `.exe` + créditos + `npm test` 100% |
| Correção no próprio MCP | `correcao_bug` | docs + `tests/run-all.js` + `npm test` | esquecer `tool-catalog.js`/playbooks | versão/tools/testes sincronizados |

## 2. Pipeline mínimo (ordem)

1. **Projeto:** `init_project` → `detect_engine` → `locate_text_surfaces` →
   leia `logs/events.jsonl`.
2. **Extração:** `plan_extraction` → execute todos os passos (`--ui-lang`,
   `--scene-labels`, dicas de carregamento, `raw-strings-sweep`,
   `extract_archive`) → `extraction_coverage` (100%) → `clean_map`.
3. **Texturas (condicional):** respeite `textureAssessment` (`skip` = sem OCR).
   Playbook `traducao_texturas`.
4. **Glossário:** `build_glossary` → grave `02_glossaries/glossary.json`
   (aliases, `translate:false`, sem lixo técnico) → `promote_fix` se preciso.
5. **Tradução:** `translate_texts` em 2 fases (rascunho + unload + polimento
   roteado), `think:false`, memória contextual, trava `E_GLOSSARY_MISS`,
   write-back XML. Playbook `traducao_lote`.
6. **QA:** `apply_patches` → `review_translation` → para cada `error` promova a
   causa (`promote_fix`) → repita → `resolve_review`.
7. **Build:** `build_translation_patch`/`build_offset_patch` →
   `validate_patch(syncManifest: false)` → `smoke_test_game` (se pedido) →
   relatório com caminho/MD5/avisos. Detalhes por superfície:
   `engines/<engine>/CAPABILITIES.md`.
8. **Release (só com confirmação):** `build_nsis_installer` → aplicar no jogo →
   `--verify-only` → `project_journal`.
- **Pré-voo/dryRun:** tools de escrita (`promote_fix`, `resolve_review`,
  `build_translation_patch`, `build_offset_patch`, `build_nsis_installer`,
  `import_canva_texture`) aceitam `dryRun` e devolvem `preflight` (checks) +
  `planned`; no servidor MCP as tools longas rodam em worker thread
  (`src/worker-run.js`) para não bloquear o stdio.

## 3. Telemetria e HUD

- Eventos `{ts, project, engine, stage, severity, code, target, message,
  auto_fixed, suggested_action}` em `logs/events.jsonl`; `error` espelha
  `logs/errors.jsonl`. Códigos: `E_EXTRACT_TRUNCATED`, `E_CJK_RESIDUAL`,
  `E_FIELD_DIVERGENCE`, `E_ALIAS_DRIFT`, `E_GLOSSARY_MISS`,
  `W_TABLE_SYNC_DIVERGENCE`, `E_INJECT_SIZE_MISMATCH`, `W_STALE_PATCH`,
  `W_FONT_MISSING_GLYPH`, `W_FONT_METRIC_DRIFT`, `I_FIX_PROMOTED`,
  `I_FONT_PATCHED`, `I_UI_TEXTURE_OVERRIDE`, `E_VISUAL_*`/`W_VISUAL_*`,
  `I_VISUAL_QA_CAPTURED`/`E_VISUAL_QA_FAILED`, `I_VIDEO_TRANSLATED`/`E_VIDEO_FAILED`.
- **HUD/continue:** lotes com `projectSlug` escrevem
  `projects/<slug>/logs/progress.json` (atômico, `.tmp`+rename, `canPause:true`)
  e abrem `scripts/progress_hud.py` fora do stdio; Python usa
  `scripts/progress_tracker.py` (`Progress` → `ensure_hud`). Pausa via
  `progress.json.control.json`. `continuar_traducao.bat` chama
  `scripts/continue_batch.py <slug>` (lê `continue.json`, `--register` cria o
  arquivo, recusa segundo lote vivo). `AUTOLOCALIZE_NO_HUD=1` só em teste.
- **Lotes Python fora do MCP:** sempre `Progress(...)` + `finish` no fim,
  `continue_batch.py <slug> --register <script.py>` e nenhum print no stdio.

## 4. Testes e manutenção

- `npm test` (`tests/run-all.js`) roda **136 testes** sem GPU e sem rede.
- Travas automáticas: teste 127 (`AGENTS.md` <= 250 linhas + termos críticos),
  128 (playbooks + roteamento), 129 (descrição de toda tool em
  `src/tool-catalog.js` e citação em `AGENTS.md`/playbooks), 130 (`PROJECTS_ROOT`
  + slug seguro + Python), 131 (trava Windows 11 do QA visual + limpeza),
  132 (`nextReminder`/VRAM de vídeo), 133 (P0: `detect_engine` Windows,
  `extraction_coverage` sem teto, ZIP sem path traversal, `extract_archive` e
  smoke sem falso positivo) e 134 (P0: `apply_patches` com id duplicado/JSONL
  inválido, `review_translation` sem gravar patch e textura pré-validada), 135
  (`dryRun`/`preflight` nas 6 tools de escrita + execução em worker sem
  bloquear o servidor) e 136 (canal Python das texturas com
  `PYTHONIOENCODING=utf-8`, sem quebrar com chinês no stdout do Windows).
- Tool nova só entra com descrição em `src/tool-catalog.js` e citação nesta
  tabela ou em `playbooks/`; senão o teste 129 falha.
