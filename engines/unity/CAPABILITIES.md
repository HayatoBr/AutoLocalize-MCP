# Capacidades da engine Unity

Catálogo de consulta rápida: **sintoma/superfície no jogo → tool ou script →
como funciona / restrição**. Universais em `core/CAPABILITIES.md`.

## 1. Superfícies de texto

| Superfície (sintoma) | Tool / script | Como funciona | Restrição |
| --- | --- | --- | --- |
| `TextAsset` XML/JSON/CSV (`Dialog_en.xml`) | `plan_extraction` → `scripts/unity-extract-all.py`, `unity-textasset-patch.py` | extrai por nó/campo e reinjeta XML compacto com o **mesmo tamanho** (padding de espaços) | tradução maior que o slot = `overflow`; encurtar ou normalizar |
| Tabela XML traduzida divergindo da memória (build empacota texto antigo) | `core`: `translate_texts` (write-back) + `src/tables.js`; auditoria no `review_translation`/`build_offset_patch` | `03_translated/tables/<Tabela>.xml` é injetado **inteiro** no `TextAsset`; o write-back grava por `(id, field, ocorrência)` e o build compara com `translation_memory.json` (`table_sync_report.json`) | `W_TABLE_SYNC_DIVERGENCE` antes do build; par ZH+EN (`<Tabela>.xml` + `<Tabela>_en.xml`) entra por `pairTables`, com o ZH como `source` |
| `UITable` `MonoBehaviour` (chave → idioma) | `scripts/monobehaviour_table.py` (`build_translation_patch`) | localiza tabela, extrai coluna e reescreve valores | tamanho do objeto preservado; layout de outro jogo exige parser novo |
| Tabela de localização `zh/en/ja` com o jogo em **inglês** | `scripts/unity-l10n-table.py` + `05_review/ui_table_pt.json` | `dump` lista chaves; `apply --column 1` reescreve a coluna EN | mapa é **do projeto**; a coluna pode crescer sem deslocar offsets (objeto é recriado) |
| Rótulo da tabela de UI **cortado** na tela (`Teclado` → `Tecado`) | `scripts/unity-ui-width-scan.py` (roda no `build_offset_patch`) | `.assets` pristino + build → `06_build/offset_patch/ui_width_report.json` | caixa do rótulo é fixa: acima de `--max-ratio 1.6` e `--max-delta 3` colunas = `E_UI_TABLE_WIDTH` (exit 1); encurte em `ui_table_pt.json`, não no binário |
| Rótulo `UILabel` serializado em cena (`level*`) | `scripts/unity-scene-labels.py --scene-labels` (extrai) / `--all-matches` (reinjeta no build) | slot `u32 + utf-8`; build re-deriva o offset pelo texto de origem e grava `id` de volta; tradução maior cabe no padding NUL alinhado do slot (u32 regravado) | tamanho da cena fixo; duplicata com tradução diferente = `W_SCENE_LABEL_CONFLICT` |
| Propriedade de prefab/cena que não é texto (posição/tamanho de `RectTransform` no `.assets` ou em `level*`) | `scripts/unity-prefab-props.py` + `05_review/prefab_props.json` (roda no `build_offset_patch`: `.assets` depois dos rótulos; `level*` depois dos rótulos/falas de cena) | `{path_id, field (caminho do typetree), value}`; grava **in-place** (só os bytes do campo mudam; tamanho/offsets intactos) e reconfere no artefato | objeto tem que manter o tamanho e só o campo pode mudar; caso contrário recusa e o build falha |
| Dica de carregamento (`提示 …`) em cena | `scripts/unity-scene-labels.py` com `--no-tips` para desligar | mesmo slot de cena, `kind=loading-tip` → `03_translated/loading_tips.jsonl` | reinjetada com padding, sem crescer a cena |
| Lista de opções em `MonoBehaviour` (Modo Foto: pose/dança/música/cor) | `scripts/photo_option_lists.py` | entradas `u32 + utf-8 + pad4 + 12 B`, `kind=photo-option`; aceita padding **NUL** (string do `Dropdown`) e espaço (linha de tabela) | objeto `UITable` é ignorado (mesma forma, já sai pela tabela); tradução ocupa no máximo `align4(4+len)-4` e o objeto não muda de tamanho; item que precisa crescer (**reflow**) reescreve a lista inteira e só é aceito se o total ficar idêntico (`relocated`: id antigo → id novo) |
| Rótulo `UILabel` dentro de `.assets` (prefab, ex.: Modo Foto) | `build_offset_patch` (injeção por `id`) + `validate_patch` | injeta `03_translated/*.jsonl` com `table` terminando em `.assets`, **antes** do `patch_font` | `sizePreserved` e `overflow == 0`; por `id`, nunca `--all-matches` num `.assets` de centenas de MB |
| Literal C# em UTF-16 (`Assembly-CSharp.dll`, heap `#US`) | `scripts/unity-dll-strings.py list|apply` + `05_review/dll_strings_pt.json` | reescreve o literal **no mesmo tamanho** e confere relendo o arquivo | `ldstr` usa offset absoluto: crescer desloca tudo; tradução longa é recusada |
| Acento some (`Dem nio`) / espaço no meio da palavra (`atr á s`, `Ess ê ncia`) | `patch_font` → `scripts/unity-patch-font.py` | bitmap: injeta glifo na célula vazia e realinha `advance`/`vert.x` à letra base; TTF: normaliza `hmtx` (avanço/bearing) do acentuado | `--rebuild-accents` (ou `project.json: fontRebuildAccents`); só corrige acento que avança ≥1,5× a base; `fontExtraAssets` cobre fonte fora do `resources.assets` |
| Entrega para a comunidade | `build_offset_patch` + `scripts/unity-offset-patch.py apply` | diff byte-exato por arquivo; `.assets` que cresce vai inteiro (`replace_file` com `orig_md5`) | applier confere o original e recusa instalação de outra versão; auto-detecta a Steam |

