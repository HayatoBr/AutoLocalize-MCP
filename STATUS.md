# AutoLocalize-MCP — STATUS

**Versão:** 0.12.0 · **Tools MCP:** 21 · **Testes:** 41/41 (`npm test`, sem GPU)
**Estado:** arquitetura multi-projeto completa (prompt integral), pipeline de
texturas 100% interno (UI limpa + texto sobre arte, com máscara poligonal e
tipografia estilizada) e ComfyUI subindo/descendo por chamada em GPU.

## 1. Arquitetura multi-projeto

```text
projects/
├── _active.json                 # slug ativo
├── _shared/shared_glossary.json # 75 termos universais (Save, Settings, HP, MP, ...)
└── <project_slug>/
    ├── project.json             # name, slug, gameDir, exePath, engine, sourceLang, tone, createdAt, updatedAt
    ├── STATUS.md                # escrito SÓ pelo JS (init/select/etapas)
    ├── 01_extracted/            # JSONLs + coverage.json
    ├── 02_glossaries/           # glossary-draft.json (semente), glossary.json (vazio até revisão), texture_glossary.json
    ├── 03_translated/           # translations.jsonl + qa_report.json + translation_memory.json (sha1, só aprovados)
    ├── 04_textures/{original,clean,pt,checkpoints}/
    ├── 05_review/needs_review.json
    └── 06_build/                # mod_pt.zip/.pak + smoke-Player.log + smoke_result.json
```

- **Resolução do diretório**: `projectSlug` da chamada → `AUTOLOCALIZE_PROJECT`
  → `projects/_active.json` → legado `temp/workspace`/`temp/translated`.
- **`src/project-manager.js`** — `slugify`, caminhos, `_active.json`, semente
  compartilhada (`loadSharedGlossary`), `initProject`, `selectProject`,
  `listProjectsDetailed`, `registerProjectForGame` (detect_engine), fila de
  revisão normalizada (`type`, `reason`, `path`, `original`, `current`), contadores
  e geração de `STATUS.md`.
- **`scripts/project_paths.py`** — espelho com as mesmas chaves; lê a semente de
  `_shared/` (sem lista duplicada), `--status` é read-only e nunca escreve
  `STATUS.md`; `add_review` usa o mesmo `id` do JS.
- **Tools de projeto**: `init_project`, `select_project`, `list_projects`
  (18 existentes + 3 = **21**).
- **`projectSlug` opcional** em: `extract_archive`, `plan_extraction`,
  `extraction_coverage`, `build_glossary`, `translate_texts`, `review_translation`,
  `translate_texture`, `translate_textures_batch`, `texture_glossary_build`,
  `import_canva_texture`, `build_translation_patch`, `validate_patch`,
  `smoke_test_game` e `detect_engine`.
- **Fila unificada** `05_review/needs_review.json`: `validate_patch` (tag/placeholder/
  glossário/calque/PT-PT), `review_translation`/`translate_texts` (QA) e
  `texture_pipeline`/`batch_processor` (gate) gravam com
  `id = type|path|original|reason` (idempotente).
- **Memória de tradução**: `{version: 2, entries: {sha1(original): {source,
  translation, model, at}}}`; só pares sem issues; `translate_texts` reaproveita
  e manda ao Ollama apenas o que falta.
- **STATUS.md** atualizado em extração, glossário, tradução/QA, textura (single,
  lote, glossário, Canva), coverage, validação e build.

## 2. Pipeline de texturas (`scripts/textures/`)

