"""Runner da sessao RDP de QA (usuario qa). Servidor TCP em 127.0.0.1:<port> (padrao 47731).
Protocolo: uma linha JSON por comando; resposta: uma linha JSON.
Comandos: ping, launch, windows, capture, click, key, focus, close_game, reg_import, run, quit.
Parametros: --root --port --log --exe --appid --steam (defaults do repo/temp/qa).
O setup (usuario, tarefa AutoLocalizeQA, mstsc) e feito por scripts/qa/setup_qa_session.py.
"""
import argparse, ctypes, json, os, socket, socketserver, subprocess, sys, threading, time
from ctypes import wintypes

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
for _p in (os.path.join(ROOT, 'tools', 'env', 'Lib', 'site-packages'), HERE):
    if os.path.isdir(_p):
        sys.path.insert(0, _p)
LOG = os.path.join(ROOT, 'temp', 'qa', 'rdp_runner.log')
GAME_EXE = 'GuJian.exe'
STEAM = r'C:\Program Files (x86)\Steam\steam.exe'
APPID = ''
PORT = 47731

u32 = ctypes.WinDLL('user32', use_last_error=True)
g32 = ctypes.WinDLL('gdi32', use_last_error=True)
k32 = ctypes.WinDLL('kernel32', use_last_error=True)
u32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
u32.GetClientRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
u32.SetForegroundWindow.argtypes = [wintypes.HWND]
u32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
u32.GetForegroundWindow.restype = wintypes.HWND
u32.SetCursorPos.argtypes = [ctypes.c_int, ctypes.c_int]
u32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
u32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
u32.IsWindowVisible.argtypes = [wintypes.HWND]
u32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
ENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
u32.EnumWindows.argtypes = [ENUMPROC, wintypes.LPARAM]
u32.GetWindowDC.restype = wintypes.HDC
u32.GetWindowDC.argtypes = [wintypes.HWND]
u32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
u32.PrintWindow.argtypes = [wintypes.HWND, wintypes.HDC, wintypes.UINT]
g32.BitBlt.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                       wintypes.HDC, ctypes.c_int, ctypes.c_int, wintypes.DWORD]
u32.GetDC.restype = wintypes.HDC
u32.GetDC.argtypes = [wintypes.HWND]
u32.MapVirtualKeyW.argtypes = [wintypes.UINT, wintypes.UINT]
g32.CreateCompatibleDC.restype = wintypes.HDC
g32.CreateCompatibleDC.argtypes = [wintypes.HDC]
g32.CreateCompatibleBitmap.restype = wintypes.HBITMAP
g32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
g32.SelectObject.restype = wintypes.HGDIOBJ
g32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
g32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
g32.DeleteDC.argtypes = [wintypes.HDC]
g32.GetDIBits.argtypes = [wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT,
                          ctypes.c_void_p, ctypes.c_void_p, wintypes.UINT]

VK = {'Enter': 0x0D, 'Space': 0x20, 'Esc': 0x1B, 'Shift': 0x10, 'Up': 0x26, 'Down': 0x28,
      'Left': 0x25, 'Right': 0x27, 'Tab': 0x09}
_loglock = threading.Lock()


def log(msg):
    with _loglock:
        with open(LOG, 'a', encoding='utf-8') as f:
            f.write('%s %s\n' % (time.strftime('%H:%M:%S'), msg))


def session_name():
    return os.environ.get('SESSIONNAME', '?')


def list_windows():
    out = []

    def cb(hwnd, lp):
        if not u32.IsWindowVisible(hwnd):
            return True
        n = u32.GetWindowTextLengthW(hwnd)
        if n <= 0:
            return True
        tb = ctypes.create_unicode_buffer(n + 2)
        u32.GetWindowTextW(hwnd, tb, n + 2)
        pid = wintypes.DWORD()
        u32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        r = wintypes.RECT()
        u32.GetWindowRect(hwnd, ctypes.byref(r))
        exe = ''
        try:
            import psutil  # opcional
            exe = psutil.Process(pid.value).name()
        except Exception:
            pass
        out.append({'hwnd': int(hwnd), 'pid': pid.value, 'title': tb.value, 'exe': exe,
                    'rect': [r.left, r.top, r.right, r.bottom]})
        return True

    u32.EnumWindows(ENUMPROC(cb), 0)
    return out


def game_hwnd():
    try:
        return int(V.find_window(exe_basename=GAME_EXE) or 0)
    except Exception:
        return 0


