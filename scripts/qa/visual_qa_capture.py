#!/usr/bin/env python3
"""Auditoria visual automática em segundo plano (`visual_qa_capture`).

Captura/inspeciona frames de tela do jogo e aponta, por OCR (PaddleOCR 3.x,
`enable_mkldnn=False`) e heurísticas locais:

  E_VISUAL_BLACK_SCREEN     frame preto/vazio (crash ou tela preta no boot)
  E_VISUAL_CJK_RESIDUAL     hanzi/CJK residual visível (conf >= 0.5)
  E_VISUAL_MISSING_GLYPH    caractere substituto/quadrado (□, ☐, U+FFFD...)
  W_VISUAL_EN_LEAK          termo de UI em inglês fora do glossário translate:false
  W_VISUAL_EDGE_CLIP        texto a <= 4 px da borda lateral do frame
  W_VISUAL_GLYPH_GAP        espaço anômalo em acento ("atr á s", "Ess ê ncia")
  W_VISUAL_LOW_CONTRAST     contraste baixo texto x fundo local (info)

Modos:
  --mode folder (padrão seguro)  lê PNG/JPG de --input-dir
                                 (default: projects/<slug>/05_review/screenshots/)
  --mode window                  localiza o HWND de um jogo já aberto (título ou
                                 basename do exePath) e captura sem roubar foco
  --mode background              SÓ com --launch-game explícito: lança o exe num
                                 Desktop virtual oculto (CreateDesktopW), janela
                                 em modo janela para Unity (-screen-fullscreen 0
                                 -popupwindow); se o Desktop falhar ou a engine
                                 pausar fora do foco, cai para janela fora da
                                 área visível (x=-32000, y=-32000) com foco só no
                                 instante da captura. Captura via PrintWindow
                                 (PW_RENDERFULLCONTENT) e teclas via PostMessageW
                                 (sem mouse físico nem SendInput).
                                 Processo e Desktop são fechados em `finally`.
  --mode rdp                     sessão RDP paralela (usuário de QA): conversa com
                                 o runner em 127.0.0.1:<--rdp-port> (default 47731)
                                 que, dentro da sessão RDP, captura a janela do jogo
                                 (recorte da tela da sessão), envia teclas e cliques
                                 reais; o console do usuário não é tocado. Sem
                                 --launch-game apenas anexa a um jogo já aberto.

Uso:
  python scripts/qa/visual_qa_capture.py --slug bloodyspell --mode folder
  python scripts/qa/visual_qa_capture.py --slug bloodyspell --mode window
  python scripts/qa/visual_qa_capture.py --slug bloodyspell --mode background --launch-game --keys "Enter,Down,Esc"
  python scripts/qa/visual_qa_capture.py --selftest
"""
import argparse
import ctypes
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# ---- regras ---------------------------------------------------------------- #
BLACK_MEAN_MAX = 10.0
BLACK_STD_MAX = 6.0
CJK_MIN_CONF = 0.5
CJK_RE = re.compile(
    r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]")
MISSING_GLYPH_CHARS = set("□☐☒▯⬜⬛\ufffd")
EN_LEAK_TERMS = ["Play", "Options", "Settings", "Workshop", "Quit", "Back",
                 "Continue", "Confirm", "Cancel", "Press", "Hold down"]
EDGE_MARGIN = 4
LOW_CONTRAST_RATIO = 3.0
ACCENTS = "áéíóúâêôãõçÁÉÍÓÚÂÊÔÃÕÇ"
# acento solto no meio de palavra ("atr á s", "Ess ê ncia"); "é"/"à" são
# palavras válidas de uma letra ("Essa é boa") e não contam como vão.
GLYPH_GAP_RE = re.compile(rf"[A-Za-zÀ-ÿ]{{2,}}\s+([{ACCENTS}])\s+[A-Za-zÀ-ÿ]+")
VALID_ONE_LETTER = {"é", "à"}
MIN_TEXT_CONF = 0.35

SEVERITIES = {
    "E_VISUAL_BLACK_SCREEN": "error",
    "E_VISUAL_CJK_RESIDUAL": "error",
    "E_VISUAL_MISSING_GLYPH": "error",
    "W_VISUAL_EN_LEAK": "warning",
    "W_VISUAL_EDGE_CLIP": "warning",
    "W_VISUAL_GLYPH_GAP": "warning",
    "W_VISUAL_LOW_CONTRAST": "info",
}
COLORS = {"error": (220, 40, 40), "warning": (255, 170, 0), "info": (60, 140, 255)}
CODES_BY_SEVERITY = {
    "error": ["E_VISUAL_BLACK_SCREEN", "E_VISUAL_CJK_RESIDUAL", "E_VISUAL_MISSING_GLYPH"],
    "warning": ["W_VISUAL_EN_LEAK", "W_VISUAL_EDGE_CLIP", "W_VISUAL_GLYPH_GAP"],
    "info": ["W_VISUAL_LOW_CONTRAST"],
}

# Teclas -> virtual-key codes (PostMessageW WM_KEYDOWN/WM_KEYUP).
VK_KEYS = {
    "enter": 0x0D, "return": 0x0D, "esc": 0x1B, "escape": 0x1B,
    "space": 0x20, "tab": 0x09, "back": 0x08, "backspace": 0x08,
    "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27,
    "shift": 0x10, "ctrl": 0x11, "alt": 0x12, "delete": 0x2E,
}


def vk_for(key):
    """Nome da tecla (`Enter`, `Down`, `A`...) -> código virtual do Windows."""
    k = str(key or "").strip().lower()
    if not k:
        return 0
    if k in VK_KEYS:
        return VK_KEYS[k]
    if len(k) == 1:
        ch = k.upper()
        if "A" <= ch <= "Z" or "0" <= ch <= "9":
            return ord(ch)
    return 0


def window_launch_args(engine):
    """Argumentos extras para rodar o jogo em janela (Unity precisa dos dois)."""
    if str(engine or "").strip().lower() == "unity":
        return ["-screen-fullscreen", "0", "-popupwindow"]
    return []


def is_windows11():
    """Windows 11 (build >= 22000): Desktop oculto recusa SetCursorPos/SendInput."""
    if os.name != "nt":
        return False
    try:
        return sys.getwindowsversion().build >= 22000
    except Exception:
        return False


def check_background_request(mode, launch_game, force=False):
    """`background` só é permitido com `--launch-game` explícito e, no Windows 11,
    somente com `--force-background` (jogos não funcionam no Desktop oculto)."""
    if mode == "background" and not launch_game:
        raise PermissionError(
            "modo background exige --launch-game explícito (nunca abre o jogo sozinho)")
    if mode == "background" and launch_game and is_windows11() and not force:
        raise PermissionError(
            "modo background NAO serve para jogos no Windows 11 23H2 (SetCursorPos/SendInput = "
            "ERROR_ACCESS_DENIED; Direct3D nao aparece no PrintWindow). Use --mode rdp com "
            "scripts/qa/setup_qa_session.py up (--rdp-port 47731). Para forcar: --force-background")
    return True


