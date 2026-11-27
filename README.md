# AutoLocalize-MCP

Servidor MCP local que dá ferramentas para a IA traduzir um jogo sozinha:
extrai textos, traduz para PT-BR (com glossário), valida o patch, reempacota o
mod **e traduz as texturas** — tudo dentro deste repositório, sem pasta externa.

- **21 tools MCP** (stdio) e **41 testes** locais que rodam **sem GPU**.
- **Multi-projeto**: cada jogo fica isolado em `projects/<slug>/`; glossários,
  traduções, texturas e checkpoints de jogos diferentes nunca se misturam.
- Texturas: `scripts/textures/` + ComfyUI local (`C:\ComfyUI`), LaMa para
  inpainting, otimizado para 8 GB de VRAM (RTX 2060 Super).
- Tradução de texto: Ollama `qwen3.5:9b`. Visão (`qwen3-vl:8b`) só como leitura
  de fallback quando o OCR falha.

## Projetos isolados

```text
projects/
├── _active.json                 # slug do projeto ativo por padrão
├── _shared/
│   └── shared_glossary.json     # termos universais (Save, Settings, HP, MP, ...)
└── <project_slug>/              # ex.: gujian-1, gujian-3, crystar
    ├── project.json             # name, slug, gameDir, exePath, engine, sourceLang, tone,
    │                            # createdAt, updatedAt
    ├── STATUS.md                # resumo automático (init/select + etapas principais)
    ├── 01_extracted/            # JSONLs brutos + coverage.json
    ├── 02_glossaries/           # glossary-draft.json (semente), glossary.json (aprovado),
    │                            # texture_glossary.json
    ├── 03_translated/           # translations.jsonl + qa_report.json + translation_memory.json
    ├── 04_textures/
    │   ├── original/            # textura de entrada preservada
    │   ├── clean/               # *_clean.png (inpaint validado)
    │   ├── pt/                  # *_pt.png (render final)
    │   └── checkpoints/         # .done + summary.json do lote
    ├── 05_review/
    │   └── needs_review.json    # fila unificada: strings reprovadas no QA + texturas barradas no gate
    └── 06_build/                # patch empacotado (mod_pt.zip/.pak) + logs do smoke test
```

**Resolução do diretório de trabalho** (todas as tools aceitam `projectSlug?`):
1. `projectSlug` passado na chamada → `projects/<projectSlug>/`.
2. senão `AUTOLOCALIZE_PROJECT` → `projects/_active.json`.
3. senão **modo legado** `temp/workspace` (`AUTOLOCALIZE_WORKSPACE`).

O projeto novo nasce com `glossary-draft.json` contendo os 75 termos de
`_shared/shared_glossary.json`; `glossary.json` (aprovado) começa **vazio** e só
é preenchido depois da revisão humana. O espelho Python (`scripts/project_paths.py`)
lê a mesma semente do `_shared` e **nunca** escreve `STATUS.md` — quem escreve é
o JS (`project_status`/`init_project`/`select_project`).

`05_review/needs_review.json` é idempotente e unificado:
`{type: "text"|"texture", reason, path, original, current}` com
`id = type|path|original|reason`. `03_translated/translation_memory.json` guarda
**só pares aprovados no QA**, indexados por `sha1(string original)`; `translate_texts`
reaproveita essas traduções e só manda ao Ollama o que ainda não existe.

### Tools de projeto
- `init_project(gameDir, projectName?, sourceLang?, tone?, engine?, exePath?)` —
  slug limpo a partir do nome (`"GuJian 3"` → `gujian-3`), cria `01_extracted` …
  `06_build`, `project.json`, `STATUS.md`, rascunho de glossário e define o ativo.
- `select_project(projectSlug)` — troca `_active.json` e devolve `project.json` +
  resumo e conteúdo do `STATUS.md`.
- `list_projects()` — ativo, engine, strings extraídas/traduzidas, texturas
  concluídas e itens pendentes em `05_review/`.

## Instalação rápida

