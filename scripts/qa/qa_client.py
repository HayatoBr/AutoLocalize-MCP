"""Cliente do runner da sessao RDP de QA: envia um comando JSON e imprime a resposta.

Uso:
  python scripts/qa/qa_client.py '{"cmd":"ping"}'
  echo '{"cmd":"windows"}' | python scripts/qa/qa_client.py
  --port 47731 (padrao; o mesmo do runner e do setup_qa_session.py)
"""
import argparse
import json
import socket
import sys

PORT = 47731


def send(req, host="127.0.0.1", port=PORT):
    s = socket.create_connection((host, int(port)), timeout=float(req.get("_timeout", 120)))
    try:
        s.sendall((json.dumps(req) + "\n").encode("utf-8"))
        buf = b""
        while not buf.endswith(b"\n"):
            c = s.recv(65536)
            if not c:
                break
            buf += c
        return json.loads(buf.decode("utf-8"))
    finally:
        s.close()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Cliente do runner da sessao RDP de QA")
    ap.add_argument("json", nargs="?", help="comando JSON (sem argumento, le do stdin)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=PORT)
    a = ap.parse_args()
    req = json.loads(a.json) if a.json else json.loads(sys.stdin.read())
    print(json.dumps(send(req, a.host, a.port), ensure_ascii=False))
