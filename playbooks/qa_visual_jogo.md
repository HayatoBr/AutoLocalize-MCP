# Playbook — QA visual do jogo

> **ALERTA (Windows 11 23H2):** `mode: "background"` **NÃO serve para jogos**.
> O Desktop oculto recusa `SetCursorPos`/`SendInput` com `ERROR_ACCESS_DENIED`
> e o Direct3D não aparece no `PrintWindow`. A tool agora recusa
> `background` + `launchGame` no Windows 11 sem `forceBackground: true`.
> Use **`mode: "rdp"`**.

Leia `AGENTS.md` antes de começar.

## Fluxo obrigatório

1. `tools/env/Scripts/python.exe scripts/qa/setup_qa_session.py status`
   confere usuário `qa`, tarefa `AutoLocalizeQA`, runner e ping.
2. `setup_qa_session.py up` (precisa de administrador; abre sessão RDP paralela
   e fecha o Steam da sessão primária).
3. `visual_qa_capture(projectSlug, mode: "rdp", launchGame: true, rdpPort: 47731,
   keys?, maxFrames?, intervalSec?, lang?)`.
   - Sem `launchGame: true` o modo `rdp` só anexa a um jogo já aberto.
   - `launchGame: false` é o padrão da tool: nunca abre o jogo sozinho.
4. Inspecione os PNGs anotados e o `visual_qa_report.json` em
   `projects/<slug>/05_review/visual_qa/<timestamp>/`. Códigos:
   `E_VISUAL_BLACK_SCREEN`, `E_VISUAL_CJK_RESIDUAL`, `E_VISUAL_MISSING_GLYPH`,
   `W_VISUAL_EN_LEAK`, `W_VISUAL_EDGE_CLIP`, `W_VISUAL_GLYPH_GAP`,
   `W_VISUAL_LOW_CONTRAST` (info). Achados error/warning entram em
   `05_review/needs_review.json` (`type: "visual"`).
5. **Limpeza obrigatória:** `setup_qa_session.py down` — fecha o jogo, faz
   logoff do usuário `qa`, fecha o `mstsc` e reabre o Steam na sessão
   principal. A resposta do modo `rdp` traz `cleanupReminder`; não encerre o
   trabalho sem rodar `down`.

## Modos seguros (sem abrir jogo)

- `folder`: lê PNG/JPG de `inputDir` ou `05_review/screenshots/`.
- `window`: captura um jogo já aberto pelo HWND (título/basename do exePath)
  com `PrintWindow(PW_RENDERFULLCONTENT)`.

## Regras

- O console do usuário não é tocado no modo `rdp` (captura por recorte da
  tela da sessão, teclas reais pelo runner).
- Corrija a causa dos achados (`patch_font`, normalizer, `promote_fix`), refaça
  o build e valide com `validate_patch`.
- `--selftest` do `visual_qa_capture.py` é offline (frames sintéticos); use
  para diagnosticar sem abrir o jogo.
- Registre a verificação com `project_journal(..., scope)`.
