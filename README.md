# AutoLocalize-MCP

Servidor MCP local que dá ferramentas para a IA traduzir um jogo sozinha:
extrai textos, traduz para PT-BR (com glossário), valida o patch, reempacota o
mod **e traduz as texturas** — tudo dentro deste repositório, sem pasta externa.

**Versão:** v0.40.0 · **31 tools MCP** · **136 testes** — os mesmos valores de
`package.json` e `STATUS.md`.

- **Roteamento por playbooks (v0.40.0+):** `AGENTS.md` virou manual de
  roteamento (≤ 250 linhas) com **Tabela de Gatilhos** e **PRÉ-VOO** de 4 linhas;
  os 7 roteiros de 1 página ficam em `playbooks/` (`traducao_lote`,
  `traducao_texturas`, `traducao_videos`, `qa_visual_jogo`, `build_e_release`,
  `novo_jogo_e_extracao`, `correcao_bug`). Antes do primeiro comando, leia o
  playbook aplicável por inteiro.
- **Raiz única `PROJECTS_ROOT` (v0.40.0+):** todos os projetos vivem em
  `F:\AutoLocalize-MCP\projects\<slug>` (default `<repo>/projects`;
  `AUTOLOCALIZE_PROJECTS` só em caso explícito), lida pelo JS e pelos scripts
  Python (`project_paths.py`, `progress_tracker.py`, `continue_batch.py`,
  `visual_qa_capture.py`). `init_project` aceita `slug` opcional e recusa
  separador, drive ou `..`; não há tool separada de importação — projeto externo
  é copiado para a mesma raiz e normalizado por `init_project`.
- **Travas e lembretes (v0.40.0+):** `visual_qa_capture` recusa
  `mode:"background"` + `launchGame` no Windows 11 sem `forceBackground:true`
  (use `mode:"rdp"` + `setup_qa_session.py up/down`; resposta traz
  `cleanupReminder`); toda tool registrada tem descrição com quando usar e
  armadilha em `src/tool-catalog.js`; respostas críticas trazem `nextReminder`;
  `translate_video` devolve `vramNotes` para os 8 GB da RTX 2060 Super;
  `continue_batch.py --register` cria `continue.json`.

- **31 tools MCP** (stdio) e **136 testes** locais que rodam **sem GPU**.
- **Pré-voo/dryRun e servidor não bloqueante (teste 135):** `promote_fix`,
  `resolve_review`, `build_translation_patch`, `build_offset_patch`,
  `build_nsis_installer` e `import_canva_texture` aceitam `dryRun: true` e
  devolvem `preflight` (checks padronizados) + `planned` sem gravar arquivos nem
  registrar ferramentas/logs. No servidor MCP as tools longas rodam em
  `worker_threads` (`src/worker-run.js` + `src/worker-entry.js`): o `spawnSync`
  não bloqueia o stdio; as funções síncronas exportadas continuam iguais.
- **Slot medido por chave na tabela de UI** (v0.31.4): `05_review/ui_width_allow.json`
  dá o `columns` medido na tela para o rótulo cujo original en é mais curto que a
  caixa real (`Hard` → `Difícil` no menu de dificuldade); o scanner
  (`--allow`) só estoura acima desse slot e as demais chaves seguem contra o
  original.
- **Contagem de regras com fonte única** (v0.31.3): `apply_patches` devolve
  `rules` como a soma das camadas e `rulesByLayer` com a quebra exata
  (global / engine / projeto); `stale` é decidido depois das tabelas XML, então
  regra cujo texto novo já está em `03_translated/tables/*.xml` não vira
  `W_STALE_PATCH`, e `translations.jsonl` (histórico) sai da cascata.
- **Nome de enum do metadado** (v0.31.2): `LeftButton`/`RightButton` das dicas
  saem de `InputControlType.ToString()` (heap `#Strings`, não `#US`);
  `project.json -> dllMetadata` + `05_review/dll_metadata_pt.json` passam pelo
  `unity-dll-metadata.py` dentro do build, no mesmo tamanho em bytes.
- **Acento de cabeça para baixo corrigido** (v0.31.5): a célula do acentuado era
  gravada girada no sentido anti-horário, 180° fora das letras originais do
  atlas; agora vai no sentido da letra base (`rotate(-90)` nas fontes com
  `flipped = True`), então "atrás"/"botões" saem em pé nas dicas do tutorial.
- **Acento deitado corrigido** (v0.31.1/v0.31.3): a orientação da célula segue
  o `flipped` da letra base de cada fonte — rotacionada 90° nas fontes com
  `flipped = True` e em pé nas que guardam o glifo em pé (`font_big`, `tck_small`,
  `LUBIANJIANTI`); o injetor alinha a base, então `ã ç õ á é` saem em pé em todas
  as superfícies (inclusive nas dicas do tutorial).
- **HUD não fica pendurado** (v0.31.0): a janela lê o `pid` de quem escreve o
  `progress.json` e o `updatedAt`; processo morto vira `error` no arquivo e
  progresso parado (`--stall-seconds`, default 300 s) fecha a janela. Erro
  depois do pipeline (QA, escrita das tabelas) também termina em `error`.
- **Diálogo de UMA linha com teto medido** (v0.30.0): `qa_limits` aceita
  `singleLine: true` + `severity: "error"`; a legenda do `Dialog` (102 colunas,
  contando `Falante: `) vai ao prompt como `[LIMITE] corpo da fala: no máximo N
  caracteres`, fala que estoura ganha **uma** condensação dirigida e o QA
  bloqueia gíria (`tá`/`pra`) e calque (`Não é má`).
- **HUD de progresso ao vivo** (v0.29.0): lote de texto ou textura abre uma
  janela nativa compacta (modelo ativo na GPU, barra, `atual/total`, `%`,
  itens/min, ETA e prévia da última fala ou da textura) alimentada por
  `projects/<slug>/logs/progress.json`, escrito atomicamente e **fora do canal
  stdio** do MCP. `AUTOLOCALIZE_NO_HUD=1` desliga só a janela.
- **Arquitetura híbrida de tradução** (v0.28.0): Fase 1 de rascunho fiel com
  `ali6parmak/hy-mt1.5:latest` (4,6 GB), descarga de VRAM (`keep_alive: 0`) e
  Fase 2 **roteada por tipo de texto** — `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M`
  para diálogo/lore/`en -> pt-BR` e o modelo único `qwen3-vl-8b-gpu` (perfil de
  `qwen3-vl:8b-instruct-q4_K_M`, texto + visão; cabe inteiro nos 8 GB; sem modo
  CPU) para UI curta, controles, `MsgTips`, `UITable`,
  `build_glossary` e fallback de leitura de imagem. Cabe nos 8 GB da RTX 2060
  Super porque nunca há dois modelos grandes residentes ao mesmo tempo.
- **Eco de prompt não vira tradução** (v0.28.1): saída do modelo que repete os
  rótulos `[ZH]`/`[PIVOT_EN]`/`[RASCUNHO_MT]` (ou traz CJK residual num projeto
  de origem ZH) é recusada por `usableTranslationBody`, cai para o rascunho da
  Fase 1 e, se ele também falhar, para o reparo — nunca para o XML nem para a
  memória. No mesmo passo, o nome do falante do pivô com mais de 24 caracteres
  (`Seriously injured disciple:`) deixou de ser descartado, então a fala não sai
  mais sem quem a diz. Fala que perdeu termo obrigatório ganha **um** reparo
  dirigido (lista `origem => alvo` + posição em relação à tag, aceito só se o QA
  concordar) e sobra de `__PH_n__` alucinada vira espaço em vez de ir ao XML.
- **Trava de glossário `E_GLOSSARY_MISS`** (v0.28.0): termo obrigatório
  (origem CJK curada ou `mandatory: true`) que aparece na origem ZH/pivô EN tem
  de reaparecer na tradução numa forma autorizada (alvo, alias ou palavra de
  conteúdo — `barreira mágica` aceita `barreira`, `barreiras`). Sinônimo não
  autorizado (`结界` virando `selo`) bloqueia o QA e vai para a fila de revisão,
  sem gastar chamada de modelo.
- **Memória x tabela, sem pacote pré-revisão** (v0.28.0): o build injeta
  `03_translated/tables/*.xml` inteiro, então toda tradução aprovada é gravada
  de volta no XML (`write-back`, por `id`/campo/ocorrência) e `review_translation`
  + `build_offset_patch` auditam memória x tabela (`W_TABLE_SYNC_DIVERGENCE`).
  `translate_texts` aceita `tableFilter`/`ids`/`forceRetranslate`/`pairTables`
  para retraduzir só um recorte (ex.: `Dialog`) pareando `Dialog.xml` (ZH) com
  `Dialog_en.xml` (EN).
- **Instalador por VPatch** (v0.25.0): o build gera um `.pat` por arquivo
  (`GenPat.exe` do NSIS) de `_backup_jogo_original` → `06_build/patch` e o
  `.nsi` aplica com `vpatch::vpatchfile`; o CRC do `.pat` recusa jogo de outra
  versão, restaura o backup e sai com código 2. Sem Python/PyInstaller no
  pacote e o `.exe` do Bloody Spell caiu de 433 MB para ~85 MB.
- **Ícone do jogo no instalador** (v0.23.4): o `.ico` é montado dos `RT_ICON`
  do executável (16→256 px, sem reencode), vira `Icon`/`UninstallIcon` e
  `MUI_ICON`/`MUI_UNICON` no `.nsi`. Sem `pefile`, cai no `.NET`
  (`ExtractAssociatedIcon`) via PowerShell.
- **Desinstalador restaura de verdade** (v0.23.3): o `IfFileExists ... +2 0`
  pulava o `CopyFiles` justamente quando o backup existia, então o
  `Desinstalar_Traducao.exe` apagava o `_Backup_Traducao` sem devolver os
  originais. Agora a restauração usa `${If} ${FileExists}` e, se alguma cópia
  falhar, aborta **antes** de remover o backup.
- **Créditos com fonte única** (v0.23.2): autor padrão, catálogo de ferramentas
  e ferramentas por etapa vivem em `core/credits.json`, lido pelo JS
  (`src/project-manager.js`), pelo espelho Python (`scripts/project_paths.py`)
  e pelo instalador; instalador, `LEIA-ME` e `STATUS` não podem divergir.