| Arquivo | Papel |
| --- | --- |
| `comfy_server.py` | ciclo por chamada: sobe com GPU, espera `/system_stats`, libera VRAM (`POST /free`) e encerra a árvore (`taskkill /T`) |
| `setup_comfy_models.py` | garante `models/inpaint/big-lama.pt` (HF), API e GPU |
| `comfy_inpaint_workflow.json` | workflow API LaMa (sem diffusion), leve para 8 GB |
| `ocr_and_style.py` | PaddleOCR (polígonos, CUDA), cor/sombra, fallback `qwen3-vl:8b`, `validate_clean()`, **núcleo visual**: `build_mask_refined` (traços AND polígono), `select_blocks` (manchete), `classify`/`background_metrics`, `sample_art_style` e `render_styled_text` |
| `texture_pipeline.py` | DDS/TGA+Alpha → perfil (`--style-mode`) → máscara poligonal → inpaint → gate → render UI ou estilizado; `--project-slug/--project-dir` resolvem `pt/`, `clean/` e a fila |
| `batch_processor.py` | lote com `.done` (`caminho<TAB>perfil`)/`summary.json` em `checkpoints/`, `clean/` e fila; `--project-slug`, `--style-mode` |

Extratores: `unity-extract.py`, `unity-extract-all.py` e `raw-strings-sweep.py`
aceitam `--project-slug` (saída em `01_extracted/`).

## 3. Regra anti-sobreposição — 3 níveis

1. **Fluxo**: `*_clean.png` nasce do inpaint antes de qualquer letra.
2. **Código**: `render_translation()` levanta `RESIDUAL_TEXT` sem
   `clean_validated=True`; residual → dilata e repete (até 2×) ou `needs_review`.
3. **Testes**: `npm test` prova o bloqueio e valida o workflow LaMa sem GPU.

## 4. ComfyUI por chamada (GPU-first)

- `translate_texture`: sobe no início, desce no fim (VRAM via `/free`).
- `translate_textures_batch`: 1 sessão por chamada de lote.
- Instância do usuário é reusada e não derrubada (`COMFYUI_SHUTDOWN=auto`).
- Flags: `--listen 127.0.0.1 --port 8188 --disable-auto-launch
  --preview-method none --gpu-only` (+ `COMFYUI_ARGS`).

## 5. Validação executada

- `npm test` — **41/41**, incluindo:
  - `init_project`/`select_project`/`list_projects` (ativo, rascunho com 75
    termos, `glossary.json` vazio, resumo e contagens);
  - dois projetos simultâneos com isolamento de glossário, traduções e fila;
  - `detect_engine + projectSlug` cria `project.json` com engine e não rouba o ativo;
  - `validate_patch` grava `type/reason/path/original` em `05_review/`;
  - memória de tradução por `sha1`, só aprovados, sem duplicar e com lookup;
  - `--project-slug` presente/parseável nos scripts Python;
  - `STATUS.md` só pelo JS (Python `--status` byte a byte read-only);
  - gate anti-sobreposição, workflow LaMa, `comfy_server`, extração sem perda;
  - **v0.12.0**: `build_mask_refined` sem vazamento de pixels claros fora do
    polígono do OCR, `select_blocks` ignorando selo/emblema, `classify` +
    `render_styled_text` (perfil e render PT-BR com contorno), `accept_gate`
    (degenerate-clean só em arte escura) e render bloqueado nos 3 perfis.
- `node --check` em todos os módulos alterados e `py_compile` nos 6 scripts — OK.
- **Ciclo real do ComfyUI** (RTX 2060 SUPER 8 GB): `--status` detectou GPU/entry/
  venv; `--start` subiu com `--gpu-only` (pid 28212) e a API respondeu; `--stop`
  encerrou a árvore e a porta 8188 ficou sem resposta.
- **Inpaint ponta a ponta (v0.10.1)** — textura real da Bellatia
  (`ocr_png/Dialog__T_Button_Ok_168x61_.png`, “Confirm”): OCR 0.9999 → máscara
  dilatada → LaMa no ComfyUI (GPU) → gate `paddleocr-recheck` `clean: true`
  (OCR da limpa `[]`) → “Confirmar” 0.9999 em `projects/bellatia/04_textures/pt/`.
  **54 s** na chamada inteira (subir + derrubar o ComfyUI incluídos).
