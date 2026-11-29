#!/usr/bin/env python3
"""Extracao em lote: varios .assets/level -> um JSONL (append, com resume por arquivo).

TextAsset (XML/CSV/JSON) e MonoBehaviour tabular (UITable) usam leitura estruturada
por campo (table/id/node/field); os demais tipos usam o raw sweep. Strings repetidas
em campos diferentes sao mantidas (o `seen` global so vale para o sweep).

Uso: tools/env/Scripts/python.exe scripts/unity-extract-all.py <lista.txt> [saida.jsonl]
     [--project-slug S] [--types MonoBehaviour,TextAsset] [--ui-lang en]
lista.txt: um caminho de arquivo por linha. Arquivos ja registrados em <saida>.done sao pulados.
Usa os mesmos filtros de scripts/unity-extract.py (import relativo, sem path absoluto).

--scene-labels: as cenas (level*) guardam rotulos de UILabel como u32+utf-8 fora de
TextAsset/MonoBehaviour. Com a flag eles saem como registros canonicos
(table=<cena>, id=0x<offset>, field=label, kind=scene-label). A mesma varredura
pega as dicas de carregamento gravadas no slot das cenas (texto zh com prefixo
提示, kind=loading-tip) — sem isso o build seguinte perde a traducao das dicas.
"""
import argparse
import importlib.util
import json
import os
import sys
import time

_HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location(
    "ux", os.path.join(_HERE, "unity-extract.py")
)
ux = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ux)
_sl_spec = importlib.util.spec_from_file_location(
    "scene_labels", os.path.join(_HERE, "unity-scene-labels.py")
)
scene_labels = importlib.util.module_from_spec(_sl_spec)
_sl_spec.loader.exec_module(scene_labels)
import UnityPy


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("list")
    ap.add_argument("out", nargs="?", default="")
    ap.add_argument("--project-slug", default="")
    ap.add_argument("--types", default="MonoBehaviour,TextAsset")
    ap.add_argument("--ui-lang", default="en", help="idioma exibido no jogo (slot da traducao)")
    ap.add_argument("--scene-labels", action="store_true",
                    help="extrai tambem os rotulos de UILabel serializados na cena (level*)")
    a = ap.parse_args()
    if not a.out:
        if not a.project_slug:
            ap.error("informe <saida.jsonl> ou --project-slug")
        sys.path.insert(0, _HERE)
        import project_paths as pp  # noqa: E402
        a.out = os.path.join(pp.project_paths(a.project_slug)["extracted"], "extracted.jsonl")
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    types = set(t.strip() for t in a.types.split(",") if t.strip())

    done_path = a.out + ".done"
    try:
        done = set(l.strip() for l in open(done_path, encoding="utf-8"))
    except Exception:
        done = set()
    files = [l.strip() for l in open(a.list, encoding="utf-8") if l.strip()]
    todo = [f for f in files if f not in done]
    print(f"arquivos: {len(files)} feitos: {len(done)} faltam: {len(todo)}", flush=True)

    outf = open(a.out, "a", encoding="utf-8")
    seen = set()
    total = 0
    t0 = time.time()
    for i, fp in enumerate(todo):
        try:
            env = UnityPy.load(fp)
            sf = ux.serialized_file(env)
            if sf is None:
                raise ValueError("sem SerializedFile")
            n = 0
            for obj in sf.objects.values():
                if types and obj.type.name not in types:
                    continue
                if obj.type.name in ("TextAsset", "MonoBehaviour"):
                    recs = ux.structured_records(obj, fp, a.ui_lang)
                    if recs is not None:
                        for rec in recs:
                            outf.write(json.dumps(rec, ensure_ascii=False) + "\n")
                            n += 1
                        continue
                try:
                    raw = obj.get_raw_data()
                except Exception:
                    continue
                for pos, t in ux.sweep_utf8(raw):
                    key = (t, obj.type.name)
                    if ux.keep(t) and key not in seen:
                        seen.add(key)
                        outf.write(json.dumps({
                            "file": fp,
                            "path_id": obj.path_id,
                            "type": obj.type.name,
                            "data_off": pos,
                            "strlen": len(t.encode("utf-8")),
                            "lang": ux.lang_of(t),
                            "text": t,
                        }, ensure_ascii=False) + "\n")
                        n += 1
                for pos, t in ux.sweep_utf16le(raw):
                    key = (t, obj.type.name)
                    if ux.keep(t) and key not in seen:
                        seen.add(key)
                        outf.write(json.dumps({
                            "file": fp,
                            "path_id": obj.path_id,
                            "type": obj.type.name,
                            "data_off": pos,
                            "strlen": len(t),
                            "encoding": "utf-16le",
                            "lang": ux.lang_of(t),
                            "text": t,
                        }, ensure_ascii=False) + "\n")
                        n += 1
            if a.scene_labels:
                # rotulos de UI + dicas de carregamento: u32+utf-8 fora de TextAsset/MonoBehaviour
                try:
                    blob = open(fp, "rb").read()
                    recs = scene_labels.scene_records(blob, os.path.basename(fp), fp)
                    for rec in recs:
                        outf.write(json.dumps(rec, ensure_ascii=False) + "\n")
                    n += len(recs)
                except Exception as e:
                    print(f"[{i+1}/{len(todo)}] ERRO scene-labels {os.path.basename(fp)}: {str(e)[:100]}", flush=True)
            total += n
            rate = (i + 1) / max(time.time() - t0, 1)
            print(f"[{i+1}/{len(todo)}] {fp.split('/')[-1]} +{n} ({rate:.2f} arq/s)", flush=True)
        except Exception as e:
            print(f"[{i+1}/{len(todo)}] ERRO {fp.split('/')[-1]}: {str(e)[:100]}", flush=True)
        with open(done_path, "a", encoding="utf-8") as df:
            df.write(fp + "\n")
    print(f"FIM total_strings={total} tempo={time.time()-t0:.0f}s", flush=True)


if __name__ == "__main__":
    main()
