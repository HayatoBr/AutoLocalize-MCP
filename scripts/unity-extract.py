#!/usr/bin/env python3
"""Extrai strings localizaveis de arquivos .assets Unity (raw, por objeto).

Uso: tools/env/Scripts/python.exe scripts/unity-extract.py <arquivo.assets> <saida.jsonl>
Saida JSONL por linha: {file, path_id, type, data_off, strlen, lang, text}
Funciona mesmo com typetree stripped (ex: Gedonia / Unity 2019.4).

Cobertura total (licoes do Gedonia):
- Mantem single-words de UI ("Options", "Quit") salvo se identificador tecnico.
- Segunda passada UTF-16LE (strings .NET/managed).
- lang: en/ru/zh/ja/es (o passo de traducao filtra por lang — classificar
  errado = texto perdido).
"""
import json
import os
import re
import struct
import sys

import UnityPy

# Identificador tecnico, nao texto de jogo: "Assets/Prefabs/x", "GUID:abc",
# "MyScene__x12_z34.unity", "ShaderGraph/..", "InspectorTitle", paths, exts.
TECHNICAL_RE = re.compile(
    r"^(?:[A-Za-z0-9_./\\:$@ -]{2,128})$"
)
EXT_RE = re.compile(r"\.(unity|prefab|asset|controller|anim|mat|shader|png|wav|mp3|fbx|ttf|cs|dll)$", re.I)


def is_technical(t: str) -> bool:
    if "__" in t and re.search(r"__x-?\d+_z-?\d+", t):
        return True  # coordenada de cena do Streamer — traduzir corrompe
    if EXT_RE.search(t):
        return True
    if "/" in t or "\\" in t:
        return True
    if not re.fullmatch(r"[A-Za-z0-9_./\\:$@ -]{2,128}", t or ""):
        return False  # tem pontuacao/texto livre -> nao e identificador
    if " " in t:
        return False  # frase com espaco nao e identificador
    if len(t) > 40:
        return False
    # single token curto sem espaco: tecnico (camelCase/PascalCase/snake/CONST)
    if re.fullmatch(r"[A-Za-z0-9_@$]+", t):
        if "_" in t or re.search(r"[a-z][A-Z]", t) or t == t.upper() or t == t.lower():
            # "save_game", "SaveGame", "SAVE_GAME", "savegame"? ultimo e ambiguo:
            # minusculo puro curto pode ser label real ("quit") -> so descarta
            # se parecer path/classe (tem maiuscula interna, _ ou e CONST).
            if t == t.lower() and "_" not in t:
                return len(t) <= 3  # "ok", "ui": tecnico; "quit": mantem
            return True
    return False


def looks_like_text(s: bytes) -> bool:
    if len(s) < 4:
        return False
    try:
        t = s.decode("utf-8")
    except UnicodeDecodeError:
        return False
    if not t.strip():
        return False
    letters = sum(1 for c in t if c.isalpha() or c in " '\"-.,!?():;%")
    # exige maioria de caracteres "de texto" e ao menos 3 letras
    if letters < len(t) * 0.7:
        return False
    if sum(1 for c in t if c.isalpha()) < 3:
        return False
    if "\x00" in t:
        return False
    return True


def lang_of(t: str) -> str:
    if re.search(r"[\u0400-\u04FF]", t):
        return "ru"
    if re.search(r"[\u3040-\u30FF]", t):
        return "ja"  # kana decide (kanji sozinho e ambiguo com zh)
    if re.search(r"[\u4E00-\u9FFF]", t):
        return "zh"
    if re.search(r"[¡¿ñÑ]", t):
        return "es"
    return "en"


def keep(t: str) -> bool:
    """Texto de jogo? Rejeita so identificador tecnico."""
    if len(t) < 3:
        return False
    if is_technical(t):
        return False
    return True


def sweep_utf8(raw: bytes):
    """Gera (pos, text) das strings length-prefixed UTF-8 (u32 LE + pad 4)."""
    pos, L = 0, len(raw)
    while pos + 4 <= L:
        (ln,) = struct.unpack_from("<I", raw, pos)
        if 4 <= ln <= 2000 and pos + 4 + ln <= L:
            s = raw[pos + 4 : pos + 4 + ln]
            nxt = pos + 4 + ln
            nxt += (4 - nxt % 4) % 4
            if looks_like_text(s):
                yield pos + 4, s.decode("utf-8")
            pos = nxt if nxt > pos else pos + 1
        else:
            pos += 1


def sweep_utf16le(raw: bytes):
    """Gera (pos, text) de runs UTF-16LE legiveis (>=4 chars, sem nul duplo)."""
    # run de pares [char-ascii][0x00]; exige letra a cada ~par e fim alinhado
    for m in re.finditer(rb"(?:[\x20-\x7e\xc0-\xff]\x00){4,200}", bytes(raw)):
        chunk = m.group(0)
        if len(chunk) < 8 or len(chunk) % 2:
            continue
        try:
            t = chunk.decode("utf-16-le")
        except UnicodeDecodeError:
            continue
        if not t.strip():
            continue
        if sum(1 for c in t if c.isalpha()) < 3:
            continue
        yield m.start(), t.strip()


def extract(assets_path: str, out_path: str) -> dict:
    env = UnityPy.load(assets_path)
    sf = env.file
    n_obj = 0
    n_str = 0
    seen_texts = set()
    with open(out_path, "w", encoding="utf-8") as f:
        for obj in sf.objects.values():
            n_obj += 1
            try:
                raw = obj.get_raw_data()
            except Exception:
                continue
            for pos, t in sweep_utf8(raw):
                if keep(t) and t not in seen_texts:
                    seen_texts.add(t)
                    f.write(json.dumps({
                        "file": assets_path,
                        "path_id": obj.path_id,
                        "type": obj.type.name,
                        "data_off": pos,
                        "strlen": len(t.encode("utf-8")),
                        "lang": lang_of(t),
                        "text": t,
                    }, ensure_ascii=False) + "\n")
                    n_str += 1
            for pos, t in sweep_utf16le(raw):
                if keep(t) and t not in seen_texts:
                    seen_texts.add(t)
                    f.write(json.dumps({
                        "file": assets_path,
                        "path_id": obj.path_id,
                        "type": obj.type.name,
                        "data_off": pos,
                        "strlen": len(t),
                        "encoding": "utf-16le",
                        "lang": lang_of(t),
                        "text": t,
                    }, ensure_ascii=False) + "\n")
                    n_str += 1
    return {"objects": n_obj, "strings": n_str, "unique": len(seen_texts)}


if __name__ == "__main__":
    args = sys.argv[1:]
    slug = ""
    if "--project-slug" in args:
        i = args.index("--project-slug")
        slug = args[i + 1] if i + 1 < len(args) else ""
        del args[i:i + 2]
    if not args:
        print("Uso: unity-extract.py <arquivo.assets> [saida.jsonl] [--project-slug S]", file=sys.stderr)
        sys.exit(1)
    src = args[0]
    dst = args[1] if len(args) > 1 else ""
    if not dst:
        if not slug:
            print("informe a saida .jsonl ou --project-slug", file=sys.stderr)
            sys.exit(1)
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import project_paths as pp  # noqa: E402
        dst = os.path.join(pp.project_paths(slug)["extracted"], os.path.splitext(os.path.basename(src))[0] + ".jsonl")
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    stats = extract(src, dst)
    print(f"OK objects={stats['objects']} strings={stats['strings']}")