- **Deps Python** (`tools/env`, 3m34s): paddleocr 3.7.0 + paddlepaddle 3.3.1,
  opencv, huggingface_hub 2.4, UnityPy 1.25.4. **`big-lama.pt`** 196 MB
  (205.669.692 B) baixado em ~90 s da release oficial do IOPaint.
- Correções necessárias para o teste passar: `class_type` real do nó
  (`LaMaInpainting`, `image`/`mask`, `dilate: 0`), upload multipart com
  `type=input` (o ComfyUI devolvia 500 com `mask`), PaddleOCR 3.x com
  `enable_mkldnn=False` (bug de oneDNN no Windows/CPU) e parsing
  `rec_texts/rec_polys`, RGBA composto sobre a cor opaca antes do inpaint e
  render com `anchor="lt"`.

## 6. Comparativo de inpaint e config adotada (v0.10.1 → v0.11.0, 2026-11-26)

Mesma textura (`en_NewGame.png`), mesma placa/máscara (32,5%), mesmo ComfyUI:

| Configuração | Tempo | OCR residual | Resultado visual |
| --- | --- | --- | --- |
| **Crop+Stitch + LaMa** (blend 4) | 4,0 s | nenhum | **melhor**: pincel íntegro, sem emenda |
| Crop+Stitch + MAT (blend 4) | 4,0 s | nenhum | bom, emenda retangular sutil |
| Crop+Stitch + MAT (blend 32, padrão) | 4,0 s | “rea”, “em:te” | franja colorida nas letras |
| MAT Places512 fp16 | 2,0 s | nenhum | bom, miolo liso |
| LaMa big-lama | 4,5 s | nenhum | bom, miolo liso/borrado |
| LaMa + Refiner (fplu) | 4,0 s | nenhum | **igual ao LaMa**: diff ≤4/255 em 5 px (refino sem efeito) |
| SDXL 1.0 + Fooocus, denoise 1,0 | 54–61 s | nenhum | alucinou objetos coloridos |
| SDXL 1.0 + Fooocus, denoise 0,45 / 0,55 / 0,65 | 36–51 s | 0,45 ainda lê “clow Cama” | manchas coloridas nas 3; inútil para UI plana |

- Instalado para o teste: `C:\ComfyUI\custom_nodes\comfyui-inpaint-nodes` (Acly) +
  `models/inpaint/{MAT_Places512_G_fp16.safetensors, fooocus_inpaint_head.pth,
  inpaint_v26.fooocus.patch}` + `models/checkpoints/sd_xl_base_1.0.safetensors`
  (~4 min de download a ~45 MB/s, 8,4 GB no total).
- **Depois do veredito** foram apagados: `sd_xl_base_1.0.safetensors` (6,5 GB),
  `inpaint_v26.fooocus.patch` (1,3 GB), `fooocus_inpaint_head.pth` e o custom node
  `comfyui_lama_with_refiner` → **7,8 GB liberados**. Permanecem `big-lama.pt`,
  `MAT_Places512_G_fp16.safetensors`, `comfyui-inpaint-nodes` e
  `comfyui-inpaint-cropandstitch`.
- Conclusão: **Crop+Stitch + LaMa** reconstrói melhor (contexto ampliado e emenda
  só na área mascarada); MAT puro é o mais rápido e serve de fallback. Denoise
  0,45–0,65 **não** salva o Fooocus. LaMa+Refiner é inócuo nesta escala.
- `comfyui_lama_with_refiner` precisou de 2 patches locais para rodar em GPU
  (`np.pad` em tensor CUDA em `nodes.py`; `numpy()` no retorno em `util.py`).
  Ambos marcados com `# PATCH LOCAL`.
- `ComfyUI-Inpaint-CropAndStitch` instalado; parâmetro que importa neste caso é
  `mask_blend_pixels` (32 gera franja; 4 fica limpo).
