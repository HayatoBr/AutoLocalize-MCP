# Playbook — Correção de bug e manutenção

## Antes de qualquer decisão

1. Leia `projects/<slug>/RESUMO.md` (porquê das decisões, mapas do projeto,
   último build) e `AGENTS.md`.
2. Consulte `core/CAPABILITIES.md` e `engines/<engine>/CAPABILITIES.md`.

## Correção no projeto (jogo)

1. Reproduza o sintoma (string, textura, fonte, slot) e identifique a causa
   real (literal no DLL, slot de cena, fonte sem glifo, mapa do projeto).
2. Se a causa for padrão/termo/QA/adaptador, use
   `promote_fix(projectSlug, fixType, targetScope, rule, reason)` — promova a
   **causa**, não a string isolada. `dryRun: true` mostra `preflight` + arquivos
   planejados sem gravar em `core/`, `engines/`, glossário ou `ROADMAP.md`.
3. Rode `apply_patches` e `review_translation` de novo. `review_translation` roda
   a cascata em dry-run por padrão; para gravar patch dentro do QA use
   `autoPatches: true` (o normal é rodar `apply_patches` antes).
   `resolve_review(dryRun: true)` mostra quais itens sairiam da fila sem gravar.
4. Rebuild + auditoria: `build_offset_patch(projectSlug)` ->
   `validate_patch(projectSlug, syncManifest: false)`. Se `fontCoverage`
   `partial`/`missing` ou `fontMetricDrift`, rode `patch_font(projectSlug)` e
   revalide.
5. Aplique no jogo do usuário:
   `aplicar_patch.py apply --manifest 06_build/offset_patch/patch_offsets.jsonl
   --game-dir "<jogo>"`. Depois confirme com
   `aplicar_patch.py ... --verify-only` (`applied: 0`, `failed: 0`,
   `problems: []`).
6. Registre a correção com
   `project_journal(projectSlug, problem, cause, fix, files, verification,
   scope = "project" | "global" | "engine:<nome>")` — grava
   `projects/<slug>/logs/fixes.jsonl` e regenera `RESUMO.md`.

## Correção no próprio MCP (código do repositório)

- Sincronize no mesmo passo `AGENTS.md`, `README.md`, `STATUS.md`,
  `ROADMAP.md`, `CHANGELOG.md` e `package.json` (versão, nº de tools, nº de
  testes). Atualize `core/CAPABILITIES.md`/`engines/<engine>/CAPABILITIES.md` e
  o playbook aplicável.
- Rode `npm test` e só considere concluído com 100% (sem GPU/rede).
- Ferramenta nova exige descrição em `src/tool-catalog.js` e citação no
  `AGENTS.md` ou em `playbooks/*.md` (teste 129).
- Git: `git status`, `git add` só dos arquivos versionáveis do MCP (`src/`,
  `scripts/`, `core/`, `engines/`, `config/`, `tests/`, docs do MCP,
  `playbooks/`, `package.json`), `git commit` e `git push` no mesmo fluxo
  quando autorizado. Nunca inclua `projects/`, `temp/`, `node_modules/` ou
  binários de jogo.

## Armadilhas

- Não edite `projects/<slug>/STATUS.md` à mão (é gerado).
- Não use script paralelo em `temp/` quando há tool/helper oficial.
- Não abra o jogo nem compile `.exe` sem pedido.
- `--verify-only` só vale depois da aplicação; se o MD5 recusar, restaure os
  arquivos de `full_files` do `_backup_jogo_original` e aplique de novo.

## Próximo passo

`project_journal` preenchido, docs sincronizados e `npm test` 100%.