```powershell
npm install
# dependências Python do pipeline (PIL, OCR, download de modelos)
tools\env\Scripts\python.exe -m pip install -r requirements.txt
npm test      # 41 testes, sem GPU e sem ComfyUI ativo
npm start     # sobe o servidor MCP (stdio: Claude Desktop / app MCP)
```

Pré-requisitos: Node ≥ 18, Ollama com `qwen3.5:9b` (e `qwen3-vl:8b` opcional
para o fallback de OCR) e ComfyUI em `C:\ComfyUI` com `main.py`.

## As 21 tools

### Texto e engine
- `detect_engine(gameDir, projectSlug?)` — Unreal / Unity / Godot / RPG Maker /
  Ren'Py / CryEngine / .pak. Com `projectSlug` (ou projeto já apontando para o
  `gameDir`), registra/atualiza `project.json` com a engine detectada.
- `extract_archive(archivePath, outputDir?, projectSlug?)` — extrai .pak/.zip
  (padrão: `01_extracted/`).
- `analyze_hardcoded_strings(exePath, minLen?, maxResults?)` — strings do .exe com offsets hex.
- `build_translation_patch(workDir?, outputPath?, format?, projectSlug?)` — reempacota
  (padrão: `03_translated/` → `06_build/mod_pt.zip`).
- `validate_patch(workDir?, strictAccents?, projectSlug?)` — tags quebradas, vazios,
  acentos, `glossary-divergence`, `calque`, `pt-pt`; os problemas entram na fila
  `05_review/needs_review.json`.
- `apply_glossary(text)` / `clean_map(map)`.
- `smoke_test_game(exePath, ..., projectSlug?)` — sobe o jogo, lê o `Player.log` e
  salva log + `smoke_result.json` em `06_build/`.
- `analyze_unknown_format(filePath)` — evidências locais + receita (REA se `REA_MCP_URL`).

### Glossário e tradução (ordem obrigatória)
1. `build_glossary(texts, sourceLang?, projectSlug?)` — propõe o glossário em
   `02_glossaries/glossary-draft.json` para revisão humana.
2. Revisão: aprove termos em `glossary.json` (nomes próprios com `translate:false`).
3. `translate_texts(texts, sourceLang?, tone?, model?, projectSlug?)` — traduz só o
   que não está na memória, grava `03_translated/translations.jsonl`, atualiza
   `translation_memory.json` (aprovados, sha1) e manda o QA reprovado para `05_review/`.
4. `review_translation(pairs, sourceLang?, backTranslate?, projectSlug?)` — QA puro
   (calques, PT-PT, inglês residual, placeholder, glossário) + fila de revisão.

Sem glossário aprovado, nomes próprios e termos do jogo variam a cada lote.
As regras vivem em `src/translation-guide.js` (espelho Python em
`scripts/translation_prompt.py`).

### Extração sem perda
1. `plan_extraction(gameDir, projectSlug?)` — inventário por superfície + plano
   ordenado; com projeto, os comandos já apontam para `01_extracted/`.
2. `unity-extract-all.py` (MonoBehaviour+TextAsset, single-words de UI, UTF-16LE,
   langs en/ru/zh/ja/es) → `level*` com `--types ""` → tabelas.
3. `raw-strings-sweep.py` em tudo que o UnityPy não abriu (stdlib).
4. `extraction_coverage(gameDir, [...jsonl], projectSlug?)` — 100% ou órfãos;
   grava `01_extracted/coverage.json` e atualiza `STATUS.md`.
5. Só então: `clean_map` → `build_glossary` → revisar → `translate_texts`.

Os scripts acima aceitam `--project-slug` (e `unity-extract-all`/`raw-strings-sweep`
resolvem a saída em `01_extracted/`).

### Texturas (pipeline 100% interno)
- `translate_texture(source_image_path, target_language?, styleMode?, projectSlug?)` — 1 textura
  (.png/.tga/.dds, caminho absoluto) via `texture_pipeline.py`; copia a origem para
  `04_textures/original/`, grava limpo em `clean/` e render em `pt/`.