## 2. Onde as coisas moram (Bloody Spell como referência)

| Caminho | Conteúdo |
| --- | --- |
| `resources.assets` | tabela de UI `zh/en/ja`, fontes bitmap (`font_small`, `LUBIANJIANTI*`) e TTF (`simkai`) |
| `sharedassetsN.assets` | fontes de menu/carregamento (`LUBIANJIANTI_big26`, `load`) — entram por `fontExtraAssets` |
| `level*` | rótulos `UILabel` e dicas de carregamento serializados (fora de `TextAsset`) |
| `Managed/Assembly-CSharp.dll` | dicas de tela de carregamento, popup de sync e atalhos `' Next`/`' End` |

## 3. Ordem obrigatória no build de offsets

1. rótulos de `.assets` (por `id`) → 2. `patch_font` (muda o tamanho do `.assets` e
desloca offsets) → 3. texturas de prompt (`04_textures/ui`, atlas inline) →
4. rótulos de cena (`level*`) → 5. literais do DLL → 6. diff / `replace_file` →
7. `validate_patch`.

## 3.1 Regras absorvidas do AGENTS.md (detalhe operacional)

- **Rótulo `UILabel` de prefab no `.assets` (`kind=assets-ui`):** o
  `build_offset_patch` injeta por `id` (com queda para o texto de origem) e
  **depois** de `patch_font`/texturas extras; exige `sizePreserved`, `overflow ==
  0` e marca `injected: true` (`I_ASSETS_LABELS`). Um `.assets` de `assets-ui`
  que não é gerado por `fontExtraAssets`/`textureExtraAssets`/`resources.assets`
  (ex.: `sharedassets24.assets`) é trazido para `_backup_jogo_original/` e
  `06_build/patch/` e cada build parte do pristino do backup.
- **Padding alinhado:** tradução maior que a origem cabe se os 0..3 bytes de
  padding NUL do fim do slot (`u32+texto` alinhado a 4) bastarem — o `u32` de
  tamanho é regravado e o total do arquivo não muda; sem padding NUL depois do
  texto continua sendo `overflow`.
- **`prefab_props.json`:** propriedade que não é texto (posição/tamanho de
  `RectTransform`, ex.: rodapé `Panel btn tips`) fica em
  `05_review/prefab_props.json` (`{ "<arquivo>": [{ path_id, field, value }]
  }`, `field` em caminho de typetree; vale para `.assets` e para cenas
  `level*`). O build roda `scripts/unity-prefab-props.py` **depois** dos rótulos
  (e, nas cenas `level*`, depois dos rótulos e falas de cena, que partem do
  pristino). A gravação é **in-place**: só os bytes dos campos mudam, então
  tamanho e offsets do arquivo ficam intactos; só aceita se o objeto mantiver o
  tamanho e o campo conferir no artefato.