- Licença MAT: `cc-by-nc-4.0` (não comercial).
- Causa do mau resultado anterior: a máscara era a **bbox inteira** (57,9%); com
  máscara nos traços das letras (32,5%) os três limpam sem fantasma.
- Evidência: `temp/compare/comparativo-final-2x.png` + PNGs por configuração em
  `temp/compare/` e métricas em `temp/compare/results.json`.

### 6.1 Configuração adotada no pipeline (v0.11.0)

- `comfy_inpaint_workflow.json` agora é `InpaintCropImproved` → `LaMaInpainting`
  → `InpaintStitchImproved` (`mask_blend_pixels: 4`, `mask_expand_pixels: 2`,
  saída 512). Fallback sem o pacote: `TEXTURE_DISABLE_CROP_STITCH=1` usa
  `comfy_inpaint_workflow_direct.json` (LaMa puro).
- `build_text_mask()`: máscara dos traços (mediana da borda do polígono + limiar
  de distância de cor + dilatação), com fallback para a bbox se cobrir >75%.
- RGBA: composição sobre **branco** para o inpaint e **descomposição** por pixel
  (`RGB = (C − (1−α)·branco)/α`, α ≥ 0,35) antes do render; antes a “placa” era a
  cor mediana opaca, o que tingia o pincel e escondia o texto do OCR.
- Verificado no caso que antes falhava: `en_NewGame.png` → gate `paddleocr-recheck`
  `clean: true`, OCR da limpa `[]`, “Novo Jogo” renderizado, pincel intacto, 56 s.
  Regressão do botão verde: “Confirmar”, `clean: true`, 55 s.
- `npm test` **37/37**. Não revalidado: texturas grandes, outras artes do jogo.

### 6.2 Lote real 1 na Bellatia (v0.11.1, 10 texturas)

Manifesto `temp/workspace/manifest-bellatia-1.json` (10 artes variadas de 612 PNGs).
Resultado: **5 passaram no gate e 5 foram para `05_review/`**.

| Textura (tipo) | Gate | Observação |
| --- | --- | --- |
| `Dialog__T_Button_Ok` (botão chapado) | passou | “Confirmar” |
| `en_NewGame` (pincel P&B) | passou | “Novo Jogo” |
| `T_Tap_Active_Step1` (aba) | passou | “Etapa 1” |
| `T_Button_Refresh` (botão + ícone) | passou | “Renovar”, ícone “G” preservado |
| `T_Mark_QuestComplete` (stamp 2 linhas) | passou | “Ver Resultado” |
| `T_TextEffect_Failed` (texto + espada, fundo preto) | passou | “Desafio Falhou” |
| `T_Title_AutoDungeon` (logo ornamentado) | passou | letras douradas decorativas ficam parcialmente atrás do ornamento |
| `T_Button_Start_269x73` (botão + ícone roxo) | **falso positivo** | clean correto; OCR leu “ERS” no ícone (conf 0,61) |
| `T_Text_RequestStart` (texto-chama em fundo preto) | falhou | texto É a arte → clean preto, gate `degenerate-clean` |
| `T_Text_No1BattleStart` (idem) | falhou | idem |
| `T_Effect_MissionBigSuccess` (efeito luminoso com tipografia) | falhou | OCR leu “sans” e não viu “Success” → residual |
| `T_Bg_WorldMap` (mapa 4K, 9 nomes) | falhou | nomes ainda legíveis após inpaint |

- **Bugs corrigidos nesta rodada:** (1) o pipeline lia só `texture_glossary.json`
  e ignorava o glossário curado do projeto → agora
  `load_glossary_doc(texture_glossary, glossary.json)` mescla os dois;
  (2) OCR devolve “See”/“Result” como blocos separados → glossário ganhou
  entradas por palavra.
- Tempo: ~10 s por textura pequena; o mapa 4K sozinho levou ~6 min (OCR da
  imagem inteira + inpaint). Lote completo ≈ 11 min com 1 subida de ComfyUI.