- **Erro de slot stale não bloqueia o release** (v0.23.1): build com
  `overflow == 0` (e `validate_patch` ao reabrir o `.assets` do pacote) emite
  `E_INJECT_SIZE_MISMATCH` como info com `auto_fixed: true`; o erro de um build
  antigo fecha sozinho e `build_nsis_installer` roda sem `force`.
- **Instalador NSIS + créditos** (v0.23.0): `build_nsis_installer` é o
  **gate final de release** — gera um `.exe` no padrão Tribo Gamer/GameVicio
  com os créditos (tradução, revisão e ferramentas de terceiro) na tela de
  boas-vindas, busca o jogo em todas as bibliotecas Steam (`libraryfolders.vdf`)
  ou aceita a pasta manual, faz `_Backup_Traducao` sem sobrescrever backup
  antigo e instala `Desinstalar_Traducao.exe`. Os créditos são registrados
  durante todo o pipeline (`project.json -> credits`) e só viram `.exe`
  quando você confirma que a tradução está consolidada.
- **Catálogos de capacidades** (v0.19.0): `core/CAPABILITIES.md` (etapa/problema →
  tool → regra) e `engines/<engine>/CAPABILITIES.md` (sintoma no jogo → script →
  restrição). É o que o agente lê ao abrir um projeto, junto do `AGENTS.md`
  enxuto e do `projects/<slug>/RESUMO.md` — histórico fica em `CHANGELOG.md`.
- **Tela que é imagem inteira fora do `resources.assets`** (v0.22.0): os créditos
  são a `Texture2D` `credits_en` em `sharedassets0.assets`, com os nomes assados.
  `project.json` → `textureExtraAssets` lista os `.assets` que o
  `unity-texture-override.py` varre **depois** do patch de fonte (a ordem
  importa: a fonte inline reescreve o arquivo), então um PNG do projeto troca a
  imagem inteira — inclusive para acrescentar créditos da tradução.
- **Literal do DLL maior que o original** (v0.21.0): nome de cena em chinês com
  4 caracteres (`'.试炼场'`) não cabia "Treino". O `unity-dll-strings.py apply`
  remonta o heap `#US` inteiro em ordem (entradas originais ou traduzidas) e
  reescreve todos os tokens `ldstr` `0x70xxxxxx`; o total só precisa caber no
  mesmo `size`. Traduções curtas financiam as maiores no mesmo heap
  (`relocated` no relatório; `noRoom`/`tooLong` se o heap não fechar). A
  reescrita só aceita operandos `ldstr` reais (opcode `0x72` antes do token), em
  seções de código e fora dos streams de metadados; o `apply` confere
  `#~/#Strings/#GUID/#Blob` idênticos ao pristino (pós-v0.40.0, 25/12/2026: a
  varredura ampla corrompeu `RemoveRange` do `#Strings` e travou o menu de
  configurações do Bloody Spell).
- **Glifo sem contorno** (v0.20.1): fonte CJK pode listar `ô/ã/â/ç/õ` no
  `cmap` com a célula em branco — a letra some e fica o espaço ("Dem nio"). O
  `patch_font` agora só aceita doador cujo glifo **desenha**, usa as outras fontes
  do próprio `.assets` (ARIAL) como reserva, refaz glifo vazio no alvo e devolve
  `glyphSources`/`emptyGlyphs`; `validate_patch` acusa `fontCoverage.blankGlyphs`.
- **Texto dentro de imagem** (v0.20.0): os prompts ao lado da tecla ("Hold down
  [E] to pick up", "Hold down [E] to end the enemy", "[Q] End") não estão em
  string nenhuma — são `Texture2D` (`jianqi*`, `qiehuan*`, `fuhuo*`, `jieshu*`,
  `zhongjieji*`) com
  o texto desenhado. `04_textures/ui/<NomeDaTexture2D>.png` (mesma resolução,
  ícone da tecla preservado) substitui a textura no `resources.assets` do build via
  `scripts/unity-texture-override.py`, já chamado pelo `build_offset_patch`
  (resultado em `uiTextures`), com o atlas inline.
- **Varredura de fontes** (v0.19.2): `patch_font --scan` percorre todos os
  `.assets` (resources, `sharedassets*`, `level*`) e lista, por fonte, glifo
  ausente, célula vazia e acento com avanço ≥1,5× a letra base. Fonte de menu fora
  do `resources.assets` entra por `fontExtraAssets`, e `fontDonors` escolhe um TTF
  do próprio jogo como doador — o glifo mesclado mantém o estilo, e a métrica do
  acento volta à da letra base **depois** do merge.
- **Memória por projeto** (v0.18.0, escopo v0.19.0): `project_journal` grava cada
  correção em `projects/<slug>/logs/fixes.jsonl` (append-only) e regenera
  `projects/<slug>/RESUMO.md` com o porquê das decisões, os mapas/listas do
  projeto e o build atual — o `STATUS.md` só tinha contagens. Cada entrada leva
  `scope`: `project` (padrão, só este jogo), `global` (vale para todo jogo) ou
  `engine:<nome>`; o resumo etiqueta cada correção e repete as descobertas
  reutilizáveis numa seção própria (mapas do jogo continuam isolados).
- **Literais do DLL + fontes no pacote** (v0.17.0): as dicas da tela de
  carregamento, o popup de sincronização e os atalhos do tutorial
  (`' Next`/`' End`) não estão em `TextAsset`/tabela: são literais C# em UTF-16
  no heap `#US` do `Assembly-CSharp.dll`. `scripts/unity-dll-strings.py` os
  remonta o heap `#US` e reescreve só operandos `ldstr` (`0x72`) em seção de código, fora dos streams de metadados (guarda pós-v0.40.0), e o `build_offset_patch` roda `patch_font` sobre o
  `.assets` do build (acentos `â ã ç ô õ` + métrica da letra base), entregando o
  arquivo inteiro em `files/` quando o growth não cabe num diff.
- **Fontes do jogo** (v0.14.1, métricas v0.14.2): `patch_font` injeta os acentos
  PT-BR nas fontes Unity (TTF embutida, `Font` bitmap legado e TMP) gravando só
  em `06_build/`, e alinha `advance`/`vert.x` de cada acento aos da letra base.
- **Telemetria + patches declarativos** (v0.14.0): `logs/events.jsonl` por
  projeto, cascata `core -> engines/<engine> -> projeto`, `promote_fix` para
  transformar cada correção em regra permanente e `STATUS.md` derivado do
  manifesto + eventos.
- **Pipeline estruturado `table/id/field`** (v0.13.0): descoberta de superfícies,
  extração de `TextAsset` + tabelas `MonoBehaviour`, glossário por domínio com
  aliases, tradução zh+pivô en, QA com severidade e reinjeção nativa com
  `build_manifest.json`.
- **Multi-projeto**: cada jogo fica isolado em `projects/<slug>/`; glossários,
  traduções, texturas e checkpoints de jogos diferentes nunca se misturam.
- Texturas: `scripts/textures/` + ComfyUI local (`C:\ComfyUI`), LaMa para
  inpainting, otimizado para 8 GB de VRAM (RTX 2060 Super).
- Tradução de texto e visão: Ollama `qwen3-vl-8b-gpu` (perfil único de
  `qwen3-vl:8b-instruct-q4_K_M`, GPU inteira, ~5,6 GB de VRAM; sem modo CPU). O
  mesmo modelo faz o fallback de leitura quando o OCR falha. Perfil em
  `config/ollama/Modelfile.gpu`, modelo em `config/llm.json`.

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
    ├── 06_build/                # patch empacotado (mod_pt.zip/.pak), árvore pronta para o jogo,
    │                            # backup, build_manifest.json + injection_report.json
    └── logs/                    # events.jsonl (telemetria) + errors.jsonl (só severity=error)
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
- `init_project(gameDir, projectName?, slug?, sourceLang?, tone?, engine?,
  exePath?)` — slug limpo a partir do nome (`"GuJian 3"` → `gujian-3`), cria
  `01_extracted` … `06_build`, `logs/`, `05_review/`, `project.json`,
  `STATUS.md`, `RESUMO.md`, rascunho de glossário e define o ativo; grava sempre
  em `PROJECTS_ROOT/<slug>` e recusa slug com separador, drive ou `..`.
- `select_project(projectSlug)` — troca `_active.json` e devolve `project.json` +
  resumo e conteúdo do `STATUS.md`.
- `list_projects()` — ativo, engine, strings extraídas/traduzidas, texturas
  concluídas e itens pendentes em `05_review/`.
- `project_journal(projectSlug?, action?, problem?, cause?, fix?, files?,
  verification?, area?, next?)` — `add` grava a correção em
  `logs/fixes.jsonl` (`ts/project/stage/area/problem/cause/fix/files/
  verification/next`) e regenera `RESUMO.md` (correções da mais recente para a
  mais antiga, inventário de `03_translated/*.jsonl` e `05_review/*.json`, build
  e próximo passo); `list` devolve as últimas e `summary` só reescreve o
  arquivo. O `STATUS.md` aponta para ele e nunca o apaga — é o que sobrevive a
  rebuild, a `Steam → Verificar integridade` e a uma sessão nova.

## Instalação rápida

```powershell
npm install
# dependências Python do pipeline (PIL, OCR, download de modelos)
tools\env\Scripts\python.exe -m pip install -r requirements.txt
npm test      # 136 testes, sem GPU e sem ComfyUI ativo
npm start     # sobe o servidor MCP (stdio: Claude Desktop / app MCP)
```

Vídeo: `ffmpeg` no PATH (ou `C:\ffmpeg\bin`) e, para legenda queimada,
`python scripts/video/setup_propainter.py` (clona o ProPainter e baixa os pesos
em `tools/propainter/`, fora do git). `.bik` é lido pelo `ffmpeg` quando a build
suporta Bink (caso atual); senão cai em `radvideo64.exe BinkConv`. O `.bik` de
saída usa `radvideo64.exe binkc` com timeout e, se o RAD não responder, mantém o
`.mp4` renderizado. `.unt` (ASF do jogo), `.asf` e `.wmv` são lidos pelo ffmpeg e saem em `.mp4`.

Pré-requisitos: Node ≥ 18, Ollama com `qwen3-vl:8b-instruct-q4_K_M` e os perfis
`qwen3-vl-8b-gpu` (`ollama create qwen3-vl-8b-gpu -f config/ollama/Modelfile.gpu`)
e ComfyUI em `C:\ComfyUI` com `main.py`.

## As 31 tools

### Texto e engine
- `detect_engine(gameDir, projectSlug?)` — Unreal / Unity / Godot / RPG Maker /
  Ren'Py / CryEngine / .pak. Normaliza `\` para `/` (RPG Maker `www/data/system.json`
  agora é detectado no Windows) e não confunde `*.assets.bak` com Unity; engine
  `unknown` não cria projeto sem `projectSlug` explícito. Com `projectSlug` (ou
  projeto já apontando para o `gameDir`), registra/atualiza `project.json`.
