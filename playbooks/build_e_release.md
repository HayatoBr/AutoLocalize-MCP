# Playbook — Build e release

Leia `AGENTS.md` e o `projects/<slug>/RESUMO.md` antes de começar.

## Sequência exata

1. `apply_patches(projectSlug)` (idempotente) e `review_translation` sem
   `error` bloqueante. Leia `logs/errors.jsonl`.
2. `build_translation_patch(projectSlug)` quando precisar da árvore
   `06_build/patch` + `build_manifest.json`.
3. `build_offset_patch(projectSlug)` — entrega leve em
   `06_build/offset_patch` (`patch_offsets.jsonl` + `aplicar_patch.py/.bat`).
   O build já roda `patch_font` (a partir do `.assets` pristino do backup),
   tabela de UI, rótulos, DLL e texturas.
4. `validate_patch(projectSlug, syncManifest: false)` — auditoria somente
   leitura (reextrai `.assets`/cenas, CJK, cobertura de glifos e métrica).
   - `overflow > 0` = encurtar + `promote_fix`.
   - `fontCoverage` `partial`/`missing` = `patch_font` e repetir.
   - `syncManifest: true` só quando for necessário promover `injected`; nunca
     no fluxo normal.
5. **Aguarde a confirmação explícita do usuário no chat** de que a tradução
   está consolidada. `npm test` 100% e erros abertos em `logs/errors.jsonl`
   zerados (`openIssues` vazio).
6. Só então `build_nsis_installer(projectSlug)` — gate final de release
   (créditos, backup, `Desinstalar_Traducao.exe`, VPatch).
7. Aplique no jogo do usuário:
   `aplicar_patch.py apply --manifest 06_build/offset_patch/patch_offsets.jsonl
   --game-dir "<jogo>"`. Se o MD5 acusar patch antigo, restaure do
   `06_build/_backup_jogo_original` os arquivos de `full_files` e aplique de
   novo. Confirme com `--verify-only` (`applied: 0`, `failed: 0`,
   `problems: []`).
8. Feche com `project_journal(..., scope)`.

## Proibido

- Chamar `build_nsis_installer` sem confirmação explícita do usuário.
- Abrir o jogo ou compilar o `.exe` sem pedido.
- Entregar só mentalmente: a regra permanente exige pacote aplicado na
  instalação do usuário e `--verify-only` limpo.
- Rebuild iterativo com instalador: durante a tradução a saída é
  `06_build/patch` ou `06_build/offset_patch`.

## Pré-voo e dryRun

Antes de build/release, rode `dryRun: true` em `build_translation_patch`,
`build_offset_patch` e `build_nsis_installer`: a resposta traz `preflight`
(checks) e `planned` sem gravar nada. No servidor MCP essas tools rodam em
worker thread (`src/worker-run.js`), então o stdio não bloqueia.

## Smoke (opcional, só com pedido)

`smoke_test_game(exePath, logDir?, logFile?, projectSlug?)` sobe o jogo, lê
`Player.log` e grava `06_build/smoke_result.json`. Log vazio/ausente devolve
`ok:false` (`logEmpty:true`): não considere aprovado e passe `logDir`/`logFile`
se o jogo ignorar `-logFile`.
