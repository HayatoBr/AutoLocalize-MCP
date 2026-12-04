#!/usr/bin/env python3
"""Lote de texturas com checkpoint/resume (milhares de arquivos em 8GB VRAM).

O lote inteiro e UMA chamada: o ComfyUI sobe 1x no inicio (GPU) e desliga no fim.
Isto evita recarregar modelos por textura (o gargalo real em 8GB).

Manifesto: lista JSON ou {"textures": [...]} com {source_png, safe?}.
Resume: <checkpoint-dir>/.done lista "source<TAB>style_mode" concluidos (o resume
compara so o caminho); summary.json agrega o retorno completo de cada textura
(inclui style_mode e os dados de estilo amostrados).
  <python> scripts/textures/batch_processor.py --manifest m.json (--output out/ | --project-slug S) \
      [--clean-dir clean/] [--checkpoint-dir ckpt/] [--review-file needs_review.json] \
      [--glossary g.json] [--style-mode auto|ui_clean|art_phrase|art_title] \
      [--limit N] [--only a.png b.png] [--skip-existing] \
      [--skip-comfy] [--no-manage-server] [--no-gpu]
Exit 0 = tudo ok; exit 3 = parcial (needs_review/erros — ver summary.json).
"""
import argparse
import contextlib
import json
import os
import sys
import traceback
from datetime import datetime, timezone

_HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _HERE)
import comfy_server as cs  # noqa: E402
from texture_pipeline import translate_texture, load_glossary_doc, STYLE_MODES  # noqa: E402
sys.path.insert(0, os.path.dirname(_HERE))
import progress_tracker as pt  # noqa: E402  (HUD ao vivo: scripts/progress_hud.py)


def append_review(path, item):
    """Fila unificada do projeto (mesmo id de src/project-manager.js)."""
    if not path:
        return
    try:
        doc = json.loads(open(path, encoding="utf-8").read()) if os.path.exists(path) else {}
    except Exception:
        doc = {}
    items = doc if isinstance(doc, list) else list(doc.get("items") or [])
    type_ = str(item.get("type") or item.get("kind") or "texture")
    ref = str(item.get("path") or item.get("source") or "")
    original = str(item.get("original") or item.get("source") or "")
    item_id = "|".join([type_, ref, original, str(item.get("reason") or "")])
    ts = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    for i, cur in enumerate(items):
        if cur.get("id") == item_id:
            items[i] = {**cur, **item, "id": item_id, "type": type_, "path": ref, "original": original, "updatedAt": ts}
            break
    else:
        items.append({"addedAt": ts, **item, "id": item_id, "type": type_, "path": ref, "original": original})
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"updatedAt": ts, "items": items}, fh, ensure_ascii=False, indent=1)


