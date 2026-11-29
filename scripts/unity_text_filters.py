#!/usr/bin/env python3
"""Filtros de texto compartilhados pelos extratores Unity.

`unity-extract.py` tem hífen no nome (não importável como módulo), mas os
mesmos critérios de "isto é texto de jogo" são usados por
`unity-extract-all.py` e `unity-scene-labels.py`. Aqui eles vivem num módulo
normal; `unity-extract.py` reexporta os nomes para não quebrar quem importa o
script via `importlib`.
"""
from __future__ import annotations

import re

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
