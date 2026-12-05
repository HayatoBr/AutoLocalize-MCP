#!/usr/bin/env python3
"""unity-dll-metadata.py — renomeia nomes de enum no metadado .NET (heap #Strings).

Por que existe: parte do texto que o jogador lê não é literal `#US`. Nome de
controle exibido pela dica do tutorial ("Ataque leve: LeftButton (tecla Action3)")
sai de `InputControlType.ToString()`: o C# lê o nome do **metadado**, na heap
`#Strings`. O `unity-dll-strings.py` não alcança essa heap e o `#US` do arquivo
não tem esse literal, então sem esta etapa o rótulo continua em inglês mesmo com
todo o texto traduzido.

Restrição: as referências do metadado guardam **offset** dentro da heap, então só
cabe substituição do MESMO tamanho em bytes (o nome novo é preenchido com espaço
quando for menor). Nome maior é recusado — não há realocação de metadado aqui.

Mapa (`05_review/dll_metadata_pt.json`), por caminho relativo à pasta do jogo:

    {
      "BloodySpell_Data/Managed/InControl.dll": {
        "LeftButton": "Bot. esq. ",
        "RightButton": "Bot. dir.  "
      }
    }

Uso:
  python scripts/unity-dll-metadata.py apply --dll pristine.dll --out patch.dll \\
      --map 05_review/dll_metadata_pt.json \\
      --rel BloodySpell_Data/Managed/InControl.dll --json relatorio.json
  python scripts/unity-dll-metadata.py selftest

O arquivo de saída é sempre o pristino renomeado: rodar de novo sobre o já
renomeado devolve `unchanged` (idempotente), e a etapa do build copia o pristino
do backup antes de chamar, então um rebuild limpo nunca volta ao inglês.
"""
from __future__ import annotations

import argparse
import json
import os
import sys


def load_map(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict):
        raise ValueError("mapa precisa ser um objeto {caminho: {antigo: novo}}")
    return data


def find_occurrences(data: bytes, name: bytes) -> list:
    """Ocorrências do nome com as fronteiras NUL (string da heap #Strings)."""
    out = []
    i = 0
    while True:
        i = data.find(name, i)
        if i < 0:
            return out
        before = data[i - 1] if i > 0 else 0
        after = data[i + len(name)] if i + len(name) < len(data) else 0
        out.append({"offset": i, "bounded_before": before == 0, "bounded_after": after == 0})
        i += 1


def apply_renames(data: bytes, renames: dict) -> dict:
    """Aplica os renomes no mesmo tamanho; devolve bytes + relatório (sem gravar)."""
    applied, unchanged, too_long, missing, ambiguous = [], [], [], [], []
    out = data
    for old, new in renames.items():
        old_b = str(old).encode("utf-8")
        new_b = str(new).encode("utf-8")
        if len(old_b) != len(new_b):
            too_long.append({"old": old, "new": new,
                             "detail": f"{len(new_b)} bytes contra {len(old_b)} do original"})
            continue
        hits = find_occurrences(out, old_b)
        if hits:
            names = [h for h in hits if h["bounded_before"] and h["bounded_after"]]
            if len(names) != 1:
                ambiguous.append({"old": old, "hits": len(hits), "bounded": len(names)})
                continue
            off = names[0]["offset"]
            out = out[:off] + new_b + out[off + len(old_b):]
            applied.append({"old": old, "new": new})
            continue
        # Já renomeado (idempotência): o nome novo está na heap e o antigo não.
        if find_occurrences(out, new_b):
            unchanged.append({"old": old, "new": new})
        else:
            missing.append(old)
    problems = too_long + ambiguous
    return {"data": out, "applied": applied, "unchanged": unchanged,
            "tooLong": too_long, "missing": missing, "ambiguous": ambiguous,
            "ok": not problems and not missing}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Renomes de metadado .NET (heap #Strings).")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_apply = sub.add_parser("apply", help="aplica o mapa num DLL pristino")
    p_apply.add_argument("--dll", required=True)
    p_apply.add_argument("--out", required=True)
    p_apply.add_argument("--map", required=True)
    p_apply.add_argument("--rel", default="", help="caminho relativo usado como chave do mapa")
    p_apply.add_argument("--json", default="", help="grava o relatório neste arquivo")
    p_apply.add_argument("--dry-run", action="store_true")
    sub.add_parser("selftest", help="testa os renomes com um heap sintético")

    args = parser.parse_args(argv)

    if args.cmd == "selftest":
        sample = b"\x00KeyCode\x00LeftButton\x00RightButton\x00MiddleButton\x00NegativeX\x00"
        res = apply_renames(sample, {"LeftButton": "Bot. esq. ",
                                     "RightButton": "Bot. dir.  ",
                                     "MiddleButton": "Bot. meio.  "})
        again = apply_renames(res["data"], {"LeftButton": "Bot. esq. "})
        good = bool(res["ok"] and len(res["applied"]) == 3
                    and b"LeftButton" not in res["data"]
                    and b"Bot. esq. " in res["data"]
                    and b"NegativeX" in res["data"]
                    and again["ok"] and not again["applied"] and again["unchanged"])
        big = apply_renames(sample, {"LeftButton": "Botao esquerdo"})
        if not big["tooLong"]:
            good = False
        print(json.dumps({"ok": good, "renamed": len(res["applied"]),
                          "idempotent": bool(again["unchanged"]),
                          "rejectsLonger": bool(big["tooLong"])}, ensure_ascii=False))
        return 0 if good else 1

    mapa = load_map(args.map)
    key = args.rel.replace("\\", "/")
    renames = mapa.get(key)
    if renames is None:
        # mapa com uma única entrada e caminho não informado: usa a única chave
        if len(mapa) == 1 and not key:
            key, renames = next(iter(mapa.items()))
        else:
            print(json.dumps({"ok": False, "error": f"{key or '(sem --rel)'} não está no mapa",
                              "known": sorted(mapa)}, ensure_ascii=False))
            return 2
    data = open(args.dll, "rb").read()
    res = apply_renames(data, renames)
    report = {"ok": res["ok"], "file": key, "dll": args.dll, "out": args.out,
              "bytes": len(data), "applied": len(res["applied"]),
              "unchanged": len(res["unchanged"]), "renames": res["applied"],
              "tooLong": res["tooLong"], "missing": res["missing"],
              "ambiguous": res["ambiguous"], "dryRun": bool(args.dry_run)}
    if res["ok"] and not args.dry_run and res["applied"]:
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        with open(args.out, "wb") as fh:
            fh.write(res["data"])
    elif res["ok"] and not args.dry_run and not res["applied"]:
        # nada a mudar: entrega o pristino como está (sem reescrever bytes)
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        if os.path.abspath(args.out) != os.path.abspath(args.dll):
            with open(args.out, "wb") as fh:
                fh.write(res["data"])
    report["bytesAfter"] = len(res["data"])
    if args.json:
        os.makedirs(os.path.dirname(os.path.abspath(args.json)), exist_ok=True)
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