def load_manifest(path):
    doc = json.loads(open(path, encoding="utf-8").read())
    items = doc if isinstance(doc, list) else doc.get("textures", [])
    out = []
    for i in items:
        if isinstance(i, str):
            out.append({"source_png": i})
        elif isinstance(i, dict) and i.get("source_png"):
            out.append(i)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--output", default="")
    ap.add_argument("--project-slug", default="")
    ap.add_argument("--project-dir", default="")
    ap.add_argument("--clean-dir", default="")
    ap.add_argument("--checkpoint-dir", default="")
    ap.add_argument("--review-file", default="")
    ap.add_argument("--glossary", default="")
    ap.add_argument("--progress-file", default="",
                    help="progress.json do HUD (vazio = deriva do projeto/legado)")
    ap.add_argument("--style-mode", default="auto", choices=list(STYLE_MODES),
                    help="auto detecta o perfil por textura; ui_clean/art_phrase/art_title forcam o render")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--only", nargs="*", default=[])
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--skip-comfy", action="store_true")
    ap.add_argument("--no-manage-server", action="store_true")
    ap.add_argument("--no-gpu", action="store_true")
    ap.add_argument("--comfy-dir", default=cs.COMFY_DIR)
    ap.add_argument("--comfy-url", default=cs.COMFY_URL)
    a = ap.parse_args()

    items = load_manifest(a.manifest)
    if a.only:
        only = set(os.path.basename(p) for p in a.only) | set(a.only)
        items = [i for i in items if i["source_png"] in only or os.path.basename(i["source_png"]) in only]
    if a.limit and a.limit > 0:
        items = items[:a.limit]

    # --project-slug/--project-dir: pt/clean/checkpoints/needs_review saem da árvore do projeto.
    slug = a.project_slug or (os.path.basename(a.project_dir.rstrip("/\\")) if a.project_dir else "")
    paths = None
    if slug:
        sys.path.insert(0, os.path.dirname(_HERE))
        import project_paths as pp  # noqa: E402
        paths = pp.project_paths(slug)
    a.output = a.output or (paths["pt"] if paths else "")
    if not a.output:
        ap.error("informe --output ou --project-slug/--project-dir")
    a.clean_dir = a.clean_dir or (paths["clean"] if paths else "")
    a.checkpoint_dir = a.checkpoint_dir or (paths["checkpoints"] if paths else a.output)
    a.review_file = a.review_file or (paths["needsReview"] if paths else "")
    os.makedirs(a.output, exist_ok=True)
    if a.clean_dir:
        os.makedirs(a.clean_dir, exist_ok=True)
    ckpt_dir = a.checkpoint_dir or a.output
    os.makedirs(ckpt_dir, exist_ok=True)
    done_path = os.path.join(ckpt_dir, ".done")
    # Cada linha e "source<TAB>style_mode"; o resume compara so o caminho, entao
    # checkpoints antigos (so o caminho) continuam validos.
    done = (set(l.split("\t")[0].strip() for l in open(done_path, encoding="utf-8") if l.strip())
            if os.path.exists(done_path) else set())
    # glossário de textura + glossário curado do projeto (este vence no conflito)
    gloss = load_glossary_doc(a.glossary, paths["glossary"] if paths else None)
    if a.glossary and not os.path.exists(a.glossary):
        print(f"AVISO glossario ausente: {a.glossary}", file=sys.stderr)

    summary_path = os.path.join(ckpt_dir, "summary.json")
    summary = {}
    if os.path.exists(summary_path):
        try:
            summary = json.loads(open(summary_path, encoding="utf-8").read())
        except Exception:
            summary = {}

    ok_n = review_n = err_n = 0
    progress = pt.Progress(
        path=a.progress_file or pt.progress_path(slug),
        task_type="texture_batch", slug=slug or "",
        title=f"Lote de Texturas ({len(items)})" if len(items) != 1 else "Textura",
        stage="Lote de texturas", total=len(items))
    ctx = (contextlib.nullcontext(None) if a.skip_comfy else
           cs.comfy_session(a.comfy_dir, a.comfy_url,
                            manage=not a.no_manage_server, gpu=not a.no_gpu))
    with ctx as server:
        if server is not None and not server.get("ok"):
            progress.fail(server.get("error") or "ComfyUI indisponível")
            print(json.dumps({"ok": False, "status": "comfyui-unavailable",
                              "error": server.get("error"), "hint": server.get("hint"),
                              "logTail": server.get("logTail")}, ensure_ascii=False), flush=True)
            sys.exit(4)
        if server:
            print(f"ComfyUI pronto ({server.get('url')}) GPU={json.dumps(server.get('gpu'))} "
                  f"iniciado_por_nos={server.get('started_by_us')}", flush=True)

        for idx, item in enumerate(items, 1):
            src = item["source_png"]
            if src in done and a.skip_existing:
                continue
            if src in done:
                ok_n += 1
                continue
            print(f"[{idx}/{len(items)}] {os.path.basename(src)} ...", flush=True)
            progress.stage(f"Textura {idx}/{len(items)}", preview_image_path=src)
            try:
                if not os.path.exists(src):
                    summary[src] = {"ok": False, "status": "error", "error": "arquivo nao encontrado"}
                    append_review(a.review_file, {"type": "texture", "path": src, "original": src,
                                                  "reason": "arquivo-nao-encontrado", "status": "error"})
                    err_n += 1
                    continue
                r = translate_texture(src, a.output, gloss, skip_comfy=a.skip_comfy,
                                      session=server, clean_dir=a.clean_dir or None,
                                      style_mode=a.style_mode, progress=progress,
                                      item_index=idx - 1, item_total=len(items))
                summary[src] = r
                if r.get("ok"):
                    ok_n += 1
                elif r.get("status") == "needs_review":
                    review_n += 1
                    append_review(a.review_file, {"type": "texture", "path": src, "original": src,
                                                  "current": r.get("new_texture_path") or "",
                                                  "reason": r.get("reason") or "needs_review",
                                                  "clean_path": r.get("clean_path") or "",
                                                  "status": "needs_review"})
                else:
                    err_n += 1
            except Exception as e:
                summary[src] = {"ok": False, "status": "error", "error": str(e)[:300],
                                "trace": traceback.format_exc()[-600:]}
                append_review(a.review_file, {"type": "texture", "path": src, "original": src,
                                              "reason": str(e)[:200], "status": "error"})
                err_n += 1
            # HUD: item concluído (mesmo barrado no gate) com a última imagem gerada.
            progress.tick(current=idx,
                          preview_image_path=(summary.get(src) or {}).get("new_texture_path")
                          or (summary.get(src) or {}).get("clean_path") or src,
                          errors=err_n, preview_source=os.path.basename(src))
            mode_done = (summary.get(src) or {}).get("style_mode") or a.style_mode
            with open(done_path, "a", encoding="utf-8") as df:
                df.write(f"{src}\t{mode_done}\n")
            done.add(src)
            if idx % 10 == 0:
                json.dump(summary, open(summary_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    json.dump(summary, open(summary_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    progress.complete(stage=f"Fim: ok={ok_n} revisão={review_n} erros={err_n}", errors=err_n,
                      warnings=review_n)
    print(f"FIM ok={ok_n} needs_review={review_n} erros={err_n} -> {summary_path}", flush=True)
    if err_n or review_n:
        sys.exit(3)
    sys.exit(0)


if __name__ == "__main__":
    main()
