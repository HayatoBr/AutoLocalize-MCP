#!/usr/bin/env python3
"""Ajusta propriedades serializadas de componentes de prefab dentro de um .assets.

Texto se traduz por string; posicao/tamanho de um rotulo vive no
``RectTransform``, que nao tem jsonl nenhum. Aqui ele entra como configuracao do
projeto (``05_review/prefab_props.json``): lista de ``{path_id, field, value}``
por tabela. O campo e lido e gravado pelo typetree do UnityPy, e a gravacao so
e aceita se o objeto continuar do mesmo tamanho e se **apenas** os bytes do
campo mudarem — o resto do .assets nao pode ser reescrito de outra forma.

Uso:
  python scripts/unity-prefab-props.py --src a.assets --out b.assets \\
      --values props.json --report report.json

``props.json``: ``[{"path_id": 113045, "field": "m_AnchoredPosition.y", "value": 56.0}]``
(``field`` aceita caminho com ponto; o valor antigo sai no relatorio).
"""
from __future__ import annotations

import argparse
import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def _get_path(tree: dict, field: str):
    partes = [p for p in str(field).split(".") if p]
    alvo = tree
    for parte in partes[:-1]:
        if not isinstance(alvo, dict) or parte not in alvo:
            raise KeyError(field)
        alvo = alvo[parte]
    if not isinstance(alvo, dict) or partes[-1] not in alvo:
        raise KeyError(field)
    return alvo, partes[-1]


def apply_props(sf, props: list) -> dict:
    """Aplica as propriedades e devolve o relatorio (nao grava o arquivo)."""
    applied, missed = [], []
    for prop in props:
        try:
            pid = int(prop["path_id"])
            campo = str(prop["field"])
            valor = prop["value"]
        except (KeyError, TypeError, ValueError):
            missed.append({"prop": prop, "reason": "registro invalido"})
            continue
        obj = sf.objects.get(pid)
        if obj is None:
            missed.append({"path_id": pid, "field": campo, "reason": "objeto nao encontrado"})
            continue
        try:
            antes = bytes(obj.get_raw_data())
            tree = obj.read_typetree()
            ovo, chave = _get_path(tree, campo)
            antigo = ovo[chave]
            ovo[chave] = valor
            salvo = obj.save_typetree(tree)
            depois = bytes(salvo) if salvo is not None else bytes(obj.get_raw_data())
        except KeyError:
            missed.append({"path_id": pid, "field": campo, "reason": "campo nao existe no typetree"})
            continue
        except Exception as exc:  # noqa: BLE001 - relatorio precisa da causa
            missed.append({"path_id": pid, "field": campo, "reason": f"{type(exc).__name__}: {exc}"})
            continue
        mudados = sum(1 for a, b in zip(antes, depois) if a != b)
        # Edicoes relativas ao raw do objeto (indice, byte antigo, byte novo):
        # o main grava so esses bytes no arquivo original, sem re-serializar a
        # cena/.assets (offsets e layout ficam intactos).
        edits = [[i, antes[i], depois[i]] for i in range(min(len(antes), len(depois))) if antes[i] != depois[i]]
        registro = {"path_id": pid, "field": campo, "from": antigo, "to": valor,
                    "size": len(depois), "changedBytes": mudados,
                    "unchangedSize": len(antes) == len(depois),
                    "byteStart": getattr(obj, "byte_start", None),
                    "rawSize": len(antes), "edits": edits}
        # O objeto nao pode crescer e so o campo pode se mexer: um typetree que
        # reescreve o objeto inteiro e recusado antes de chegar ao pacote.
        if len(antes) != len(depois) or mudados > 8:
            registro["reason"] = f"gravacao suspeita ({mudados} bytes, {len(antes)}->{len(depois)})"
            missed.append(registro)
            continue
        applied.append(registro)
    return {"applied": applied, "missed": missed}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Ajusta campos serializados (RectTransform) de um .assets.")
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--values", required=True)
    ap.add_argument("--report", default="")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args(argv)

    import UnityPy

    values = json.load(open(a.values, encoding="utf-8"))
    if isinstance(values, dict):
        values = values.get("values") or []
    env = UnityPy.load(a.src)
    sf = next((x for x in env.files.values() if hasattr(x, "objects")), None)
    if sf is None:
        print("ERRO: .assets sem SerializedFile", file=sys.stderr)
        return 2
    original = os.path.getsize(a.src)
    outcome = apply_props(sf, values)
    report = {"ok": not outcome["missed"], "src": a.src, "out": a.out,
              "values": len(values), "applied": outcome["applied"], "missed": outcome["missed"]}
    if outcome["missed"]:
        report["error"] = "propriedade(s) recusada(s); nada foi gravado"
    else:
        # Grava em disco so os bytes editados de cada objeto, no offset original
        # (cena/.assets nao e re-serializado: tamanho e offsets ficam iguais).
        raw_file = bytearray(open(a.src, "rb").read())
        inplace = True
        for item in outcome["applied"]:
            bs = item.get("byteStart")
            if bs is None or bs < 0 or bs + item["rawSize"] > len(raw_file):
                inplace = False
                break
            for i, old, new in item.get("edits") or []:
                if raw_file[bs + i] != old:
                    inplace = False
                    break
            if not inplace:
                break
        if inplace:
            for item in outcome["applied"]:
                bs = item["byteStart"]
                for i, _old, new in item.get("edits") or []:
                    raw_file[bs + i] = new
            data = bytes(raw_file)
            report["mode"] = "inplace"
        else:
            data = sf.save()
            data = data if isinstance(data, (bytes, bytearray)) else bytes(data)
            report["mode"] = "reserialize"
        os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
        with open(a.out, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        report["bytes"] = len(data)
        report["sizeBefore"] = original
        report["sizePreserved"] = len(data) == original
        # Auditoria: recarrega o artefato e confere cada campo gravado.
        env2 = UnityPy.load(a.out)
        sf2 = next((x for x in env2.files.values() if hasattr(x, "objects")), None)
        conferidos = 0
        for item in outcome["applied"]:
            obj = sf2.objects.get(item["path_id"]) if sf2 else None
            try:
                ovo, chave = _get_path(obj.read_typetree(), item["field"])
                if abs(float(ovo[chave]) - float(item["to"])) <= 1e-4:
                    conferidos += 1
            except Exception:  # noqa: BLE001
                continue
        report["verified"] = conferidos
        report["ok"] = bool(report["ok"]) and conferidos == len(outcome["applied"])
    if a.report:
        os.makedirs(os.path.dirname(os.path.abspath(a.report)), exist_ok=True)
        with open(a.report, "w", encoding="utf-8") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
    if not a.quiet:
        print(json.dumps({k: report[k] for k in ("ok", "values", "missed") if k in report}
                         | {"applied": len(outcome["applied"]), "verified": report.get("verified", 0)},
                         ensure_ascii=False))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