# ---- utilidades puras ------------------------------------------------------ #
def frame_stats(img):
    """(média, desvio padrão) da luminância do frame."""
    import numpy as np
    gray = img.convert("L")
    arr = np.asarray(gray, dtype=np.float32)
    return float(arr.mean()), float(arr.std())


def is_black_frame(img):
    """Frame praticamente preto/vazio (crash ou tela preta no boot)."""
    mean, std = frame_stats(img)
    return mean <= BLACK_MEAN_MAX and std <= BLACK_STD_MAX


def default_input_dir(project_dir):
    return os.path.join(project_dir, "05_review", "screenshots")


def default_out_dir(project_dir, ts=None):
    stamp = ts or datetime.now().strftime("%Y%m%d-%H%M%S")
    return os.path.join(project_dir, "05_review", "visual_qa", stamp)


def load_no_translate_terms(paths):
    """Termos `translate: false` dos glossários (não contam como vazamento EN)."""
    out = set()
    for path in paths or []:
        if not path or not os.path.exists(path):
            continue
        try:
            with open(path, encoding="utf-8") as fh:
                doc = json.load(fh)
        except Exception:  # noqa: BLE001
            continue
        entries = doc.get("entries", []) if isinstance(doc, dict) else (doc if isinstance(doc, list) else [])
        for e in entries:
            if not isinstance(e, dict) or e.get("translate") is not False:
                continue
            for key in ("source", "text", "original"):
                val = str(e.get(key) or "").strip()
                if val:
                    out.add(val.lower())
            for alias in e.get("aliases") or []:
                val = str(alias or "").strip()
                if val:
                    out.add(val.lower())
    return out


def detect_cjk(text):
    return bool(CJK_RE.search(str(text or "")))


def detect_missing_glyph(text):
    return any(ch in MISSING_GLYPH_CHARS for ch in str(text or ""))


def detect_en_leaks(text, no_translate=None):
    """Termos de UI em inglês no texto, fora do glossário translate:false."""
    raw = str(text or "").strip()
    if not raw:
        return []
    exempt = {str(x).strip().lower() for x in (no_translate or set()) if str(x).strip()}
    if raw.lower() in exempt:
        return []
    found = []
    for term in EN_LEAK_TERMS:
        pat = r"\b" + r"\s+".join(re.escape(part) for part in term.split()) + r"\b"
        m = re.search(pat, raw, flags=re.IGNORECASE)
        if m and m.group(0).strip().lower() not in exempt:
            found.append(term)
    return found


def detect_edge_clip(bbox, width, height=None, margin=EDGE_MARGIN):
    try:
        x1, _y1, x2, _y2 = [float(v) for v in bbox[:4]]
    except Exception:  # noqa: BLE001
        return False
    return x1 <= float(margin) or x2 >= float(width) - float(margin)


def detect_glyph_gaps(text):
    """Espaço anômalo dentro de palavra acentuada ("atr á s", "Ess ê ncia")."""
    gaps = []
    for m in GLYPH_GAP_RE.finditer(str(text or "")):
        if m.group(1) in VALID_ONE_LETTER:
            # "Essa é boa": o acento é palavra válida; só conta com fragmento
            # colado e curto demais dos dois lados (ex.: "atr é s").
            left = m.group(0)[:m.start(1) - m.start(0)].strip()
            if len(left) > 2:
                continue
        gaps.append(m.group(0))
    return gaps


def _srgb_lin(v):
    v = max(0.0, min(255.0, float(v))) / 255.0
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def contrast_ratio(img, bbox):
    """Razão de contraste (WCAG) entre o texto na bbox e o fundo ao redor."""
    import numpy as np
    gray = np.asarray(img.convert("L"), dtype=np.float32)
    h, w = gray.shape[:2]
    try:
        x1, y1, x2, y2 = [int(round(float(v))) for v in bbox[:4]]
    except Exception:  # noqa: BLE001
        return 21.0
    x1, x2 = max(0, min(w, x1)), max(0, min(w, x2))
    y1, y2 = max(0, min(h, y1)), max(0, min(h, y2))
    if x2 - x1 < 2 or y2 - y1 < 2:
        return 21.0
    region = gray[y1:y2, x1:x2]
    pad = 6
    ox1, oy1 = max(0, x1 - pad), max(0, y1 - pad)
    ox2, oy2 = min(w, x2 + pad), min(h, y2 + pad)
    outer = gray[oy1:oy2, ox1:ox2]
    mask = np.ones(outer.shape, dtype=bool)
    mask[y1 - oy1:y2 - oy1, x1 - ox1:x2 - ox1] = False
    bg = float(np.median(outer[mask])) if mask.any() else float(np.median(region))
    hi, lo = float(np.percentile(region, 97)), float(np.percentile(region, 3))
    fg = hi if abs(hi - bg) >= abs(lo - bg) else lo
    l1, l2 = _srgb_lin(max(fg, bg)), _srgb_lin(min(fg, bg))
    return (l1 + 0.05) / (l2 + 0.05)


def _finding(code, frame, message, text="", conf=None, bbox=None, **extra):
    item = {"code": code, "severity": SEVERITIES[code], "frame": frame,
            "message": message, "text": str(text or ""), "bbox": bbox}
    if conf is not None:
        item["conf"] = round(float(conf), 3)
    item.update(extra)
    return item


def evaluate_frame(img, dets, no_translate=None, frame="", width=None, height=None):
    """Aplica todas as regras de detecção a um frame e às detecções do OCR."""
    w = int(width or img.width)
    h = int(height or img.height)
    findings = []
    mean, std = frame_stats(img)
    if mean <= BLACK_MEAN_MAX and std <= BLACK_STD_MAX:
        findings.append(_finding(
            "E_VISUAL_BLACK_SCREEN", frame,
            f"frame praticamente preto/vazio (média {mean:.1f}, desvio {std:.1f})",
            lumaMean=round(mean, 2), lumaStd=round(std, 2)))
        return findings
    for det in dets or []:
        text = str(det.get("text") or "").strip()
        if not text:
            continue
        conf = float(det.get("conf", 1.0))
        if conf < MIN_TEXT_CONF:
            continue
        bbox = [float(v) for v in (det.get("bbox") or [0, 0, 0, 0])[:4]]
        if bbox[2] > bbox[0] and bbox[3] > bbox[1] and conf >= CJK_MIN_CONF and detect_cjk(text):
            findings.append(_finding(
                "E_VISUAL_CJK_RESIDUAL", frame,
                f"texto CJK residual visível: {text}", text, conf, bbox))
        if detect_missing_glyph(text):
            findings.append(_finding(
                "E_VISUAL_MISSING_GLYPH", frame,
                f"caractere substituto/quadrado no texto: {text}", text, conf, bbox))
        leaks = detect_en_leaks(text, no_translate)
        if leaks:
            findings.append(_finding(
                "W_VISUAL_EN_LEAK", frame,
                f"termo de UI em inglês fora do glossário: {', '.join(leaks)}", text, conf, bbox,
                terms=leaks))
        if bbox[2] > bbox[0] and bbox[3] > bbox[1] and detect_edge_clip(bbox, w, h):
            findings.append(_finding(
                "W_VISUAL_EDGE_CLIP", frame,
                f"texto encostado na borda lateral (x1={bbox[0]:.0f}, x2={bbox[2]:.0f}): {text}",
                text, conf, bbox))
        gaps = detect_glyph_gaps(text)
        if gaps:
            findings.append(_finding(
                "W_VISUAL_GLYPH_GAP", frame,
                f"espaçamento anômalo em acento: {', '.join(gaps)}", text, conf, bbox))
        if bbox[2] > bbox[0] and bbox[3] > bbox[1]:
            ratio = contrast_ratio(img, bbox)
            if ratio < LOW_CONTRAST_RATIO:
                findings.append(_finding(
                    "W_VISUAL_LOW_CONTRAST", frame,
                    f"contraste baixo texto/fundo ({ratio:.2f}:1): {text}", text, conf, bbox,
                    contrast=round(ratio, 2)))
    return findings