def find_hwnd(exe='', title='', hwnd=None):
    if hwnd:
        return int(hwnd)
    if exe:
        return int(V.find_window(exe_basename=exe) or 0)
    if title:
        return int(V.find_window(title=title) or 0)
    return game_hwnd()


def grab(hwnd, out, use_printwindow=True):
    r = wintypes.RECT()
    if not u32.GetWindowRect(hwnd, ctypes.byref(r)):
        raise RuntimeError('GetWindowRect falhou')
    w, h = r.right - r.left, r.bottom - r.top
    if w <= 0 or h <= 0:
        raise RuntimeError('janela vazia')
    hdc = u32.GetWindowDC(hwnd)
    mdc = g32.CreateCompatibleDC(hdc)
    bmp = g32.CreateCompatibleBitmap(hdc, w, h)
    old = g32.SelectObject(mdc, bmp)
    ok = False
    if use_printwindow:
        ok = bool(u32.PrintWindow(hwnd, mdc, 2))
    if not ok:
        g32.BitBlt(mdc, 0, 0, w, h, hdc, 0, 0, 0x00CC0020)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [('biSize', wintypes.DWORD), ('biWidth', ctypes.c_long), ('biHeight', ctypes.c_long),
                    ('biPlanes', wintypes.WORD), ('biBitCount', wintypes.WORD), ('biCompression', wintypes.DWORD),
                    ('biSizeImage', wintypes.DWORD), ('biXPelsPerMeter', ctypes.c_long),
                    ('biYPelsPerMeter', ctypes.c_long), ('biClrUsed', wintypes.DWORD), ('biClrImportant', wintypes.DWORD)]

    bi = BITMAPINFOHEADER()
    bi.biSize = ctypes.sizeof(bi)
    bi.biWidth = w
    bi.biHeight = -h
    bi.biPlanes = 1
    bi.biBitCount = 32
    buf = ctypes.create_string_buffer(w * h * 4)
    g32.GetDIBits(mdc, bmp, 0, h, buf, ctypes.byref(bi), 0)
    g32.SelectObject(mdc, old)
    g32.DeleteObject(bmp)
    g32.DeleteDC(mdc)
    u32.ReleaseDC(hwnd, hdc)
    from PIL import Image
    im = Image.frombuffer('RGB', (w, h), buf, 'raw', 'BGRX', 0, 1)
    im.save(out)
    return {'out': out, 'width': w, 'height': h, 'printwindow': ok}


def grab_screen(out):
    w = u32.GetSystemMetrics(0)
    h = u32.GetSystemMetrics(1)
    hdc = u32.GetDC(0)
    mdc = g32.CreateCompatibleDC(hdc)
    bmp = g32.CreateCompatibleBitmap(hdc, w, h)
    old = g32.SelectObject(mdc, bmp)
    g32.BitBlt(mdc, 0, 0, w, h, hdc, 0, 0, 0x00CC0020)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [('biSize', wintypes.DWORD), ('biWidth', ctypes.c_long), ('biHeight', ctypes.c_long),
                    ('biPlanes', wintypes.WORD), ('biBitCount', wintypes.WORD), ('biCompression', wintypes.DWORD),
                    ('biSizeImage', wintypes.DWORD), ('biXPelsPerMeter', ctypes.c_long),
                    ('biYPelsPerMeter', ctypes.c_long), ('biClrUsed', wintypes.DWORD), ('biClrImportant', wintypes.DWORD)]

    bi = BITMAPINFOHEADER()
    bi.biSize = ctypes.sizeof(bi)
    bi.biWidth = w
    bi.biHeight = -h
    bi.biPlanes = 1
    bi.biBitCount = 32
    buf = ctypes.create_string_buffer(w * h * 4)
    g32.GetDIBits(mdc, bmp, 0, h, buf, ctypes.byref(bi), 0)
    g32.SelectObject(mdc, old)
    g32.DeleteObject(bmp)
    g32.DeleteDC(mdc)
    u32.ReleaseDC(0, hdc)
    from PIL import Image
    im = Image.frombuffer('RGB', (w, h), buf, 'raw', 'BGRX', 0, 1)
    im.save(out)
    return {'out': out, 'width': w, 'height': h}


def focus(hwnd):
    u32.ShowWindow(hwnd, 5)
    u32.SetForegroundWindow(hwnd)
    time.sleep(0.3)
    return int(u32.GetForegroundWindow() or 0)