- **Falas de cena dos `level*` (`kind=scene-dialog`):** `u32 LE tamanho + UTF-8 +
  NUL` em slot fixo; `scripts/unity-scene-dialogs.py extract|apply` mantém o `u32`
  original do slot e enche o resto com espaços (nunca `u32` menor com NUL: o Unity
  lê o MonoBehaviour sequencialmente pelo layout da classe, e encurtar a string
  desloca `heibian`/`talkobj1..6`/`xuzhangpd` e as falas seguintes — foi a causa
  do crash em `load_xu`/`level50`). Os `Text` dos `talkobj` são
  `TextAnchor.MiddleLeft` com `HorizontalOverflow = Overflow`, então o padding de
  espaço não desloca a legenda. Fonte: `03_translated/scene_dialogs.jsonl`. O passo
  parte sempre do pristino e roda depois dos rótulos; o injetor de rótulos ignora
  `kind=scene-dialog`/`field=dialogue`. `overflow` = `E_INJECT_SIZE_MISMATCH`.
- **DLL extra (`dllExtra`):** `project.json -> dllExtra: ["<rel>"]` copia o
  pristino do backup, aplica `05_review/dll_strings_extra_pt.json` e grava em
  `06_build/patch` (o `.pat` só entra se o arquivo mudar). O heap `#US` é
  remontado inteiro em ordem (`unity-dll-strings.py`), com tokens `ldstr`
  reescritos; sem folga no heap a tradução só cabe com o mesmo número de
  caracteres (`'1.主角音效'` → `'1.Sons'`).
- **Ordem no build de offsets:** rótulos de `.assets` (por `id`) → `patch_font`
  (muda o tamanho do `.assets` e desloca offsets) → texturas de prompt
  (`04_textures/ui`, atlas inline) → rótulos de cena (`level*`) → falas de cena
  → literais do DLL/metadado → `prefab_props` (`.assets` inline; `level*`
  in-place) → diff/`replace_file` → `validate_patch`.
- **Créditos:** `project.json -> credits` + `core/credits.json` (fonte única);
  ferramentas usadas fora do MCP entram por `registerProjectTool` ou
  `05_review/credits_extra.json` (`extraTools` no instalador).

## 4. Diagnóstico rápido

| Sintoma | Primeira checagem |
| --- | --- |
| Texto em inglês numa tela | superfície mapeada? (`kind` no manifesto) — cena, `.assets`, DLL ou tabela `zh/en/ja` |
| `missed` em todas as cenas | jogo já patchado: reinjetar precisa dos originais (`Steam → Verificar integridade`) |
| `overflow` | slot menor que a tradução: encurtar + `promote_fix` para o padrão |
| Acento com vão/ausente | `validate_patch` → `fontMetricDrift`/`fontCoverage`: bitmap ou TTF? rodar `patch_font` |
| `pendingNotInjected` | `injected: false` no manifesto: ver se é `replace_file` (confere MD5) ou superfície sem leitor |

## 5. Detalhes por superfície (o porquê das regras)

### 5.1 Rótulo `UILabel` dentro de `.assets` (prefab)

- Lê os `03_translated/*.jsonl` cuja `table` termina em `.assets` e injeta por
  **`id`** (offset da extração), não por texto — `--all-matches` num `.assets` de
  767 MB atingiria textos iguais em tabelas de outro idioma.
- Roda **antes** do `patch_font`: o atlas embutido muda o tamanho do objeto de
  fonte e desloca todos os offsets seguintes.
- Exige `sizePreserved` e `overflow == 0`; marca o registro no
  `build_manifest.json` (`injected: true`, `injectedBy: offset_patch`) e emite
  `I_ASSETS_LABELS`.
- A auditoria lê as listas de opções (`photo_option_lists`) dos `path_id` citados,
  procura o slot pelo texto da tradução (`slot_by_text`, com `file_paths` cobrindo
  `.assets` e `level*`) quando o offset envelheceu e, com `--sync-manifest`,
  promove `injected: false` → `true` quando o binário comprova o texto
  (`structure.syncedInjected`). Isso zera `pendingNotInjected` sem fingir injeção:
  opção do Modo Foto com PT igual à origem nunca teve o que reescrever.

