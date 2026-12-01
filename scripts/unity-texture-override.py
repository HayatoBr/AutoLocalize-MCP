#!/usr/bin/env python3
"""unity-texture-override.py — troca texturas de UI por PNGs do projeto.

Alguns textos do jogo não estão em string nenhuma: são **imagens** com o texto
desenhado (prompts "Hold down [E] to pick up", "End", "prev/next"). O extractor
não os vê, então eles ficam sempre no idioma original mesmo com o resto traduzido.

Convenção: `projects/<slug>/04_textures/ui/<NomeDaTexture2D>.png` substitui a
`Texture2D` de mesmo `m_Name` no `.assets` do build — mesma resolução, mesma
posição do ícone da tecla, só as palavras mudam. O atlas passa a ser inline
(`m_StreamData` zerado), porque o `.resS` não viaja no pacote.

Uso:
    py -3 scripts/unity-texture-override.py --assets 06_build/patch/X/resources.assets \
        --dir projects/<slug>/04_textures/ui --apply --json report.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
from datetime import datetime, timezone

try:
    import UnityPy
except Exception:  # pragma: no cover
    UnityPy = None

try:
    from PIL import Image
except Exception:  # pragma: no cover
    Image = None

TEXTURE_TYPES = ("Texture2D",)


def load_env(path: str):
    res = path + ".resS"
    return UnityPy.load(path, res) if os.path.exists(res) else UnityPy.load(path)


def inline_texture(tex) -> bool:
    sd = getattr(tex, "m_StreamData", None)
    if sd is None:
        return False
    if not getattr(sd, "path", "") and not getattr(sd, "size", 0):
        return False
    try:
        sd.path = ""
        sd.offset = 0
        sd.size = 0
    except Exception:
        return False
    return True


def save_assets(sf, out_path: str) -> dict:
    data = sf.save()
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    backup = ""
    if os.path.exists(out_path):
        backup = out_path + ".bak"
        shutil.copy2(out_path, backup)
    with open(out_path, "wb") as fh:
        fh.write(data)
    return {"path": out_path, "bytes": len(data),
            "md5": hashlib.md5(data).hexdigest(), "backup": backup}


def process_asset(assets_path: str, overrides: dict, report: dict, apply: bool) -> bool:
    """Aplica os overrides existentes neste .assets; devolve True se gravou."""
    env = load_env(assets_path)
    files = [f for f in env.files.values() if hasattr(f, "objects")]
    if not files:
        report["warnings"].append(f"{os.path.basename(assets_path)}: sem SerializedFile")
        return False
    sf = files[0]
    changed = False
    for obj in list(sf.objects.values()):
        if obj.type.name not in TEXTURE_TYPES:
            continue
        try:
            tex = obj.read()
        except Exception as exc:
            report["warnings"].append(f"Texture2D {obj.path_id}: {exc}")
            continue
        name = str(getattr(tex, "m_Name", "") or "")
        if name not in overrides:
            continue
        path = overrides[name]
        img = Image.open(path)
        if img.mode != "RGBA":
            img = img.convert("RGBA")
        old = None
        try:
            old = list(tex.image.size)
        except Exception:
            old = None
        if old and tuple(old) != img.size:
            report["warnings"].append(
                f"{name}: tamanho {img.size} difere do original {tuple(old)}")
            continue
        entry = {"name": name, "pathId": obj.path_id, "size": list(img.size),
                 "file": os.path.basename(path), "asset": os.path.basename(assets_path)}
        report["textures"].append(entry)
        report["found"].add(name)
        if not apply:
            continue
        try:
            tex.image = img
            inline_texture(tex)
            tex.save()
            changed = True
            report["applied"].append(entry)
        except Exception as exc:
            report["warnings"].append(f"{name}: falha ao gravar ({exc})")
    if changed:
        report["files"].append(save_assets(sf, assets_path))
    return changed


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Troca Texture2D por PNG do projeto (prompts de UI e telas de imagem).")
    ap.add_argument("--assets", required=True, action="append",
                    help=".assets alvo; repita a opção para varrer mais de um arquivo")
    ap.add_argument("--out-dir", default="")
    ap.add_argument("--dir", required=True, help="pasta com <NomeDaTexture2D>.png")
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--json", default="")
    args = ap.parse_args(argv)

    report = {"ok": True, "tool": "texture_override", "assets": list(args.assets), "dir": args.dir,
              "apply": bool(args.apply), "textures": [], "applied": [], "missing": [],
              "unused": [], "warnings": [], "found": set(), "files": []}
    if UnityPy is None or Image is None:
        report["ok"] = False
        report["warnings"].append("UnityPy/Pillow indisponível")
        if args.json:
            with open(args.json, "w", encoding="utf-8") as fh:
                json.dump(report, fh, indent=1, ensure_ascii=False, default=list)
        print(json.dumps(report, ensure_ascii=False, default=list))
        return 2
    if not os.path.isdir(args.dir):
        report["ok"] = False
        report["warnings"].append("pasta de texturas ausente")
        print(json.dumps(report, ensure_ascii=False, default=list))
        return 1

    overrides = {}
    for name in sorted(os.listdir(args.dir)):
        if name.lower().endswith(".png"):
            overrides[os.path.splitext(name)[0]] = os.path.join(args.dir, name)
    if not overrides:
        report["ok"] = False
        report["warnings"].append("nenhum PNG em " + args.dir)
        print(json.dumps(report, ensure_ascii=False, default=list))
        return 1

    for assets_path in args.assets:
        if not os.path.exists(assets_path):
            report["warnings"].append(f"{os.path.basename(assets_path)}: arquivo ausente")
            continue
        process_asset(assets_path, overrides, report, bool(args.apply))

    encontrados = report.pop("found")
    report["missing"] = sorted(set(overrides) - encontrados)
    report["unused"] = list(report["missing"])
    report["generatedAt"] = datetime.now(timezone.utc).isoformat()
    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1, ensure_ascii=False)
    print(json.dumps({"ok": report["ok"], "apply": report["apply"],
                      "applied": [t["name"] for t in report["applied"]],
                      "missing": report["missing"], "warnings": report["warnings"][:5]},
                     ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