- `extract_archive(archivePath, outputDir?, projectSlug?)` — extrai .pak/.zip
  (padrão: `01_extracted/`). ZIP é extraído em Node puro (sem PowerShell), com
  bloqueio de path traversal; `.pak` que é ZIP é reconhecido por magic; formato
  sem extrator (`.pck`, `.rpa`) não registra ferramenta no projeto.
- `analyze_hardcoded_strings(exePath, minLen?, maxResults?)` — strings do .exe com offsets hex.
- `build_offset_patch(projectSlug?, assetsOrig?, assetsPatched?)` — gera o **patch de
  offsets**: manifesto `{arquivo, offset, old, new}` só com o que muda (rótulos de
  cena lidos do slot no arquivo do jogador + trechos alterados do
  `resources.assets`), applier `aplicar_patch.py/.bat` que confere o texto de
  origem antes de escrever. Com a árvore do build em disco, o `emit` faz o
  **diff byte-exato arquivo a arquivo** contra o jogo pristino (inclui padding
  reanexado no fim do `.assets`), então o patch reproduz o build exatamente.
  O applier **acha o jogo sozinho** na Steam (registro + `libraryfolders.vdf`,
  `--game` filtra pelo nome, `--list-games` lista, `--game-dir` força).
  Antes do diff, aplica `05_review/ui_table_pt.json` na tabela de UI do
  `.assets` (menu, opções e minigames vivem numa tabela `zh/en/ja`; com o jogo
  em inglês, só traduzir a coluna ZH não muda a tela) via
  `scripts/unity-l10n-table.py`, preservando o tamanho do objeto. Em seguida,
  `scripts/unity-ui-width-scan.py` compara chave por chave com o `.assets`
  original e registra `E_UI_TABLE_WIDTH` quando o PT passa do orçamento — o
  rótulo é desenhado numa caixa fixa, então string mais larga sai cortada na tela
  (`Teclado` virando `Tecado`).
  Depois da tabela, aplica o mapa `05_review/dll_strings_pt.json` nos literais
  UTF-16 do `Assembly-CSharp.dll` (`scripts/unity-dll-strings.py`, heap `#US`,
  mesmo tamanho — o token `ldstr` é offset absoluto, então tradução menor é
  completada com espaços). O mesmo tratamento vale para os DLLs listados em
  `project.json -> dllExtra` (no Bloody Spell, o `Assembly-CSharp.dll` de
  `GameServer_Data`, que é o editor da Oficina) com o mapa
  `05_review/dll_strings_extra_pt.json`. Depois roda `patch_font` no `.assets` do build, que injeta
  `â ã ç ô õ` e realinha a métrica dos acentos à letra base (sem isso o menu
  mostra `Essê ncia`/`Dem nio`). Como o atlas da fonte passa a ser inline, o
  `resources.assets` cresce ~79 MB e vai **inteiro** em `files/` na entrada
  `replace_file` do manifesto: o applier confere `orig_md5` antes de copiar e é
  idempotente.
  O `emit` **recusa** origem que não pareça pristina (texto ZH presente e
  tradução ausente nas tabelas), porque um backup tirado de jogo já patchado
  geraria patch inútil para a comunidade; `--force` ignora. No Bloody Spell o
  pacote fica em ~1.600 trechos/240 KB + um `resources.assets` completo, com 145
  arquivos byte-idênticos ao build.
- `build_translation_patch(workDir?, outputPath?, format?, projectSlug?, opts?)` —
  com `03_translated/tables/` (ou JSONL com `table/id/field`) injeta os textos no
  `.assets` via UnityPy (mesmo tamanho, padding com espaços), gera
  `06_build/build_manifest.json`, backup do original, MD5, `LEIA-ME_PTBR.txt` e a
  árvore `patch/` pronta para copiar; sem tabelas, mantém o zip legado.
- `validate_patch(workDir?, strictAccents?, projectSlug?, syncManifest?)` — QA de arquivos +
  **auditoria do artefato**: reextrai o que foi injetado no `.assets` do pacote e
  compara com o manifesto (registros, CJK, estrutura) e com os glifos do PT-BR
  (`Font` assets/cmap TTF/OTF); problemas entram em `05_review/needs_review.json`.
  `syncManifest` é `false` por padrão (somente leitura); `true` promove
  `injected: false` → `true` quando o binário comprova o texto esperado, e
  `translation` só muda com `--resync-manifest` explícito.
- `resolve_review(items?, all?, projectSlug?)` — limpa da fila o que foi
  aprovado/corrigido (por `id` ou tudo), devolvendo o que restou.
- `apply_patches(projectSlug?, dryRun?)` — aplica a cascata declarativa
  `global -> engine -> projeto` sobre `03_translated/`, de forma idempotente
  (roda sozinha antes de `review_translation` e do build).
- `promote_fix(projectSlug, fixType, targetScope, engine?, rule, reason,
  fixtureSample?)` — promove a correção para glossário (`glossary_alias`),
  patch (`normalizer_patch`), QA (`qa_rule`) ou adaptador de engine
  (`engine_adapter`, com fixture em `tests/fixtures/`).
- `locate_text_surfaces(gameDir, projectSlug?)` — enumera `TextAsset` + tabelas
  `MonoBehaviour`, classifica formato/idioma/`path_id`/bytes/slot ativo e grava
  `textSurfaces` no `project.json` (usado por `plan_extraction`).
- `apply_glossary(text, field?, table?, projectSlug?)` / `clean_map(map)`.
- `smoke_test_game(exePath, ..., logDir?, logFile?, projectSlug?)` — sobe o jogo,
  lê o `Player.log` e salva log + `smoke_result.json` em `06_build/`. Log vazio ou
  ausente não aprova (`ok:false`, `logEmpty:true`); procura `Player.log` no
  LocalLow se o jogo ignorar `-logFile`.
- `visual_qa_capture(mode?, projectSlug?, inputDir?, exePath?, lang?, launchGame?,
  rdpPort?, maxFrames?, intervalSec?, keys?, fallbackVision?, dryRun?)` — **31ª tool**: auditoria
  visual automática em segundo plano (`scripts/qa/visual_qa_capture.py`). `mode`
  `folder` (padrão seguro: PNG/JPG em `05_review/screenshots/`), `window` (HWND do
  jogo já aberto pelo título ou basename do `exePath`, captura com
  `PrintWindow(PW_RENDERFULLCONTENT)` sem roubar foco) ou `background` (**só** com
  `launchGame: true`; Desktop virtual oculto via `CreateDesktopW`, modo janela para
  Unity `-screen-fullscreen 0 -popupwindow`, fallback fora da tela com foco só no
  instante da captura, teclas por `PostMessageW`, sem `SendInput`; processo e Desktop
  fechados em `finally`). No Windows 11 o Desktop oculto recusa `SetCursorPos`/`SendInput`
  (`ERROR_ACCESS_DENIED`); `rdp` (v0.39.2) resolve isso delegando a uma sessão RDP
  paralela de QA: o runner em `127.0.0.1:<rdpPort>` (padrão 47731) captura a janela por
  recorte da tela da sessão (`window_screen`), envia teclas reais e cliques; o console
  do usuário não é tocado. `launchGame: false` é o padrão. PaddleOCR
  (`enable_mkldnn=False`) + heurísticas classificam `E_VISUAL_BLACK_SCREEN`,
  `E_VISUAL_CJK_RESIDUAL` (conf ≥0,5), `E_VISUAL_MISSING_GLYPH`, `W_VISUAL_EN_LEAK`
  (fora do glossário `translate:false`), `W_VISUAL_EDGE_CLIP` (≤4 px da borda),
  `W_VISUAL_GLYPH_GAP` (`atr á s`, `Ess ê ncia`) e `W_VISUAL_LOW_CONTRAST` (info).
  Saída: PNGs anotados + `visual_qa_report.json` em `05_review/visual_qa/<timestamp>/`;
  sem `dryRun`, emite eventos (`stage: "05_review"`), grava error/warning em
  `needs_review.json` (`type: "visual"`, idempotente), emite
  `I_VISUAL_QA_CAPTURED`/`E_VISUAL_QA_FAILED` e atualiza o `STATUS.md`.
  `--selftest` é offline (frames/dados sintéticos).
- `build_nsis_installer(projectSlug?, mode?, version?, translator?, reviewer?,
  extraTools?, force?)` — **só no release**: script `.nsi` em `utf-8-sig`
  (`Unicode true`) com créditos, backup dinâmico e desinstalador, compilado
  com `makensis /V2` (descoberto/instalado por `scripts/setup_nsis.py`);
  devolve `{ok, mode, installerPath, nsiPath, md5, sizeBytes, credits}` e
  emite `I_INSTALLER_BUILT`. Bloqueia se houver erro aberto em
  `logs/errors.jsonl` (use `force: true` para empacotar assim mesmo).
- `analyze_unknown_format(filePath)` — evidências locais + receita (REA se `REA_MCP_URL`).

### Glossário e tradução (ordem obrigatória)
1. `build_glossary(texts, sourceLang?, projectSlug?)` — candidatos **por campo e
   domínio** (character, item, attribute, equipment, controls, ui, dialog) com
   `minCount` 1 para nomes próprios; grava `glossary-draft.json`. Aprovar em
   `glossary.json` aceita `aliases` (`{"source":"Faceless","aliases":["Invisível"],
   "target":"Sem Rosto","domain":"character"}`) e `translate: false` (teclas `LB`,
   `LT`, `Shift`, siglas). Os aliases são normalizados automaticamente no texto
   traduzido (mesmo personagem = mesmo nome em todo o jogo).