def click(hwnd, x, y, dbl=False, button='left'):
    r = wintypes.RECT()
    u32.GetWindowRect(hwnd, ctypes.byref(r))
    sx, sy = r.left + int(x), r.top + int(y)
    focus(hwnd)
    u32.SetCursorPos(sx, sy)
    time.sleep(0.2)
    down, up = (0x0002, 0x0004) if button == 'left' else (0x0008, 0x0010)
    n = 2 if dbl else 1
    for _ in range(n):
        u32.mouse_event(down, 0, 0, 0, 0)
        time.sleep(0.05)
        u32.mouse_event(up, 0, 0, 0, 0)
        time.sleep(0.12)
    return {'screen': [sx, sy], 'fg': int(u32.GetForegroundWindow() or 0)}


def key(hwnd, name, n=1, gap=0.5):
    vk = VK.get(name) or (ord(name.upper()) if len(name) == 1 else 0)
    if not vk:
        raise ValueError('tecla desconhecida: %s' % name)
    focus(hwnd)
    scan = u32.MapVirtualKeyW(vk, 0)
    for _ in range(int(n)):
        u32.keybd_event(vk, scan, 0, 0)
        time.sleep(0.06)
        u32.keybd_event(vk, scan, 2, 0)
        time.sleep(float(gap))
    return {'key': name, 'count': int(n), 'fg': int(u32.GetForegroundWindow() or 0)}


def launch(cmd):
    p = subprocess.Popen(cmd, cwd=os.path.dirname(cmd[0]) if os.path.exists(cmd[0]) else None)
    return {'pid': p.pid, 'cmd': cmd}


def my_session():
    sid = wintypes.DWORD()
    k32.ProcessIdToSessionId(k32.GetCurrentProcessId(), ctypes.byref(sid))
    return sid.value


def procs(name):
    out = subprocess.run(['tasklist', '/FI', 'IMAGENAME eq ' + name, '/FO', 'CSV', '/NH'],
                         capture_output=True, text=True, errors='replace').stdout
    res = []
    for l in out.splitlines():
        if not l.startswith('"'):
            continue
        parts = [p.strip('"') for p in l.split('","')]
        try:
            res.append({'name': parts[0], 'pid': int(parts[1]), 'session': int(parts[3])})
        except Exception:
            pass
    return res


SERVER = None


