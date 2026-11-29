"""Teste do parser/reescrita da tabela de UI (sem UnityPy, buffer sintético)."""
import importlib.util
import os
import sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
spec = importlib.util.spec_from_file_location("l10n", os.path.join(root, "scripts", "unity-l10n-table.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def block(text):
    body = text.encode("utf-8")
    return len(body).to_bytes(4, "little") + body + b"\x00" * (m.pad4(len(body)) - len(body))


def row(key, values):
    kb = key.encode("ascii")
    out = len(kb).to_bytes(4, "little") + kb + b"\x00" * (m.pad4(len(kb)) - len(kb))
    out += b"\x00" * 8 + len(values).to_bytes(4, "little")
    for v in values:
        out += block(v)
    return out


raw = row("workshop/workshop", ["创意工坊", "Workshop", ""])
raw += row("firstScene/main/enterGame", ["进入游戏", "Play", "プレイ"])
raw += b"\x00" * 32

rows = m.parse_rows(raw)
assert len(rows) == 2, f"esperava 2 linhas, achei {len(rows)}"
assert rows[0]["key"] == "workshop/workshop" and rows[0]["values"][1] == "Workshop"
assert rows[1]["values"][2] == "プレイ", rows[1]

new, applied, unchanged = m.rewrite(raw, rows, {"workshop/workshop": "Oficina", "nao/existe": "x"}, 1)
assert applied == 1 and unchanged == 1, (applied, unchanged)
assert len(new) == len(raw), "reescrita de mesmo tamanho deveria preservar o buffer"
assert b"Oficina" in new and b"Workshop" not in new
assert b"Play" in new, "as outras linhas não podem ser tocadas"

again = m.parse_rows(new)
assert len(again) == 2 and again[0]["values"][1] == "Oficina", again
assert again[1]["values"][1] == "Play"

same, applied2, _ = m.rewrite(new, again, {"workshop/workshop": "Oficina"}, 1)
assert applied2 == 0 and same == new, "reaplicar tem de ser idempotente"

print("ok tabela de UI (parseia, reescreve a coluna en e é idempotente)")
sys.exit(0)
