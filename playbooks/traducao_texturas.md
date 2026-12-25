# Playbook — Tradução de texturas

Leia `AGENTS.md` e o `projects/<slug>/RESUMO.md` antes de começar.

## Quando usar

Só quando o `textureAssessment` do projeto não for `skip` (UI textual não tem
textura candidata). Ignore mapas 4K e partículas/chamas sobre preto.

## Fluxo obrigatório

1. `texture_glossary_build(manifestPath, apply: true, projectSlug)` — pré-valida
   manifesto, scripts internos e workflow LaMa; depois OCR interno + candidatos
   (inclua entradas por palavra: o OCR quebra frases) e rascunho; revise
   `02_glossaries/texture_glossary.json`.
2. `translate_texture(source_image_path, projectSlug, styleMode: "auto")` para
   uma imagem ou `translate_textures_batch(manifestPath, projectSlug,
   styleMode: "auto")` para lote. **Sempre com `projectSlug`** (abre o HUD em
   `projects/<slug>/logs/progress.json` e isola `04_textures/{original,clean,pt,checkpoints}`).
3. Confira os PNGs em `04_textures/pt/` contra o original exportado e o
   `*_clean.png` aprovado (fonte, acentos inteiros, sem recorte/corte). Itens
   barrados no gate ficam em `05_review/needs_review.json` (`type: "texture"`).
4. Só depois refaça o build (`build_offset_patch` + `validate_patch`).
5. Redesenho no Canva entra por `import_canva_texture(exportPath,
   originalTexturePath, fit, projectSlug)`; `dryRun: true` mostra `preflight` e
   o destino em `04_textures/pt/` sem gravar o PNG.

## Pipeline e inpainting

- O pipeline é 100% interno (`scripts/textures/` + ComfyUI em `COMFYUI_DIR`,
  padrão `C:\ComfyUI`), com `comfy_inpaint_workflow.json`:
  `InpaintCropImproved -> LaMaInpainting -> InpaintStitchImproved`.
- Use **`big-lama.pt`** (LaMa, `models/inpaint/big-lama.pt`, instalado por
  `scripts/textures/setup_comfy_models.py`). **Nunca** improvise `cv2.inpaint`
  simples no lugar do LaMa: o gate reprova textura residual/uniforme.
- Regra crítica: o código nunca desenha sobre a imagem original nem usa tarja
  sólida; sem `*_clean.png` aprovado pelo gate não há render.
- Backup dos originais em `04_textures/original/`; checkpoints em
  `04_textures/checkpoints/` (`.done` + `summary.json`).

## Armadilhas

- `AUTOLOCALIZE_NO_HUD=1` é proibido fora de teste.
- Lote em Python direto só com `Progress` (`scripts/progress_tracker.py`) +
  `continue.json` + `continuar_traducao.bat`.
- `styleMode`: `auto` detecta o perfil; `ui_clean`, `art_phrase` e `art_title`
  forçam o estilo (dilatação/fonte).
- Textura de prompt com texto assado no `.assets` (ex.: `jianqi*`, `jue*`) segue
  a receita de `engines/unity/CAPABILITIES.md` §5.5.
- Créditos de ferramentas (ComfyUI/LaMa) são registrados no projeto
  automaticamente; não os reescreva no código.

## Próximo passo

Conferiu visualmente? `project_journal(..., scope)` e rebuild
(`playbook build_e_release`).