def handle(req):
    cmd = req.get('cmd', '')
    if cmd == 'ping':
        return {'ok': True, 'user': os.environ.get('USERNAME'), 'session': session_name(), 'game': game_hwnd(),
                'session_id': my_session(), 'script': os.path.abspath(__file__), 'root': ROOT, 'exe': GAME_EXE,
                'appid': APPID, 'steam': STEAM, 'port': PORT}
    if cmd == 'windows':
        return {'ok': True, 'windows': list_windows()}
    if cmd == 'procs':
        return {'ok': True, 'session': my_session(), 'game': procs(GAME_EXE), 'steam': procs('steam.exe')}
    if cmd == 'quit':
        threading.Thread(target=self.server.shutdown_now, daemon=True).start()
        return {'ok': True, 'bye': True}
    if cmd == 'capture':
        out = req['out']
        if req.get('screen'):
            return {'ok': True, **grab_screen(out)}
        hwnd = find_hwnd(req.get('exe', ''), req.get('title', ''), req.get('hwnd'))
        if not hwnd:
            raise RuntimeError('janela nao encontrada')
        if req.get('window_screen'):
            # tela da sessao + recorte do rect da janela (D3D no RDP nao sai no PrintWindow)
            from PIL import Image
            tmp = out + '.screen.png'
            grab_screen(tmp)
            r = wintypes.RECT()
            u32.GetWindowRect(hwnd, ctypes.byref(r))
            with Image.open(tmp) as im:
                sw, sh = im.size
                box = (max(0, r.left), max(0, r.top), min(sw, r.right), min(sh, r.bottom))
                im.convert('RGB').crop(box).save(out)
            try:
                os.remove(tmp)
            except OSError:
                pass
            return {'ok': True, 'out': out, 'via': 'screen', 'hwnd': hwnd,
                    'width': box[2] - box[0], 'height': box[3] - box[1], 'rect': list(box)}
        try:
            res = grab(hwnd, out, True)
            if not res['printwindow']:
                res = grab(hwnd, out, False)
            res['hwnd'] = hwnd
            return {'ok': True, **res}
        except Exception as e:
            res = grab_screen(out)
            return {'ok': True, **res, 'fallback_screen': True, 'error': str(e)}
    if cmd == 'click':
        hwnd = find_hwnd(req.get('exe', ''), req.get('title', ''), req.get('hwnd'))
        if not hwnd:
            raise RuntimeError('janela nao encontrada')
        return {'ok': True, **click(hwnd, req['x'], req['y'], bool(req.get('dbl')), req.get('button', 'left'))}
    if cmd == 'key':
        hwnd = find_hwnd(req.get('exe', ''), req.get('title', ''), req.get('hwnd'))
        if not hwnd:
            raise RuntimeError('janela nao encontrada')
        return {'ok': True, **key(hwnd, req['name'], req.get('n', 1), req.get('gap', 0.5))}
    if cmd == 'focus':
        hwnd = find_hwnd(req.get('exe', ''), req.get('title', ''), req.get('hwnd'))
        return {'ok': bool(hwnd), 'fg': focus(hwnd) if hwnd else 0}
    if cmd == 'launch':
        what = req.get('what', 'game')
        if what == 'steam':
            mine = [p for p in procs('steam.exe') if p.get('session') == my_session()]
            if mine:
                return {'ok': True, 'already': True, 'pids': mine}
            return {'ok': True, **launch([STEAM])}
        if what == 'game':
            cmd = [STEAM, '-applaunch', APPID] if APPID else [STEAM]
            return {'ok': True, **launch(cmd)}
        if what == 'cmd':
            return {'ok': True, **launch(req['argv'])}
        raise ValueError('what invalido')
    if cmd == 'close_game':
        subprocess.run(['taskkill', '/IM', GAME_EXE, '/F'], capture_output=True)
        return {'ok': True}
    if cmd == 'reg_import':
        r = subprocess.run(['reg', 'import', req['file']], capture_output=True, text=True, errors='replace')
        return {'ok': r.returncode == 0, 'rc': r.returncode, 'out': (r.stdout + r.stderr).strip()}
    if cmd == 'run':
        r = subprocess.run(req['argv'], capture_output=True, text=True, errors='replace', timeout=req.get('timeout', 60))
        return {'ok': r.returncode == 0, 'rc': r.returncode, 'out': r.stdout[-4000:], 'err': r.stderr[-2000:]}
    raise ValueError('comando desconhecido: %s' % cmd)


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        for raw in self.rfile:
            try:
                req = json.loads(raw.decode('utf-8'))
                t0 = time.time()
                res = handle(req)
                res['ok'] = res.get('ok', True)
                res['ms'] = int((time.time() - t0) * 1000)
                log('%s -> %s' % (json.dumps({k: v for k, v in req.items() if k != 'out'}, ensure_ascii=False),
                                  json.dumps({k: v for k, v in res.items() if k != 'windows'}, ensure_ascii=False)[:300]))
            except Exception as e:
                res = {'ok': False, 'error': '%s: %s' % (type(e).__name__, e)}
                log('ERRO %s' % res['error'])
            self.wfile.write((json.dumps(res, ensure_ascii=False) + '\n').encode('utf-8'))
            self.wfile.flush()


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description='Runner da sessao RDP de QA')
    ap.add_argument('--root', default=ROOT)
    ap.add_argument('--port', type=int, default=PORT)
    ap.add_argument('--log', default='')
    ap.add_argument('--exe', default=GAME_EXE)
    ap.add_argument('--appid', default=APPID)
    ap.add_argument('--steam', default=STEAM)
    _a = ap.parse_args()
    ROOT = os.path.abspath(_a.root)
    PORT = _a.port
    GAME_EXE = _a.exe
    APPID = str(_a.appid or '')
    STEAM = _a.steam
    LOG = os.path.abspath(_a.log) if _a.log else os.path.join(ROOT, 'temp', 'qa', 'rdp_runner.log')
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    import visual_qa_capture as V
    log('start user=%s session=%s script=%s' % (os.environ.get('USERNAME'), session_name(), os.path.abspath(__file__)))
    srv = Server(('127.0.0.1', PORT), Handler)
    SERVER = srv
    srv.shutdown_now = lambda: srv.shutdown()
    log('listening %d session=%d' % (PORT, my_session()))
    srv.serve_forever()
