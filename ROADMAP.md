# Roadmap AutoLocalize-MCP

> **Manutenção:** todo passo atualiza `README.md`, `STATUS.md` e `ROADMAP.md` no
> mesmo passo (o que mudou, o que foi verificado, limitações e próximo passo).
> Versão/tools/testes batem com `package.json` e `STATUS.md`.
>
> Atual: **v0.12.0 · 21 tools · 41/41 testes**.

## ✅ P0 — feito (v0.2.0, 8 tools, 10/10 testes)
- `detect_engine(gameDir)` — Unreal / Unity / Godot / RPG Maker / Ren'Py / CryEngine / .pak genérico
- Placeholders protegidos (`{0}`, `%s`, `<color>`, `\n`) + `apply_glossary` + `glossary.json`
- `validate_patch(workDir)` — tags quebradas, arquivos vazios, alerta de acentos
- `analyze_unknown_format` (bridge REA) — evidências locais + receita, REA profundo se `REA_MCP_URL`
- `tools/`: unrpa, unrpyc, GodotPckTool, RPGMakerDecrypter, UnrealLocres, QuickBMS.exe, venv `tools/env` + UnityPy 1.25.4

## ✅ Texturas internas — feito (v0.8.0, pipeline 100% interno, sem pasta externa)
- `scripts/textures/`: `setup_comfy_models.py` (auto-download `big-lama.pt` p/ `C:\ComfyUI\models\inpaint\` + check da API),
  `comfy_inpaint_workflow.json` (LaMa leve p/ 8GB VRAM), `ocr_and_style.py` (PaddleOCR + estilo + fallback `qwen3-vl:8b` + `validate_clean`),
  `texture_pipeline.py` (DDS/Alpha -> OCR -> inpaint -> gate -> render PT-BR -> reempacote), `batch_processor.py` (checkpoint/resume).
- Gate anti-sobreposição em 2 níveis (Python + testes): render bloqueado sem `clean_validated=true`.
- `src/textures.js` interno; env `COMFYUI_DIR` / `COMFYUI_URL`; glossário em `temp/workspace/texture_glossary.json`.
- Nenhuma referência restante a `F:\translate_game_texture`, `TEXTURE_TOOL_DIR`, `TEXTURE_TOOL_PYTHON`.

## ✅ Inpaint ponta a ponta — feito (v0.10.1, textura real)
- `setup_comfy_models.py` baixa `big-lama.pt` (196 MB) da release oficial do IOPaint (o repo HF anterior devolvia 404/401).
- Workflow corrigido para o nó real `LaMaInpainting` (`image`/`mask`, `dilate: 0`) e upload multipart válido (`type=input`).
- PaddleOCR 3.7 (PaddlePaddle 3.3.1): `enable_mkldnn=False` no CPU + parsing `rec_texts/rec_polys`.
- RGBA composto sobre a cor opaca dominante antes do inpaint; gate rejeita `*_clean.png` uniforme.
- Render com `anchor="lt"` (texto não desce mais abaixo da bbox).
- Teste real: botão “Confirm” da Bellatia → “Confirmar” em `04_textures/pt/`, 54 s; `npm test` 37/37.

## 🧪 Comparativo de inpaint — feito (v0.10.1, medido em 2 rodadas)
- Mesmo botão/máscara (32,5% da área) para todas as configs.
- **Crop+Stitch + LaMa** (`mask_blend_pixels: 4`): 4,0 s, pincel íntegro, sem emenda → **melhor**.
- Crop+Stitch + MAT: 4,0 s, bom com emenda sutil. Com blend 32 (padrão) o OCR relê “rea/em:te”.
- MAT: 2,0 s · LaMa: 4,5 s · ambos sem fantasma, miolo mais liso.
- LaMa+Refiner: 4,0 s, saída idêntica ao LaMa (≤4/255 em 5 px); precisou de 2 patches locais.
- Fooocus denoise 1,0 / 0,45 / 0,55 / 0,65: 36–61 s, alucina cor em todas → descartado para UI plana.
- Instalado: `comfyui-inpaint-nodes`, `ComfyUI-Inpaint-CropAndStitch`, `comfyui_lama_with_refiner`;
  modelos `MAT_Places512_G_fp16`, `fooocus_inpaint_head.pth`, `inpaint_v26.fooocus.patch`, `sd_xl_base_1.0`.

## ✅ Decisão aplicada — feito (v0.11.0)
- Workflow padrão = `InpaintCropImproved` → `LaMaInpainting` → `InpaintStitchImproved`
  (`mask_blend_pixels` 4, `mask_expand_pixels` 2); fallback LaMa puro via
  `TEXTURE_DISABLE_CROP_STITCH=1` (`comfy_inpaint_workflow_direct.json`).
- `build_text_mask()` no pipeline: máscara dos traços (não a bbox) + dilatação.
- RGBA: inpaint sobre branco e descomposição `(C − (1−α)·branco)/α` antes do render.
- `en_NewGame.png` (antes falhava): gate `clean: true`, OCR `[]`, “Novo Jogo”, 56 s;
  regressão do botão verde “Confirmar” OK (55 s); `npm test` 37/37.
- Descartados e **apagados**: SDXL 1.0, patch/head do Fooocus e
  `comfyui_lama_with_refiner` (7,8 GB liberados).
- Pendente: `--inpaint-model` (MAT como opção) e lote real de texturas.

## ✅ Lote real 1 na Bellatia — feito (v0.11.1, 10 texturas)
- **5/10 passaram no gate**; 5 em `05_review/` (motivos no `STATUS.md` §6.2).
- Passam bem: botão chapado, aba, botão com ícone, stamp de 2 linhas, texto com
  arma em fundo preto, pincel P&B.
- Falham/falso positivo: texto-chama (texto É a arte → clean preto), efeito
  luminoso com tipografia, mapa 4K com nomes pintados, botão com emblema (gate
  leu “ERS” no ícone).
- Corrigido: glossário do projeto agora é mesclado ao de textura; OCR em 2 blocos
  (“See”/“Result”) resolvido com entradas por palavra.
- Tempo: ~10 s/textura pequena; mapa 4K ~6 min; lote ≈ 11 min com 1 ComfyUI.
- Pendente: whitelist de ícones no gate e fluxo manual para texto-arte.

## ✅ Gate v2 — feito (v0.11.2)
- Falso positivo do emblema resolvido: deteccao fora dos poligonos originais é
  ignorada e OCR de baixa confianca sem relacao com o texto original vira
  `ignored` (“ERS” conf 0,61).
- Falso negativo do logo resolvido: máscara cresce 22% abaixo das letras (sombra/
  extrusao 3D) e o gate compara a estrutura na máscara salva (bordas nitidas
  sobreviventes) em vez de igualdade de pixel.
- Auto-fit do render passou a considerar largura (não corta “Treinamento”).
- Revalidaçao nos 10 PNGs: 8 passam, 2 reprovam de verdade (MissionBig, WorldMap).
- Pendente: tratar texto-arte (glow) e mapa 4K como fluxo manual.

## 🧪 FLUX.1 Kontext dev (GGUF Q4 + T5 FP8) para texto-arte — testado (v0.11.3)
- Dependências baixadas (~11,2 GB): `flux1-kontext-dev-Q4_K_S.gguf`, `t5xxl_fp8_e4m3fn`,
  `clip_l`; VAE `ae.safetensors` reusado.
- “Iniciar Coleta” no `T_Text_RequestStart`: estilo de letras 3D laranja preservado ✅ (576 s).
- “1ª Batalha” no `T_Text_No1BattleStart`: perdeu o ordinal (“The Bst Battle Start”) ❌ (888 s).
- 8 GB: ~10–15 min/textura e licença não comercial → serve como ferramenta pontual
  para arte com palavras comuns, com retry/seed e checagem de OCR; não para lote.
- Não integrado ao pipeline; harness em `temp/compare/run_kontext.py`.

## ❌ Qwen-Image-Edit-2511 — descartado e removido (v0.11.5)
- Estilo laranja 3D e ordinal “1ª” bons, porém erra vogais (“Inidar”, “Inanar”,
  “Batalho”) e leva 245–552 s/textura → inviável para lote.
- Apagados: pesos (Q3_K_S 8,7 GB + encoder FP8 8,8 GB + LoRA Lightning 8 steps
  0,8 GB), `temp/compare/run_qwen_edit.py`, resultados, PNGs e logs — **18,3 GB
  liberados**.
- VAE órfão `qwen_image_vae` (0,24 GB) também apagado — total **18,6 GB
  liberados**; nenhum peso Qwen ficou no ComfyUI.

## ✅ Arquitetura de texturas no pipeline oficial — feito (v0.12.0, 21 tools, 41 testes)
- Núcleo visual centralizado em `ocr_and_style.py`: `build_mask_refined` (traços AND
  polígono do OCR, margem 20% na base, dilatação ímpar `max(5,min(13,d))`),
  `select_blocks` (manchete ≥75% da maior altura), `classify`/`background_metrics`
  (`ui_clean`/`art_phrase`/`art_title`), `sample_art_style` (gradiente interno,
  contorno quantizado, sombra, grão) e `render_styled_text` (supersampling 2×,
  stroke 4,2% da fonte, anel 2×, halo, word-wrap).
- `texture_pipeline.py`: `--style-mode` (auto/UI/arte), dilate 13 em arte e 6 em UI,
  `render_ui` + `render_translation` despachando por perfil, `accept_gate` para
  `degenerate-clean` só em arte com fundo escuro/plano; JSON com perfil e estilo.
- `batch_processor.py`: `--style-mode` por textura, `.done` com
  `caminho<TAB>perfil`, `summary.json` com o retorno completo.
- Tools MCP: `styleMode` em `translate_texture` e `translate_textures_batch`
  (`src/textures.js` + `src/index.js`).
- `test_texture_lab.py` importa o núcleo (sem cópias duplicadas).
- Bug: limiar adaptativo empatava com o pico quando os glifos dominavam o recorte
  → máscara vazia; agora cai para metade do pico.
- `npm test` **41/41** (4 novos testes sem GPU). Pendente: rodada com GPU/ComfyUI em
  texturas reais depois da consolidação.

## ✅ Multi-projeto isolado — feito (v0.10.0, 21 tools, 37 testes)
- `projects/<slug>/` com `01_extracted` … `06_build`; `_active.json` + `_shared/shared_glossary.json` (75 termos).
- `src/project-manager.js` + espelho `scripts/project_paths.py`; o Python lê a semente de `_shared/shared_glossary.json` (sem lista duplicada) e não escreve `STATUS.md` (só o JS). Caminhos e conteúdo testados por paridade.
- Tools `init_project`, `select_project`, `list_projects`; `projectSlug` opcional em extração, glossário, tradução, QA, textura, lote, Canva, build, patch e smoke; `detect_engine(gameDir, projectSlug?)` registra o projeto.
- Semente vai para `glossary-draft.json`; `glossary.json` aprovado nasce vazio. `STATUS.md` atualizado nas etapas principais.
- Fila única `05_review/needs_review.json` (`type/reason/path/original/current`, idempotente) e `translation_memory.json` por `sha1` só com pares aprovados (reuso sem re-traduzir).
- `--project-slug` em `texture_pipeline.py`, `batch_processor.py`, `unity-extract*.py` e `raw-strings-sweep.py`.
- Fallback legado `temp/workspace` quando não há projeto ativo; `migrateLegacy` copia sem mover.

## ⏳ P1 — próximo (fontes + atlas + difusão opcional)
- `patch_font` (acentos ç/ã/õ — causa nº1 de ☐ em mods PT-BR)
- Atlas de sprites (UI packada) + SD1.5/FLUX-inpaint opcional no ComfyUI para fundos complexos (LaMa segue padrão)
- `translate_batch(lista)` com checkpoint/resume (p/ 8GB VRAM em milhares de texturas)

## 🔮 P2 — avançado
- Parsers nativos Unity (I2)/Godot/Ren'Py dentro das tools (hoje delegam p/ tools/)
- Patch diferencial xdelta (mod de 50MB -> ~2MB)
- Preview in-game automático + `npm run` unificado
