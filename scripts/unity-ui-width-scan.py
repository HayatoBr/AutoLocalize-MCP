#!/usr/bin/env python3
"""Largura das chaves da tabela de UI (zh/en/ja) de um `.assets` Unity.

O rótulo da tabela de UI é desenhado numa caixa fixa do prefab: a tradução não
ganha espaço quando cresce. Uma entrada muito mais larga que o original aparece
cortada na tela (`Teclado` saindo `Tecado`) e nada no build reclamava — o QA só
media `Dialog`/`MsgTips`, nunca esta tabela.

Este scanner abre o `.assets` pristino e o do build, casa as linhas por chave e
compara a coluna exibida (`--column`, padrão 1 = en). A unidade é a mesma do
`review_translation`: ideograma = 2 colunas, latino = 1. Sai com código 1 quando
alguma chave passa do orçamento (`--max-ratio`/`--max-delta`).

Uso:
    py -3 scripts/unity-ui-width-scan.py --orig backup/resources.assets \\
        --build 06_build/patch/resources.assets --json ui_width_report.json

Slot medido por chave (rótulo en curto numa caixa maior, ex.: `Hard` ->
`Difícil` no menu de dificuldade): `--allow 05_review/ui_width_allow.json`
(`{"allow": [{"key", "columns", "why"}]}`); essas chaves só estouram acima de
`columns` e as demais continuam medidas contra o original.
"""

import argparse
import importlib.util
import json
import os
import re
import sys

CJK = re.compile(r"[\u3000-\u9fff\uff00-\uffef]")
DEFAULT_COLUMN = 1  # 0 = zh, 1 = en, 2 = ja


def load_l10n():
    """Importa `unity-l10n-table.py` (nome com hífen) e reusa o parser do layout."""
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "unity-l10n-table.py")
    spec = importlib.util.spec_from_file_location("unity_l10n_table", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def visible_width(text):
    """Largura em colunas: ideograma/pontuação CJK = 2, o resto = 1."""
    return sum(2 if CJK.match(ch) else 1 for ch in (text or ""))


def read_table(assets):
    """{chave: [zh, en, ja]} da tabela de UI do `.assets`."""
    import UnityPy

    l10n = load_l10n()
    env = UnityPy.load(assets)
    obj, raw = l10n.table_object(env)
    rows = l10n.parse_rows(raw)
    return {r["key"]: r["values"] for r in rows}, obj.path_id


def load_allow(path):
    """`{chave: colunas}` do orçamento medido por chave (`--allow`).

    Aceita `{"allow": [{"key", "columns", "why"}]}`, a mesma lista solta ou um
    mapa `{chave: colunas}`; o `why` é só documentação e não entra na conta.
    """
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    entries = data.get("allow") if isinstance(data, dict) else data
    if isinstance(entries, dict):
        entries = [{"key": k, "columns": v} for k, v in entries.items()]
    slots = {}
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        key = entry.get("key")
        cols = entry.get("columns", entry.get("cols"))
        if key and isinstance(cols, (int, float)) and not isinstance(cols, bool):
            slots[str(key)] = int(cols)
    return slots


def evaluate(orig, build, column=DEFAULT_COLUMN, max_ratio=1.6, max_delta=3,
             min_columns=4, allow=None):
    """Compara as linhas e devolve o relatório (sem I/O).

    `allow` = `{chave: colunas}` medido na tela: essas chaves não usam o original
    como régua (rótulo en curto dentro de uma caixa maior), só o slot medido.
    """
    allow = allow or {}
    violations, compared = [], 0
    for key in sorted(orig):
        values = orig[key]
        if column >= len(values):
            continue
        source = values[column]
        if not source:
            continue
        target = (build.get(key) or [])
        target = target[column] if column < len(target) else ""
        compared += 1
        w_src, w_dst = visible_width(source), visible_width(target)
        item = {"key": key, "source": source, "target": target,
                "columns_source": w_src, "columns_target": w_dst,
                "delta": w_dst - w_src,
                "ratio": round(w_dst / max(w_src, 1), 2)}
        if not target.strip():
            item["reason"] = "vazio"
            violations.append(item)
            continue
        if key not in build:
            item["reason"] = "chave-ausente"
            violations.append(item)
            continue
        if key in allow:
            item["columns_budget"] = allow[key]
            if w_dst > allow[key]:
                item["reason"] = "largura"
                violations.append(item)
            continue
        grew_ratio = w_src >= min_columns and item["ratio"] >= max_ratio
        grew_abs = item["delta"] >= max_delta and w_src >= min_columns
        if grew_ratio and grew_abs:
            item["reason"] = "largura"
            violations.append(item)
    violations.sort(key=lambda v: (-v["delta"], -v["ratio"]))
    return {
        "ok": not violations,
        "column": column,
        "limits": {"max_ratio": max_ratio, "max_delta": max_delta, "min_columns": min_columns},
        "rows_original": len(orig),
        "rows_build": len(build),
        "compared": compared,
        "violations": len(violations),
        "allowed_keys": sorted(allow),
        "worst": violations[:40],
    }


def scan(orig_path, build_path, column=DEFAULT_COLUMN, max_ratio=1.6, max_delta=3,
         min_columns=4, allow=None):
    orig, orig_pid = read_table(orig_path)
    build, build_pid = read_table(build_path)
    report = evaluate(orig, build, column=column, max_ratio=max_ratio,
                      max_delta=max_delta, min_columns=min_columns, allow=allow)
    report.update({"orig": orig_path, "build": build_path,
                   "path_id_orig": orig_pid, "path_id_build": build_pid})
    return report


def main(argv=None):
    ap = argparse.ArgumentParser(description="Largura das chaves da tabela de UI (zh/en/ja).")
    ap.add_argument("--orig", required=True, help="resources.assets pristino")
    ap.add_argument("--build", required=True, help="resources.assets do build")
    ap.add_argument("--column", type=int, default=DEFAULT_COLUMN, help="coluna exibida (1 = en)")
    ap.add_argument("--max-ratio", type=float, default=1.6)
    ap.add_argument("--max-delta", type=int, default=3)
    ap.add_argument("--min-columns", type=int, default=4,
                    help="ignora rótulos curtos (abaixo disso a razão engana)")
    ap.add_argument("--allow", default="",
                    help="JSON com o orçamento medido por chave ({chave: colunas})")
    ap.add_argument("--json", default="", help="grava o relatório")
    ap.add_argument("--no-fail", action="store_true", help="só reporta (exit 0)")
    a = ap.parse_args(argv)
    try:
        allow = load_allow(a.allow) if a.allow else {}
        report = scan(a.orig, a.build, a.column, a.max_ratio, a.max_delta,
                      a.min_columns, allow=allow)
    except SystemExit as exc:  # parser não achou a tabela
        print(json.dumps({"ok": False, "error": str(exc) or "tabela de UI nao encontrada"}))
        return 2
    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as fh:
            json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False))
    if not report["ok"] and not a.no_fail:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
