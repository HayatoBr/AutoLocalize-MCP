#!/usr/bin/env python3
"""Traduz strings EN/ZH/ES/JA -> PT-BR via Ollama local, com glossario-primeiro e resume.

Uso: tools/env/Scripts/python.exe scripts/unity-translate.py <in1.jsonl> [...] --map out-map.json [--model qwen3-vl-30b-cpu] [--source-lang en] [--glossary-out glossary-draft.json]

O modelo padrao vem de translation_prompt.TRANSLATE_MODEL (LLM_MODE=cpu|hibrido
ou config/llm.json; perfis Ollama qwen3-vl-30b-cpu / qwen3-vl-30b-hibrido).

Fluxo glossário-primeiro: com --glossary-out, o script propõe termos fixos via
Ollama ANTES de traduzir, salva o rascunho e já aplica os translate:true nesta run.
Prompts e regras vêm de translation_prompt.py (espelho de src/translation-guide.js).
"""
import argparse
import json
import os
import re
import sys
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from translation_prompt import (
    TRANSLATE_MODEL,
    SUPPORTED_SOURCE_LANGS,
    SUPPORTED_TONES,
    build_translation_prompt,
    build_glossary_prompt,
    glossary_candidates,
    check_literalness,
)

GLOSSARY = {}  # preenchido via --glossary (json {source: target} ou entries[])
GLOSSARY_PATH = os.environ.get(
    "AUTOLOCALIZE_GLOSSARY", "F:/AutoLocalize-MCP/glossary.json"
)


def load_glossary(path):
    try:
        doc = json.load(open(path, encoding="utf-8"))
    except Exception:
        return {}
    if isinstance(doc, dict) and isinstance(doc.get("entries"), list):
        out = {}
        for e in doc["entries"]:
            if e.get("translate") and e.get("source"):
                out[e["source"]] = e["target"]
        return out
    if isinstance(doc, dict):
        return {k: v for k, v in doc.items() if isinstance(v, str) and v.strip()}
    return {}


GLOSSARY.update(load_glossary(GLOSSARY_PATH))

TOKEN_RE = re.compile(r"(\{[0-9]+\}|%[sdif]|%[0-9]+\$[sdif]|<[a-z/][^<>]*>|\\n|\\t)")


def protect(t):
    toks = []

    def rep(m):
        toks.append(m.group(0))
        return f"\x01{len(toks)-1}\x01"

    return TOKEN_RE.sub(rep, t), toks


def restore(t, toks):
    return re.sub(r"\x01(\d+)\x01", lambda m: toks[int(m.group(1))], t)


def apply_glossary(t):
    for s, target in GLOSSARY.items():
        t = re.sub(r"\b" + re.escape(s) + r"\b", target, t)
    return t


def ollama_raw(prompt, model, host="http://localhost:11434", timeout=600):
    req = urllib.request.Request(
        host + "/api/generate",
        data=json.dumps({"model": model, "prompt": prompt, "stream": False, "think": False}).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)["response"]


def ollama(text, model, source_lang="en", tone="neutro", host="http://localhost:11434"):
    prot, toks = protect(text)
    pre = apply_glossary(prot)
    prompt = build_translation_prompt(
        [pre], source_lang=source_lang, glossary=list(GLOSSARY.items()), tone=tone
    )
    out = ollama_raw(prompt, model, host).strip()
    if len(out) >= 2 and out[0] == out[-1] and out[0] in "\"'":
        out = out[1:-1]
    # qwen3 com think:false as vezes vaza o sufixo /no_think
    out = re.sub(r"\s*/?no_think\s*$", "", out, flags=re.IGNORECASE).strip()
    # remove artefatos de controle / exemplos de token vazados pelo modelo
    out = out.replace("\x01", "")
    out = re.sub(r"\\x[0-9a-fA-F]{2}", "", out)
    out = re.sub(r"N\\x01|\\x01N", "", out)
    out = re.sub(r"\s+", " ", out).strip()
    # resposta numerada "[1] ..." -> desembrulha
    m = re.match(r"\[?1\]?[).:\-]*\s*(.*)", out, re.DOTALL)
    if m and m.group(1).strip():
        out = m.group(1).strip()
    return restore(out, toks)


