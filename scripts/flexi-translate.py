#!/usr/bin/env python3
"""Lote de traducao ZH -> PT-BR do Wushu Chronicles 2 (Flexi), com HUD e retomada.

Le os registros de `projects/<slug>/01_extracted/*.jsonl`, deduplica por texto
fonte e traduz em lotes numerados via Ollama, usando prompts/glossario de
`scripts/translation_prompt.py` (tom `wuxia`).

Roteamento (A/B em 31/12/2026, `logs/ab_test.json`): duas filas para nao
trocar de modelo a cada lote -- LIMPOS (sem tag/placeholder e sem termo do
glossario) em lote com `hy-mt1.5` (~5,2 GB) e COMPLEXOS (tags ou glossario)
em lote com `qwen3:8b` (~5,5 GB, `think:false`), cada um com retry solo e
dica de glossario; `qwen3-vl-8b-gpu` fica so para QA visual (texturas/telas).

Estado incremental: `03_translated/flexi_translations.json` (source -> {pt, model, at}).
HUD/pausa: `projects/<slug>/logs/progress.json` via `progress_tracker.Progress`;
retomada: `continuar_traducao.bat` -> `continue_batch.py <slug>`.

Uso:
  python -X utf8 scripts/flexi-translate.py --slug wushu-chronicles-2 [--limit N]
      [--batch 12] [--model ali6parmak/hy-mt1.5:latest] [--complex-model qwen3:8b]
      [--files text_chineses,text_chinesesyy,xml_ui]
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import progress_tracker as pt  # noqa: E402
from translation_prompt import build_translation_prompt, TONE_PROFILES  # noqa: E402

PROJECTS_ROOT = os.environ.get("AUTOLOCALIZE_PROJECTS") or os.path.join(ROOT, "projects")
CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
TOKEN_RE = re.compile(r"(<[^<>]+>|\{@?\d+:[^{}]+\}|\{[^{}\s]{0,40}\}|\\n|\n)")

def ollama_raw(prompt, model, host="http://127.0.0.1:11434", num_ctx=6144, num_predict=1800, timeout=900):
    body = {
        "model": model, "prompt": prompt, "stream": False, "think": False,
        "options": {"temperature": 0.3, "num_ctx": num_ctx, "num_predict": num_predict},
    }
    req = urllib.request.Request(
        host + "/api/generate", data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r).get("response", "")


def protect(text):
    toks = []

    def rep(m):
        toks.append(m.group(0))
        return f"⟦{len(toks)-1}⟧"

    return TOKEN_RE.sub(rep, text), toks


def restore(text, toks):
    # O modelo as vezes troca a marca ⟦N⟧ por [N] ou {N}; aceita as tres formas.
    def rep(m):
        i = int(m.group(1))
        return toks[i] if 0 <= i < len(toks) else m.group(0)
    out = re.sub(r"[⟦\[](\d+)[⟧\]]", rep, text)
    out = re.sub(r"\{(\d+)\}", rep, out)
    return out


CJK_NUM = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5,
           "六": 6, "七": 7, "八": 8, "九": 9}
CJK_UNIT = {"十": 10, "百": 100, "千": 1000}


def numeric_pt(src):
    """Textos feitos so de numerais CJK (e tags de quebra) viram o numero em aritmetica."""
    chars = [c for c in re.sub(r"<[^<>]*>|\{[^{}]*\}|\s", "", src)]
    if not chars or not all(c in CJK_NUM or c in CJK_UNIT for c in chars):
        return None
    total = 0
    section = 0
    cur = 0
    for c in chars:
        if c in CJK_NUM:
            cur = CJK_NUM[c]
        elif c in CJK_UNIT:
            unit = CJK_UNIT[c]
            section += (cur if cur else 1) * unit
            cur = 0
    total = section + cur
    if total <= 0:
        return None
    # "二一" (digito a digito) = 21
    if total <= 9 and len(chars) >= 2 and all(c in CJK_NUM for c in chars):
        total = int("".join(str(CJK_NUM[c]) for c in chars))
    return str(total)


def tokens_only(src):
    """Sem texto traduzivel fora das tags/placeholders (ex.: '<手动存档1>')."""
    rest = TOKEN_RE.sub("", src)
    return not rest.strip()


def load_glossary(path):
    try:
        doc = json.load(open(path, encoding="utf-8"))
    except Exception:
        return []
    out = []
    for e in doc.get("entries", []):
        if not isinstance(e, dict) or not e.get("source") or not e.get("target"):
            continue
        if e.get("translate") is False:
            continue
        out.append({"source": str(e["source"]), "target": str(e["target"]),
                    "aliases": [str(a) for a in (e.get("aliases") or [])]})
    return out


def fold(s):
    import unicodedata
    s = unicodedata.normalize("NFD", str(s or ""))
    return "".join(c for c in s if unicodedata.category(c) != "Mn").lower()


def glossary_terms_for(texts, glossary):
    joined = "\n".join(texts)
    picked = []
    for e in glossary:
        if e["source"] in joined:
            picked.append((e["source"], e["target"]))
    # Se o lote nao tem nenhum termo, nao passa glossario inteiro (economiza contexto).
    return picked


def glossary_misses(src, pt_text, glossary):
    misses = []
    folded = fold(pt_text)
    for e in glossary:
        if e["source"] not in src:
            continue
        forms = [e["target"]] + e["aliases"]
        # forma aceita: alvo completo, alias, ou qualquer palavra >=4 letras do alvo
        words = [w for w in re.split(r"[^0-9A-Za-zÀ-ÿ]+", e["target"]) if len(w) >= 4]
        ok = any(fold(f) in folded for f in forms + words)
        if not ok:
            misses.append(e)
    return misses


def normalize_aliases(pt_text, src, glossary):
    out = pt_text
    for e in glossary:
        if e["source"] not in src:
            continue
        # Se o alvo completo ja esta no texto, nao substitui alias nenhum: o
        # alias e' um pedaco do proprio alvo e a troca gerava "Seita Seita ...".
        if fold(e["target"]) in fold(out):
            continue
        for a in e["aliases"]:
            if len(a) < 4 or len(a) >= len(e["target"]):
                continue
            out = re.sub(r"\b" + re.escape(a) + r"\b", e["target"], out, flags=re.IGNORECASE)
    return out


def clean_line(s):
    s = str(s or "").strip()
    s = re.sub(r"^```[a-zA-Z]*\s*|\s*```$", "", s).strip()
    s = re.sub(r"^\[\d+\]\s*", "", s).strip()
    s = re.sub(r"^\d+\]\s*", "", s).strip()
    s = re.sub(r"^\d+\s*[|).:\-]\s*", "", s).strip()
    s = s.strip('"').strip("'").strip()
    s = re.sub(r"\s*/?no_think\s*$", "", s, flags=re.IGNORECASE).strip()
    return s


def parse_numbered(raw, expected):
    out = {}
    for line in str(raw or "").replace("\r", "").split("\n"):
        s = line.strip()
        m = re.match(r"^\[(\d+)\]\s*(.+)$", s) or re.match(r"^(\d+)\s*[|).:\-]\s*(.+)$", s)
        if not m:
            continue
        i = int(m.group(1))
        txt = clean_line(m.group(2))
        if txt and 1 <= i <= expected and i - 1 not in out:
            out[i - 1] = txt
    if not out and expected == 1:
        only = clean_line(raw)
        if only:
            out[0] = only
    return out


PROMPT_LEAK_RE = re.compile(
    r"Traduza o SENTIDO|palavra por palavra|evite calques|SENTIDO para um jogador", re.IGNORECASE)


def _loop_grams(text):
    words = re.findall(r"[0-9A-Za-zÀ-ÿ]+", re.sub(r"<[^<>]*>|\{[^{}]*\}", " ", text))
    hits = set()
    for size in range(1, 7):
        for i in range(len(words) - size * 3):
            gram = tuple(w.lower() for w in words[i:i + size])
            k = 1
            j = i + size
            while j + size <= len(words) and tuple(w.lower() for w in words[j:j + size]) == gram:
                k += 1
                j += size
            if k >= 4:
                hits.add(gram)
    return hits


def _src_has_repeat(src):
    """O original repete um trecho 3+ vezes seguidas (ex.: aviso de BUG repetido)."""
    s = re.sub(r"<[^<>]*>|\{[^{}]*\}|\s+", "", src).lower()
    for size in range(1, min(41, len(s) // 3 + 1)):
        for i in range(0, len(s) - size * 3 + 1):
            unit = s[i:i + size]
            if s[i:i + size * 3] == unit * 3:
                return True
    return False


def valid(pt_text, src, tokens):
    if not pt_text:
        return False
    # Marca de protecao quebrada (`⟧3⟧`, `⟧` solto) ou vazamento do prompt.
    if "⟦" in pt_text or "⟧" in pt_text:
        return False
    if PROMPT_LEAK_RE.search(pt_text):
        return False
    if re.match(r"^\s*\d+\]\s", pt_text):
        return False
    # Repeticao em loop que o original nao tem (modelo travou numa palavra).
    if _loop_grams(pt_text) and not _src_has_repeat(src):
        return False
    # CJK dentro de um placeholder protegido (`{@0:唐门高手}`) e' legitimo.
    visible = pt_text
    for t in tokens:
        visible = visible.replace(t, "")
    if CJK_RE.search(visible):
        return False
    if src.strip() and pt_text.strip() == src.strip():
        # nome igual em CJK nao deveria; texto latino identico e aceito
        return not CJK_RE.search(src)
    for t in tokens:
        if t.startswith("<") or t.startswith("{") or t.startswith("\\"):
            if t not in pt_text:
                return False
    return True


def accept(pt_text, src, tokens):
    return valid(pt_text, src, tokens) or (tokens_only(src) and bool(pt_text.strip()))


def translate_batch(batch, model, glossary, tone="wuxia"):
    protected = [protect(t) for t in batch]
    masked = [p[0] for p in protected]
    terms = glossary_terms_for(batch, glossary)
    prompt = build_translation_prompt(masked, source_lang="zh", glossary=terms, tone=tone)
    raw = ollama_raw(prompt, model, num_predict=max(900, 160 * len(batch)))
    got = parse_numbered(raw, len(batch))
    result = {}
    for i, src in enumerate(batch):
        text = restore(got.get(i, ""), protected[i][1])
        result[i] = text
    return result, terms


def translate_solo(src, model, glossary, tone="wuxia", extra_hint=""):
    prot, toks = protect(src)
    terms = glossary_terms_for([src], glossary)
    prompt = build_translation_prompt([prot], source_lang="zh", glossary=terms, tone=tone)
    if extra_hint:
        prompt += "\n" + extra_hint
    try:
        raw = ollama_raw(prompt, model, num_predict=max(1200, 8 * len(src)))
    except Exception:
        return ""
    got = parse_numbered(raw, 1)
    return restore(got.get(0, ""), toks)


BR_RE = re.compile(r"<br\s*/?>")


def _word_cut(pt, target, lower):
    """Corte de `<br>` em fronteira de palavra perto da posicao proporcional."""
    target = max(lower, min(len(pt), int(target)))
    for d in range(0, 25):
        for cand in (target - d, target + d):
            if lower < cand < len(pt) and pt[cand] == " ":
                return cand
    return target


def translate_segments(src, model, glossary, tone="wuxia"):
    """Fallback deterministico: traduz so o texto entre as tags e recompoe.

    O modelo as vezes derruba `<font>`/`{@0:npc}`/`<br>` no lote; aqui as tags
    nunca entram no prompt. Textos partidos por `<br>` viram uma frase so e o
    `<br>` volta por proporcao de largura (a quebra original e de layout).
    """
    parts = TOKEN_RE.split(src)
    out = []
    run = []

    def flush_text():
        nonlocal run
        if not run:
            return
        texts = [p for k, p in run if k == "t"]
        brs = [p for k, p in run if k == "b"]
        zh = "".join(texts)
        if not CJK_RE.search(zh):
            out.append("".join(p for _, p in run))
            run = []
            return
        # `1. texto` de lista numerada: o modelo costuma comer o numero.
        m = re.match(r"^(\d+)\s*[.、)．]\s*", zh)
        prefix = m.group(1) + ". " if m else ""
        body_zh = zh[m.end():] if m else zh
        pt = translate_solo(body_zh, model, glossary, tone)
        if not pt or CJK_RE.search(pt):
            out.append("".join(p for _, p in run))
            run = []
            return
        pt = pt.replace("**", "").strip()
        if prefix and not re.match(r"^\d", pt):
            pt = prefix + pt
        total = sum(len(t) for t in texts)
        acc = 0
        cuts = []
        for k, p in run:
            if k == "b":
                cuts.append(acc)
            else:
                acc += len(p)
        pieces = []
        last = 0
        for br, cut in zip(brs, cuts):
            at = _word_cut(pt, round(len(pt) * cut / max(1, total)), last)
            pieces.append(pt[last:at].rstrip() + br)
            last = at
        pieces.append(pt[last:].lstrip())
        out.append("".join(pieces).strip())
        run = []

    parts = [p for p in parts if p]
    for idx, part in enumerate(parts):
        if BR_RE.fullmatch(part):
            nxt = parts[idx + 1] if idx + 1 < len(parts) else ""
            # Item de lista numerada: a quebra e' de estrutura, nao de largura.
            if not run or re.match(r"^\s*\d+\s*[.、)．]", nxt):
                flush_text()
                out.append(part)
            else:
                run.append(("b", part))
        elif TOKEN_RE.fullmatch(part):
            flush_text()
            out.append(part)
        else:
            run.append(("t", part))
    flush_text()
    return "".join(out)


def atomic_save(path, doc):
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1)
    for _ in range(10):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            time.sleep(0.1)
    os.replace(tmp, path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slug", default="wushu-chronicles-2")
    ap.add_argument("--files", default="text_chineses,text_chinesesyy,xml_ui")
    ap.add_argument("--model", default="ali6parmak/hy-mt1.5:latest", help="modelo da fila limpa")
    ap.add_argument("--complex-model", default="qwen3:8b", help="modelo da fila complexa (tags/glossario)")
    ap.add_argument("--batch", type=int, default=12)
    ap.add_argument("--limit", type=int, default=0, help="traduz no maximo N textos (teste)")
    ap.add_argument("--dedupe", default="1", help="1 = traduz cada texto fonte uma vez")
    args = ap.parse_args()

    base = os.path.join(PROJECTS_ROOT, args.slug)
    ext_dir = os.path.join(base, "01_extracted")
    trans_dir = os.path.join(base, "03_translated")
    os.makedirs(trans_dir, exist_ok=True)
    state_path = os.path.join(trans_dir, "flexi_translations.json")
    glossary = load_glossary(os.path.join(base, "02_glossaries", "glossary.json"))
    tone = "wuxia" if "wuxia" in TONE_PROFILES else "neutro"

    try:
        doc = json.load(open(state_path, encoding="utf-8"))
        state = doc.get("entries") or {}
    except Exception:
        state = {}
    seen = set(state.keys())

    queue = []
    counts = {}
    for name in [f.strip() for f in args.files.split(",") if f.strip()]:
        p = os.path.join(ext_dir, name + ".jsonl")
        if not os.path.exists(p):
            continue
        for line in open(p, encoding="utf-8"):
            try:
                r = json.loads(line)
            except Exception:
                continue
            if r.get("translate") is False:
                continue
            src = r.get("source")
            if not isinstance(src, str) or not src.strip():
                continue
            counts[name] = counts.get(name, 0) + 1
            if args.dedupe == "1":
                if src in seen:
                    continue
                seen.add(src)
            else:
                continue
            # Regras deterministicas: numeral CJK e texto so de tags nao vao ao modelo.
            rule = numeric_pt(src) if not tokens_only(src) else src
            if rule is not None:
                state[src] = {"pt": rule, "model": "rule",
                              "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
                continue
            queue.append(src)
            if args.limit and len(queue) >= args.limit:
                break
    def is_complex(src):
        _, toks = protect(src)
        if any(t.startswith(("<", "{")) for t in toks):
            return True
        return any(e["source"] in src for e in glossary)

    clean_q = [s for s in queue if not is_complex(s)]
    complex_q = [s for s in queue if is_complex(s)]
    batches = []
    for phase, model in ((clean_q, args.model), (complex_q, args.complex_model)):
        for i in range(0, len(phase), args.batch):
            batches.append((phase[i:i + args.batch], model))
    total_pending = len(queue)
    print(json.dumps({"queue": total_pending, "clean": len(clean_q), "complex": len(complex_q),
                      "already": len(state), "model": args.model, "complexModel": args.complex_model},
                     ensure_ascii=False), flush=True)
    if not queue:
        return 0

    progress = pt.Progress(
        path=pt.progress_path(args.slug), task_type="text_batch", slug=args.slug,
        title=f"Wushu Chronicles 2 — traducao PT-BR ({total_pending})",
        stage="Traduzindo texto (ZH -> PT-BR)",
        model=f"{args.model} + {args.complex_model}", total=total_pending,
        current=0,
    )
    done = 0
    errors = 0
    qa_issues = []
    t0 = time.time()
    processed = 0
    try:
        for chunk, chunk_model in batches:
            try:
                got, terms = translate_batch(chunk, chunk_model, glossary, tone)
            except Exception as exc:
                got, terms = {}, []
                qa_issues.append({"error": str(exc)[:160], "at": processed})
            for i, src in enumerate(chunk):
                pt_text = got.get(i, "")
                prot, toks = protect(src)
                if not accept(pt_text, src, toks):
                    hint = ""
                    missed = glossary_misses(src, pt_text, glossary) if pt_text else []
                    if missed:
                        hint = "Use exatamente estes termos do glossario na traducao: " + "; ".join(
                            f"{m['source']} => {m['target']}" for m in missed[:6])
                    retry = translate_solo(src, chunk_model, glossary, tone, hint)
                    if accept(retry, src, toks):
                        pt_text = retry
                if not accept(pt_text, src, toks):
                    # Ultimo recurso: tags fora do prompt, texto entre elas traduzido.
                    seg = translate_segments(src, args.model, glossary, tone)
                    if accept(seg, src, toks):
                        pt_text = seg
                if not accept(pt_text, src, toks):
                    errors += 1
                    qa_issues.append({"source": src[:80], "bad": pt_text[:80], "reason": "invalida"})
                    continue
                pt_text = normalize_aliases(pt_text, src, glossary)
                missed = glossary_misses(src, pt_text, glossary)
                if missed:
                    hint = "Reescreva mantendo o sentido e use exatamente: " + "; ".join(
                        f"{m['source']} => {m['target']}" for m in missed[:6])
                    retry = translate_solo(src, chunk_model, glossary, tone, hint)
                    if accept(retry, src, toks) and not glossary_misses(src, normalize_aliases(retry, src, glossary), glossary):
                        pt_text = normalize_aliases(retry, src, glossary)
                    else:
                        qa_issues.append({"source": src[:60], "pt": pt_text[:60],
                                          "reason": "glossario", "term": missed[0]["source"]})
                state[src] = {"pt": pt_text, "model": chunk_model,
                              "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
                done += 1
            processed += len(chunk)
            atomic_save(state_path, {"updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                                     "model": args.model, "glossary": len(glossary), "entries": state})
            progress.tick(current=processed, preview_source=chunk[-1],
                          preview_target=state.get(chunk[-1], {}).get("pt", ""),
                          errors=errors)
        progress.complete(stage=f"Concluido: {done} traduzidos, {errors} falhas")
    except Exception as exc:
        progress.fail(str(exc)[:180])
        raise
    report = {
        "ok": errors == 0 or done > 0, "translated": done, "errors": errors,
        "total_state": len(state), "seconds": round(time.time() - t0, 1),
        "model": args.model, "complexModel": args.complex_model,
        "clean": len(clean_q), "complex": len(complex_q),
        "glossaryEntries": len(glossary), "qa": qa_issues[:60],
        "state": state_path,
    }
    rp = os.path.join(trans_dir, "flexi_translate_report.json")
    atomic_save(rp, report)
    print(json.dumps({k: report[k] for k in ("translated", "errors", "total_state", "seconds", "state")}, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