2. `translate_texts(records | texts, sourceLang?, pivotLang?, tone?, model?,
   batchSize?, resume?, projectSlug?, pipelineMode?, draftModel?, polishModel?,
   complexModel?, windowSize?, polishNumCtx?, polishTemperature?, tableFilter?, ids?,
   forceRetranslate?, pairTables?, tablesDir?, writeTables?, task?)` — aceita registros
   estruturados (`{table,id,field,source,pivot}`), pareia tabelas paralelas
   (`equipment.xml` zh + `equipment_en.xml`) e manda origem + pivô no prompt
   (segue o sentido do original, inglês só como apoio); agrupa campos irmãos
   (`name`, `description`, `detail`) no mesmo lote e retoma de
   `translate_resume.json`.
   **Pipeline em 2 fases é o padrão** (`pipelineMode: "2phase"`): `<falante>：`
   sai antes de mascarar, `ali6parmak/hy-mt1.5:latest` faz o rascunho fiel
   (`temperature 0.1`), o modelo é descarregado (`keep_alive: 0`) e a Fase 2
   polimenta em janelas de até 6 falas do **mesmo `table/id`** (`temperature
   0.3`, `num_ctx 3072`). **Roteamento por tipo de texto**: diálogo/lore/itens →
   `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M`; UI curta, controles, `MsgTips`,
   `UITable` e `build_glossary` → `qwen3-vl-8b-gpu` (modelo único texto+visão).
   `classifyTranslationTask` decide pelo `table`/`field` de cada lote (string
   solta e curta conta como UI), `task` (`ui`/`literary`) força o roteamento e
   `draftModel`/`polishModel` explícitos vencem.
   **Roteamento por complexidade** (A/B de 31/12/2026 no Wushu Chronicles 2):
   janela de polimento com tag `<...>`, placeholder `{...}` ou termo CJK do
   glossário vai para `qwen3:8b` (`complexModel`, env `TRANSLATE_COMPLEX_MODEL`);
   `isComplexSource` faz a classificação por item e a janela inteira segue o
   modelo dela (mesmo `table/id`). O texto limpo continua no modelo do task.
   `pipeline.complexRouted` conta os itens roteados; os reparos da linha
   (glossário, `segment_split`, condensação) usam o mesmo modelo da janela.
   Placeholders/tags viram `__PH_n__` e são restaurados/validados; `\n` perdido
   é reconstruído por `segment_split`. `pipelineMode: "single"` faz um passe
   único (fallback de mocks/offline). **Blindagens**: homófonos e glossário base
   vêm de `projects/<slug>/language_pack.json` (lido por `loadLanguagePack`, com
   aviso em log quando ausente; ex.: `这一代` → `这一带`), toda linha com `<color=...>` passa
   pela Fase 2 com bordas internas limpas e o termo devolvido para dentro da
   tag, sujeito oculto conjugado em 1ª pessoa do singular e modal `可以/能/会`
   traduzido como capacidade (`conseguem atravessar`), nunca como fato passado.
   **Retradução seletiva**: `tableFilter` (nome ou base da tabela) e `ids`
   recortam o lote; `forceRetranslate` ignora memória e retomada para esses
   registros; `pairTables: true` lê `01_extracted/tables/<Tabela>.xml` (ZH) +
   `<Tabela>_en.xml` (pivô) por `(id, field, ocorrência)` e usa o ZH como
   `source`, mesmo em projeto nascido com `sourceLang: "en"`. Toda tradução
   aprovada é gravada de volta em `03_translated/tables/*.xml` (`writeTables:false`
   desliga), porque é esse XML que o build injeta.
3. `review_translation(pairs, sourceLang?, backTranslate?, projectSlug?, autoPatches?)` — QA
   com **severidade**: `error` bloqueia (CJK residual, placeholder/tag, glossário,
   `description`×`detail` divergentes, descrição duplicada, vazio), `warning`
   informa (calque, PT-PT, inglês residual, `length-blowup` em campo visual pela
   **largura visível** — ideograma = 2 colunas, sem tags/`\n`/prefixo de falante;
   limite = **orçamento medido do slot** em `core/qa_limits.json`; sem slot
   medido, fallback relativo de 1,6x para origem latina e 2,2x para CJK),
   `info` para o esperado (`identical` em termo invariável).
4. `resolve_review(items | all, projectSlug?)` — tira da fila o que foi aprovado.

O orçamento de largura é **medido no jogo**, não estimado: `core/qa_limits.json`
registra o painel `tishikuang` 640×244 px (alternativo `msgBG` 636×259), avanço de
glifo 12,76 px e passo de linha 35 px na referência de 1920 px — medidos em
`temp/shots/s02.png` (41 chars = 371 px, glifo 19 px) — o que dá **50 colunas por
linha × 6 linhas = 300 colunas** para `Dialog.content` e `MsgTips.value` (a caixa
quebra linha: `maxLineColumns` só barra palavra inquebrável). A
capacidade comprovada vem dos originais que o jogo já exibe nesses campos:
`Dialog.content` EN até 179 colunas e `MsgTips.value` EN até 77. Cascata
core → `engines/<engine>` → `projects/<slug>/05_review/qa_limits.json`.

Sem glossário aprovado, nomes próprios e termos do jogo variam a cada lote.
As regras vivem em `src/translation-guide.js` (espelho Python em
`scripts/translation_prompt.py`).

### Pipeline estruturado `table/id/field` (v0.13.0)

Toda string extraída de Unity carrega contexto e volta para o binário:

```json
{"table":"equipment_en","id":"10113","field":"name","node":"skill[1]",
 "source":"鳴劍","pivot":"Singing Sword","kind":"xml-attr"}
```

- **Superfícies** (`locate_text_surfaces`): `TextAsset` (xml/json/csv/raw) e
  tabelas `MonoBehaviour` com layout chave→idioma (`UITable`), com `path_id`,
  bytes, idioma e slot ativo; grupos paralelos por `(base, id, field)`.
- **Extração**: `unity-extract.py`/`unity-extract-all.py` emitem `table`, `id`,
  `field`, `node` e `parallel`/`primaryText`; `--ui-lang` escolhe o slot da UI.
- **Rótulos de cena** (v0.14.3): `unity-extract-all.py --scene-labels` extrai os
  textos de `UILabel` serializados dentro das cenas (`level*`) como registros
  canônicos `table=<cena> / id=0x<offset> / field=label / kind=scene-label`
  (`scripts/unity-scene-labels.py`); os filtros usam frase/atalho + vizinhança
  de componente de UI para não capturar nomes de objeto/pinyin/prefab. Cena sem
  nenhuma marca de UI não rende rótulo (v0.14.4) e a varredura dos 199 `level*`
  leva ~3 min (prefixo `u32` por regex C, vizinhança por `bisect`).
- **Dicas de carregamento** (v0.14.5): a mesma varredura pega os textos `zh` com
  prefixo `提示` gravados no slot das cenas (`find_tips`/`tip_records`,
  `kind=loading-tip`, mesmo `table=<cena> / id=0x<offset> / field=label`), então
  a tradução das dicas chega ao build em vez de viver num script avulso;
  `--no-tips` isola os rótulos de UI.
- **Listas de opções (Modo Foto)** (v0.14.6): `scripts/photo_option_lists.py`
  reconhece listas `u32 + utf-8 + padding4 + 12 bytes` dentro de `MonoBehaviour`
  (poses/danças/músicas, filtros, cores) e emite
  `table=<MonoBehaviour> / id=<path_id>:0x<offset> / field=option /
  kind=photo-option`; o build reinjeta por offset no mesmo campo (padding de
  espaços, tamanho do objeto intacto). Objeto que é `UITable` fica fora (as
  linhas têm a mesma forma), e rótulos de tabela encurtados para caber voltam
  pelo caminho normal (`kind=keyed-row`/`photo-mode-label` → `ui_<lang>`).
- **Memória contextual**: `translation_memory.json` usa
  `sha1(source)` sem contexto (compatível) e `sha1(table\0field\0source)` com
  contexto, para que `Permanecer`/`Sombra` não colidam entre telas.
- **Build**: `06_build/build_manifest.json` mapeia
  `table → id → field → {hash, qa_status, injected, occurrences}`, e o `STATUS.md`
  deriva desse manifesto (conta as strings realmente empacotadas, não o log).
- **Reinjeção**: `scripts/unity-textasset-patch.py` preserva o tamanho do objeto
  (padding com espaços → offsets do `.assets` intactos), reescreve XML compacto
  em `TextAsset` e valores de tabela `MonoBehaviour`, e reporta `overflow` quando
  a tradução não cabe; `unity-validate-build.py` reextrai o `.assets` do pacote.
- **Reinjeção de cena** (v0.14.3): `build_translation_patch` roda
  `scripts/unity-scene-labels.py --values … --report …` por cena, grava
  `06_build/patch/<rel>` com o **mesmo tamanho** do arquivo (padding de espaços,
  offsets intactos), backup em `_backup_jogo_original/`, marca
  `injected` no manifesto e soma `overflow`/`missed` em `injection.scenes`.

### Fontes: glifos PT-BR e métricas de acento (v0.14.1–v0.14.2)

- `patch_font(projectSlug?, gameDir?, donorFont?, fontNames?, charset?,
  includeTmp?, scan?, rebuildAccents?, allowResize?, dryRun?)` — roda `scripts/unity-patch-font.py` (UnityPy +
  Pillow) e injeta o que falta do conjunto
  `áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇºª«»—–…` mais todo caractere não-ASCII usado em
  `03_translated/*.jsonl`. Sem `dryRun`, grava o `.assets` patchado espelhando a
  estrutura do jogo em `06_build/` (com `.resS` e backup `.bak`) e um
  `06_build/font_patch.json`; **nunca** escreve no `gameDir`.
- Três formatos: **TTF embutida** (`m_FontData`) — copia contornos, `hmtx` e
  `cmap` do doador com `fontTools`, preservando os glifos originais (CJK
  inclusive); **`Font` bitmap** (`m_CharacterRects` + `Texture2D`) — desenha no
  atlas com Pillow, achando faixa livre ou expandindo a altura para a próxima
  potência de 2 e reescalando os UVs; **TMP** (`TMP_FontAsset`, experimental,
  só com `includeTmp`) — atualiza `m_GlyphTable`/`m_CharacterTable`/`m_FaceInfo`
  e o atlas.
- **Métricas de acento (v0.14.2)**: fontes asiáticas guardam o acentuado com a
  célula CJK (avanço ~2× o da letra base e bearing deslocado), o que abre
  buracos no texto ("Cen ? rio"). Antes de injetar, `patch_font` realinha
  `advance`/`vert.x` de todo acento já presente ao da letra base (bitmap
  `m_CharacterRects`, TTF `hmtx`, TMP `m_Metrics`) e o glifo novo nasce com
  essa métrica em vez da do doador; o relatório traz `fixedMetrics` e a
  operação é idempotente.