- `translate_textures_batch(manifestPath, outputDir?, ..., styleMode?, projectSlug?)` — lote via
  `batch_processor.py`, com `.done` + `summary.json` em `checkpoints/` e fila em
  `05_review/`.

`styleMode` (`auto | ui_clean | art_phrase | art_title`, padrão `auto`) escolhe o
render: `auto` detecta o perfil pela luminância/desvio/contraste do fundo ao redor
dos glifos; `art_phrase`/`art_title` usam máscara poligonal com `dilate 13` e
tipografia estilizada (gradiente, contorno, halo, sombra, grão); `ui_clean` usa
`dilate 6` e fonte única. O perfil aplicado volta no JSON (`style_mode`) e em
`checkpoints/summary.json`.
- `texture_glossary_build(manifestPath, limit?, apply?, projectSlug?)` — OCR interno +
  candidatos + rascunho via `qwen3.5:9b`; funde no glossário só com `apply:true`.
- `import_canva_texture(exportPath, originalTexturePath, fit?, projectSlug?)` — converte
  export do Canva (PIL interno; `liquid`/`stretch`); com projeto grava em `04_textures/pt/`.

Os scripts de textura aceitam `--project-slug`/`--project-dir` e resolvem
`04_textures/{pt,clean,checkpoints}` e `05_review/needs_review.json` sozinhos.

## Pipeline de textura (6 passos, fases isoladas)

1. **Extração e metadados** — `.dds`/`.tga`: compressão (BC1/BC3/BC7), mipmaps e
   canal Alpha separado (`*_rgb.png` + alpha preservado).
2. **OCR + estilo + perfil** — PaddleOCR com polígonos (`use_gpu` quando há CUDA);
   `select_blocks()` escolhe a **manchete** (blocos com altura ≥75% do maior), então
   rótulos menores de selo/emblema não são mascarados; `sample_art_style()` mede o
   preenchimento **interno** dos glifos (erosão), o gradiente `fill_light→fill_dark`,
   o contorno quantizado saturado, a sombra e o grão; `classify()` define
   `ui_clean` × `art_phrase` × `art_title` por luminância/desvio/contraste do fundo;
   fallback `qwen3-vl:8b` na região recortada.
3. **Máscara + inpainting** — máscara dos **traços** com AND na máscara poligonal
   exata do OCR (margem 5% nas laterais/topo e 20% na base, para sombra/extrusão
   3D) e dilatação (`13` em arte, `6` em UI), no ComfyUI
   (`comfy_inpaint_workflow.json`: `InpaintCropImproved` → `LaMaInpainting` →
   `InpaintStitchImproved`) → `*_clean.png` em `04_textures/clean/`.
4. **Gate anti-sobreposição** — `validate_clean()` recheca a área mascarada em 3
   camadas: ignora OCR fora dos polígonos originais (ícone/emblema) e ruído sem
   relação com o texto original; reprova texto relacionado (substring ou
   similaridade ≥0,7) ou conf ≥0,85; e reprova se as bordas nítidas do original
   sobreviverem na máscara salva (`*_clean.png.mask.png`). Residual → dilata e
   repete (até 2×) ou aborta com `needs_review`, entrando em `05_review/`.
5. **Alpha + tipografia** — reaplica o Alpha e renderiza o PT-BR na bbox original com
   word-wrap e `ç/ã/õ` inteiros: `ui_clean` usa fonte única (`render_ui`);
   `art_phrase`/`art_title` usam `render_styled_text()` — supersampling 2×,
   gradiente vertical, `stroke = max(2, int(font.size · 0,042))`, anel externo
   `stroke · 2`, halo suave, sombra e grão amostrados.
6. **Reempacotamento** — volta ao formato de origem (`.dds` com a mesma compressão
   quando `texconv` existe; senão PNG/TGA) em `04_textures/pt/`.

**Regra crítica:** o código nunca desenha sobre a imagem original nem usa tarja
sólida. Sem `*_clean.png` aprovado pelo gate, não há render.

