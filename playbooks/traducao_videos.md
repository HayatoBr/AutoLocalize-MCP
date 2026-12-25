# Playbook — Tradução de vídeo (legenda queimada)

Leia `AGENTS.md` e o `projects/<slug>/RESUMO.md` antes de começar.

## Tool

`translate_video(videoPath, projectSlug, sourceLang?, roiBottomRatio?,
subvideoLength?, inpaintEngine?, fontSize?, reuseAss?, dryRun?)`.
Aceita `.mp4/.webm/.mkv/.bik/.unt` (`.unt` = ASF/WMV do jogo; a saída é `.mp4`).
Use `projectSlug` para HUD/continue.json e saída em `04_textures/videos/`.

## Escolha do motor (antes de rodar)

- **`band` (padrão, validado)**: tarja opaca `#0A0A0C` com texto PT-BR branco
  centralizado (Pillow + ffmpeg). Não usa GPU. Preferido para legenda padrão de
  rodapé; regra fundamental: **zero resquício da legenda original**
  (`validate_band_coverage` + `find_band_residuals`; revalide com
  `scripts/video/check_band_residual.py --work-dir <video_work>`).
- **`lama`** (`inpaintEngine: "lama"`): LaMa TorchScript (`big-lama.pt`, em
  `scripts/video/lama_inpaint.py`) para remover a legenda sem tarja quando o
  fundo é liso/simples. Exige CUDA.
- **`propainter`** (`inpaintEngine: "propainter"`): ProPainter por segmento
  (GPU pesada) para fundo com movimento/textura complexa onde LaMa deixa
  borrão. Exige `scripts/video/setup_propainter.py` e CUDA.
- Escolha: legenda sobre cenário complexo **e** necessidade de limpar a imagem
  -> ProPainter; fundo simples **ou** prioridade a prazo -> LaMa; legenda em
  rodapé comum e sem risco de resíduo -> `band` (menos custo, sem GPU).
  Em dúvida, comece por `band`; se a tarja cobrir arte importante, avalie
  `lama`/`propainter`.

## Fade-in / fade-out e OCR

- OCR em todo frame (não pule), limiar 0,35 e faixa inferior
  (`roiBottomRatio` 0.35; 1.0 em créditos).
- `merge_frame_detections`, `group_detections`, `merge_split_blocks` juntam
  linhas do mesmo frame, falas similares e texto partido por pausa curta.
- Confira transições/fade: texto original translúcido costuma escapar; o
  pipeline verifica frames de transição e aborta com resquício.

## VRAM — RTX 2060 Super (8 GB)

- `lama`/`propainter` exigem CUDA: mantenha `subvideoLength` curto (10–30;
  acima de 48 pode estourar 8 GB em 1080p), `roiBottomRatio` baixo (crop da
  faixa de legenda), **FP16 ligado** e `resize_ratio` <= 1.0 quando necessário.
- Os modelos do Ollama são descarregados (`keep_alive: 0`) antes do inpainting.
- `band` roda em CPU e não consome VRAM; use-o quando o objetivo for só trocar
  a legenda.

## Revisão final obrigatória

1. Assista/verifique transições, áudio e overlay no arquivo gerado em
   `04_textures/videos/` (sem legenda antiga, sem tarja em frame vazio, som
   preservado).
2. No `band`, rode `check_band_residual.py --work-dir` e confira 0 hits.
3. Registre com `project_journal(..., scope)` e refaça o build se o vídeo for do
   jogo (`build_offset_patch` trata vídeo como `replace_file`).

## Armadilhas

- Motor legado sem CUDA falha; verifique `setup_propainter.py --check-only`.
- Não use `--ocr-step 2` fora de teste rápido (perde fade).
- `dryRun` para no OCR/tradução, sem renderizar.