- **Atlas de verdade (v0.18.1)**: três defeitos faziam o acento sumir em jogo
  ("Dem nio", "Essê ncia"). (1) célula registrada mas **vazia** contava como
  glifo presente — agora o injetor mede a tinta do atlas e trata como ausente;
  (2) o `uv.y` era gravado espelhado (`H - (y + h)`), então o glifo caía fora
  da célula — agora é `H - y`, com altura negativa; (3) atlas estreito recebia
  todos os glifos numa linha só e `uv.x` passava de 1 — o empacotador quebra
  linha. E o atlas é **embutido** no `.assets` (`m_StreamData` zerado), porque
  ele mora no `resources.assets.resS` de 3,8 GB, que não viaja no pacote.
  `rebuildAccents` (ou `project.json: fontRebuildAccents`) redesenha os
  acentuados que vieram da célula CJK, com a métrica da letra base.
- **Fontes fora do `resources.assets` (v0.18.2)**: `project.json:
  fontExtraAssets` lista `.assets` adicionais cujas `Font` bitmap também
  precisam do patch (Bloody Spell: `sharedassets1/2.assets` com
  `LUBIANJIANTI_big26` dos menus e `load` da tela de carregamento — á com
  avanço 26 vs 14 e sem ã). O `build_offset_patch` roda `patch_font` neles e os
  entrega inteiros (`--full-file`).
- `validate_patch` passa a recomendar `patch_font` (`artifact.fontRecommendation`
  + `suggestedAction` na issue `font-glyph-missing`) quando a fonte do pacote
  não cobre os acentos.
- **Rótulos de cena no build (v0.18.4)**: o `build_offset_patch` reinjeta todos os
  registros de `03_translated/*.jsonl` com `table` de cena (`level*`) re-derivando o
  slot pelo texto de origem (`--all-matches`), então `scene_labels_extra` e qualquer
  planilha fora do pipeline param de se perder; cada cena reporta
  `applied`/`unchanged`/`overflow`/`missed` em `artifact.sceneLabels`.
- **Auditoria relê rótulos de `.assets` e de cena (v0.18.5)**: `validate_patch`
  reextrai também os `level*` do build e, quando a varredura por âncora não
  devolve o registro, lê o slot direto no offset do manifesto (`u32` + UTF-8).
  Registro já traduzido no binário deixa de aparecer como `missing` (eram 2.407
  no Bloody Spell e o pacote saudável voltava `ok:false`). O que o manifesto diz
  que **não** entregou (`injected: false`) vira `structure.pendingNotInjected` +
  issue `manifest-pending` (`W_MANIFEST_PENDING`); tabela sem leitor vira
  `manifest-unverified` (`W_MANIFEST_UNVERIFIED`) — avisos com contagem, nunca
  erro. `--sync-manifest` alinha o manifesto ao binário quando a tradução já está
  lá (`structure.syncedManifest`), e aspas tipográficas não contam mais como CJK.
- **Acento com métrica de célula CJK no TTF (v0.18.8)**: a intro e o diálogo do
  Bloody Spell usam o TTF `simkai` embutido no `resources.assets`, onde `á é í ó ú`
  avançam 1 em (~2× a letra base) e o glifo sai centrado na célula — vão dos dois
  lados (`atr á s`, `fam í lia`); `ã/â/ç` já vinham estreitos. `patch_font` com
  `--rebuild-accents` (projeto com `fontRebuildAccents`) agora também normaliza
  TTF: contorno do acentuado anda o delta do bearing e o `hmtx` volta ao
  avanço/bearing da letra base, com `metricDrift`/`fixedMetrics` no relatório.
  Idempotente e restrito a acento que avança ≥1,5× a base (fonte latina fica
  intocada).
- **Rótulo UILabel de prefab no `.assets` (v0.18.7)**: o `build_offset_patch`
  injeta também os registros de `03_translated/*.jsonl` cuja `table` termina em
  `.assets` (rótulos de prefab, Modo Foto) — por `id` (com busca pelo texto de
  origem) depois do patch de fonte/texturas extras, que reescrevem o arquivo — e
  marca o manifesto (`I_ASSETS_LABELS`). Um `.assets` de rótulo que ainda não
  está no build (ex.: `sharedassets24.assets`) entra no backup e na árvore do
  build e cada build parte do pristino do backup.
  A auditoria passou a ler as listas de opções do Modo Foto
  (`photo_option_lists`) e a achar slot de `.assets` pelo texto quando o offset
  envelhece; `--sync-manifest` também promove `injected: false` → `true` quando o
  binário comprova o texto (`structure.syncedInjected`). No Bloody Spell
  `pendingNotInjected` foi de 285 para **0**.
- **Rótulo de cena com fonte única (v0.18.6)**: o build deduplica
  `(cena, texto de origem)` entre todos os `03_translated/*.jsonl` antes de injetar
  — o mesmo rótulo em dois arquivos era aplicado duas vezes e a segunda passada
  entrava em `missed`. Duplicata com tradução diferente vira
  `W_SCENE_LABEL_CONFLICT` (vale a primeira em ordem alfabética de arquivo). O `id`
  de cada rótulo é re-derivado no build e gravado de volta no `.jsonl`
  (`I_SCENE_IDS_SYNCED`), então o offset salvo não envelhece; `unity-scene-labels.py`
  devolve `offsets` no relatório. Na auditoria, offset de manifesto que não aponta
  mais para o rótulo cai no fallback por texto (`slot_by_text`), e o relatório de
  cena separa `alreadyTranslated` (origem fora + tradução no slot) de `missed`
  (`notFound`). Bloody Spell: `scene_labels_extra.jsonl` 91 → 27 registros (as 64
  chaves de `level4`/`level48` ficam em `tutorial_labels.jsonl`).
- **Métrica de acento no `validate_patch` (v0.18.3)**: além de presença, ele mede
  `advance`/`vert.x` de cada acentuado contra a letra base nas fontes bitmap do
  `.assets` empacotado. Acento com célula CJK (o que abre "Ess ê ncia" / "atr ó s")
  volta em `artifact.fontMetricDrift` (`status`, `fonts`, `drift`, `sample`) e vira
  a issue `font-metric-drift` → evento `W_FONT_METRIC_DRIFT`, com receita de
  `patch_font`. `drift: 0` é o esperado num pacote saudável.
- Limitações: SDF multi-channel customizado e fontes protegidas/ofuscadas podem
  exigir ajuste manual; sem `fontTools` o caso TTF só substitui fontes pequenas
  (nunca uma CJK grande); TTF com glifo composto é expandido em subglifos.

### Telemetria, patches e promoção (v0.14.0)

- **`logs/events.jsonl`** (append-only) com
  `{ts, project, engine, stage, severity, code, target, message, auto_fixed,
  suggested_action}`; `severity: "error"` é espelhado em `logs/errors.jsonl`.
  Códigos padronizados: `E_EXTRACT_TRUNCATED`, `E_CJK_RESIDUAL`,
  `E_FIELD_DIVERGENCE`, `E_ALIAS_DRIFT`, `E_INJECT_SIZE_MISMATCH`,
  `W_STALE_PATCH`, `W_FONT_MISSING_GLYPH`, `I_FIX_PROMOTED`.
- **`STATUS.md`** consolidado de `events.jsonl` + `build_manifest.json`: strings
  extraídas/traduzidas, registros injetados, erros abertos por severidade e MD5
  do último build (`syncProjectStatus` regenera; `auto_fixed: true` fecha o erro).
- **Patches em cascata** (`core/patches.global.jsonl` →
  `engines/<engine>/patches.engine.jsonl` → `projects/<slug>/05_review/patches.jsonl`):
  regra `{id, scope, engine, match:{table,id,field,regex,flags}, replace,
  expected_hits, reason, created_at}`, com `*` como curinga, `dryRun`,
  idempotência e `W_STALE_PATCH` quando `expected_hits > 0` e nada casa.
- **`core/qa_rules.json` + `engines/<engine>/qa_rules.json`** (+ override do
  projeto em `05_review/`): regra com `suppress: true` silencia falso positivo de
  um `checkType`; sem `suppress`, `pattern` + `checkType` **adiciona** checagem ao
  `review_translation` — sem tocar no código do MCP.
- **Normalizadores de literalidade** (v0.14.7+): `core/patches.global.jsonl`
  corrige `skill(s)`, `buff(s)`, `boss` e `dungeon(s)`; o `05_review/patches.jsonl`
  do projeto corrige `灵虚教` → `Seita Lingxu`, `Faceless:`/`Invisível:` →
  `Sem Rosto:` e o prefixo `Nome:` do pipeline antigo. `apply_patches` cobre só
  os `.jsonl`; as tabelas `03_translated/tables/*.xml` recebem a mesma regra no
  valor de atributo e no corpo de `<content>`.
- **`promote_fix`** grava na camada certa e emite `I_FIX_PROMOTED`:
  `glossary_alias` (glossário/`core/glossary.base.json`), `normalizer_patch`
  (calcula `expected_hits` sobre os dados atuais), `qa_rule` e `engine_adapter`
  (fixture em `tests/fixtures/<engine>/` + entrada no `ROADMAP.md`).

### Extração sem perda
1. `plan_extraction(gameDir, projectSlug?)` — usa `textSurfaces` do projeto
   (descobre com `locate_text_surfaces` se faltar), escolhe o par primário/pivô e
   monta o plano ordenado; a etapa de OCR em lote é **pulada** quando a UI é
   100% textual (`skip: true` + motivo).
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
  candidatos + rascunho via `qwen3-vl-8b-gpu`; funde no glossário só com `apply:true`.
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
   fallback `qwen3-vl-8b-gpu` na região recortada.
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

### Vídeo com legenda queimada — `translate_video` (v0.33.6, validada)

