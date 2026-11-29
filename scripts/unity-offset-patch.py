#!/usr/bin/env python3
"""Patch de offsets do AutoLocalize-MCP (payload de KB em vez de copiar o jogo).

Dois modos:

``emit``
    Monta ``patch_offsets.jsonl`` a partir de
      * ``03_translated/*.jsonl``  -> rótulos de cena/dica/UI bruta
        (``table=level*`` com ``id=0x<offset>`` ou ``table=resources.assets``,
        ``kind=scene-label|loading-tip|assets-ui``). Cada entrada guarda o texto
        de origem e o traduzido; o slot (u32 antes do texto) é lido do arquivo
        do jogador na hora de aplicar (``slot_from_file``), então o patch vale
        para qualquer instalação pristina do mesmo build.
      * ``--assets-orig`` vs ``--assets-patched`` -> trechos alterados dentro do
        ``resources.assets`` (tabelas TextAsset/UITable), como ``old``/``new``
        exatos.

``apply``
    Aplica o manifesto na pasta do jogo, verificando cada trecho antes de
    escrever. Nada é escrito se o texto de origem não casar (build diferente do
    jogo, patch já aplicado ou outro idioma) — sai com código 1 e relatório.

Uso:
  py -3 scripts/unity-offset-patch.py emit  --project projects/<slug> --out patch_offsets.jsonl \
      --assets-orig "<jogo>/BloodySpell_Data/resources.assets" \
      --assets-patched "<build>/patch/BloodySpell_Data/resources.assets" --rel BloodySpell_Data
  py -3 scripts/unity-offset-patch.py apply --manifest patch_offsets.jsonl --game-dir "<jogo>" [--dry-run]
"""
import argparse
import base64
import hashlib
import json
import os
import re
import struct
import sys

CHUNK = 4 * 1024 * 1024
MERGE_GAP = 12          # trechos separados por menos que isso viram um só
MAX_RUN = 128 * 1024    # teto por trecho (protege contra diff patológico)
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
PROBE_SAMPLES = 12


def _sample(items, limit: int):
    items = list(dict.fromkeys(items))
    if len(items) <= limit:
        return items
    step = len(items) / float(limit)
    return [items[int(i * step)] for i in range(limit)]


def original_needles(project: str, limit: int = PROBE_SAMPLES):
    """Textos do jogo original (fonte), direto da extração."""
    out = []
    extracted = os.path.join(project, "01_extracted")
    if not os.path.isdir(extracted):
        return out
    for name in sorted(os.listdir(extracted)):
        if not name.endswith(".jsonl"):
            continue
        path = os.path.join(extracted, name)
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                text = str(rec.get("source") or rec.get("text") or "")
                if 8 <= len(text) <= 70 and CJK_RE.search(text):
                    out.append(text)
    return _sample(out, limit)


def translation_needles(project: str, limit: int = PROBE_SAMPLES, originals=None):
    """Textos traduzidos que o pacote injeta (o que NÃO pode estar na origem).

    Prefere frases longas (≥ 40 caracteres) porque frase longa em PT não aparece
    num .assets em ZH por acaso; e descarta o que existir igual no original.
    """
    out = []
    tables = os.path.join(project, "03_translated", "tables")
    if os.path.isdir(tables):
        for name in sorted(os.listdir(tables)):
            if not name.endswith(".xml"):
                continue
            raw = open(os.path.join(tables, name), encoding="utf-8", errors="ignore").read()
            for m in re.finditer(r"<content>([^<]{20,400})</content>", raw):
                txt = m.group(1)
                if not CJK_RE.search(txt):
                    out.append(txt)
            for m in re.finditer(r'=\s*"([^"]{20,400})"', raw):
                txt = m.group(1)
                if not CJK_RE.search(txt) and re.search(r"[a-zA-Z]{3}", txt):
                    out.append(txt)
    blob = "\n".join(originals or [])
    uniq = [t for t in dict.fromkeys(out) if t not in blob]
    uniq.sort(key=len, reverse=True)
    if uniq:
        return uniq[:limit]
    if True:
        translated = os.path.join(project, "03_translated")
        for name in sorted(os.listdir(translated)) if os.path.isdir(translated) else []:
            if not name.endswith(".jsonl") or name.startswith("qa_"):
                continue
            with open(os.path.join(translated, name), encoding="utf-8") as fh:
                for line in fh:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        rec = json.loads(line)
                    except Exception:
                        continue
                    table = str(rec.get("table") or "")
                    dst = str(rec.get("translation") or "")
                    if table.startswith("level") or table.endswith(".assets"):
                        continue
                    if 20 <= len(dst) <= 200 and not CJK_RE.search(dst):
                        out.append(dst)
    return _sample(out, limit)


