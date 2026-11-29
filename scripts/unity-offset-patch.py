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
import struct
import sys

CHUNK = 4 * 1024 * 1024
MERGE_GAP = 12          # trechos separados por menos que isso viram um só
MAX_RUN = 128 * 1024    # teto por trecho (protege contra diff patológico)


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


def cmd_emit(a) -> int:
    entries = scene_entries(a.project)
    scene_bytes = sum(len(unb64(e["old"])) + len(unb64(e["new"])) for e in entries)
    assets = []
    if a.assets_orig and a.assets_patched:
        assets_rel = os.path.join(a.rel, os.path.basename(a.assets_patched)) if a.rel else os.path.basename(a.assets_patched)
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
