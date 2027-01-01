# Capacidades universais (qualquer engine)

Catálogo de consulta rápida: **etapa/problema → tool MCP → entrada/saída → regra crítica**.
Para o que é específico de Unity, ver `engines/unity/CAPABILITIES.md`.

## 1. Pipeline (7 etapas)

| Etapa | Problema | Tool MCP | Entrada → saída | Regra crítica |
| --- | --- | --- | --- | --- |
| 01 Mapear | "onde está o texto?" / engine desconhecida | `detect_engine`, `locate_text_surfaces`, `plan_extraction` | `gameDir` → `project.json.textSurfaces` + `textureAssessment` + passos de extração | Ler `logs/events.jsonl`: `W_LOCATE_ERRORS` tem de ser tratado antes de extrair |
| 01 Extrair | texto nunca varrido / órfãos | `extract_archive`, `plan_extraction`, `extraction_coverage` | arquivos do jogo → `01_extracted/*.jsonl` (`{table,id,field,node,source,pivot,kind}`) | Cobertura 100%; órfão = `E_EXTRACT_TRUNCATED` e **bloqueia** tradução |
| 01 Limpar | lixo técnico no glossário | `clean_map` | JSONL → JSONL filtrado | Descartar paths/ids/variáveis antes do glossário |
| 02 Glossário | termos variando entre telas | `build_glossary`, `promote_fix(fixType: "glossary_alias")` | textos → `02_glossaries/glossary.json` (`aliases`, `translate: false`) | Aprovado nasce vazio: sem revisão do glossário a tradução perde consistência; tecla/sigla = `translate: false` |
| 03 Traduzir | volume grande, fala com falante; texto ruim herdado do passe antigo | `translate_texts(pipelineMode: "2phase", tableFilter?, ids?, forceRetranslate?, pairTables?)` | `{table,id,field,source,pivot}` → `03_translated/*.jsonl` + write-back em `03_translated/tables/*.xml` | Rascunho fiel (`hy-mt1.5`, temp 0.1) → `keep_alive: 0` → polimento (temp 0.3) em janelas do mesmo `table/id`, **roteado**: janela com tag `<...>`, placeholder `{...}` ou termo CJK do glossário vai para `qwen3:8b` (`complexModel`, `pipeline.complexRouted`), o resto pelo task (diálogo/lore/itens com gemma3-12b-it, UI curta/controles/`MsgTips`/`UITable` com `qwen3-vl-8b-gpu`); memória `sha1(table\0field\0source)`; irmãos no mesmo lote; `pairTables` pareia ZH (origem) + EN (pivô) por `(id, field, ocorrência)`; saída com eco de prompt (`[ZH]`/`[PIVOT_EN]`/`[RASCUNHO_MT]`) ou CJK residual é recusada (`usableTranslationBody`) e cai para rascunho/reparo, nunca para o XML nem para a memória; termo obrigatório ausente na fala recebe **um** reparo dirigido (`origem => alvo` + posição relativa à tag, aceito só se o QA concordar); sobra `__PH_n__` vira espaço; superfície `singleLine` no `qa_limits` passa `[LIMITE] corpo da fala: no máximo N caracteres` (N = `maxColumns` − prefixo do falante) ao polimento e fala que estoura ganha até 3 tentativas de condensação + 1 de “faltam N caracteres” (`buildCondensePrompt`, até 4 chamadas, aceita só se couber, preservando tags e glossário) e, se ainda passar, corte determinístico `shrinkToBudget` (`pipeline.dialogOverBudget/dialogCondensed/dialogShrunk`) |
| 04 Textura | texto dentro de imagem | `texture_glossary_build`, `translate_texture`, `translate_textures_batch` | `04_textures/manifest` + `styleMode: "auto"` → `04_textures/pt/` | Só se `textureAssessment` não for `skip`; lote barrado no gate vai para `05_review/` |
| 04 Vídeo | legenda queimada no vídeo | `translate_video` | `videoPath` → `04_textures/videos/<stem>_PTBR.mp4` + `inpaint_report.json` | Tarja opaca `band` é o padrão (sem GPU, validada); **regra fundamental: zero resquício da legenda original** — `validate_band_coverage` confere a bbox original dentro da tarja em todo cue e `find_band_residuals` passa o detector do PaddleOCR nos frames de transição/fade e acusa qualquer texto fora da tarja antes do render (aborta se escapar); `scripts/video/check_band_residual.py --work-dir` repete a conferência; os tempos da tarja vêm dos runs reais da legenda original (`detect_source_run` por template de glifos; `band_cues` com `pad=0`, sem tarja em frames vazios); as caixas do detector ficam em cache (`band_detect_cache.json`) e o relatório grava tempos de alinhamento/verificação/render (`secondsSourceRuns`/`secondsResidual`/`secondsRender`, `detectorCalls`/`detectionCacheHits`); no caminho automático o OCR roda em processos paralelos com checkpoint `ocr_detect_cache.json`, filtro `_ocr_bbox_ok` e o modo band refina tempos/bbox pelo run real (`ocr_source_runs`; `secondsOcr`/`secondsTranslation`), e `source_lang_of` converte o idioma do OCR (`ch`→`zh`) antes de `unity-translate.py`; `lama`/`propainter` são legado e exigem CUDA; `--reuse-ass` reaproveita `.ass` PT-BR validado |
| 05 Revisão visual | tela preta, CJK residual, glifo ausente, inglês vazando, corte na borda, vão em acento, contraste baixo | `visual_qa_capture` | `mode` (`folder`/`window`/`background`/`rdp`), `rdpPort` (padrão 47731), `inputDir`/`projectSlug` → `05_review/visual_qa/<timestamp>/` (PNGs anotados + `visual_qa_report.json`) | `launchGame: false` é o padrão; `background` só com `launchGame: true` e, **no Windows 11 (build >= 22000), recusado sem `forceBackground: true`** (Desktop oculto recusa `SetCursorPos`/`SendInput` com `ERROR_ACCESS_DENIED` e Direct3D não aparece no `PrintWindow`); use `mode: "rdp"` (v0.39.2) com `setup_qa_session.py status/up` (runner em `127.0.0.1:<rdpPort>` na sessão RDP do usuário `qa`, captura por recorte da tela da sessão + teclas reais, console do usuário intacto; sem `launchGame` só anexa) e **sempre** `setup_qa_session.py down` no fim (logoff do `qa` + Steam de volta; a resposta traz `cleanupReminder`); PaddleOCR `enable_mkldnn=False`; códigos `E_VISUAL_BLACK_SCREEN`/`E_VISUAL_CJK_RESIDUAL`/`E_VISUAL_MISSING_GLYPH`/`W_VISUAL_EN_LEAK`(fora do glossário `translate:false`)/`W_VISUAL_EDGE_CLIP`/`W_VISUAL_GLYPH_GAP`/`W_VISUAL_LOW_CONTRAST`(info); error/warning vão para `needs_review.json` (`type: "visual"`, idempotente) e eventos `stage: "05_review"`; `--selftest` offline |
| 05 QA | PT quebrado, CJK residual, termo do glossário trocado, texto não cabe | `apply_patches`, `review_translation`, `promote_fix`, `resolve_review` | `03_translated/` → issues (`error` bloqueia) | Promover a **causa** (normalizer/alias/qa_rule/adapter), nunca editar a string solta; orçamento visual em `core|engines/<engine>|05_review/qa_limits.json`; `E_GLOSSARY_MISS` quando o termo obrigatório (origem CJK ou `mandatory: true`) não reaparece como alvo/alias/palavra de conteúdo — determinístico, sem chamada de modelo; slot com `singleLine: true` conta o prefixo `Falante: ` e `severity: "error"` o torna bloqueante (Dialog de 1 linha) |
| 06 Build | entregar o patch | `build_translation_patch`, `build_offset_patch`, `validate_patch`, `smoke_test_game`, `build_nsis_installer` (largura da tabela de UI conferida por `scripts/unity-ui-width-scan.py`, `E_UI_TABLE_WIDTH`) | traduções → `06_build/` (manifesto, MD5, pacote) | Slot não cresce: `overflow > 0` = encurtar; `validate_patch` depois do build; `build_offset_patch` é a entrega leve; texto desenhado em imagem entra por `04_textures/ui/*.png` (`uiTextures`), não por string; antes de empacotar, audita memória x tabela XML (`W_TABLE_SYNC_DIVERGENCE`, `offset_patch/table_sync_report.json`) — o build injeta o XML, não a memória |
| Release | distribuir para a comunidade | `build_nsis_installer` | `06_build/offset_patch` (ou `patch/`) → `.exe` NSIS + `installer.json` | **Gate final:** só com a tradução consolidada; nunca chamado pelos builds. Bloqueia com erro aberto (`force: true` insiste) e imprime os créditos; backup nunca sobrescreve `_Backup_Traducao`, o desinstalador **restaura** cada arquivo do backup (abortando sem apagar o backup se uma cópia falhar) o ícone vem dos `RT_ICON` do `.exe` do jogo (`Icon`/`MUI_ICON`) e a aplicação é por **VPatch**: um `.pat` por arquivo (gerado com `GenPat.exe` de `_backup_jogo_original` → `patch`) aplicado com `vpatch::vpatchfile`, que valida o CRC do original, restaura o backup e aborta (exit 2) se a versão não casar |
| Memória | "por que essa string foi encurtada?" | `project_journal` (add/list/summary) | correção → `logs/fixes.jsonl` + `RESUMO.md` | Uma entrada por correção, com `scope` (`project`/`global`/`engine:<x>`); ler `RESUMO.md` ao abrir o projeto |