def probe_pristine(data: bytes, pairs, translations=None):
    """Classifica o .assets de origem: pristino, ja traduzido ou irreconhecivel.

    A origem tem de conter o texto ZH e NÃO conter as traduções. Se as
traduções aparecem, o "original" é na verdade um jogo já patchado — o diff
    resultante não serve para ninguém (a comunidade tem o jogo em ZH).
    """
    translations = translations or []
    src_hits = 0
    tr_hits = 0
    for dst in translations:
        if dst.encode("utf-8") in data:
            tr_hits += 1
    for src in pairs:
        if str(src).encode("utf-8") in data:
            src_hits += 1
    total = len(pairs)
    need = max(2, int(total * 0.3))
    if not total:
        status = "sem-amostras"
    elif tr_hits >= 2:
        status = "ja-traduzido"
    elif src_hits >= need:
        status = "pristino"
    elif src_hits == 0:
        status = "irreconhecivel"
    else:
        status = "duvidoso"
    return {"status": status, "samples": total, "source_hits": src_hits,
            "translation_hits": tr_hits, "need": need}


def b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode("ascii")


def unb64(text: str) -> bytes:
    return base64.b64decode(text.encode("ascii"))


def read_u32(fh, offset: int) -> int:
    fh.seek(offset)
    head = fh.read(4)
    if len(head) != 4:
        raise ValueError(f"offset {offset} fora do arquivo")
    return struct.unpack("<I", head)[0]