def annotate_frame(img, findings, frame=""):
    """Desenha as caixas dos alertas (vermelho=erro, laranja=aviso, azul=info)."""
    from PIL import ImageDraw, ImageFont
    out = img.convert("RGB").copy()
    draw = ImageDraw.Draw(out)
    try:
        font = ImageFont.load_default()
    except Exception:  # noqa: BLE001
        font = None
    for f in findings or []:
        color = COLORS.get(f.get("severity"), (255, 255, 255))
        bbox = f.get("bbox")
        label = str(f.get("code") or "")
        if bbox and len(bbox) >= 4 and bbox[2] > bbox[0] and bbox[3] > bbox[1]:
            x1, y1, x2, y2 = [int(round(float(v))) for v in bbox[:4]]
            draw.rectangle([x1, y1, x2, y2], outline=color, width=3)
            ty = max(0, y1 - 14)
            draw.rectangle([x1, ty, x1 + 8 * len(label) + 8, ty + 13], fill=color)
            draw.text((x1 + 3, ty + 1), label, fill=(255, 255, 255), font=font)
        else:
            text = f"{label}" + (f" — {f.get('message')}" if f.get("message") else "")
            draw.rectangle([8, 8, min(out.width - 1, 12 + 7 * len(text)), 30], fill=color)
            draw.text((12, 14), text[:120], fill=(255, 255, 255), font=font)
    if frame:
        draw.text((8, max(8, out.height - 18)), f"frame: {frame}", fill=(255, 255, 255), font=font)
    return out


# ---- OCR (PaddleOCR 3.x, enable_mkldnn=False) ------------------------------ #
def build_ocr(lang="ch", min_conf=MIN_TEXT_CONF):
    try:
        from paddleocr import PaddleOCR
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(
            "PaddleOCR não disponível no tools/env (rode scripts/video/setup_propainter.py)") from exc
    attempts = [
        {"lang": lang, "use_textline_orientation": False, "enable_mkldnn": False,
         "text_rec_score_thresh": float(min_conf)},
        {"lang": lang, "use_textline_orientation": False, "enable_mkldnn": False},
        {"lang": lang, "enable_mkldnn": False},
        {"lang": lang},
    ]
    last = None
    for kw in attempts:
        try:
            return PaddleOCR(**kw)
        except Exception as exc:  # noqa: BLE001
            last = exc
    raise RuntimeError(f"PaddleOCR indisponível: {last}")


def ocr_lines(result):
    """Normaliza 3.x (`rec_texts/rec_polys/rec_scores`) e 2.x (páginas)."""
    lines = []
    for page in result or []:
        if hasattr(page, "get"):
            texts = page.get("rec_texts") or []
            polys = page.get("rec_polys")
            if polys is None:
                polys = page.get("dt_polys") or []
            scores = page.get("rec_scores") or []
            for i, text in enumerate(texts):
                if i >= len(polys):
                    continue
                lines.append({"text": str(text or "").strip(),
                              "conf": float(scores[i]) if i < len(scores) else 1.0,
                              "poly": polys[i]})
            continue
        for row in page or []:
            if not row or len(row) < 2:
                continue
            box, pair = row[0], row[1]
            if isinstance(pair, (list, tuple)):
                text, conf = str(pair[0] or ""), float(pair[1])
            else:
                text, conf = str(pair or ""), 1.0
            lines.append({"text": text.strip(), "conf": conf, "poly": box})
    return lines


def ocr_detect(ocr, img):
    """Detecções do frame: texto, confiança e bbox [x1,y1,x2,y2] em pixels."""
    import numpy as np
    arr = np.asarray(img.convert("RGB"))
    res = ocr.predict(arr) if hasattr(ocr, "predict") else ocr.ocr(arr, cls=False)
    dets = []
    for line in ocr_lines(res):
        text, conf = line["text"], line["conf"]
        if not text or conf < MIN_TEXT_CONF:
            continue
        xs = [float(p[0]) for p in line["poly"]]
        ys = [float(p[1]) for p in line["poly"]]
        dets.append({"text": text, "conf": round(conf, 3),
                     "bbox": [min(xs), min(ys), max(xs), max(ys)]})
    return dets