## 2. Cascata de regras (camadas)

| Camada | Arquivo | Serve para |
| --- | --- | --- |
| 1 global | `core/patches.global.jsonl`, `core/qa_rules.json`, `core/glossary.base.json`, `core/qa_limits.json`, `core/credits.json` | normalizadores/QA/termos que valem para **todo** jogo; `credits.json` é a **fonte única** do autor padrão, catálogo de ferramentas e ferramentas por etapa (JS e Python leem daqui — nunca reescreva no código) |
| 2 engine | `engines/<engine>/patches.engine.jsonl`, `engines/<engine>/qa_rules.json` | regra estrutural da engine (layout, slots, formatos) |
| 3 projeto | `projects/<slug>/05_review/patches.jsonl`, `qa_rules.json`, `qa_limits.json` | mapa/teto medido **daquele** jogo (vence as outras camadas) |

`apply_patches` é idempotente; `expected_hits > 0` com 0 ocorrências = `W_STALE_PATCH`
(regra obsoleta, corrigir ou remover). A cascata vale para os `.jsonl` de
`03_translated/` **e** para `03_translated/tables/*.xml` (corpo de `<content>` e
valor de atributo) — o XML é o que o build injeta, corrigir só a memória não
muda o jogo.

## 3. Telemetria

`logs/events.jsonl` (append-only) é a fonte do `STATUS.md`; `logs/errors.jsonl`
espelha `severity=error`. Evento = `{ts, project, engine, stage, severity, code,
target, message, auto_fixed, suggested_action}`. `auto_fixed: true` fecha o erro
do **mesmo `code`** (e `table`/`id`/`field` iguais; erro de superfície inteira
fecha com evento sem esses campos). `E_INJECT_SIZE_MISMATCH` é aberto pelo build
com `overflow > 0` e fechado pelo build com `overflow == 0` ou pelo
`validate_patch` que reabre o `.assets` sem divergência (`overflowClosed`), então
o gate `build_nsis_installer` roda sem `force` depois da revalidação.
`E_GLOSSARY_MISS` nasce no QA (trava do glossário) e `W_TABLE_SYNC_DIVERGENCE` na
auditoria memória x `03_translated/tables/*.xml` (o pacote levaria texto
pré-revisão).