def propose_glossary(queue, model, source_lang, host, out_path):
    cands = glossary_candidates(queue)
    if not cands:
        print("glossário: nenhum candidato (textos curtos/dispersos demais)", flush=True)
        return
    prompt = build_glossary_prompt([c["term"] for c in cands], source_lang)
    try:
        raw = ollama_raw(prompt, model, host, timeout=600).strip()
    except Exception as e:
        print(f"glossário: Ollama falhou ({e}) — segue sem rascunho", flush=True)
        return
    # extrai JSON mesmo se vier com cerca de código
    m = re.search(r"\[.*\]", raw, re.DOTALL)
    try:
        entries = json.loads(m.group(0) if m else raw)
    except Exception:
        print(f"glossário: resposta fora de JSON, ignorada: {raw[:200]!r}", flush=True)
        return
    if not isinstance(entries, list):
        return
    json.dump(entries, open(out_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    added = 0
    for e in entries:
        if isinstance(e, dict) and e.get("translate") and e.get("source") and e.get("target"):
            GLOSSARY.setdefault(e["source"], e["target"])
            added += 1
    print(f"glossário: rascunho em {out_path} ({len(entries)} termos, {added} aplicados nesta run)", flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("inputs", nargs="+")
    ap.add_argument("--map", required=True)
    ap.add_argument("--model", default=TRANSLATE_MODEL)
    ap.add_argument("--source-lang", default="en", choices=SUPPORTED_SOURCE_LANGS,
                    help="idioma de origem dos textos")
    ap.add_argument("--tone", default="neutro", choices=SUPPORTED_TONES,
                    help="tom do jogo (souls/jrpg/comedia/terror/neutro)")
    ap.add_argument("--lang", default=None,
                    help="alias legado de --source-lang (ex.: en)")
    ap.add_argument("--glossary", default=GLOSSARY_PATH)
    ap.add_argument("--glossary-out", default=None,
                    help="salva rascunho de glossário (fase 1) antes de traduzir")
    ap.add_argument("--types", default="MonoBehaviour", help="tipos Unity aceitos, separados por virgula (vazio=todos)")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--batch", type=int, default=15, help="strings por chamada Ollama (15 = ~15x mais rapido)")
    a = ap.parse_args()
    source_lang = a.lang or a.source_lang
    if a.glossary != GLOSSARY_PATH:
        GLOSSARY.clear()
        GLOSSARY.update(load_glossary(a.glossary))

    try:
        themap = json.load(open(a.map, encoding="utf-8"))
    except Exception:
        themap = {}
    print(f"map existente: {len(themap)} entradas | model={a.model} src={source_lang}", flush=True)

    types = set(t.strip() for t in a.types.split(",") if t.strip()) if a.types else set()
    queue = []
    for inp in a.inputs:
        for line in open(inp, encoding="utf-8"):
            r = json.loads(line)
            if r.get("lang") != source_lang and not (source_lang == "en" and r.get("lang") in (None, "en")):
                # extratores antigos marcam tudo como en; aceita sem marca quando src=en
                if r.get("lang") not in (None, "en") or source_lang != "en":
                    continue
            if types and r.get("type") not in types:
                continue
            t = r["text"]
            if t not in themap and t not in queue:
                queue.append(t)
    if a.limit:
        queue = queue[: a.limit]
    print(f"a traduzir: {len(queue)}", flush=True)

    if a.glossary_out and queue:
        propose_glossary(queue, a.model, source_lang, "http://localhost:11434", a.glossary_out)

    def ollama_batch(texts, model):
        prompt = build_translation_prompt(texts, source_lang=source_lang, glossary=list(GLOSSARY.items()), tone=a.tone)
        out = ollama_raw(prompt, model, timeout=600)
        lines = {}
        for line in out.strip().split("\n"):
            m = re.match(r"\[?(\d+)\]?[).:\-]*\s*(.*)", line.strip())
            if m:
                idx = int(m.group(1)) - 1
                if 0 <= idx < len(texts):
                    lines[idx] = m.group(2).strip().strip("\"'")
        return lines

    def clean(t, toks):
        t = re.sub(r"\s*/?no_think\s*$", "", t, flags=re.IGNORECASE).strip()
        t = t.replace("\x01", "")
        t = re.sub(r"\\\\x[0-9a-fA-F]{2}", "", t)
        t = re.sub(r"\s+", " ", t).strip()
        return restore(t, toks)

    done = 0
    try:
        if a.batch <= 1:
            for t in queue:
                try:
                    themap[t] = ollama(t, a.model, source_lang, a.tone)
                except Exception as e:
                    print(f"ERRO em {t[:50]!r}: {e}", flush=True)
                    break
                done += 1
                if done % 10 == 0:
                    json.dump(themap, open(a.map, "w", encoding="utf-8"), ensure_ascii=False)
                    print(f"  {done}/{len(queue)}", flush=True)
        else:
            B = a.batch
            for s in range(0, len(queue), B):
                chunk = queue[s: s + B]
                prots = [protect(t) for t in chunk]
                pre = [apply_glossary(p) for p, _ in prots]
                try:
                    got = ollama_batch(pre, a.model)
                except Exception as e:
                    print(f"ERRO lote {s}: {e}", flush=True)
                    break
                for i, t in enumerate(chunk):
                    if i in got and got[i]:
                        themap[t] = clean(got[i], prots[i][1])
                        done += 1
                    else:
                        try:
                            themap[t] = ollama(t, a.model, source_lang, a.tone)  # fallback individual
                            done += 1
                        except Exception as e:
                            print(f"ERRO em {t[:50]!r}: {e}", flush=True)
                json.dump(themap, open(a.map, "w", encoding="utf-8"), ensure_ascii=False)
                print(f"  {min(s+B, len(queue))}/{len(queue)}", flush=True)
    finally:
        json.dump(themap, open(a.map, "w", encoding="utf-8"), ensure_ascii=False)
    # QA puro pós-tradução (sem rede): calques/PT-PT/inglês residual na run.
    qa_issues = []
    for _t in queue:
        _p = themap.get(_t, "")
        if not _p:
            continue
        for kind, detail in check_literalness(_t, _p, source_lang):
            qa_issues.append((kind, _t, _p, detail))
            if len(qa_issues) >= 20:
                break
        if len(qa_issues) >= 20:
            break
    print(f"OK traduzidas={done} total_map={len(themap)} -> {a.map}")
    print(f"QA: {len(qa_issues)} trecho(s) com suspeita (mostrando até 20) | tom={a.tone}")
    for kind, _t, _p, detail in qa_issues:
        print(f"  [{kind}] {_t[:60]!r} -> {_p[:60]!r} ({detail})")


if __name__ == "__main__":
    main()