- **Tipos de arte que ainda exigem máscara/render manual:** texto que É a arte
  (glow/chama sobre preto, aditivo), efeito luminoso com tipografia fundida,
  texto repetido em arte pintada grande (mapa) e logo ornamentado com letras
  fundidas ao ornamento.

### 6.3 Gate v2 (v0.11.2): ícone ignorado, comparação com o original, sombra 3D

Problemas: `T_Button_Start` era **falso positivo** (OCR leu “ERS” no emblema,
conf 0,61) e o logo era **falso negativo** (letras douradas + sombra ficavam).

- **Gate em 3 camadas** (`validate_clean`): (1) deteccao fora dos poligonos
  originais = icone/emblema → ignorada; (2) dentro da area, so rejeita se o texto
  for relacionado ao original (substring ou similaridade ≥0,7) ou conf ≥0,85 —
  ruido sem relacao e registrado em `ignored`; (3) **estrutura na mascara salva**
  (`*_clean.png.mask.png`): se ≥35% das bordas nitidas do original continuam
  nitidas na limpa, reprova (`pixels-preservados`). O criterio por igualdade de
  pixel foi descartado (fundo liso dava falso positivo).
- **Máscara com margem de sombra** (`build_text_mask`): bbox cresce 6% nas
  laterais, 5% acima e **22% abaixo** antes da deteccao de tracos — a sombra/
  extrusao 3D das letras ficava fora do recorte do OCR e sobrevivia ao inpaint.
- **Auto-fit por largura** no render: palavra unica longa (“Treinamento”) era
  cortada na borda porque o loop so reduzia pela altura.
- Revalidado nos 10 PNGs: **8 passam** (Ok, NewGame, Start, Title, Tap, Refresh,
  Mark, TextEffect) e **2 continuam reprovando** (MissionBigSuccess por OCR
  “Success”; WorldMap com ratio 0,47). Sintetico: texto intacto reprova por OCR e
  por pixels (ratio 1,0); fundo limpo em gradiente passa (ratio 0,0).

### 6.4 FLUX.1 Kontext dev (GGUF Q4_K_S + T5 FP8) para texto-arte — testado

Caso onde o texto É a arte (glow/chama sobre preto), que o inpaint não resolve.
Modelo de edição por referência (`ReferenceLatent`), 20 passos, guidance 2,5.