**HUD de progresso (v0.29.0; fluxo Python v0.38.0; pausa/.bat v0.39.0; lock reciclado v0.39.1).**
`translate_texts`, `translate_texture` e `translate_textures_batch` mantêm
`projects/<slug>/logs/progress.json` (atômico, `.tmp` + rename) e abrem uma
janela nativa única (`scripts/progress_hud.py`) fora do stdio do MCP. Fluxo
Python que usa `scripts/progress_tracker.py` (`Progress`) abre a mesma janela
via `ensure_hud` (lock órfão de PID morto, ou de PID vivo que não é Python —
reciclado pelo Windows — é removido; erro de spawn vai para
`<progress>.hud.log`). O botão Pausar/Continuar grava `progress.json.control.json`
(`pause`/`resume`); o tracker (JS/Python) para após o item atual em `paused` e
retoma no `resume`, sem contar a pausa como parado. Cada projeto ganha
`continuar_traducao.bat`, que chama `scripts/continue_batch.py <slug>` (lê
`continue.json`, recusa segundo lote vivo, limpa estado órfão).
`AUTOLOCALIZE_NO_HUD=1` desliga a janela sem parar a telemetria. O arquivo é
acessório: erro nele nunca derruba o lote. O launcher aceita
`continue_batch.py <slug> --register <script.py> [args...]` para gravar o
`continue.json` automaticamente (`progress_tracker.init_batch`), e
`AUTOLOCALIZE_NO_HUD=1` é proibido fora de teste. Roteiro completo (pré-voo,
HUD, pausa, revisão manual): `playbooks/traducao_lote.md`.

