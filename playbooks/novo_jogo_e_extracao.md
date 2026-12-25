# Playbook — Novo jogo e extração

Leia `AGENTS.md`, `core/CAPABILITIES.md` e `engines/<engine>/CAPABILITIES.md`
**antes** de extrair ou criar qualquer código.

## Raiz única

A única raiz oficial de projetos é `PROJECTS_ROOT` =
`F:\AutoLocalize-MCP\projects\<slug>` (default `<repo>/projects`; a variável
`AUTOLOCALIZE_PROJECTS` só aponta para outra raiz em caso explícito).
**Nunca** crie projeto dentro da pasta do jogo nem em pasta de trabalho avulsa.
`init_project` recusa slug com separador, drive ou `..` e grava sempre dentro de
`PROJECTS_ROOT`.

## Fluxo

1. `init_project(gameDir, projectName?, slug?, sourceLang?, tone?, engine?,
   exePath?)` — cria `01_extracted … 06_build`, `logs/`, `05_review/`,
   `STATUS.md`, `RESUMO.md`, `continuar_traducao.bat` e define o projeto ativo.
   Para um projeto começado em outra pasta/agente, copie os dados para
   `PROJECTS_ROOT/<slug>` e normalize com `init_project` no mesmo slug (sem
   sobrescrever dados do jogo); a origem fica registrada no `RESUMO.md` via
   `project_journal`.
2. `detect_engine(gameDir, projectSlug)` — registra engine/exe.
3. `locate_text_surfaces(gameDir, projectSlug)` — enumera TextAsset + tabelas
   `MonoBehaviour`, formato, idioma, `path_id`, bytes e slot ativo; grava
   `textSurfaces`, `uiLang` e `textureAssessment`.
4. Leia `logs/events.jsonl`: se houver `W_LOCATE_ERRORS`, trate antes de
   extrair.
5. `plan_extraction(gameDir, projectSlug)` e execute **todos** os passos
   recomendados:
   - `scripts/unity-extract-all.py` com `--ui-lang` e `--scene-labels`
     (rótulos de cena + dicas de carregamento);
   - `scripts/raw-strings-sweep.py` no que o UnityPy não abriu;
   - `extract_archive(archivePath, outputDir, projectSlug)` quando houver
     container `.pak/.zip/.pck/.rpa`.
6. `extraction_coverage(gameDir, jsonlPaths, projectSlug)` — 100% ou órfãos
   (`E_EXTRACT_TRUNCATED` bloqueia a tradução).
7. `clean_map` para descartar identificadores técnicos.
8. Texturas: respeite `textureAssessment` (`skip` = não rode OCR). Havendo
   candidatas, siga `playbooks/traducao_texturas.md`.
9. Só então `build_glossary` e `playbooks/traducao_lote.md`.

## Ferramentas de diagnóstico

- `analyze_hardcoded_strings(exePath, minLen?, maxResults?)` — candidatos fora
  de TextAsset/tabela.
- `analyze_unknown_format(filePath)` — evidências locais + receita.
- Scripts terceiros de extração entram por `promote_fix(fixType:
  "engine_adapter")` (fixture em `tests/fixtures/<engine>/`), nunca como script
  paralelo em `temp/`.

## Armadilhas

- Não pule a leitura dos catálogos de capabilities: cada engine tem regras de
  slot/superfície que não se repetem no `AGENTS.md`.
- Sem `projectSlug` a tool cai no modo legado `temp/workspace`.
- Formato novo sem parser = `promote_fix` + documentação em
  `engines/<engine>/CAPABILITIES.md` e `engines/<engine>/` no mesmo passo.

## Próximo passo

`project_journal` com a decisão de mapeamento e o playbook de tradução.