- Baixado em `C:\ComfyUI\models\`: `diffusion_models/flux1-kontext-dev-Q4_K_S.gguf`
  (6,4 GB), `text_encoders/t5xxl_fp8_e4m3fn.safetensors` (4,6 GB) e
  `clip_l.safetensors` (235 MB); VAE `ae.safetensors` já existia (320 MB).
  Total novo: **~11,2 GB**.
- `T_Text_RequestStart` (900×128) → “Iniciar Coleta” em letras laranja 3D no
  mesmo estilo → **funcionou** (OCR interno leu “Iniciar Colerd”, mas o visual
  está correto; 576 s).
- `T_Text_No1BattleStart` (1024×128) com “1ª Batalha” → **falhou no token**:
  saiu “The Bst Battle Start” (perdeu o “1” e o ordinal “ª”; 888 s).
- Custo real em 8 GB: **~10–15 min por textura** (6,5 GB de UNet + 4,7 GB de T5
  com offload; ~38 s/passo). Licença FLUX.1 dev/Kontext: **não comercial**.
- Veredito: **bom para palavras comuns** em português preservando o estilo;
  **não confiável para tokens curtos/ordinais/números** — nesses casos renderizar
  o número em separado ou repetir com outro seed e validar o OCR.
- Nada disso entrou no pipeline (é teste isolado em `temp/compare/run_kontext.py`,
  resultados em `temp/compare/kontext-results.json`).

### 6.5 Qwen-Image-Edit-2511 — descartado e removido (v0.11.5)

Testado em 3 texturas: preserva bem o estilo (letras laranja 3D, brilho, fundo) e
acerta o ordinal “1ª”, mas **erra vogais** em todas (“Inidar Coleta”, “Inanar
Coleta”, “Batalho”) e leva **245–552 s por textura** com `--lowvram` em 8 GB.
Pesado e lento demais para traduzir lote → **removido do projeto**:

- pesos `qwen-image-edit-2511-Q3_K_S.gguf` (8,7 GB),
  `qwen_2.5_vl_7b_fp8_scaled.safetensors` (8,8 GB) e LoRA Lightning 8 steps
  (0,8 GB) — 18,3 GB liberados;
- harness `temp/compare/run_qwen_edit.py`, `qwen-edit-results.json`, PNGs e logs.
- O VAE órfão `qwen_image_vae` (0,24 GB) também foi apagado: nenhum modelo
  Qwen ficou no ComfyUI (total liberado: **18,6 GB**).

### 6.6 Arquitetura de texturas incorporada ao pipeline oficial (v0.12.0)

O laboratório `scripts/textures/test_texture_lab.py` validou o fluxo
**Crop+Stitch + LaMa + tipografia estilizada** (OCR `similarity 1.0`, ~5,5 s de
inpaint, arte ao redor preservada) e o núcleo visual passou a viver no pipeline
oficial, sem cópias duplicadas:

- **`ocr_and_style.py`** — funções oficiais novas: `build_mask_refined()` (traços
  por limiar adaptativo + **AND** na máscara poligonal do OCR, margem 5% nas
  laterais/topo e 20% na base, dilatação ímpar `max(5, min(13, dilate))`),
  `select_blocks()` (manchete = blocos com altura ≥75% do maior),
  `background_metrics()`/`classify()` (`ui_clean`/`art_phrase`/`art_title` por
  luminância, desvio e contraste), `sample_art_style()` (preenchimento **interno**
  erodido, gradiente `fill_light→fill_dark` quando |Δ| ≥ 10, contorno quantizado
  saturado, sombra e grão) e `render_styled_text()` (supersampling 2×,
  `stroke = max(2, int(font.size*0.042))`, anel `stroke*2`, halo
  `GaussianBlur(0.035·size)` com alpha 85, word-wrap).
- **`texture_pipeline.py`** — `--style-mode auto|ui_clean|art_phrase|art_title`
  (padrão `auto`); `dilate` 13 em arte e 6 em UI; `render_translation()` continua
  bloqueando sem `clean_validated=True` e despacha para `render_styled_text()`
  (arte: blocos unidos numa manchete, na bbox do OCR) ou `render_ui()` (UI);
  `accept_gate()` aceita `degenerate-clean` **só** em arte com fundo escuro/plano;
  o JSON de retorno traz `style_mode`, `style_mode_requested`, `classification`,
  `source_match`, `render` e `degenerate_accepted`.
- **`batch_processor.py`** — `--style-mode` repassado a cada textura; `.done`
  grava `source<TAB>style_mode` (o resume continua comparando só o caminho) e
  `summary.json` guarda o retorno completo (perfil + estilo amostrado).
- **`src/textures.js` / `src/index.js`** — `styleMode` opcional em
  `translate_texture` e `translate_textures_batch` (validado contra os 4 valores e
  repassado como `--style-mode`); retorno inclui `style_mode`.
- **`test_texture_lab.py`** — sem cópias: importa `build_mask_refined`,
  `select_blocks`, `classify`, `sample_art_style`, `render_styled_text`,
  `fit_text`/`line_px`/`load_font`/`union_box` de `ocr_and_style.py` e `render_ui`
  de `texture_pipeline.py`.
- **Bug corrigido no caminho**: quando os glifos ocupam a maior parte do recorte,
  o percentil 72 do limiar adaptativo empata com o pico e a máscara saía vazia;
  agora o limiar cai para metade do pico nesse caso.

**Verificado:** `npm test` **41/41** (37 existentes + 4 novos, sem GPU: máscara sem
vazamento para arte fora do OCR, seleção de manchete, `classify` +
`render_styled_text` renderizando PT-BR, `accept_gate` e render bloqueado nos 3
perfis); `py_compile` nos 4 scripts e `node --check` em `textures.js`/`index.js`.
**Não verificado nesta rodada:** execução com GPU/ComfyUI sobre texturas reais — a
validação visual (`T_Text_MissionBigSuccess`, OCR 1.0) é do laboratório, antes da
consolidação.

## 7. Limitações / pendências conhecidas

- **Só uma textura pequena foi testada** (168×61, fundo em gradiente). Texturas
  grandes/fotorrealistas ainda não foram avaliadas; LaMa é estrutural e não
  inventa arte.
- **Perfis de arte após a consolidação (v0.12.0)**: a validação visual
  (`AutoQuest__Result__T_Text_MissionBigSuccess`, OCR `similarity 1.0`) foi feita
  no laboratório; a mesma arquitetura agora roda no pipeline, mas ainda não foi
  reexecutada com GPU/ComfyUI depois da mudança.
- **Placa fixa em branco**: a descomposição usa branco como referência; texturas
  cujo fundo real não seja claro perdem um pouco de fidelidade de cor no pincel.
- **Máscara de traços é heurística**: usa a mediana da borda do polígono; se o
  OCR cortar o texto, sobra pedaço de glifo (o OCR do PT chegou a ler “NeNovo
  Jogome” nas bordas do pincel — falso positivo, 0 pixel de glifo no clean).
  Texturas com texto em degradê/baixo contraste podem exigir máscara manual.
- **`en_NewGame.png` (Bellatia)**: resolvido com máscara de traços + Crop/Stitch
  (v0.11.0); antes falhava com fantasma de baixo contraste que o OCR não via.
- **Compressão DDS de volta** depende de `texconv` no PATH; sem ele a saída fica
  PNG/TGA em `04_textures/pt/`.
- **Fontes**: Arial/DejaVu do sistema; sem cobertura `ç/ã/õ` cai para a fonte
  bitmap do PIL.
- **`detect_engine` sem `projectSlug`** só registra quando já existe projeto para
  o `gameDir` (ou pasta com o mesmo nome) e o jogo está fora do repositório —
  evita criar `projects/<pasta-de-teste>` ao escanear `temp/`.
- **Glossário aprovado nasce vazio** (semente fica no rascunho), então traduzir
  sem revisar `02_glossaries/glossary.json` perde consistência de termos.
- Projetos ficam fora do git por escolha (dados de jogo): o `.gitignore` versiona
  código/docs e exclui `projects/`, `temp/`, `node_modules/`, `tools/env/` e os
  binários de `tools/` (só `tools/README.md` entra).

## 8. Convenção de manutenção (permanente)

**Todo passo deste projeto atualiza, no mesmo passo:** `README.md` (como usar),
`STATUS.md` (o que está feito/validado/limitado) e `ROADMAP.md` (o que avançou).
Sem isso, a próxima sessão perde o contexto. Cada atualização registra:

1. o que mudou (arquivos/tools/comportamento);
2. o que foi verificado (comando + resultado) e o que **não** foi;
3. limitações/pendências novas e o próximo passo concreto.

Versões e contagens (tools/testes) devem bater nos três arquivos + `package.json`.

## 9. Próximos passos sugeridos

1. Adicionar MAT como opção de modelo (`--inpaint-model`) com fallback LaMa e
   registrar licença (`cc-by-nc-4.0`).
2. Permitir `--ignore-region`/whitelist de ícones para o gate não rejeitar
   botões com emblema (ex.: “ERS” no `T_Button_Start`).
3. Lote real na Bellatia (`translate_textures_batch --limit 10`) conferindo
   `checkpoints/summary.json`, `04_textures/pt/` e `05_review/`.
