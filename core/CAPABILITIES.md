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
| 03 Traduzir | volume grande, fala com falante | `translate_texts(pipelineMode: "2phase")` | `{table,id,field,source,pivot}` → `03_translated/*.jsonl` | Rascunho fiel (`hy-mt1.5`, temp 0.1) → `keep_alive: 0` → polimento (`qwen3.5:9b`, temp 0.3) em janelas do mesmo `table/id`; memória `sha1(table\0field\0source)`; irmãos (`name/description/detail`) no mesmo lote |
| 04 Textura | texto dentro de imagem | `texture_glossary_build`, `translate_texture`, `translate_textures_batch` | `04_textures/manifest` + `styleMode: "auto"` → `04_textures/pt/` | Só se `textureAssessment` não for `skip`; lote barrado no gate vai para `05_review/` |
| 05 QA | PT quebrado, CJK residual, texto não cabe | `apply_patches`, `review_translation`, `promote_fix`, `resolve_review` | `03_translated/` → issues (`error` bloqueia) | Promover a **causa** (normalizer/alias/qa_rule/adapter), nunca editar a string solta; orçamento visual em `core|engines/<engine>|05_review/qa_limits.json` |
| 06 Build | entregar o patch | `build_translation_patch`, `build_offset_patch`, `validate_patch`, `smoke_test_game` | traduções → `06_build/` (manifesto, MD5, pacote) | Slot não cresce: `overflow > 0` = encurtar; `validate_patch` depois do build; `build_offset_patch` é a entrega leve |
| Memória | "por que essa string foi encurtada?" | `project_journal` (add/list/summary) | correção → `logs/fixes.jsonl` + `RESUMO.md` | Uma entrada por correção, com `scope` (`project`/`global`/`engine:<x>`); ler `RESUMO.md` ao abrir o projeto |

## 2. Cascata de regras (camadas)

| Camada | Arquivo | Serve para |
| --- | --- | --- |
| 1 global | `core/patches.global.jsonl`, `core/qa_rules.json`, `core/glossary.base.json`, `core/qa_limits.json` | normalizadores/QA/termos que valem para **todo** jogo |
| 2 engine | `engines/<engine>/patches.engine.jsonl`, `engines/<engine>/qa_rules.json` | regra estrutural da engine (layout, slots, formatos) |
| 3 projeto | `projects/<slug>/05_review/patches.jsonl`, `qa_rules.json`, `qa_limits.json` | mapa/teto medido **daquele** jogo (vence as outras camadas) |

`apply_patches` é idempotente; `expected_hits > 0` com 0 ocorrências = `W_STALE_PATCH`
(regra obsoleta, corrigir ou remover). Só `.jsonl` de `03_translated/`: tabela em
`03_translated/tables/*.xml` precisa da mesma regra no valor de atributo/`<content>`.

## 3. Telemetria

`logs/events.jsonl` (append-only) é a fonte do `STATUS.md`; `logs/errors.jsonl`
espelha `severity=error`. Evento = `{ts, project, engine, stage, severity, code,
target, message, auto_fixed, suggested_action}`. `auto_fixed: true` fecha o erro.

## 4. Fora do projeto (versionado no repo)

`core/`, `engines/<engine>/`, `scripts/`, `src/` e os docs do MCP. O que é do jogo
(glossário, traduções, `ui_table_pt.json`, `dll_strings_pt.json`, `RESUMO.md`,
`logs/`) fica em `projects/<slug>/` — nunca é promovido como regra global.