### 5.2 Acento: glifo ausente x métrica de célula CJK

- **Bitmap** (`m_CharacterRects` + `Texture2D`): a fonte asiática pode registrar o
  acentuado com célula vazia (glifo "presente" sem pixel) ou desenhá-lo com
  `advance`/`vert.x` de célula CJK — abre vão ("Ess ê ncia") ou buraco ("Dem nio").
- **TTF** (`m_FontData`): `hmtx` guarda `á é í ó ú`/`à ê ü` com avanço de 1 em
  (~2× o da letra base) e bearing deslocado; o glifo sai centrado na célula
  ("atr á s", "fam í lia", "Disc í pulo"). `ã/â/ç` costumam já estar em 0,5 em —
  por isso só parte dos acentuados quebra.
- **Correção** (`patch_font --rebuild-accents`, ou `project.json:
  fontRebuildAccents`): bitmap tem o glifo redesenhado com a métrica da base;
  TTF tem o contorno deslocado pelo delta do bearing e o `hmtx` reescrito
  (`normalize_ttf_metrics`). Idempotente. Só entra acento que avança **≥1,5×** a
  base: bearing próprio de fonte latina (Arial `í` 569 x `i` 455) é desenho, não
  defeito.
- **Defeitos já corrigidos no injetor** (v0.18.1): célula vazia contava como
  presente (agora a tinta é medida, `blank` no relatório); `uv.y` gravado espelhado
  (`H - (y + h)`) punha o glifo fora da célula (correto: `H - y` + altura negativa);
  atlas estreito recebia tudo numa linha e `uv.x` passava de 1 (empacotador quebra
  linha, `layout_rows`). O atlas modificado é **embutido** no `.assets`
  (`inline_texture` zera `m_StreamData`), porque o `.resS` (3,8 GB) não viaja no
  pacote.
- **Glifo deitado/cabeça para baixo no jogo (v0.31.1):** esta família de fontes
  bitmap guarda o glifo **rotacionado 90°** no atlas e com `flipped = True`
  (conferido lendo `m_CharacterRects` e o bitmap: célula com largura = altura do
  glifo). Injetar em pé e com `flipped = False` deixava todo acentuado deitado
  ("ch8o" em vez de "chão"); só as letras com acento quebravam porque as demais
  vêm do atlas original. O injetor agora grava a célula girada
  (`rotate(90, expand=True)`), usa `uv.width/height` da célula girada,
  `vert.width/height` da medida na tela, alinha `vert.y` ao fundo da tinta da
  letra base e marca `flipped = True`. Verificação: desrotacionar a célula do
  atlas (90° CW) tem de ler o glifo certo.
- **`fontExtraAssets`** (`project.json`): nem toda `Font` mora no `resources.assets`
  — Bloody Spell tem `LUBIANJIANTI_big26` (menu) e `load` (carregamento) em
  `sharedassets1/2.assets`. Cada arquivo listado é copiado do pristino, recebe
  `patch_font` e viaja inteiro (`--full-file`), porque o atlas embutido muda o
  tamanho.
- **Varredura (`patch_font --scan`)**: percorre todos os `.assets` do jogo
  (resources, `sharedassets*`, `level*`) e devolve, por fonte, tipo, `missing`,
  `blank` e `metricDrift`/`maxRatio`. No Bloody Spell: 210 arquivos, 42 fontes em 8
  arquivos (`level*` não define `Font`); `GameServer_Data/` é o servidor dedicado e
  não renderiza UI.
- **Fonte fora do `resources.assets`**: `fontExtraAssets` lista o arquivo (custa o
  `.assets` inteiro no pacote) e `fontDonors` escolhe o doador **por arquivo** — um
  TTF do próprio jogo mantém o estilo (menu caligráfico com Arial fica evidente).
  Menu da oficina do Bloody Spell: `迷你简雪君` em `sharedassets0.assets`.
- **Métrica depois do merge**: o glifo mesclado herda o `hmtx` do doador; se o
  doador é CJK, o acento volta com 1 em. `patch_ttf_font` normaliza **de novo**
  após o merge (`metricDriftMerged`) — só o avanço denuncia, o contorno é do doador.
