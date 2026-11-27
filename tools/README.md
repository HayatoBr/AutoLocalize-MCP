# Ferramentas de extração por engine (vendidas na pasta `tools/`)

> O que está BAIXADO aqui funciona offline. Apps GUI grandes e versionados
> (FModel, AssetRipper...) ficam como link + script, porque cada jogo pede
> uma versão — baixar tudo ocuparia GBs à toa.

## Já baixado (pronto para usar)

| Pasta | Ferramenta | Uso |
|---|---|---|
| `renpy/unrpa` | unrpa (Lattyware) | `python unrpa -m -p saida game/archivos.rpa` — extrai `.rpa` |
| `renpy/unrpyc` | unrpyc (CensoredUsername) | `python unrpyc.py script.rpyc` — decompila scripts |
| `godot/GodotPckTool` | GodotPckTool (hhyyrylainen) | lista/extrai `.pck` (compilar: `dotnet build`, ou baixar release) |
| `rpgmaker/RPGMakerDecrypter` | RPG Maker Decrypter (uuksu) | extrai RGSSAD/MV/MZ |
| `unreal/UnrealLocres` | UnrealLocres (akintos) | `.locres` -> CSV/POT (texto traduzível!) |
| `_common/quickbms/quickbms.exe` | QuickBMS 0.12.0 (win) | extrator universal via scripts `.bms` — o "plano B" p/ formatos sem tool pública |
| `env/` | venv Python 3.12 + **UnityPy 1.25.4** | `env/Scripts/python.exe -m UnityPy ...` — lê AssetBundle/`.assets` via script |

## GUI por jogo (baixar a versão do jogo — links oficiais)

- **Unreal:** FModel (https://github.com/4sval/FModel) · UnrealPakTool (https://github.com/allcoolthingsatoneplace/UnrealPakTool) · UAssetGUI (https://github.com/atenfyr/UAssetGUI) · UnrealLocresEditor (https://github.com/Snoozeds/UnrealLocresEditor)
- **Unity:** AssetRipper (https://github.com/AssetRipper/AssetRipper) · AssetStudioMod (https://github.com/astro75/AssetStudioMod)
- **CryEngine:** `.pak` costuma ser ZIP — tente 7-Zip primeiro; senão QuickBMS.

## Sem extrator público? Use o REA

A tool `analyze_unknown_format` gera evidências (magic bytes, entropia,
strings) + receita de parsing em `temp/evidence/`. É exatamente o caso onde o
REA brilha: em vez de chutar, ele documenta o formato com provas e indica o
script QuickBMS / parser sob medida. Configure `REA_MCP_URL` para anexar a
análise profunda.