# ---- Win32: captura sem foco, teclado direcionado, desktop virtual --------- #
if os.name == "nt":
    from ctypes import wintypes
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG),
                    ("biHeight", wintypes.LONG), ("biPlanes", wintypes.WORD),
                    ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                    ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG),
                    ("biYPelsPerMeter", wintypes.LONG), ("biClrUsed", wintypes.DWORD),
                    ("biClrImportant", wintypes.DWORD)]

    user32.GetWindowDC.restype = wintypes.HDC
    user32.GetWindowDC.argtypes = [wintypes.HWND]
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.ReleaseDC.restype = ctypes.c_int
    user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    user32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
    user32.PrintWindow.restype = wintypes.BOOL
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    user32.PostMessageW.restype = wintypes.BOOL
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                    ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.CreateDesktopW.restype = wintypes.HANDLE
    user32.CreateDesktopW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.c_void_p,
                                      wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]
    user32.CloseDesktop.argtypes = [wintypes.HANDLE]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleBitmap.restype = wintypes.HBITMAP
    gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteDC.argtypes = [wintypes.HDC]
    gdi32.GetDIBits.argtypes = [wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT,
                                ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD,
                                                    wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

PW_RENDERFULLCONTENT = 0x00000002
WM_KEYDOWN = 0x0100
WM_KEYUP = 0x0101
SWP_NOSIZE = 0x0001
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
GENERIC_ALL = 0x10000000
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


def _process_basename(pid):
    if os.name != "nt" or not pid:
        return ""
    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = wintypes.DWORD(len(buf))
        if not kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return ""
        return os.path.basename(buf.value)
    finally:
        kernel32.CloseHandle(h)


def enumerate_windows():
    """Lista janelas visíveis: [{hwnd, title, pid, exe}] (só Windows)."""
    if os.name != "nt":
        return []
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def _cb(hwnd, _lparam):
        if not user32.IsWindowVisible(hwnd):
            return True
        n = user32.GetWindowTextLengthW(hwnd)
        title = ""
        if n > 0:
            buf = ctypes.create_unicode_buffer(n + 2)
            user32.GetWindowTextW(hwnd, buf, n + 2)
            title = buf.value
        pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        exe = _process_basename(pid.value)
        if title or exe:
            found.append({"hwnd": int(hwnd), "title": title, "pid": int(pid.value), "exe": exe})
        return True

    user32.EnumWindows(_cb, 0)
    return found


def find_window(title="", exe_basename=""):
    """Acha o HWND pelo título (contém) ou pelo basename do exe do processo."""
    want_exe = os.path.basename(str(exe_basename or "")).lower()
    want_title = str(title or "").strip().lower()
    for win in enumerate_windows():
        if want_exe and win["exe"].lower() == want_exe:
            return win["hwnd"]
        if want_title and want_title in win["title"].lower():
            return win["hwnd"]
    return None


def capture_hwnd(hwnd, out_path):
    """PrintWindow(PW_RENDERFULLCONTENT) direto no HWND, sem roubar foco."""
    if os.name != "nt":
        raise RuntimeError("captura de HWND só funciona no Windows")
    from PIL import Image
    rect = wintypes.RECT()
    if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        raise RuntimeError("GetWindowRect falhou (janela inválida)")
    w = int(rect.right - rect.left)
    h = int(rect.bottom - rect.top)
    if w <= 0 or h <= 0:
        raise RuntimeError(f"janela com tamanho inválido: {w}x{h}")
    hdc = user32.GetWindowDC(hwnd)
    if not hdc:
        raise RuntimeError("GetWindowDC falhou")
    mem = gdi32.CreateCompatibleDC(hdc)
    bmp = gdi32.CreateCompatibleBitmap(hdc, w, h)
    old = gdi32.SelectObject(mem, bmp)
    try:
        ok = user32.PrintWindow(hwnd, mem, PW_RENDERFULLCONTENT)
        if not ok:
            raise RuntimeError("PrintWindow falhou (janela minimizada/protegida?)")
        bmi = BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
        bmi.biWidth = w
        bmi.biHeight = -h  # top-down
        bmi.biPlanes = 1
        bmi.biBitCount = 32
        bmi.biCompression = 0
        buf = ctypes.create_string_buffer(w * h * 4)
        lines = gdi32.GetDIBits(mem, bmp, 0, h, buf, ctypes.byref(bmi), 0)
        if not lines:
            raise RuntimeError("GetDIBits falhou")
        img = Image.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB")
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        img.save(out_path)
        return out_path
    finally:
        gdi32.SelectObject(mem, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mem)
        user32.ReleaseDC(hwnd, hdc)


def send_key(hwnd, key):
    """PostMessageW(WM_KEYDOWN/WM_KEYUP) direto no HWND, sem SendInput."""
    vk = vk_for(key)
    if not vk:
        raise ValueError(f"tecla desconhecida: {key}")
    user32.PostMessageW(hwnd, WM_KEYDOWN, vk, 0x00000001)
    time.sleep(0.04)
    user32.PostMessageW(hwnd, WM_KEYUP, vk, 0xC0000001)
    return vk


def move_window_offscreen(hwnd, x=-32000, y=-32000):
    return bool(user32.SetWindowPos(hwnd, None, int(x), int(y), 0, 0,
                                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE))


def create_hidden_desktop(name="AutoLocalizeQA"):
    """Desktop secundário oculto; None se o Windows recusar."""
    if os.name != "nt":
        return None
    handle = user32.CreateDesktopW(name, None, None, 0, GENERIC_ALL, None)
    return int(handle) if handle else None


def close_desktop(handle):
    if os.name == "nt" and handle:
        try:
            user32.CloseDesktop(ctypes.c_void_p(handle))
        except Exception:  # noqa: BLE001
            pass


def terminate_process(proc):
    if not proc:
        return
    try:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:  # noqa: BLE001
                proc.kill()
                proc.wait(timeout=5)
    except Exception:  # noqa: BLE001
        pass


def resolve_exe(project, exe_arg=""):
    if exe_arg:
        return os.path.abspath(exe_arg)
    exe = str(project.get("exePath") or "").strip()
    if exe and os.path.exists(exe):
        return exe
    game_dir = str(project.get("gameDir") or "").strip()
    if game_dir and os.path.isdir(game_dir):
        name = str(project.get("name") or "").strip().lower().replace(" ", "")
        cands = [f for f in os.listdir(game_dir) if f.lower().endswith(".exe")]
        for f in cands:
            if name and name in f.lower().replace(" ", ""):
                return os.path.join(game_dir, f)
        if cands:
            return os.path.join(game_dir, sorted(cands)[0])
    return ""


# ---- inspeção de frames ---------------------------------------------------- #
def find_images(input_dir):
    exts = (".png", ".jpg", ".jpeg", ".bmp", ".webp")
    if not os.path.isdir(input_dir):
        return []
    return [os.path.join(input_dir, f) for f in sorted(os.listdir(input_dir))
            if f.lower().endswith(exts) and os.path.isfile(os.path.join(input_dir, f))]


def inspect_images(paths, out_dir, no_translate, ocr=None, lang="ch",
                   fallback_vision=False, max_frames=None, use_ocr=True):
    """Roda OCR + regras em cada imagem; grava anotados e o relatório JSON.

    `use_ocr=False` pula o PaddleOCR (usado no self-test offline para não
    carregar modelo; o teste injeta as detecções direto nas regras).
    """
    from PIL import Image
    os.makedirs(out_dir, exist_ok=True)
    ocr_obj = ocr
    ocr_note = ""
    if paths and ocr_obj is None and use_ocr:
        try:
            ocr_obj = build_ocr(lang)
        except Exception as exc:  # noqa: BLE001
            if not fallback_vision:
                raise
            ocr_note = f"OCR indisponível, modo fallbackVision: {exc}"
    frames = []
    findings = []
    for path in paths[:max_frames] if max_frames else paths:
        name = os.path.basename(path)
        with Image.open(path) as raw:
            img = raw.convert("RGB")
        mean, std = frame_stats(img)
        dets = []
        black = mean <= BLACK_MEAN_MAX and std <= BLACK_STD_MAX
        if not black and ocr_obj is not None:
            try:
                dets = ocr_detect(ocr_obj, img)
            except Exception as exc:  # noqa: BLE001
                if not fallback_vision:
                    raise
                ocr_note = f"OCR falhou em {name}: {exc}"
        got = evaluate_frame(img, dets, no_translate, frame=name,
                             width=img.width, height=img.height)
        annotated = annotate_frame(img, got, frame=name)
        ann_path = os.path.join(out_dir, f"{os.path.splitext(name)[0]}_annotated.png")
        annotated.save(ann_path)
        for f in got:
            f["annotated"] = ann_path
        findings.extend(got)
        frames.append({"file": name, "path": path, "annotated": ann_path,
                       "width": img.width, "height": img.height,
                       "lumaMean": round(mean, 2), "lumaStd": round(std, 2),
                       "detections": dets, "findings": len(got)})
    summary = summarize_findings(findings)
    report = {
        "ok": True, "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "outDir": out_dir, "frames": frames, "findings": findings, "summary": summary,
    }
    if ocr_note:
        report["ocrNote"] = ocr_note
    with open(os.path.join(out_dir, "visual_qa_report.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    return report


def summarize_findings(findings):
    by_code = {}
    counts = {"error": 0, "warning": 0, "info": 0}
    for f in findings or []:
        code = f.get("code", "")
        by_code[code] = by_code.get(code, 0) + 1
        sev = f.get("severity", "info")
        if sev in counts:
            counts[sev] += 1
    return {"total": len(findings or []), **counts, "byCode": by_code}


# ---- sessões de captura ---------------------------------------------------- #
def run_folder(input_dir, out_dir, no_translate, lang="ch", max_frames=10,
               fallback_vision=False):
    paths = find_images(input_dir)
    if not paths:
        return {"ok": False, "mode": "folder", "error": f"nenhum PNG/JPG em {input_dir}",
                "inputDir": input_dir, "outDir": out_dir}
    report = inspect_images(paths, out_dir, no_translate, lang=lang,
                            fallback_vision=fallback_vision, max_frames=int(max_frames))
    report["mode"] = "folder"
    report["inputDir"] = input_dir
    return report


def run_window(out_dir, title="", exe_basename="", keys=None, max_frames=10,
               interval_sec=2.0, lang="ch", no_translate=None, fallback_vision=False):
    if os.name != "nt":
        return {"ok": False, "mode": "window", "error": "captura de janela só no Windows"}
    hwnd = find_window(title=title, exe_basename=exe_basename)
    if not hwnd:
        return {"ok": False, "mode": "window",
                "error": f"janela não encontrada (título='{title}', exe='{exe_basename}')"}
    os.makedirs(out_dir, exist_ok=True)
    raw_dir = os.path.join(out_dir, "_raw")
    os.makedirs(raw_dir, exist_ok=True)
    paths = []
    keys = list(keys or [])
    for i in range(int(max_frames)):
        if i > 0 and i - 1 < len(keys) and keys[i - 1]:
            send_key(hwnd, keys[i - 1])
        cap = os.path.join(raw_dir, f"capture_{i + 1:03d}.png")
        capture_hwnd(hwnd, cap)
        paths.append(cap)
        if i + 1 < int(max_frames) and interval_sec > 0:
            time.sleep(float(interval_sec))
    report = inspect_images(paths, out_dir, no_translate or set(), lang=lang,
                            fallback_vision=fallback_vision, max_frames=None)
    report["mode"] = "window"
    report["hwnd"] = hwnd
    return report


def _launch_background(exe, engine, extra_args, desktop_name=None):
    args = [exe] + window_launch_args(engine) + list(extra_args or [])
    kwargs = {"cwd": os.path.dirname(exe) or None,
              "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if desktop_name:
        si = subprocess.STARTUPINFO()
        si.lpDesktop = desktop_name
        kwargs["startupinfo"] = si
    return subprocess.Popen(args, **kwargs)


def run_background(exe, engine, title="", keys=None, max_frames=10, interval_sec=2.0,
                   lang="ch", no_translate=None, fallback_vision=False, out_dir="",
                   extra_args=None):
    """Lançamento em segundo plano: Desktop virtual → fallback fora da tela."""
    if os.name != "nt":
        return {"ok": False, "mode": "background", "error": "modo background só no Windows"}
    if not exe or not os.path.exists(exe):
        return {"ok": False, "mode": "background", "error": f"exe não encontrado: {exe or '(vazio)'}"}
    exe_base = os.path.basename(exe)
    keys = list(keys or [])
    desktop_name = "AutoLocalizeQA"
    desktop_handle = None
    proc = None
    fallback_used = False
    session_label = "desktop"
    try:
        desktop_handle = create_hidden_desktop(desktop_name)
        proc = _launch_background(exe, engine, extra_args or [],
                                  desktop_name if desktop_handle else None)
        hwnd = None
        deadline = time.time() + 40
        while time.time() < deadline and proc.poll() is None:
            hwnd = find_window(title=title, exe_basename=exe_base)
            if hwnd:
                break
            time.sleep(0.4)
        if not hwnd and proc.poll() is not None:
            return {"ok": False, "mode": "background",
                    "error": f"jogo encerrou antes de abrir janela (exit {proc.returncode})"}
        if not hwnd:
            return {"ok": False, "mode": "background", "error": "janela do jogo não apareceu"}
        # Sonda: o jogo renderiza no desktop oculto? Se a primeira captura for
        # preta ou idêntica depois de uma tecla, a engine pausou fora do foco.
        os.makedirs(out_dir, exist_ok=True)
        probe_dir = os.path.join(out_dir, "_probe")
        os.makedirs(probe_dir, exist_ok=True)
        p1 = os.path.join(probe_dir, "probe_1.png")
        capture_hwnd(hwnd, p1)
        from PIL import Image
        with Image.open(p1) as im1:
            paused = im1.convert("RGB").getbbox() is None or is_black_frame(im1)
        if not paused:
            if keys:
                send_key(hwnd, keys[0])
                time.sleep(0.5)
            p2 = os.path.join(probe_dir, "probe_2.png")
            capture_hwnd(hwnd, p2)
            with open(p1, "rb") as f1, open(p2, "rb") as f2:
                paused = f1.read() == f2.read()
        if paused:
            # Fallback: janela fora da área visível + foco só na captura.
            terminate_process(proc)
            proc = None
            close_desktop(desktop_handle)
            desktop_handle = None
            fallback_used = True
            session_label = "offscreen"
            proc = _launch_background(exe, engine, extra_args or [])
            deadline = time.time() + 40
            hwnd = None
            while time.time() < deadline and proc.poll() is None:
                hwnd = find_window(title=title, exe_basename=exe_base)
                if hwnd:
                    break
                time.sleep(0.4)
            if not hwnd:
                return {"ok": False, "mode": "background",
                        "error": "fallback: janela do jogo não apareceu"}
            move_window_offscreen(hwnd)
        raw_dir = os.path.join(out_dir, "_raw")
        os.makedirs(raw_dir, exist_ok=True)
        paths = []
        for i in range(int(max_frames)):
            if i > 0 and i - 1 < len(keys) and keys[i - 1]:
                send_key(hwnd, keys[i - 1])
                time.sleep(0.15)
            if fallback_used:
                # foco apenas no instante exato da captura (janela fora da tela)
                user32.ShowWindow(hwnd, 4)  # SW_SHOWNOACTIVATE
                user32.SetForegroundWindow(hwnd)
                time.sleep(0.06)
            cap = os.path.join(raw_dir, f"capture_{i + 1:03d}.png")
            capture_hwnd(hwnd, cap)
            paths.append(cap)
            if i + 1 < int(max_frames) and interval_sec > 0:
                time.sleep(float(interval_sec))
        report = inspect_images(paths, out_dir, no_translate or set(), lang=lang,
                                fallback_vision=fallback_vision, max_frames=None)
        report["mode"] = "background"
        report["launch"] = {
            "exe": exe, "engine": engine, "windowedArgs": window_launch_args(engine),
            "session": session_label, "fallbackOffscreen": fallback_used,
            "virtualDesktop": bool(desktop_handle), "keys": keys,
        }
        return report
    finally:
        terminate_process(proc)
        close_desktop(desktop_handle)


def session_request(port, req, timeout=120.0):
    """Envia um comando JSON ao runner da sessão RDP (127.0.0.1:<port>) e lê a resposta."""
    with socket.create_connection(("127.0.0.1", int(port)), timeout=float(timeout)) as sk:
        sk.settimeout(float(timeout))
        sk.sendall((json.dumps(req) + "\n").encode("utf-8"))
        buf = b""
        while not buf.endswith(b"\n"):
            chunk = sk.recv(65536)
            if not chunk:
                break
            buf += chunk
    if not buf:
        raise RuntimeError("runner da sessão RDP fechou a conexão sem resposta")
    return json.loads(buf.decode("utf-8", "replace"))


def run_rdp(out_dir, exe_basename="", title="", keys=None, max_frames=10, interval_sec=2.0,
            lang="ch", no_translate=None, fallback_vision=False, port=47731, launch_game=False):
    """Sessão RDP paralela: o runner em 127.0.0.1:<port> captura e tecla dentro da
    sessão do usuário de QA; o console do usuário não é tocado."""
    if os.name != "nt":
        return {"ok": False, "mode": "rdp", "error": "modo rdp só no Windows"}
    try:
        pong = session_request(port, {"cmd": "ping"}, timeout=10)
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "mode": "rdp",
                "error": f"runner da sessão RDP não responde em 127.0.0.1:{port} ({exc})"}
    if not pong.get("ok"):
        return {"ok": False, "mode": "rdp", "error": f"runner recusou o ping: {pong.get('error')}"}
    want_exe = os.path.basename(str(exe_basename or "")).lower()
    want_title = str(title or "").strip().lower()
    if not want_exe and not want_title:
        return {"ok": False, "mode": "rdp", "error": "exe do jogo obrigatório no modo rdp"}

    def _game_windows():
        wins = session_request(port, {"cmd": "windows"}, timeout=30).get("windows") or []
        out = []
        for w in wins:
            exe = str(w.get("exe") or "").lower()
            if want_exe:
                if exe != want_exe:
                    continue
            elif want_title not in str(w.get("title") or "").lower():
                continue
            out.append(w)
        # a janela do jogo é a maior (diálogos de erro são menores)
        out.sort(key=lambda w: (w["rect"][2] - w["rect"][0]) * (w["rect"][3] - w["rect"][1]),
                 reverse=True)
        return out

    if launch_game and not _game_windows():
        mine = [p for p in (session_request(port, {"cmd": "procs"}, timeout=30).get("steam") or [])
                if p.get("session") == pong.get("session")]
        if not mine:
            session_request(port, {"cmd": "launch", "what": "steam"}, timeout=30)
            time.sleep(20)
        session_request(port, {"cmd": "launch", "what": "game"}, timeout=30)
    wins = _game_windows()
    deadline = time.time() + (90 if launch_game else 1)
    while not wins and time.time() < deadline:
        time.sleep(1.0)
        wins = _game_windows()
    if not wins:
        return {"ok": False, "mode": "rdp",
                "error": f"janela do jogo não encontrada na sessão RDP (exe='{exe_basename}', título='{title}')"}
    os.makedirs(out_dir, exist_ok=True)
    raw_dir = os.path.join(out_dir, "_raw")
    os.makedirs(raw_dir, exist_ok=True)
    keys = list(keys or [])
    paths = []
    hwnd = 0
    for i in range(int(max_frames)):
        if i > 0 and i - 1 < len(keys) and keys[i - 1]:
            r = session_request(port, {"cmd": "key", "name": keys[i - 1], "hwnd": hwnd, "gap": 0.4},
                                timeout=30)
            if not r.get("ok"):
                return {"ok": False, "mode": "rdp",
                        "error": f"tecla {keys[i - 1]} recusada pelo runner: {r.get('error')}"}
        wins = _game_windows()
        if not wins:
            return {"ok": False, "mode": "rdp", "error": "janela do jogo fechou durante a captura"}
        hwnd = int(wins[0]["hwnd"])
        session_request(port, {"cmd": "focus", "hwnd": hwnd}, timeout=15)
        cap = os.path.join(raw_dir, f"capture_{i + 1:03d}.png")
        r = session_request(port, {"cmd": "capture", "hwnd": hwnd, "window_screen": True,
                                   "out": os.path.abspath(cap).replace("\\", "/")}, timeout=120)
        if not r.get("ok"):
            return {"ok": False, "mode": "rdp", "error": f"captura falhou na sessão RDP: {r.get('error')}"}
        paths.append(cap)
        if i + 1 < int(max_frames) and interval_sec > 0:
            time.sleep(float(interval_sec))
    report = inspect_images(paths, out_dir, no_translate or set(), lang=lang,
                            fallback_vision=fallback_vision, max_frames=None)
    report["mode"] = "rdp"
    report["hwnd"] = hwnd
    report["rdpPort"] = int(port)
    report["keys"] = keys
    return report


# ---- self-test offline (sem abrir jogo, sem GPU) --------------------------- #
def self_test():
    """Testa todas as regras em frames/dados sintéticos; nada abre o jogo."""
    import numpy as np
    from PIL import Image, ImageDraw

    checks = 0
    tmp = tempfile.mkdtemp(prefix="visual_qa_selftest_")
    try:
        # 1. tela preta/vazia
        black = Image.new("RGB", (640, 360), (0, 0, 0))
        grayish = Image.new("RGB", (640, 360), (70, 70, 70))
        assert is_black_frame(black) is True
        assert is_black_frame(grayish) is False
        f_black = evaluate_frame(black, [], frame="black.png")
        assert any(f["code"] == "E_VISUAL_BLACK_SCREEN" and f["severity"] == "error" for f in f_black), f_black
        checks += 1

        # 2. CJK residual (conf >= 0.5)
        dark = Image.new("RGB", (1280, 720), (20, 20, 24))
        f_cjk = evaluate_frame(dark, [
            {"text": "设置", "conf": 0.92, "bbox": [400, 300, 600, 350]},
            {"text": "菜单", "conf": 0.42, "bbox": [400, 400, 600, 450]},
        ], frame="cjk.png")
        cjk = [f for f in f_cjk if f["code"] == "E_VISUAL_CJK_RESIDUAL"]
        assert len(cjk) == 1 and cjk[0]["text"] == "设置" and cjk[0]["severity"] == "error", cjk
        checks += 1

        # 3. glifo ausente / caractere substituto
        f_miss = evaluate_frame(dark, [
            {"text": "Iniciar □", "conf": 0.9, "bbox": [300, 300, 600, 350]},
            {"text": "Continuar ☐", "conf": 0.8, "bbox": [300, 380, 600, 430]},
            {"text": "Sem defeito", "conf": 0.9, "bbox": [300, 460, 600, 510]},
        ], frame="miss.png")
        miss = [f for f in f_miss if f["code"] == "E_VISUAL_MISSING_GLYPH"]
        assert len(miss) == 2 and all(f["severity"] == "error" for f in miss), miss
        checks += 1

        # 4. vazamento de termo EN (e respeito ao translate:false)
        assert detect_en_leaks("Play") == ["Play"]
        assert detect_en_leaks("Hold down to pick up") == ["Hold down"]
        assert detect_en_leaks("Continue", {"continue"}) == []
        assert detect_en_leaks("Dragonborn", {"dragonborn"}) == []
        f_en = evaluate_frame(dark, [
            {"text": "Play", "conf": 0.95, "bbox": [500, 300, 650, 350]},
            {"text": "Workshop", "conf": 0.95, "bbox": [500, 380, 750, 430]},
        ], no_translate={"workshop"}, frame="en.png")
        en = [f for f in f_en if f["code"] == "W_VISUAL_EN_LEAK"]
        assert len(en) == 1 and en[0]["text"] == "Play" and en[0]["severity"] == "warning", en
        checks += 1

        # 5. corte na borda lateral (<= 4 px)
        assert detect_edge_clip([0, 100, 300, 140], 1280) is True
        assert detect_edge_clip([4, 100, 300, 140], 1280) is True
        assert detect_edge_clip([6, 100, 300, 140], 1280) is False
        assert detect_edge_clip([900, 100, 1276, 140], 1280) is True
        assert detect_edge_clip([900, 100, 1270, 140], 1280) is False
        f_edge = evaluate_frame(dark, [
            {"text": "Rosto:", "conf": 0.9, "bbox": [0, 600, 180, 650]}],
            frame="edge.png")
        assert any(f["code"] == "W_VISUAL_EDGE_CLIP" for f in f_edge), f_edge
        checks += 1

        # 6. vão em acento ("atr á s", "Ess ê ncia"; "Essa é boa" é normal)
        assert detect_glyph_gaps("atr á s")
        assert detect_glyph_gaps("Ess ê ncia")
        assert not detect_glyph_gaps("Essa é boa")
        assert not detect_glyph_gaps("Ação à noite")
        f_gap = evaluate_frame(dark, [
            {"text": "Ess ê ncia", "conf": 0.88, "bbox": [300, 300, 640, 350]}],
            frame="gap.png")
        assert any(f["code"] == "W_VISUAL_GLYPH_GAP" for f in f_gap), f_gap
        checks += 1

        # 7. contraste baixo (info) x texto claro em fundo escuro
        light = Image.new("RGB", (800, 400), (215, 215, 210))
        d = ImageDraw.Draw(light)
        for sy in (190, 202, 214):  # traços de texto claro em fundo claro
            d.rectangle([220, sy, 580, sy + 6], fill=(230, 230, 226))
        f_low = evaluate_frame(light, [
            {"text": "Créditos", "conf": 0.9, "bbox": [210, 185, 590, 225]}],
            frame="low.png")
        low = [f for f in f_low if f["code"] == "W_VISUAL_LOW_CONTRAST"]
        assert len(low) == 1 and low[0]["severity"] == "info", low
        dark2 = Image.new("RGB", (800, 400), (20, 20, 20))
        d2 = ImageDraw.Draw(dark2)
        for sy in (190, 202, 214):  # texto branco em fundo escuro: contraste bom
            d2.rectangle([220, sy, 580, sy + 6], fill=(245, 245, 245))
        assert not any(f["code"] == "W_VISUAL_LOW_CONTRAST"
                       for f in evaluate_frame(dark2, [
                           {"text": "Iniciar", "conf": 0.9, "bbox": [210, 185, 590, 225]}]))
        checks += 1

        # 8. anotação + relatório JSON + pasta com pasta padrão (sem OCR: injetado)
        frames_dir = os.path.join(tmp, "shots")
        out_dir = os.path.join(tmp, "out")
        os.makedirs(frames_dir)
        black.save(os.path.join(frames_dir, "01_boot.png"))
        sample = dark.copy()
        ImageDraw.Draw(sample).rectangle([500, 300, 700, 340], fill=(240, 240, 240))
        sample.save(os.path.join(frames_dir, "02_menu.png"))
        paths = find_images(frames_dir)
        assert len(paths) == 2
        rep = inspect_images(paths, out_dir, {"workshop"}, ocr=None, use_ocr=False,
                             max_frames=5)
        assert os.path.exists(os.path.join(out_dir, "visual_qa_report.json"))
        assert len(rep["frames"]) == 2 and rep["summary"]["error"] >= 1, rep["summary"]
        for frame in rep["frames"]:
            assert os.path.exists(frame["annotated"]), frame
        ann = annotate_frame(sample, [f for f in evaluate_frame(sample, [
            {"text": "Play", "conf": 0.9, "bbox": [500, 300, 700, 340]}],
            frame="02_menu.png")], frame="02_menu.png")
        ann_path = os.path.join(tmp, "ann.png")
        ann.save(ann_path)
        with Image.open(ann_path) as im_ann:
            assert im_ann.size == sample.size
            diff = np.abs(np.asarray(im_ann.convert("RGB"), dtype=int)
                          - np.asarray(sample.convert("RGB"), dtype=int)).sum()
            assert diff > 0, "anotação não desenhou nada"
        checks += 1

        # 9. glossário translate:false (raiz + projeto) e argumentos de janela
        gpath = os.path.join(tmp, "glossary.json")
        with open(gpath, "w", encoding="utf-8") as fh:
            json.dump({"entries": [
                {"source": "Dragonborn", "target": "Dragonborn", "translate": False},
                {"source": "Potion", "target": "Poção", "translate": True},
                {"source": "Workshop", "translate": False, "aliases": ["Oficina"]},
            ]}, fh)
        terms = load_no_translate_terms([gpath, os.path.join(tmp, "nao_existe.json")])
        assert "dragonborn" in terms and "workshop" in terms and "oficina" in terms, terms
        assert "potion" not in terms, terms
        assert window_launch_args("unity") == ["-screen-fullscreen", "0", "-popupwindow"]
        assert window_launch_args("godot") == []
        checks += 1

        # 10. teclas (VK) e trava de segurança do background
        assert vk_for("Enter") == 0x0D and vk_for("Esc") == 0x1B
        assert vk_for("Down") == 0x28 and vk_for("Up") == 0x26 and vk_for("A") == 0x41
        assert vk_for("tecla-inexistente") == 0
        assert check_background_request("folder", False) is True
        assert check_background_request("window", False) is True
        assert check_background_request("background", True, force=True) is True
        raised = False
        try:
            check_background_request("background", False)
        except PermissionError:
            raised = True
        assert raised, "background sem --launch-game devia ser recusado"
        if is_windows11():
            raised = False
            try:
                check_background_request("background", True)
            except PermissionError:
                raised = True
            assert raised, "background no Windows 11 exige --force-background (use --mode rdp)"
        checks += 1

        # 11. modo rdp: cliente do runner da sessão (resposta e porta fechada)
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        port = srv.getsockname()[1]

        def _fake_runner():
            try:
                conn, _ = srv.accept()
                data = conn.recv(4096)
                req = json.loads(data.decode("utf-8").strip())
                conn.sendall((json.dumps({"ok": True, "echo": req.get("cmd")}) + "\n").encode("utf-8"))
                conn.close()
            finally:
                srv.close()

        th = threading.Thread(target=_fake_runner, daemon=True)
        th.start()
        assert session_request(port, {"cmd": "ping"}, timeout=5).get("echo") == "ping"
        th.join(timeout=5)
        raised = False
        try:
            session_request(port, {"cmd": "ping"}, timeout=1.0)
        except OSError:
            raised = True
        assert raised, "session_request devia falhar com o runner fechado"
        rep = run_rdp(os.path.join(tmp, "rdp"), exe_basename="GuJian.exe", port=port)
        assert rep.get("ok") is False and rep.get("mode") == "rdp" and "não responde" in rep.get("error", ""), rep
        checks += 1

        return {"ok": True, "checks": checks}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ---- CLI ------------------------------------------------------------------- #
def _parse_args(argv=None):
    ap = argparse.ArgumentParser(description="Auditoria visual automática do jogo")
    ap.add_argument("--mode", choices=["folder", "window", "background", "rdp"], default="folder")
    ap.add_argument("--rdp-port", type=int, default=47731,
                    help="porta do runner da sessão RDP (--mode rdp; default 47731)")
    ap.add_argument("--slug", default="")
    ap.add_argument("--project-json", default="", help="caminho do project.json")
    ap.add_argument("--input-dir", default="", help="pasta de PNG/JPG (--mode folder)")
    ap.add_argument("--out-dir", default="", help="pasta de saída (default: 05_review/visual_qa/<ts>)")
    ap.add_argument("--max-frames", type=int, default=10)
    ap.add_argument("--interval-sec", type=float, default=2.0)
    ap.add_argument("--keys", default="", help="sequência de teclas separadas por vírgula")
    ap.add_argument("--lang", default="ch", help="idioma do PaddleOCR (default: ch)")
    ap.add_argument("--glossary", default="", help="glossários extras separados por ';'")
    ap.add_argument("--exe", default="", help="exe do jogo (default: project.json)")
    ap.add_argument("--title", default="", help="título da janela (--mode window)")
    ap.add_argument("--launch-game", action="store_true",
                    help="permite abrir o jogo (obrigatório em --mode background)")
    ap.add_argument("--force-background", action="store_true",
                    help="Windows 11: aceita background mesmo sem suporte a jogos (use --mode rdp)")
    ap.add_argument("--fallback-vision", action="store_true",
                    help="sem OCR, segue só com as heurísticas de imagem")
    ap.add_argument("--selftest", action="store_true")
    return ap.parse_args(argv)


def _load_project(project_json="", slug=""):
    project = {}
    project_dir = ""
    if project_json and os.path.exists(project_json):
        with open(project_json, encoding="utf-8") as fh:
            project = json.load(fh)
        project_dir = os.path.dirname(os.path.abspath(project_json))
    projects_root = os.environ.get("AUTOLOCALIZE_PROJECTS") or os.path.join(ROOT, "projects")
    eff_slug = slug or str(project.get("slug") or "")
    if not project_dir and eff_slug and not any(ch in eff_slug for ch in ("/", "\\", ":")) and ".." not in eff_slug:
        project_dir = os.path.join(projects_root, eff_slug)
        pj = os.path.join(project_dir, "project.json")
        if os.path.exists(pj):
            with open(pj, encoding="utf-8") as fh:
                project = json.load(fh)
            project_dir = os.path.dirname(os.path.abspath(pj))
    if not eff_slug and project_dir:
        eff_slug = os.path.basename(project_dir)
    return eff_slug, project, project_dir


def _glossary_paths(project_dir, extra=""):
    paths = [os.path.join(ROOT, "glossary.json")]
    if project_dir:
        paths.append(os.path.join(project_dir, "02_glossaries", "glossary.json"))
    projects_root = os.environ.get("AUTOLOCALIZE_PROJECTS") or os.path.join(ROOT, "projects")
    paths.append(os.path.join(projects_root, "_shared", "shared_glossary.json"))
    if extra:
        paths.extend([p.strip() for p in str(extra).split(";") if p.strip()])
    return paths


def main(argv=None):
    a = _parse_args(argv)
    if a.selftest:
        print(json.dumps(self_test(), ensure_ascii=False))
        return 0
    try:
        check_background_request(a.mode, a.launch_game, force=a.force_background)
    except PermissionError as exc:
        print(json.dumps({"ok": False, "mode": a.mode, "error": str(exc)}, ensure_ascii=False))
        return 2
    try:
        if not (1 <= int(a.max_frames) <= 200):
            raise ValueError("maxFrames inválido (1 a 200)")
        if not (0 <= float(a.interval_sec) <= 120):
            raise ValueError("intervalSec inválido (0 a 120)")
    except ValueError as exc:
        print(json.dumps({"ok": False, "mode": a.mode, "error": str(exc)}, ensure_ascii=False))
        return 2
    slug, project, project_dir = _load_project(a.project_json, a.slug)
    out_dir = a.out_dir or (default_out_dir(project_dir) if project_dir else
                            os.path.join(ROOT, "temp", "visual_qa",
                                         datetime.now().strftime("%Y%m%d-%H%M%S")))
    no_translate = load_no_translate_terms(_glossary_paths(project_dir, a.glossary))
    keys = [k.strip() for k in str(a.keys or "").split(",") if k.strip()]
    try:
        if a.mode == "folder":
            input_dir = a.input_dir or (default_input_dir(project_dir) if project_dir
                                        else os.path.join(ROOT, "temp", "visual_qa", "screenshots"))
            result = run_folder(input_dir, out_dir, no_translate, lang=a.lang,
                                max_frames=a.max_frames, fallback_vision=a.fallback_vision)
        elif a.mode == "window":
            exe = resolve_exe(project, a.exe)
            result = run_window(out_dir, title=a.title or str(project.get("name") or ""),
                                exe_basename=os.path.basename(exe) if exe else "",
                                keys=keys, max_frames=a.max_frames,
                                interval_sec=a.interval_sec, lang=a.lang,
                                no_translate=no_translate,
                                fallback_vision=a.fallback_vision)
        elif a.mode == "rdp":
            exe = resolve_exe(project, a.exe)
            result = run_rdp(out_dir, exe_basename=os.path.basename(exe) if exe else "",
                             title=a.title or str(project.get("name") or ""),
                             keys=keys, max_frames=a.max_frames,
                             interval_sec=a.interval_sec, lang=a.lang,
                             no_translate=no_translate,
                             fallback_vision=a.fallback_vision,
                             port=a.rdp_port, launch_game=a.launch_game)
        else:
            exe = resolve_exe(project, a.exe)
            result = run_background(
                exe, project.get("engine", ""), title=a.title or str(project.get("name") or ""),
                keys=keys, max_frames=a.max_frames, interval_sec=a.interval_sec,
                lang=a.lang, no_translate=no_translate,
                fallback_vision=a.fallback_vision, out_dir=out_dir)
    except Exception as exc:  # noqa: BLE001
        result = {"ok": False, "mode": a.mode, "error": str(exc), "outDir": out_dir}
    result["slug"] = slug
    result["outDir"] = out_dir
    result["report"] = os.path.join(out_dir, "visual_qa_report.json") if result.get("ok") else ""
    if a.mode == "rdp" and result.get("ok"):
        result["cleanupReminder"] = (
            "Limpeza obrigatoria: rode setup_qa_session.py down (logoff do usuario qa e reabertura do Steam).")
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