`translate_video(videoPath, projectSlug?, sourceLang?, roiBottomRatio?, subvideoLength?, inpaintEngine?, videoMode?, fontSize?, reuseAss?, dryRun?)`
tira a legenda queimada de `.mp4/.webm/.mkv/.bik/.unt` e coloca a nova em PT-BR
(`.unt` = ASF/WMV do jogo; `.unt/.asf/.wmv` saem em `.mp4`, porque ASF não aceita
`libx264`).
Cinco etapas: frames + áudio (`ffmpeg`; `.bik` via ffmpeg ou `radvideo64.exe BinkConv`), OCR
temporal só na faixa inferior (`roiBottomRatio` 0.35, 1.0 em créditos; a faixa
vai ao OCR com 1280 px de largura e volta à escala do frame) **a cada frame** e
com limiar de 0,35 (`OCR_MIN_CONF`) — no fade-in e no fade-out a legenda está
translúcida e o OCR devolve 0,35–0,5 —, agrupado em falas por similaridade — as
duas linhas da mesma legenda viram uma fala só e o mesmo texto partido por uma
pausa curta de OCR (`merge_split_blocks`) também —, tradução pelo pipeline
híbrido do projeto (`unity-translate.py --map`, `--types ""`) e a troca da
legenda.
**Motor padrão: tarja opaca (`inpaintEngine: "band"`, v0.33.0; ajustada na v0.33.1, validada na v0.33.2 e alinhada aos runs reais na v0.33.4)** — retângulo
opaco `#0A0A0C` com canto arredondado (12 px), filete branco a 10% e texto
PT-BR branco centralizado (Segoe UI 46 px proporcionais à altura; `～`, `─`,
`\N` e controles são higienizados por `band_clean_text`). A tarja cobre a bbox
do texto original com folga moderada (25 px lateral e 14 px vertical a 1080p,
`band_layout`), fica centralizada nela e limitada a 94% da largura
e 34% da altura. Os tempos da tarja vêm dos **runs reais da legenda original**
(`band_cues` usa `start_frame`/`end_frame` exatos, com `pad=0`; `BAND_PAD` só é
fallback quando o run não pôde ser medido) e nunca se sobrepõem: em falas
coladas o cue anterior vai até o fim do bloco e o próximo só entra no começo do
bloco seguinte; o vão entre falas fica sem tarja. Com `--reuse-ass`,
`detect_source_run` acha a bbox do texto original com o detector do PaddleOCR e
rastreia o mesmo padrão de glifos (top-hat + `matchTemplate`) para trás e para
frente, parando quando o texto some; a janela e a bbox da tarja saem desse run
real (`timing: "source_runs"` no relatório), sem depender do offset do `.ass`.
No caminho automático (sem `--reuse-ass`), o OCR roda em processos paralelos
(`AUTOLOCALIZE_OCR_WORKERS`/`AUTOLOCALIZE_OCR_CHUNK`) e guarda checkpoint por
frame em `ocr_detect_cache.json` (por vídeo/tamanho/mtime, ROI, idioma,
confiança, passo e largura; rerun sai do cache). `_ocr_bbox_ok` descarta caixas
fora do frame ou altas demais (>12% da altura); o modo band refina tempos e
bbox dos blocos do OCR com `detect_source_run` (`timing: "ocr_source_runs"`).
O idioma do OCR é convertido para o código do tradutor por `source_lang_of`
(`ch`→`zh`; `en`/`es`/`ja` iguais) antes de `unity-translate.py`; o relatório
grava `secondsOcr` e `secondsTranslation`. Rodada completa sem `--reuse-ass` no
vídeo de 35 s: OCR frio 1751,5 s (~29 min), tradução 19,3 s, band 216,4 s
(0 chamadas ao detector, 49 acertos, 0 resquícios em 39 frames); os 10 cues
têm os mesmos frames do caminho `--reuse-ass` validado.
Se o run não puder ser medido, cai para `detect_source_bbox` + `BAND_PAD`.
As caixas do detector são cacheadas em `band_detect_cache.json` por vídeo/dimensões/ROI
(`band_detect_scope`); `detect_source_run` e `find_band_residuals` reaproveitam o
cache, e o verificador nem carrega o PaddleOCR quando todos os frames estão em
cache. `inpaint_report.json` grava `secondsSourceRuns`, `secondsResidual`,
`secondsRender`, `detectorCalls` e `detectionCacheHits`. **Regra fundamental:**
zero resquício da legenda original — `validate_band_coverage` confere que a bbox
original fica inteira dentro da tarja em todo cue antes de renderizar e aborta o
lote se alguma tarja deixaria o texto antigo de fora (`originalCovered: true` no
`inpaint_report.json`). **Verificador automático (v0.33.3):** `find_band_residuals`
escolhe os frames de transição/fade (`transition_fade_frames`: pontas do fade,
começo/fim do bloco e vizinhos de dentro e de fora), passa o detector de texto do PaddleOCR na faixa
inferior e acusa qualquer caixa que não fique inteira dentro de uma tarja ativa
(caixas altas demais de nuvem/corte e caixas estreitas/altas de silhueta são
descartadas); o pipeline aborta antes do
render se houver resquício e grava `residualChecked`/`residualHits` no relatório.
O mesmo teste roda avulso em `python scripts/video/check_band_residual.py
--work-dir <video_work>` (gera `residual_report.json`; saída 1 se houver hit).
Tool validada no vídeo real de 35 s (10 tarjas, 653 frames alinhados aos runs
reais, 39 frames de transição/fade sem nenhum inglês visível; teste 109). Rodada
completa com cache vazio: 350,5 s no passo band (alinhamento 65,7 s + verificação
90,3 s + render 194,5 s; 49 chamadas ao detector). Com cache preenchido: 230,8 s
(alinhamento 37,6 s, verificação 0,0 s, render 193,1 s; 0 chamadas, 49 acertos,
0 resquícios). Roda em **CPU** com Pillow + ffmpeg (sem CUDA, sem rede); a trava
`cuda_info` só vale para `lama`/`propainter`. `inpaint_report.json` grava
`engine: "band"`, nº de blocos/cues, tempos e a geometria de cada tarja.
**Motor legado `inpaintEngine: "lama"`**: inpainting **só nos segmentos com
fala**, recorte na ROI mínima (bbox + margem, altura 220 px, alinhada a 8 px),
**9 frames de contexto** (`SEGMENT_PAD`) e **máscara propagada**; LaMa
TorchScript (`C:\ComfyUI\models\inpaint\big-lama.pt`, `torch.jit.load` direto,
~0,3 s por recorte). **`propainter`** é a alternativa temporal, com
pré-preenchimento `cv2.inpaint`. Os dois exigem GPU CUDA (`cuda_info` aborta
sem ela) e os tempos do `.ass` saem de `sync_cues`. O render queima o `.ass`
(legado) ou usa os frames já com a tarja (`band`) por ffmpeg + remux do áudio em
`04_textures/videos/`. O build leva o vídeo como `replace_file`. `dryRun` para
no OCR/tradução. Pesos: `python scripts/video/setup_propainter.py`.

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

### Revisão visual automática — `visual_qa_capture` (v0.34.0)

`visual_qa_capture` audita telas do jogo (depois do patch) em quatro modos: `folder`
(padrão; lê PNG/JPG de `05_review/screenshots/` ou `inputDir`), `window` (captura
um jogo já aberto pelo HWND, sem roubar foco) e `background` (só com
`launchGame: true`: lança o exe num Desktop virtual oculto via `CreateDesktopW`; se
falhar ou a engine pausar fora do foco, cai para janela em `x=-32000, y=-32000`
com foco só no instante da captura). Captura com `PrintWindow`
(`PW_RENDERFULLCONTENT`, 0x2) e teclas com `PostMessageW` (`WM_KEYDOWN`/
`WM_KEYUP`) direto no HWND. O PaddleOCR (`enable_mkldnn=False`) lê cada frame e as
heurísticas apontam tela preta, CJK residual, glifo ausente (`□`), vazamento de
termos de UI em inglês (fora do glossário `translate:false`), corte na borda
(≤4 px), vão em acento (`atr á s`, `Ess ê ncia`) e contraste baixo (info). O
relatório e os PNGs anotados ficam em `05_review/visual_qa/<timestamp>/`;
`error`/`warning` entram em `needs_review.json` (`type: "visual"`). Validado no
projeto **Bloody Spell** em modo `folder` com imagens sintéticas (3 frames, 6
achados: 1 erro de tela preta, 5 avisos) e pelo teste 110; o modo `background`
não foi aberto (regra: nunca abrir o jogo sem pedido).

O modo `rdp` (v0.39.2) delega a uma sessão RDP paralela de QA: o script fala com
o runner em `127.0.0.1:<rdpPort>` (padrão 47731), que dentro da sessão RDP
captura a janela do jogo por recorte da tela da sessão (`window_screen`, porque
Direct3D não sai no `PrintWindow`), envia teclas reais (`keybd_event`) e cliques;
o console do usuário não é tocado. Sem `launchGame` o modo só anexa a um jogo
já aberto. Validado no Gujian 1 (Windows 11 23H2; RDP Wrapper 1.6.2 +
`rdpwrap.ini` da comunidade para a build 10.0.22621.6060 + usuário local `qa` +
tarefa interativa `AutoLocalizeQA`): menu principal capturado na sessão paralela e
clique em "novo jogo" funcionando. Também corrige `ReleaseDC` sem `argtypes`
(`OverflowError` de HDC no `finally` do `capture_hwnd`).

**Setup reproduzível:** `scripts/qa/setup_qa_session.py` (`status`/`up`/`down`),
`scripts/qa/rdp_runner.py` e `scripts/qa/qa_client.py` (versionados) criam o
usuário `qa`, copiam um Python acessível ao `qa` (`temp/qa/python`), registram a
tarefa `AutoLocalizeQA` e abrem o `mstsc` minimizado; `--exe`/`--appid`/`--steam`
adaptam o runner a outro projeto. `down` encerra o teste: fecha o jogo, faz logoff
do `qa`, fecha o `mstsc` e reabre o Steam no usuário primário (o `up` fecha o Steam
da sessão primária antes de abrir a de QA; não pode haver duas sessões Steam).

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

## Diálogo de uma linha: teto de 102 colunas (v0.30.0)

A legenda inferior do Bloody Spell é **uma linha sem quebra**, flanqueada por
`[E] Avançar`/`[Q] Fim`: acima de ~102 colunas o texto invade os botões e acima
de ~125 o jogo corta as duas bordas (`Sem Rosto:` vira `Rosto:`). O `core`
continua medindo a caixa que quebra linha (300 colunas); o **projeto** declara a
superfície de uma linha:

```json
{"slots": [{"table": "Dialog", "field": "content", "maxColumns": 102,
  "maxLineColumns": 102, "singleLine": true, "severity": "error"}]}
```

- **Contagem**: `visibleWidthRaw` (exportado) conta o prefixo `Falante: `; sem
  `singleLine` o QA mede só o corpo, como antes.
- **Prompt**: `[LIMITE] corpo da fala: no máximo N caracteres` (N = 102 −
  prefixo) + regras 15–17 do `POLISH_SYSTEM_PROMPT` (tom wuxia sem gíria,
  concisão obrigatória, sujeito/perspectiva fiéis ao `[ZH]`).