- **`validate_patch`** mede presença (`fontCoverage`) **e** métrica
  (`accent_metric_drift` → `artifact.fontMetricDrift`, issue `font-metric-drift` /
  `W_FONT_METRIC_DRIFT`); glifo presente com métrica errada não passa mais.

- **Célula vazia (v0.20.1):** `cmap` com o acentuado e contorno vazio também é
  glifo ausente — `STXINGKA`/`STXINWEI` do jogo listam `ô/ã/â/ç/õ` assim. O merge
  só aceita doador cujo glifo desenha, usa as outras fontes do `.assets` (ARIAL)
  como reserva e refaz o glifo vazio do alvo; `validate_patch` devolve
  `fontCoverage.blankGlyphs` quando a letra sai em branco.

### 5.3 Tabela de UI `zh`/`en`/`ja` no `resources.assets`

- Layout: `[u32 len][chave][pad4][0][0][count]` + strings `u32 len + utf8 + pad4`.
  Com o jogo em inglês, traduzir só a coluna ZH não muda a tela.
- `scripts/unity-l10n-table.py dump|apply --column 1` a partir de
  `05_review/ui_table_pt.json` (mapa **do projeto**). A reescrita preserva o
  tamanho do objeto (padding), então a coluna pode crescer sem deslocar offsets —
  não abreviar (`Contr.`, `Inim.`) para caber. Chave sem tradução fica em inglês.
- **Célula de lista de controles/ajustes é de uma linha só:** o valor com espaço
  quebra em duas linhas e o `UILabel` corta a segunda pela altura da linha
  (`Zoom` mostrava `Zoom da`). Nessas linhas use **palavra única** (`Zoom`,
  `Câmera`), não frase; textos longos só onde a célula tem altura para duas
  linhas.

### 5.4 Literais do `Assembly-CSharp.dll` (heap `#US`)

- Dicas de carregamento (`Tip: …`), popup de sync e atalhos (`' Next`/`' End`) são
  literais C# UTF-16; `scripts/unity-dll-strings.py list|apply` reescreve no
  **mesmo tamanho** (o `ldstr` é offset absoluto: crescer desloca todos os
  seguintes; a sobra vira espaço) a partir de `05_review/dll_strings_pt.json`, e
  `apply` recusa tradução mais longa e confere relendo (`verify`).
- **Aba montada em runtime usa o literal, não o rótulo da cena:** as abas do
  editor da Oficina (`'.试炼场'`, `'对白'`, `'音效'`) são montadas pelo código a
  partir do literal do DLL; o rótulo homônimo de `level0` já traduzido ("Falas")
  não muda a aba, que segue em ZH. Traduza o **literal** — sendo maior que o
  original, ele passa pela realocação abaixo.
- O `build_offset_patch` copia o DLL pristino, aplica o mapa no build e roda
  `patch_font` no `.assets` (o atlas inline faz o arquivo crescer ~79 MB e ele
  viaja inteiro como `replace_file`).
- O emit **recusa** origem não pristina (sonda ZH × traduzido; status
  `ja-traduzido`/`duvidoso`/`irreconhecivel` → exit 3 sem manifesto); `--force`
  gera e marca `forced: true`.

- **Literal maior que o original (v0.21.0):** o token `ldstr` guarda o offset no
  heap `#US`, então crescer um literal desloca todos os seguintes. `apply` realoca:
  a tradução nova vira entrada `#US` na folga de outra tradução encurtada (que
  deixa de ser preenchida com espaços) e os operandos `ldstr` antigos apontam para
  ela (`relocated`/`compacted`). Sem folga: `noRoom`, literal preservado.
- **Remount do `#US` restrito a operandos `ldstr` (pós-v0.40.0, 25/12/2026):**
  a varredura ampla de tokens (todo byte `0x70`) reescrevia também dados dentro
  do `#~`/`#Strings` e quebrou `List<string>.RemoveRange` (`MissingMethodException`
  em `UI_SettingDetail.InitSetting()`; menu de configurações com "Idioma"/"高"
  cozidos da cena). `apply` agora só troca o token imediatamente após o opcode
  `ldstr` (`0x72`), em seções `IMAGE_SCN_CNT_CODE`, fora dos streams de
  metadados (`pe_sections`), e exige após gravar `#~/#Strings/#GUID/#Blob`
  idênticos ao pristino, mesmo nº de entradas no heap e todo `ldstr` dentro do
  heap novo. Diagnóstico: `MissingMethodException` no log do jogo + conferir
  `#Strings` do DLL em UTF-16 pelo nome real do método.