**RGBA:** o RGB é composto sobre **branco** antes do inpaint (no RGB cru a área
transparente é preta e o LaMa preencheria tudo de preto). Depois do gate o branco
é desfeito por pixel — `RGB = (C − (1−α)·branco) / α` onde `α ≥ 0,35` — e só então
o texto é desenhado; o Alpha original volta no render, sem dupla transparência no
pincel. O gate também rejeita `*_clean.png` uniforme (std < 1): inpaint que devolve
preto “some” com o texto mas destrói a textura, então não passa.

**Glossário das texturas:** `load_glossary_doc()` mescla `02_glossaries/texture_glossary.json`
com o glossário curado do projeto (`02_glossaries/glossary.json`, este vence).
O OCR costuma quebrar UI em vários blocos (“See”, “Result”), então mantenha
também entradas por palavra no glossário.

**Sombra 3D:** a bbox do texto cresce 6% nas laterais, 5% acima e 22% abaixo
antes de detectar os traços — letras com extrusão deixam sombra fora do recorte
do OCR, e sem essa margem ela sobrevive ao inpaint (ex.: logo “Bella Training”).

**Máscara de traços (`build_text_mask` → `ocr_and_style.build_mask_refined`):** para
cada polígono do OCR, mede a cor mediana da borda do recorte e marca os pixels
distantes dela (os glifos) com limiar adaptativo, **AND** com a máscara poligonal
exata e só então dilata. Arte clara vizinha (pena, pergaminho, louros) nunca entra
na máscara e o LaMa não a apaga. Se os glifos ocupam a maior parte do recorte, o
limiar cai para metade do pico (senão o percentil empata com o pico e a máscara
sai vazia).

**Texto luminoso sobre preto (`degenerate-clean`):** quando o inpaint devolve
textura uniforme (std < 1) o gate reprova — mas em perfil de arte com fundo
original escuro e plano (`bg_lum < 45` e `bg_std < 40`) essa base é aceita como
fundo limpo do render (`degenerate_accepted: true`). Em qualquer outro caso
(fundo claro/colorido, `ui_clean` ou texto residual de verdade) o bloqueio
continua e a textura vai para `05_review/`.

### Comparativo de inpaint — decisão: Crop+Stitch + LaMa

Mesma textura (`en_NewGame.png`, pincel preto com “New Game” clara), mesma placa
e máscara (32,5% da área), mesmo ComfyUI/GPU (RTX 2060 SUPER 8 GB):

| Configuração | Tempo | Texto residual (OCR) | Veredito |
| --- | --- | --- | --- |
| **Crop+Stitch + LaMa** (`InpaintCropImproved`→`LaMaInpainting`→`InpaintStitchImproved`, blend 4) | 4,0 s | nenhum | **melhor resultado**: pincel íntegro de ponta a ponta, sem emenda |
| Crop+Stitch + MAT (blend 4) | 4,0 s | nenhum | muito bom, mas emenda retangular sutil |
| MAT (`MAT_Places512_G_fp16`) | 2,0 s | nenhum | bom; miolo mais liso |
| LaMa (`big-lama.pt`) | 4,5 s | nenhum | bom; miolo mais liso/“borrado” |
| LaMa + Refiner (`comfyui_lama_with_refiner`) | 4,0 s | nenhum | **sem efeito prático**: difere do LaMa em ≤4/255 (5 px) |
| SDXL + Fooocus, denoise 1,0 | 54–61 s | nenhum | alucina objetos coloridos |
| SDXL + Fooocus, denoise 0,45 / 0,55 / 0,65 | 36–51 s | 0,45 ainda lê “clow Cama” | manchas coloridas nas três; não serve para UI plana |

Crop+Stitch com `mask_blend_pixels: 32` deixa franja colorida nas letras (OCR
voltou a ler “rea”, “em:te”); com **4** fica limpo. O Fooocus devolve 376 px de
largura (grade de 8 px) e exige resize. MAT é `cc-by-nc-4.0`.
Evidência: `temp/compare/comparativo-final-2x.png`.