- **Condensação**: passou do teto, até 3 chamadas encadeadas com
  `buildCondensePrompt` (a última diz “faltam N caracteres”); só entra se couber,
  sem eco/CJK e sem perder termo do glossário. Como o 12B erra o alvo por
  poucos caracteres, um **encurtamento determinístico** (`shrinkToBudget`) corta
  aposto/frase/trecho em fronteira de palavra preservando `<color>` e glossário
  (`pipeline.dialogOverBudget`/`dialogCondensed`/`dialogShrunk`).
- **Regras de projeto** (`05_review/qa_rules.json`): `informal-register`
  (`tá|pra|pro|tô|né|cê`, com lookarounds Unicode — `\b` do JS não enxerga `á`)
  e calque `Não é má` reprovam como `error`; `when.table: "Dialog"` casa
  `Dialog_en` também.
- **Normalizadores**: `Pra→Para`, `pra→para`, `tá→está`, `Não é má→Nada mal`.
  `apply_patches` agora aplica a cascata **também** em
  `03_translated/tables/*.xml` (corpo de `<content>` e valor de atributo), que é
  o que o build injeta.

## HUD de progresso (v0.29.0)

`translate_texts`, `translate_texture` e `translate_textures_batch` mantêm
`projects/<slug>/logs/progress.json` (modo legado: `temp/workspace/progress.json`)
e, na primeira escrita do lote, disparam **uma** janela com
`tools/env/Scripts/pythonw.exe scripts/progress_hud.py --progress-file <arquivo>`
(`detached: true`, `stdio: "ignore"`, `child.unref()`). O servidor continua
stdio puro: nenhum byte de UI passa pelo MCP e o lote nunca espera a janela.

```json
{
  "active": true, "taskType": "text_batch", "projectSlug": "bloodyspell",
  "title": "Tradução de Textos (Dialog_en)", "stage": "Fase 2 — Polimento Literário PT-BR",
  "activeModel": "MHKetbi/Unsloth_gemma3-12b-it:q3_K_M",
  "current": 145, "total": 1200, "percent": 12.1, "itemsPerMin": 38.4, "etaSeconds": 1648,
  "previewSource": "重伤弟子：这些魔物为什么可以毫发无伤地通过师门结界？",
  "previewTarget": "Discípulo gravemente ferido: Por que esses monstros conseguem atravessar…",
  "previewImagePath": "", "warnings": 0, "errors": 0,
  "pid": 16688,
  "startedAt": "2026-12-03T21:00:00.000Z", "updatedAt": "2026-12-03T21:03:45.000Z",
  "status": "running"
}
```

**Lote morto ou parado (v0.31.0).** O `pid` é o processo que escreve o arquivo e
é isso que impede a janela de ficar pendurada: `health()` classifica o estado em
`running`, `dead`, `stalled` ou `done`. Se o processo não existe mais, a janela
grava `status: "error"`/`active: false` no arquivo (`Erro: processo N encerrou`)
e fecha em 8 s; se o `updatedAt` ficou parado por mais de `--stall-seconds`
(env `AUTOLOCALIZE_HUD_STALL`, default 300 s) ela mostra `PARADO` e fecha, sem
reescrever o arquivo (o modelo pode estar só demorando). No JS,
`process.once("exit")`; no Python de textura, `atexit`: qualquer lote ainda
`running` quando o processo morre vira `error`. `translate_texts` chama `finish`
**depois** de QA/memória/escrita das tabelas e todo esse trecho roda em
`try/catch` — falha ali termina em `error`, como falha de pipeline.

- **Quem escreve**: `src/progress-tracker.js` (texto e orquestração das
texturas) e `scripts/progress_tracker.py` (`texture_pipeline.py` /
`batch_processor.py`, etapas `OCR` → `Inpaint LaMa` → `Gate anti-sobreposição` →
`Render PT-BR`, com `previewImagePath` na última `*_clean.png`/`*_pt.png`).
Sempre `.tmp` + `rename`: o HUD nunca lê JSON pela metade.
- **Quem abre a janela (v0.38.0)**: o JS (`ensureHud`) e o Python
(`ensure_hud` em `scripts/progress_tracker.py`, chamado no `Progress.__init__`):
qualquer fluxo Python que use o tracker (texturas e scripts de lote, como a MT
`hy-mt1.5`) abre `scripts/progress_hud.py` destacado, com o mesmo lock
`progress.json.hud.pid`; lock com PID morto é órfão e sai do caminho; falha de
spawn vai para `<progress>.hud.log` em vez de sumir.
- **Quem lê**: `scripts/progress_hud.py` (tkinter + ttk, 540×360, canto
  inferior direito, tema escuro, `Sempre no topo` e `Manter aberto`), a cada
  300 ms. Ao ver `status: completed|error` mostra o resumo e fecha em 8 s.
- **Pausar/Continuar e `continuar_traducao.bat` (v0.39.0)**: o botão grava
  `{"action": "pause"|"resume"}` em `progress.json.control.json`; o tracker
  (JS e Python, `canPause: true`) termina o item atual, grava `status: "paused"`
  e espera o `resume` (pausado não conta como parado e a janela não fecha). Para
  retomar depois de desligar o PC, execute `projects/<slug>/continuar_traducao.bat`
  (criado automaticamente em `createProject` e em todo lote com `projectSlug`):
  (v0.39.1) o lock do HUD só vale se o PID ainda for um processo Python — PID
  reciclado pelo Windows (ex.: conhost) é tratado como órfão e o HUD abre de
  novo, em `ensure_hud`/`ensureHud` (`pid_is_python`/`pidIsPython`).
  ele chama `scripts/continue_batch.py <slug>`, que lê `projects/<slug>/continue.json`
  (`command`, `title`, `cwd`; tokens `{python}`, `{root}`, `{slug}`, `{project}`),
  recusa iniciar um segundo lote vivo no mesmo projeto, limpa pausa/lock órfãos
  e roda o comando no console. Exemplo (Gujian): `command: ["{python}", "-X",
  "utf8", "{root}/projects/gujian-1/work/run_mt_hy_all.py"]`.
- **Janela única**: lock `progress.json.hud.pid` com PID; o HUD remove o lock ao
sair. Sem `tools/env`, cai para `pythonw` do PATH.
- **Headless/diagnóstico**: `python scripts/progress_hud.py --progress-file <f>
--dry-run` imprime o estado; `--selftest` valida %/ETA sem abrir Tk.
- **Desligar**: `AUTOLOCALIZE_NO_HUD=1` (os testes já ligam essa env, então
`npm test` nunca abre janela). O `progress.json` continua sendo escrito.

## Config (variáveis de ambiente)

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `AUTOLOCALIZE_PROJECT` | vazio | força o projeto ativo (ignora `_active.json`) |
| `AUTOLOCALIZE_PROJECTS` | `projects` | raiz dos projetos |
| `AUTOLOCALIZE_WORKSPACE` | `temp/workspace` | fallback legado (sem projeto) |
| `AUTOLOCALIZE_TRANSLATED` | `temp/translated` | fallback legado (traduções) |
| `AUTOLOCALIZE_NO_HUD` | vazio | `1` não abre a janela do HUD (`progress.json` continua) |
| `LLM_MODEL` | vazio | força um modelo/perfil Ollama direto (vence `config/llm.json`; `LLM_MODE` foi retirado) |
| `TRANSLATE_MODEL` | `qwen3-vl-8b-gpu` | override do modelo de tradução de texto (Ollama) |
| `TRANSLATE_UI_MODEL` | `qwen3-vl-8b-gpu` | modelo de UI curta/controles (Fase 2 roteada) |
| `TRANSLATE_GLOSSARY_MODEL` | `qwen3-vl-8b-gpu` | modelo de glossário/candidatos |
| `TRANSLATE_DRAFT_MODEL` | `ali6parmak/hy-mt1.5:latest` | modelo da Fase 1 (rascunho fiel); `config/llm.json` não o altera |
| `TRANSLATE_POLISH_MODEL` | `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M` | modelo da Fase 2 (polimento literário); `config/llm.json` não o altera |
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

`npm test` roda **136 testes** sem GPU, sem ComfyUI ativo e sem rede. Cobrem:
estrutura/metadados de projeto, `init_project`/`select_project`/`list_projects`,
isolamento total entre dois projetos, `detect_engine` registrando `project.json`,
`validate_patch` alimentando `05_review/`, memória de tradução (sha1 e chave
contextual), `--project-slug` nos scripts Python, `STATUS.md` escrito só pelo JS
(com paridade de conteúdo), workflow LaMa, extração sem perda, máscara poligonal,
`classify`/`render_styled_text` e gate anti-sobreposição.

**v0.13.0** adiciona (40–51, 12 novos): descobrimento de superfícies e `UITable`,
extração `MonoBehaviour` com `table/id/field`, glossário por domínio com aliases
e `translate:false`, memória contextual + lote com irmãos e prompt primário/pivô,
`translate_texts` estruturado com retomada sem tokens, QA estrutural (CJK,
`description`×`detail`, duplicata, teclas) sem falsos positivos,
`review_translation` com severidade + `resolve_review`, `build_translation_patch`
com manifesto/`LEIA-ME`/`STATUS` do manifesto, auditoria do artefato, cobertura de
glifos (`cmap` TTF) e reinjeção de `TextAsset` a seco (tamanho preservado +
`overflow` reportado).

**v0.14.0** adiciona (52–55): telemetria `events.jsonl`/`errors.jsonl` com schema
completo + `STATUS.md` consolidado (`syncProjectStatus`); `apply_patches` em
cascata global→engine→projeto com `dryRun`, idempotência e `W_STALE_PATCH`;
`promote_fix` para `glossary_alias` (aliases mesclados), `normalizer_patch`
(`expected_hits` automático), `qa_rule` (supressão consumida pelo
`review_translation`) e `engine_adapter` (fixture em `tests/fixtures/`).

**v0.14.1** adiciona (56–58): `patch_font` — parse/`--dry-run` do script
(charset PT-BR + varredura de `03_translated`, JSON estruturado, `gameDir`
intocado), injeção real em `Font` bitmap sintético (glifos `ç ã õ á é`
desenhados no atlas, cobertura `missing` → `ok`, expansão para a próxima
potência de 2 com UVs reescalados) e as guardas da tool MCP (`gameDir` só
leitura, saída apenas em `06_build/`, evento `W_FONT_MISSING_GLYPH`/
`I_FONT_PATCHED` e recomendação do `validate_patch`).