- **Imagem de tela inteira em `sharedassets*.assets` (v0.22.0):** créditos e
  telas com texto assado não estão no `resources.assets`; liste o arquivo em
  `project.json` → `textureExtraAssets` e ponha o PNG em `04_textures/ui/`
  (mesmo nome da `Texture2D`, mesma resolução). O override roda **depois** do
  `patch_font`, que reescreve esses mesmos `.assets`.

### 5.5 Texto desenhado na textura (prompts de interação)

- `jianqi*`/`qiehuan*`/`fuhuo*` (700×180), `jieshu*` (137×46) e
  `zhongjieji*`/`zhongjiejipc_en`/`zhongjieji_en` (999×338) em
  `resources.assets` são os avisos ao lado da tecla: "Hold down [E] to pick up",
  "Hold down [E] to end the enemy", "to sell/revive", "[Q] End". Varrer `.assets`,
  DLL, `TextAsset`, UITable, StreamingAssets e `level*` não acha nada: o texto está
  **assado na imagem**.
- Receita: exporte a `Texture2D`, recorte o ícone da tecla com folga (6 px), apague
  o resto e redesenhe o PT em Segoe UI Light branca (contorno 1 px cinza, sombra
  1 px), deixando 26 px de respiro de cada lado do ícone. Salve em
  `04_textures/ui/<NomeDaTexture2D>.png` na **resolução original** — o override
  recusa tamanho diferente.
- `scripts/unity-texture-override.py --assets … --dir … --apply --json …` casa por
  `m_Name`, grava `tex.image` e zera `m_StreamData` (atlas inline: sem isso o PNG é
  ignorado, o pixel continua vindo do `.resS`, que não viaja no pacote).
- Família pequena (137×46) de aviso de tecla: `xiayiju*`/`jieshu*` ("Next"/
  "End"/"下一句"/"结束"). A palavra começa **colada** na tecla: o recorte do ícone
  leva 6 px de folga à esquerda mas **1 px à direita**, senão sobra um pedaço do
  glifo original ao lado da tecla.
- O ícone não separa por cor/alfa (foto translúcida): meça a caixa à mão uma vez e
  guarde no gerador — `jieshu*` `(2,48,1,45)`, variantes `pc` `(286,390,44,147)`,
  console `(283,399,50,140)`.
- Confira abrindo o PNG do build ao lado do original exportado (`preview` lado a
  lado); aplicar no jogo só depois, com `restore_all` + `apply` do manifesto.

### 5.6 Nomes de enum do metadado .NET (heap `#Strings`)

- Nem todo texto da UI é literal `#US`. Nome de controle exibido pela dica do
  tutorial (`Ataque leve: LeftButton (tecla Action3)`) vem de
  `InputControlType.ToString()`: o C# lê o **nome do membro no metadado**, na heap
  `#Strings`, e o `#US` do arquivo não tem esse literal — traduzir tudo não muda
  o rótulo.
- **Restrição:** as referências do metadado guardam **offset** dentro da heap,
  então só cabe substituição do MESMO tamanho em bytes (nome menor é preenchido
  com espaço). Nome maior é recusado (`tooLong`); não há realocação de metadado.
- **Receita:** `project.json -> dllMetadata: ["<caminho relativo>"]` +
  `05_review/dll_metadata_pt.json` (`{"<arquivo>": {"<antigo>": "<novo>"}}`). O
  `build_offset_patch` copia o pristino do `_backup_jogo_original` para
  `06_build/patch`, roda `scripts/unity-dll-metadata.py apply` e o arquivo entra
  no pacote como diff de bytes. A etapa é idempotente (rodar de novo sobre o já
  renomeado devolve `unchanged`) e emite `I_DLL_METADATA`.
- **No Bloody Spell:** `InControl.dll` → `LeftButton` `Bot. esq. `,
  `RightButton` `Bot. dir.  `, `MiddleButton` `Bot. meio.  `; sem isso o tutorial
  mostra `LeftButton × 3` mesmo com o `#US` todo em PT.
- **Verificação:** `unity-dll-metadata.py selftest` (heap sintético) e, no jogo,
  o nome antigo não pode mais existir no arquivo.