**Adotado (v0.11.0):** Crop+Stitch + LaMa é o workflow padrão do pipeline
(`comfy_inpaint_workflow.json`), com máscara de traços. Fooocus/SDXL e
LaMa+Refiner foram **removidos** (7,8 GB de modelos + o custom node do refiner):
nenhum dos dois ganha do LaMa neste tipo de textura. Restam como modelos
instalados `big-lama.pt` e `MAT_Places512_G_fp16.safetensors`.
Sem o pacote `ComfyUI-Inpaint-CropAndStitch`, use
`TEXTURE_DISABLE_CROP_STITCH=1` para cair no LaMa puro
(`comfy_inpaint_workflow_direct.json`).

### Texto que é a própria arte (glow/chama)

Quando as letras são a arte (fundo preto aditivo), inpaint não resolve: não há
fundo a reconstruir. Teste isolado com **FLUX.1 Kontext dev** (GGUF Q4_K_S +
T5 FP8, `temp/compare/run_kontext.py`): reescreveu “Iniciar Coleta” no mesmo
estilo de letras laranja 3D, mas **falhou em “1ª Batalha”** (perdeu o ordinal).
Custa ~10–15 min por textura em 8 GB e a licença é não comercial — use como
ferramenta pontual, com retry/seed e conferência de OCR, não em lote.

**Qwen-Image-Edit-2511** também foi testado e **descartado** (v0.11.5): bom estilo
e ordinal correto, mas erra vogais e leva 245–552 s por textura em 8 GB. Pesos,
harness e resultados foram apagados (18,3 GB liberados); ver `STATUS.md` §6.5.

### Teste real de ponta a ponta (Bellatia)

Botão real do projeto de tradução da Bellatia
(`bellatia-ptbr/build/l10n/ocr_png/Dialog__T_Button_Ok_168x61_.png`, “Confirm”):
OCR 0.9999 → máscara → LaMa no ComfyUI (GPU) → gate `paddleocr-recheck`
aprovado (`clean: true`, OCR da limpa = `[]`) → render “Confirmar” (OCR 0.9999)
em `projects/bellatia/04_textures/pt/`. **54 s** por textura (inclui subir e
derrubar o ComfyUI).

## ComfyUI por chamada (GPU-first)

`scripts/textures/comfy_server.py` cuida do ciclo de vida:

- **`translate_texture`**: se a API não responde, sobe o ComfyUI com
  `--gpu-only --preview-method none`, espera `/system_stats` e, **no fim da
  chamada**, libera VRAM (`POST /free`) e encerra a árvore (`taskkill /T`).
- **`translate_textures_batch`**: lote é uma chamada — sobe 1× e desce no fim.
- ComfyUI já aberto por você é reusado e **não** derrubado
  (`COMFYUI_SHUTDOWN=auto`; `force` encerra, `keep` mantém).
- OCR usa CUDA quando disponível; fallback de visão usa `keep_alive` curto.
- Diagnóstico: `python scripts/textures/comfy_server.py --status`.
  Log: `temp/workspace/comfyui-server.log`.

## Modelos do ComfyUI

`python scripts/textures/setup_comfy_models.py` verifica (e baixa da release oficial
do IOPaint/lama-cleaner no GitHub) `C:\ComfyUI\models\inpaint\big-lama.pt`
(196 MB, TorchScript), confere a API e reporta a GPU.
`--check-only` só verifica; `--start` sobe com GPU e devolve o `pid`;
`--stop --pid N` encerra. Workflow dimensionado para 8 GB.
O nó de inpaint é `LaMaInpainting` (registrado por `ComfyUI-LamaInpaint`/mixlab),
com `image`/`mask` e `dilate: 0` — a máscara já chega dilatada do pipeline. O
workflow padrão usa também `InpaintCropImproved`/`InpaintStitchImproved` do
pacote `ComfyUI-Inpaint-CropAndStitch` (recorta a área com contexto e devolve só
a região mascarada, com `mask_blend_pixels: 4`).