**Raiz e roteamento (v0.40.0+).** A única raiz de projetos é `PROJECTS_ROOT`
(`F:\AutoLocalize-MCP\projects`; env `AUTOLOCALIZE_PROJECTS` só em caso
explícito) — JS (`src/config.js`) e Python (`scripts/project_paths.py`,
`progress_tracker.py`, `continue_batch.py`, `visual_qa_capture.py`) leem a mesma
raiz; `init_project` recusa slug com separador, drive ou `..`. Antes do primeiro
comando o agente lê `AGENTS.md` e o playbook aplicável em `playbooks/` e escreve
o PRÉ-VOO de 4 linhas. Respostas críticas trazem `nextReminder` (e
`cleanupReminder` no QA visual `rdp`).

## 4. Apoio (fora da linha principal)

As 31 tools do servidor se dividem em 23 de pipeline (tabela do §1) e 8 de apoio:

| Tool | Quando | Regra |
| --- | --- | --- |
| `init_project` | primeiro contato com o jogo | cria `PROJECTS_ROOT/<slug>/` (com `logs/`, `05_review/`, `STATUS.md`, `RESUMO.md`, `.bat`), grava `engine`/`exePath` e marca o projeto ativo; recusa slug com separador/drive/`..`; projeto externo é copiado para a mesma raiz e normalizado por ele (não existe tool separada de importação) |
| `select_project` | sessão seguinte / trocar de jogo | define o projeto ativo (`projects/_active.json`); `projectSlug` explícito na chamada ainda vence |
| `list_projects` | dúvida sobre slugs existentes | só leitura: nome, engine, idiomas e último build |
| `apply_glossary` | glossário revisado, traduções já prontas | reaplica termos/`aliases` **depois** da tradução (idempotente); rode antes do QA |
| `patch_font` | `fontCoverage` `partial`/`missing` | injeta glifos e realinha a métrica da base **só** em `06_build/`; o build já roda isso. `--scan` diagnostica todas as fontes (drift ≥1,5×, célula vazia, glifo ausente). o build NUNCA patcheia o arquivo já patchado: roda `patch_font` numa cópia do `.assets` do `_backup_jogo_original` (`06_build/font_src` → `06_build/font_out`) e usa o resultado como base, reinjetando o texto por cima (`unity-textasset-patch.py --src font_out`); não existe reset por objeto (`--reset-from` removido: o typetree do UnityPy não relê `set_raw_data` no mesmo `SerializedFile`); sem folga recusa (`noRoom`) em vez de crescer; `--allow-resize` só aceita atlas maior com as UVs antigas verificadas por tinta (`uvMap`); `idempotent` por fonte (segunda passada = bytes idênticos) |
| `analyze_hardcoded_strings` | texto fora de `TextAsset`/tabela | varre o executável/`.dll` (UTF-8/UTF-16) e lista candidatos; a reescrita é da superfície certa (cena, `.assets`, heap `#US`) |
| `analyze_unknown_format` | engine/formato não reconhecido | inspeciona o arquivo e sugere parser; formato novo exige `engine_adapter`/parser próprio |
| `import_canva_texture` | texto de textura redesenhado no Canva | importa o export e ajusta sobre a textura original (`fit`); entra no fluxo de textura como qualquer lote |

## 5. Fora do projeto (versionado no repo)

`core/`, `engines/<engine>/`, `scripts/`, `src/` e os docs do MCP. O que é do jogo
(glossário, traduções, `ui_table_pt.json`, `dll_strings_pt.json`,
`dll_strings_extra_pt.json`, `RESUMO.md`,
`logs/`) fica em `projects/<slug>/` — nunca é promovido como regra global.