**v0.14.2** adiciona (59): métricas de acento no `patch_font` — todo acentuado
já presente tem `advance`/`vert.x` realinhados aos da letra base e o glifo novo
nasce com essa métrica em `Font` bitmap, TTF (`hmtx`) e TMP (`m_Metrics`); o
relatório expõe `fixedMetrics`, o build seguinte não desfaz o ajuste e rodar
duas vezes seguidas não altera nada (idempotente).

**v0.14.3** adiciona (60): rótulos serializados de cena no pipeline — extração
canônica (`scene-label`/`loading-tip`, `id` por offset), dicas de carregamento
das cenas (extração + `--no-tips` + reinjeção no build) e reinjeção in-place com
padding, manifesto/`scenes` no build e `plan_extraction` com `--scene-labels`; o
round-trip nas cenas do Bloody Spell reproduz byte a byte o patch de tutorial
(`level4`/`level48`, MD5 idêntico).

**v0.14.7** adiciona (3 novos, 68): o pipeline de tradução em 2 fases passa a
ser o padrão de `translate_texts` — `<falante>：` extraído antes da máscara,
rascunho fiel com `ali6parmak/hy-mt1.5:latest` (`temperature 0.1`), descarga de
VRAM (`keep_alive: 0`) entre as fases e polimento com `qwen3.5:9b`
(`temperature 0.3`, `num_ctx 3072`) em janelas de até 6 falas do mesmo
`table/id`; validação estrutural com restauração de `__PH_n__`, reparo estrito,
`segment_split` para `\n`, telemetria de fases/unload/reparos e as 3 blindagens
(homófono `这一代`→`这一带` + glossário base ZH, `<color=...>` sempre polido com
bordas limpas e termo devolvido para dentro da tag, sujeito oculto em 1ª
pessoa). Smoke com Ollama real nos 6 IDs críticos do Bloody Spell: 0 CJK,
100% dos tokens/tags preservados, 22,9 s, unload ok. Testes 63–65 cobrem o
fluxo, a estrutura e as blindagens; os 65 anteriores seguem passando.

**v0.14.6** adiciona (1 novo, 65): as listas de opções do Modo Foto
(poses/danças/músicas, filtros, cores) entram na extração e no build —
`photo_option_lists.find_lists`/`list_records` acham as listas
`u32 + utf-8 + padding4 + 12 bytes` em `MonoBehaviour` e emitem
`kind=photo-option` com `id=<path_id>:0x<offset>`; `unity-textasset-patch.py`
passou a ter um terceiro destino (offset no objeto, mesmo campo, padding de
espaços) ao lado de `TextAsset` e tabela tabular, e os rótulos de tabela
encurtados (`photo-mode-label`) voltaram a ser roteados para a tabela. Objeto
que é `UITable` não vira lista de opções. Cobertura: 179 opções + 4 rótulos no
`resources.assets` do Bloody Spell, 183/183 injetados, tamanho preservado.

**v0.14.5** adiciona (1 novo, 64): as dicas de carregamento das cenas entram na
extração junto com os rótulos — `find_tips`/`tip_records` reconhecem o slot
`u32 + utf-8` com texto `zh` (prefixo `提示`) e `scene_records` é o que o
`unity-extract-all.py --scene-labels` grava (`kind=loading-tip`, `node=tip`),
com `--no-tips` para isolar a UI. O build já reinjetava por `table/id/source`
(`loading_tips.jsonl`); faltava a extração para um build do zero não perder as
dicas.

**v0.14.4** adiciona (60, sem teste novo): varredura em lote dos rótulos de cena
— prefixo `u32` localizado por regex C sobre a faixa de UI (antes: laço byte a
byte) e vizinhança por `bisect`; cena sem nenhuma marca de componente de UI
devolve lista vazia em vez de varrer o arquivo. No Bloody Spell as 199 cenas
passam de ~2 h para ~3 min, com os mesmos 32 rótulos (ids idênticos) no
`level4`/`level48`.

**v0.29.0** adiciona (103–104): HUD de progresso — `progress.json` existe,
é JSON íntegro e não deixa `.tmp` **durante** `translate_texts` (escrita
atômica), `percentOf`/`ratePerMinute`/`etaSecondsFor` conferidos, estado final
`completed`/`active:false`/`percent 100` com `previewSource`/`previewTarget`, e
nenhuma janela nem lock `*.hud.pid` sob `AUTOLOCALIZE_NO_HUD=1`; e
`scripts/progress_hud.py` em modo headless (`--selftest`, `--dry-run` e a env
desligando o Tk). Nenhum teste abre janela gráfica.

**v0.38.0** adiciona (111): HUD nos fluxos Python — `scripts/progress_tracker.py`
chama `ensure_hud` no `Progress.__init__` (lock vivo respeitado, lock órfão de
PID morto removido, `pythonw.exe`/`python.exe` do venv, spawn destacado com
stdio fechado) e grava falha de spawn em `<progress>.hud.log`. Nenhum teste abre
janela: o selftest usa `spawn` falso.

**v0.39.0** adiciona (112): HUD Pausar/Continuar — o botão grava
`progress.json.control.json` (`pause`/`resume`), o tracker JS/Python entra em
`status: "paused"` após o item atual e retoma no `resume` (o `health()` conhece
`paused`; pausado não fecha a janela), e `createProject`/`Progress`/tracker JS
geram `projects/<slug>/continuar_traducao.bat`; `scripts/continue_batch.py` lê
`continue.json`, recusa segundo lote vivo e limpa estado órfão. Teste sem janela
(selftest Python, filho Node para o `resume` e launcher real).

**v0.40.0** adiciona (113–126): auditoria de correções e proteção de dados —
confirmação de `think: false` por padrão com retry sem a chave em HTTP 400,
`language_pack.json` por projeto (com aviso em log quando ausente), cobertura de
`translate: false` no QA estrutural, na memória e no pipeline 2 fases/passe único
(com CJK, sem sair vazio e fora do `cjkResidual`) e `selectGlossaryTerms` por origem CJK;
F1–F7 cobrem CJK/kana e `skipQa`, `parseTableXml` com aspas/CDATA/rich-text,
`validate_patch` recursivo com `occurrence`/`syncManifest: false`, sync bloqueando
CJK/placeholder, pausa assíncrona, launcher com lock, validador de build,
fallback do HUD sem Pillow e schemas/Config documentados.

**v0.40.0 (documentação, playbooks e travas)** adiciona (127–132): `AGENTS.md`
enxuto (≤ 250 linhas, Tabela de Gatilhos, PRÉ-VOO, termos críticos), os 7
playbooks em `playbooks/`, descrição obrigatória de toda tool em
`src/tool-catalog.js` + citação em `AGENTS.md`/playbooks, `PROJECTS_ROOT` único
(JS/Python) com slug seguro e `init_batch`/`continue_batch.py --register`, trava
Windows 11 do QA visual (`forceBackground`/`--force-background` e
`cleanupReminder`) e `nextReminder`/`vramNotes` nas tools críticas. Total
**132/132**. As **correções P0** (testes 133–134) corrigem `detect_engine` no
Windows, `extraction_coverage` (teto oculto de 100 órfãos e caminho relativo),
`extract_archive` (ZIP em Node com bloqueio de path traversal e sem registro
indevido), `smoke_test_game` (log vazio não aprova), `apply_patches` (id por
camada, idempotência só com replace específico, JSONL inválido reportado),
`review_translation` (`autoPatches:false` por padrão) e absorvem
`texture_glossary_validate` como pré-validação de `texture_glossary_build`.
O teste 135 cobre `dryRun` + `preflight` nas 6 tools de escrita (sem gravar
arquivos), a propagação de erro do worker e a execução em worker thread das
tools longas no servidor MCP. O teste 136 cobre o canal Python das texturas em
UTF-8 (`PYTHONIOENCODING=utf-8`/`PYTHONUTF8=1`; antes o typo
`PYTHONIOSENCODING` fazia o `translate_texture`/lote quebrar com `charmap` ao
imprimir chinês no stdout do Windows). Total **136/136**.

## Manutenção da documentação

Regra permanente do projeto: **todo passo atualiza os quatro arquivos juntos** —
`AGENTS.md` (protocolo autônomo), `README.md` (uso), `STATUS.md`
(feito/validado/limitado) e `ROADMAP.md` (avanço). Tool, parâmetro, schema de
evento ou camada de patch novos só entram no código com `AGENTS.md` atualizado.
Cada rodada registra o que mudou, o que foi verificado (comando/resultado), o que
não foi e o próximo passo. Versão, número de tools e de testes devem bater nos
quatro arquivos e no `package.json`. O histórico detalhado de versões e
validações mora em `CHANGELOG.md`; o `STATUS.md` fica só com o estado atual.

## Estrutura

```
core/                regras universais (glossary.base.json, patches.global.jsonl,
                     qa_rules.json, qa_limits.json) + CAPABILITIES.md
engines/<engine>/    camada por engine (patches.engine.jsonl, qa_rules.json,
                     CAPABILITIES.md)
src/                 tools MCP (index.js) + lógica (logger.js, patcher.js, promote.js, ...)
scripts/             extratores/patchers Unity (Python) + project_paths.py
  flexi-package.mjs / flexi-text.mjs / flexi-extract.mjs / flexi-build.mjs
                             adapter Flexi 3.0 (PCK0 v16): índice, .idres/XML, largura UI
  flexi-translate.py         lote ZH->PT-BR do Flexi (HUD, glossário, retomada)
  continue_batch.py          launcher do continuar_traducao.bat (continue.json)
  unity-locate-surfaces.py   descoberta de superfícies (TextAsset + MonoBehaviour)
  monobehaviour_table.py     parser/patch de tabela chave→idioma (UITable)
  textasset_structured.py    identidades + campos de TextAsset (xml/json/csv)
  unity-textasset-patch.py   reinjeção nativa (tamanho preservado) + --emit-records
  unity-validate-build.py    auditoria do .assets do pacote + glifos PT-BR
scripts/textures/    pipeline interno de texturas (ComfyUI, OCR, lote)
projects/            um diretório por jogo (_active.json + _shared + <slug>/)
tests/run-all.js     suíte local (npm test)
temp/workspace/      modo legado (só quando não há projeto ativo) + logs
requirements.txt     deps Python unificadas (PIL, PaddleOCR, huggingface_hub)
```