**PaddleOCR 3.x**: no Windows/CPU o oneDNN do PaddlePaddle quebra
(`ConvertPirAttribute2RuntimeAttribute`); o pipeline instancia com
`enable_mkldnn=False` e normaliza a saída (`rec_texts/rec_polys`) do 3.x.

## Config (variáveis de ambiente)

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `AUTOLOCALIZE_PROJECT` | vazio | força o projeto ativo (ignora `_active.json`) |
| `AUTOLOCALIZE_PROJECTS` | `projects` | raiz dos projetos |
| `AUTOLOCALIZE_WORKSPACE` | `temp/workspace` | fallback legado (sem projeto) |
| `AUTOLOCALIZE_TRANSLATED` | `temp/translated` | fallback legado (traduções) |
| `TRANSLATE_MODEL` | `qwen3.5:9b` | modelo de tradução de texto (Ollama) |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | servidor Ollama |
| `COMFYUI_DIR` | `C:\ComfyUI` | instalação do ComfyUI (`main.py`) |
| `COMFYUI_URL` | `http://127.0.0.1:8188` | API do ComfyUI |
| `COMFYUI_GPU` | `1` | `0` desliga GPU (ComfyUI e PaddleOCR) |
| `COMFYUI_PYTHON` | vazio | python do ComfyUI (se fora do venv/padrão) |
| `COMFYUI_ARGS` | vazio | flags extra (`--cuda-malloc --highvram`) |
| `COMFYUI_TIMEOUT_SEC` | `300` | tempo máximo para o servidor ficar pronto |
| `COMFYUI_MANAGE_SERVER` | `1` | `0` = não sobe/derruba |
| `COMFYUI_SHUTDOWN` | `auto` | `auto` \| `force` \| `keep` |
| `TEXTURE_DEFAULT_LANGUAGE` | `Portuguese (Brazil)` | idioma alvo |
| `UNREAL_PAK_TOOL`, `GHIDRA_PATH`, `REA_MCP_URL` | — | ferramentas opcionais |

## Testes

`npm test` roda 41 testes sem GPU, sem ComfyUI ativo e sem rede. Cobrem:
estrutura/metadados de projeto, `init_project`/`select_project`/`list_projects`,
isolamento total entre dois projetos (glossários, texturas, fila e traduções),
`detect_engine` registrando `project.json`, `validate_patch` alimentando
`05_review/`, memória de tradução por `sha1` (só aprovado, sem duplicar),
`--project-slug` nos scripts Python, `STATUS.md` escrito só pelo JS (com paridade
de conteúdo), workflow LaMa, extração sem perda, e (v0.12.0) máscara poligonal sem
vazamento para a arte fora do OCR, seleção de manchete, `classify` +
`render_styled_text` em `ui_clean`/`art_title`, gate bloqueando os 3 perfis sem
`clean_validated` e `degenerate-clean` aceito só em arte com fundo escuro.

## Manutenção da documentação

Regra permanente do projeto: **todo passo atualiza os três arquivos juntos** —
`README.md` (uso), `STATUS.md` (feito/validado/limitado) e `ROADMAP.md` (avanço).
Cada rodada registra o que mudou, o que foi verificado (comando/resultado), o que
não foi e o próximo passo. Versão, número de tools e de testes devem bater nos
três arquivos e no `package.json`.

## Estrutura

```
src/                 tools MCP (index.js) + lógica (project-manager.js, textures.js, ...)
scripts/             extratores/patchers Unity (Python) + project_paths.py
scripts/textures/    pipeline interno de texturas (ComfyUI, OCR, lote)
projects/            um diretório por jogo (_active.json + _shared + <slug>/)
tests/run-all.js     suíte local (npm test)
temp/workspace/      modo legado (só quando não há projeto ativo) + logs
requirements.txt     deps Python unificadas (PIL, PaddleOCR, huggingface_hub)
```
