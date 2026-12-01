# Capacidades da engine Unity

Catálogo de consulta rápida: **sintoma/superfície no jogo → tool ou script →
como funciona / restrição**. Universais em `core/CAPABILITIES.md`.

## 1. Superfícies de texto

| Superfície (sintoma) | Tool / script | Como funciona | Restrição |
| --- | --- | --- | --- |
| `TextAsset` XML/JSON/CSV (`Dialog_en.xml`) | `plan_extraction` → `scripts/unity-extract-all.py`, `unity-textasset-patch.py` | extrai por nó/campo e reinjeta XML compacto com o **mesmo tamanho** (padding de espaços) | tradução maior que o slot = `overflow`; encurtar ou normalizar |
| `UITable` `MonoBehaviour` (chave → idioma) | `scripts/monobehaviour_table.py` (`build_translation_patch`) | localiza tabela, extrai coluna e reescreve valores | tamanho do objeto preservado; layout de outro jogo exige parser novo |
| Tabela de localização `zh/en/ja` com o jogo em **inglês** | `scripts/unity-l10n-table.py` + `05_review/ui_table_pt.json` | `dump` lista chaves; `apply --column 1` reescreve a coluna EN | mapa é **do projeto**; a coluna pode crescer sem deslocar offsets (objeto é recriado) |
| Rótulo `UILabel` serializado em cena (`level*`) | `scripts/unity-scene-labels.py --scene-labels` (extrai) / `--all-matches` (reinjeta no build) | slot `u32 + utf-8`; build re-deriva o offset pelo texto de origem e grava `id` de volta | tamanho da cena fixo; duplicata com tradução diferente = `W_SCENE_LABEL_CONFLICT` |
| Dica de carregamento (`提示 …`) em cena | `scripts/unity-scene-labels.py` com `--no-tips` para desligar | mesmo slot de cena, `kind=loading-tip` → `03_translated/loading_tips.jsonl` | reinjetada com padding, sem crescer a cena |
| Lista de opções em `MonoBehaviour` (Modo Foto: pose/dança/música/cor) | `scripts/photo_option_lists.py` | entradas `u32 + utf-8 + pad4 + 12 B`, `kind=photo-option` | objeto `UITable` é ignorado (mesma forma, já sai pela tabela) |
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
desloca offsets) → 3. rótulos de cena (`level*`) → 4. literais do DLL → 5. diff /
`replace_file` → 6. `validate_patch`.

## 4. Diagnóstico rápido

| Sintoma | Primeira checagem |
| --- | --- |
| Texto em inglês numa tela | superfície mapeada? (`kind` no manifesto) — cena, `.assets`, DLL ou tabela `zh/en/ja` |
| `missed` em todas as cenas | jogo já patchado: reinjetar precisa dos originais (`Steam → Verificar integridade`) |
| `overflow` | slot menor que a tradução: encurtar + `promote_fix` para o padrão |
| Acento com vão/ausente | `validate_patch` → `fontMetricDrift`/`fontCoverage`: bitmap ou TTF? rodar `patch_font` |
| `pendingNotInjected` | `injected: false` no manifesto: ver se é `replace_file` (confere MD5) ou superfície sem leitor |