def scene_entries(project: str, tables_subdir: str = ""):
    """Rótulos com offset absoluto (formatos u32+utf-8 com padding de espaço)."""
    translated = os.path.join(project, "03_translated")
    out = []
    seen = set()
    for name in sorted(os.listdir(translated)):
        if not name.endswith(".jsonl") or name.startswith("qa_"):
            continue
        path = os.path.join(translated, name)
        with open(path, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                table = str(rec.get("table") or "")
                field = str(rec.get("field") or "")
                kind = str(rec.get("kind") or "")
                rid = str(rec.get("id") or "")
                source = rec.get("source")
                translation = rec.get("translation")
                if field != "label" or not source or not translation:
                    continue
                if not (table.startswith("level") or table.endswith(".assets")):
                    continue
                if kind not in ("scene-label", "loading-tip", "assets-ui"):
                    continue
                if not rid.startswith("0x"):
                    continue
                try:
                    offset = int(rid, 16)
                except ValueError:
                    continue
                key = (table, offset)
                if key in seen:
                    continue
                seen.add(key)
                src = str(source).encode("utf-8")
                dst = str(translation).encode("utf-8")
                if src == dst:
                    continue
                rel = os.path.join(tables_subdir, table) if tables_subdir else table
                out.append({
                    "file": rel.replace("\\", "/"),
                    "offset": offset,
                    "slot_from_file": True,
                    "old": b64(src),
                    "new": b64(dst),
                    "kind": kind,
                    "table": table,
                    "id": rid,
                })
    return out


def assets_entries(orig_path: str, patched_path: str, rel: str):
    """Trechos que diferem entre o .assets original e o empacotado."""
    entries = []
    size = os.path.getsize(orig_path)
    if os.path.getsize(patched_path) != size:
        raise SystemExit(f"tamanho diverge ({size} vs {os.path.getsize(patched_path)}): "
                         "o pacote não preserva offset, patch de offsets não se aplica")
    with open(orig_path, "rb") as a, open(patched_path, "rb") as b:
        base = 0
        while True:
            ca = a.read(CHUNK)
            cb = b.read(CHUNK)
            if not ca and not cb:
                break
            if len(ca) != len(cb):
                raise SystemExit("arquivos divergiram no tamanho durante o diff")
            n = len(ca)
            spans = []  # intervalos [start, end) dentro do chunk
            i = 0
            while i < n:
                if ca[i] == cb[i]:
                    i += 1
                    continue
                start = i
                last = i
                j = i
                while j < n:
                    if ca[j] != cb[j]:
                        last = j
                    elif j - last > MERGE_GAP:
                        break
                    j += 1
                end = min(last + 1, n)
                if end - start > MAX_RUN:
                    end = start + MAX_RUN
                # junta com o intervalo anterior quando o vao e curto: o vao entra
                # no trecho (os bytes identicos do meio nao podem ser omitidos).
                if spans and start - spans[-1][1] <= MERGE_GAP:
                    spans[-1][1] = end
                else:
                    spans.append([start, end])
                i = end
            for s, e in spans:
                entries.append((base + s, ca[s:e], cb[s:e]))
            base += n
    out = []
    for start, old, new in entries:
        out.append({
            "file": rel.replace("\\", "/"),
            "offset": start,
            "slot_from_file": False,
            "old": b64(old),
            "new": b64(new),
            "kind": "assets",
        })
    return out


def _refusal_message(probe, path, assets_rel):
    base = ("A origem do diff nao e o jogo pristino: o pacote gerado seria inutil "
            "para quem tem o jogo original (em ZH).")
    if probe["status"] == "ja-traduzido":
        detail = (f"Encontrei o texto TRADUZIDO em {probe['translation_hits']} de "
                  f"{probe['samples']} amostras dentro de {assets_rel} "
                  f"({probe['source_hits']} amostras ainda em ZH).")
        fix = ("O backup foi feito com o jogo ja patchado. Restaure o original "
               "(Steam -> Propriedades -> Arquivos instalados -> Verificar integridade), "
               "refaca o build e rode o emit de novo; ou passe --assets-orig apontando "
               "para uma copia pristina (--force ignora esta checagem).")
    elif probe["status"] == "irreconhecivel":
        detail = (f"Nenhuma das {probe['samples']} amostras de texto ZH foi encontrada "
                  f"em {assets_rel}.")
        fix = ("O arquivo nao parece ser o .assets original desse projeto (build, idioma "
               "ou versao diferentes). Confira o --assets-orig ou restaure o jogo pela Steam.")
    elif probe["status"] == "sem-amostras":
        detail = (f"Nao ha amostras de texto original (01_extracted) para conferir "
                  f"{assets_rel}.")
        fix = ("Rode a extracao (plan_extraction) antes de gerar o patch de offsets; "
               "sem a origem extraida nao da para provar que o backup nao esta patchado.")
    else:  # duvidoso
        detail = (f"So {probe['source_hits']} de {probe['samples']} amostras do original "
                  f"casaram (minimo {probe['need']}) em {assets_rel}.")
        fix = ("A origem parece parcialmente traduzida ou de outra versao. Use uma copia "
               "pristina (Steam -> Verificar integridade) ou --force para gerar mesmo assim.")
    return f"{base} {detail} {fix} (arquivo: {path})"


def cmd_emit(a) -> int:
    entries = scene_entries(a.project)
    scene_bytes = sum(len(unb64(e["old"])) + len(unb64(e["new"])) for e in entries)
    assets = []
    probe = None
    assets_rel = ""
    if a.assets_orig and a.assets_patched:
        # 0) a origem tem de ser o jogo pristino: texto ZH presente, traducao ausente.
        assets_rel = (os.path.join(a.rel, os.path.basename(a.assets_patched)) if a.rel
                      else os.path.basename(a.assets_patched))
        originals = original_needles(a.project)
        translations = translation_needles(a.project, originals=originals)
        with open(a.assets_orig, "rb") as fh:
            probe = probe_pristine(fh.read(), originals, translations)
        probe["translations_sampled"] = len(translations)
        if probe["status"] != "pristino" and not a.force:
            message = _refusal_message(probe, a.assets_orig, assets_rel)
            if os.path.exists(a.out):
                os.remove(a.out)
            report = {"ok": False, "reason": "origem-nao-pristina", "message": message,
                      "probe": probe, "assets_orig": a.assets_orig, "manifest": a.out}
            if a.report:
                os.makedirs(os.path.dirname(os.path.abspath(a.report)), exist_ok=True)
                with open(a.report, "w", encoding="utf-8") as fh:
                    json.dump(report, fh, indent=1, ensure_ascii=False)
            print(json.dumps({"ok": False, "reason": "origem-nao-pristina", "message": message,
                              "probe": probe}, ensure_ascii=False))
            print(message, file=sys.stderr)
            return 3
    if a.assets_orig and a.assets_patched:
        assets = assets_entries(a.assets_orig, a.assets_patched, assets_rel)
        rel = assets_rel.replace("\\", "/")
        spans = [(e["offset"], e["offset"] + len(unb64(e["old"]))) for e in assets]
        kept = []
        for e in entries:
            if e["file"] == rel:
                # o diff do .assets ja carrega o trecho final: nao sobrepor.
                start, end = e["offset"] - 4, e["offset"] + len(unb64(e["old"])) + 64
                if any(start < s_end and end > s_start for s_start, s_end in spans):
                    continue
            kept.append(e)
        entries = kept
    all_entries = entries + assets
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        for e in all_entries:
            fh.write(json.dumps(e, ensure_ascii=False) + "\n")
    payload = sum(len(unb64(e["old"])) + len(unb64(e["new"])) for e in all_entries)
    report = {
        "ok": bool(all_entries),
        "manifest": a.out,
        "entries": len(all_entries),
        "scenes": len(entries),
        "assets": len(assets),
        "payload_bytes": payload,
        "scenes_payload_bytes": scene_bytes,
        "pristine": probe,
        "forced": bool(a.force),
        "bytes": os.path.getsize(a.out) if os.path.exists(a.out) else 0,
        "md5": hashlib.md5(open(a.out, "rb").read()).hexdigest() if os.path.exists(a.out) else None,
        "files": sorted({e["file"] for e in all_entries}),
        "assets_runs_sample": [
            {"offset": e["offset"], "old": len(unb64(e["old"])), "new": len(unb64(e["new"]))}
            for e in assets[:5]
        ],
    }
    if a.report:
        os.makedirs(os.path.dirname(os.path.abspath(a.report)), exist_ok=True)
        with open(a.report, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=1, ensure_ascii=False)
    print(json.dumps({k: report[k] for k in ("ok", "entries", "scenes", "assets", "payload_bytes", "bytes")}))
    return 0 if all_entries else 1


def cmd_apply(a) -> int:
    entries = []
    with open(a.manifest, encoding="utf-8") as fh:
        for line in fh:
            if line.strip():
                entries.append(json.loads(line))
    by_file = {}
    for e in entries:
        by_file.setdefault(e["file"], []).append(e)
    applied = unchanged = failed = skipped = 0
    problems = []
    written = []
    for rel, items in sorted(by_file.items()):
        path = os.path.join(a.game_dir, rel)
        if not os.path.exists(path):
            skipped += len(items)
            problems.append({"file": rel, "reason": "arquivo ausente"})
            continue
        items.sort(key=lambda e: e["offset"])
        with open(path, "r+b") as fh:
            size = os.fstat(fh.fileno()).st_size
            for e in items:
                old = unb64(e["old"])
                new = unb64(e["new"])
                off = int(e["offset"])
                if e.get("slot_from_file"):
                    if off < 4:
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": "sem prefixo u32"})
                        continue
                    slot = read_u32(fh, off - 4)
                    if slot < len(old) or off + slot > size:
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": f"slot invalido ({slot})"})
                        continue
                    region_len = slot
                else:
                    region_len = len(old)
                    if off + region_len > size:
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": "fora do arquivo"})
                        continue
                fh.seek(off)
                current = fh.read(region_len)
                if e.get("slot_from_file"):
                    same = current[:len(old)] == old and current[len(old):].strip(b" ") == b""
                    if not same:
                        # ja aplicado? entao o trecho comeca com a traducao + padding
                        if current[:len(new)] == new and current[len(new):].strip(b" ") == b"":
                            unchanged += 1
                        else:
                            failed += 1
                            problems.append({"file": rel, "offset": off, "reason": "texto de origem nao casa"})
                        continue
                    if len(new) > region_len:
                        failed += 1
                        problems.append({"file": rel, "offset": off,
                                         "reason": f"traducao maior que o slot ({len(new)}>{region_len})"})
                        continue
                    if not a.dry_run and not a.verify_only:
                        fh.seek(off)
                        fh.write(new + b" " * (region_len - len(new)))
                        written.append(rel)
                    applied += 1
                else:
                    if current == new:
                        unchanged += 1
                        continue
                    if current != old:
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": "bytes originais nao casam"})
                        continue
                    if not a.dry_run and not a.verify_only:
                        fh.seek(off)
                        fh.write(new)
                        written.append(rel)
                    applied += 1
    result = {
        "ok": failed == 0,
        "manifest": a.manifest,
        "entries": len(entries),
        "applied": applied,
        "unchanged": unchanged,
        "failed": failed,
        "skipped": skipped,
        "dry_run": bool(a.dry_run or a.verify_only),
        "files_touched": len(sorted(set(written))),
        "problems": problems[:20],
        "game_dir": a.game_dir,
    }
    print(json.dumps(result, indent=1, ensure_ascii=False))
    return 0 if failed == 0 else 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Patch de offsets (emit/apply) do AutoLocalize-MCP.")
    sub = ap.add_subparsers(dest="cmd", required=True)

    em = sub.add_parser("emit", help="gera patch_offsets.jsonl")
    em.add_argument("--project", required=True)
    em.add_argument("--out", required=True)
    em.add_argument("--report", default="")
    em.add_argument("--assets-orig", default="")
    em.add_argument("--assets-patched", default="")
    em.add_argument("--rel", default="BloodySpell_Data")
    em.add_argument("--force", action="store_true",
                    help="gera mesmo se a origem nao parecer pristina (patch nao serve para a comunidade)")
    em.set_defaults(func=cmd_emit)

    ap_ = sub.add_parser("apply", help="aplica na pasta do jogo")
    ap_.add_argument("--manifest", required=True)
    ap_.add_argument("--game-dir", required=True)
    ap_.add_argument("--dry-run", action="store_true")
    ap_.add_argument("--verify-only", action="store_true")
    ap_.set_defaults(func=cmd_apply)

    a = ap.parse_args(argv)
    return a.func(a)


if __name__ == "__main__":
    sys.exit(main())
