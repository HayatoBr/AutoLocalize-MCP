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
import shutil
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


def _align(orig: bytes, patched: bytes):
    """Alinha o empacotado ao original mesmo quando o metadado muda de tamanho.

    O serializador do build às vezes reescreve o bloco de metadados alguns bytes
    maior; isso desloca o arquivo inteiro e quebraria todo offset. Aqui achamos
    o deslocamento por âncora e devolvemos (patched_alinhado, insert_at, bytes).
    """
    if len(orig) == len(patched):
        return patched, None, b""
    n = min(len(orig), len(patched))
    aligned = patched[:n]
    tail = patched[n:]
    # o UnityPy as vezes reescreve o arquivo so com padding no fim; nesse caso os
    # offsets continuam validos e o padding e reanexado depois dos trechos.
    if orig[0:4] != aligned[0:4] or orig[8:24] != aligned[8:24] or \
            (n > 4096 and orig[n - 64:n] != aligned[n - 64:n]):
        raise SystemExit("o pacote mudou a estrutura do .assets (offset nao alinha): "
                         "rode build_translation_patch de novo ou distribua o .assets inteiro")
    difs = sum(1 for i in range(0, n, 97) if orig[i] != aligned[i])
    if difs > 20000:                    # amostragem de 1/97 bytes; diff real ~4k
        raise SystemExit("o pacote mudou demais o .assets (alinhamento suspeito): "
                         "distribua o .assets inteiro ou refaca o build")
    return aligned, n, tail


def assets_entries(orig_path: str, patched_path: str, rel: str):
    """Trechos que diferem entre um arquivo original e o empacotado."""
    entries = []
    with open(orig_path, "rb") as fh:
        orig = fh.read()
    with open(patched_path, "rb") as fh:
        patched = fh.read()
    aligned, insert_at, insert_bytes = _align(orig, patched)
    if insert_at is not None:
        entries.append((insert_at, b"", insert_bytes))
    with open(orig_path, "rb") as a:
        base = 0
        step = 0
        while True:
            ca = a.read(CHUNK)
            cb = aligned[step:step + CHUNK]
            step += CHUNK
            if not ca and not cb:
                break
            if len(ca) != len(cb):
                raise SystemExit("arquivos divergiram no tamanho durante o diff")
            n = len(ca)
            if ca == cb:
                base += n
                continue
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
            "size": len(orig),
        })
    return out


def build_tree_entries(orig_dir: str, build_dir: str, rel: str, skip=()):
    """Diff de todos os arquivos da arvore do build contra o jogo pristino.

    Garante resultado byte-exato: o patch reproduz exatamente o que o build
    empacotou, sem depender de reencontrar rotulos por offset. ``skip`` lista
    arquivos entregues inteiros (``--full-file``), que nao entram no diff.
    """
    skip = {s.replace("\\", "/") for s in skip}
    out = []
    for root, _dirs, files in os.walk(build_dir):
        for name in sorted(files):
            patched_path = os.path.join(root, name)
            sub = os.path.relpath(patched_path, build_dir).replace("\\", "/")
            orig_path = os.path.join(orig_dir, sub.replace("/", os.sep))
            if not os.path.exists(orig_path):
                continue
            # ``sub`` ja e o caminho relativo a raiz do jogo (a raiz do build
            # espelha a raiz do jogo, inclusive pastas fora de ``rel``, como
            # ``GameServer_Data``): o prefixo ``rel`` corrompia esses caminhos.
            relf = sub
            if relf in skip:
                continue
            out.extend(assets_entries(orig_path, patched_path, relf))
    return out


def md5_path(path: str) -> str:
    h = hashlib.md5()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(CHUNK), b""):
            h.update(chunk)
    return h.hexdigest()


def full_file_entries(orig_dir: str, build_dir: str, rel: str, files):
    """Entradas ``replace_file``: arquivos que o diff nao representa (crescem).

    O patch de fonte injeta glifos no atlas, o que aumenta o ``resources.assets``
    e desloca todos os objetos seguintes: um diff por trecho viraria o arquivo
    inteiro de qualquer forma. Entao ele viaja inteiro em ``files/`` e o
    applier confere o MD5 do original antes de copiar.
    """
    out = []
    for relf in files:
        relf = relf.replace("\\", "/")
        orig_path = os.path.join(orig_dir, relf.replace("/", os.sep))
        new_path = os.path.join(build_dir, relf.replace("/", os.sep))
        if not (os.path.exists(orig_path) and os.path.exists(new_path)):
            continue
        out.append({"type": "replace_file", "file": relf,
                    "orig_md5": md5_path(orig_path), "orig_size": os.path.getsize(orig_path),
                    "md5": md5_path(new_path), "size": os.path.getsize(new_path),
                    "source": f"files/{relf}"})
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
    entries = scene_entries(a.project, a.rel)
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
    tree_mode = bool(a.build_dir and a.orig_dir)
    full_entries = []
    if tree_mode:
        # diff direto contra a arvore empacotada: resultado byte-exato, sem
        # depender de reencontrar rotulo por offset.
        entries = build_tree_entries(a.orig_dir, a.build_dir, a.rel, skip=a.full_file)
        assets = []
        scene_bytes = sum(len(unb64(e["old"])) for e in entries)
        full_entries = full_file_entries(a.orig_dir, a.build_dir, a.rel, a.full_file)
    if a.assets_orig and a.assets_patched and not tree_mode:
        # o diff do .assets ja reescreve o XML inteiro: os rotulos de "assets-ui"
        # nao tem prefixo u32 e virariam entradas invalidas (offset sem slot).
        entries = [e for e in entries if not str(e.get("table") or "").endswith(".assets")]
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
    all_entries = entries + assets + full_entries
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        for e in all_entries:
            fh.write(json.dumps(e, ensure_ascii=False) + "\n")
    payload = sum(len(unb64(e["old"])) + len(unb64(e["new"])) for e in entries + assets)
    report = {
        "ok": bool(all_entries),
        "manifest": a.out,
        "entries": len(all_entries),
        "scenes": len(entries),
        "assets": len(assets),
        "full_files": [e["file"] for e in full_entries],
        "full_bytes": sum(e["size"] for e in full_entries),
        "mode": "build-tree" if tree_mode else "rotulos",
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
    print(json.dumps({k: report[k] for k in ("ok", "entries", "scenes", "assets", "payload_bytes", "bytes", "full_files")}))
    return 0 if all_entries else 1


def _unity_data_dir(game_dir: str):
    """Pasta *_Data de uma instalação Unity, se existir."""
    try:
        for name in os.listdir(game_dir):
            if name.endswith("_Data") and os.path.isdir(os.path.join(game_dir, name)):
                if os.path.exists(os.path.join(game_dir, name, "resources.assets")):
                    return name
    except OSError:
        return None
    return None


def steam_roots(explicit: str = ""):
    """Pastas de instalação da Steam (argumento, registro e variáveis de ambiente)."""
    roots = []
    if explicit:
        roots.append(explicit)
    for key in ("PROGRAMFILES(X86)", "PROGRAMFILES"):
        val = os.environ.get(key)
        if val:
            roots.append(os.path.join(val, "Steam"))
    try:
        import winreg  # só no Windows
        for hive, sub in ((winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam"),
                          (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam"),
                          (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam")):
            try:
                with winreg.OpenKey(hive, sub) as key:
                    for field in ("SteamPath", "InstallPath"):
                        try:
                            roots.append(str(winreg.QueryValueEx(key, field)[0]).replace("/", "\\"))
                        except OSError:
                            continue
            except OSError:
                continue
    except ImportError:
        pass
    out = []
    seen = set()
    for root in roots:
        key = os.path.normcase(os.path.abspath(root)) if root else ""
        if root and key not in seen and os.path.isdir(root):
            seen.add(key)
            out.append(root)
    return out


def _vdf_paths(text: str):
    """Caminhos de biblioteca dentro do libraryfolders.vdf."""
    return [m.group(1).replace("\\\\", "\\") for m in re.finditer(r'"path"\s+"([^"]+)"', text)]


def steam_libraries(roots):
    """Pasta steamapps de cada biblioteca (principal + libraryfolders.vdf)."""
    libs = []
    for root in roots:
        main = os.path.join(root, "steamapps")
        if os.path.isdir(main) and main not in libs:
            libs.append(main)
        vdf = os.path.join(main, "libraryfolders.vdf")
        if os.path.exists(vdf):
            try:
                text = open(vdf, encoding="utf-8", errors="ignore").read()
            except OSError:
                text = ""
            for path in _vdf_paths(text):
                lib = os.path.join(path, "steamapps")
                if os.path.isdir(lib) and lib not in libs:
                    libs.append(lib)
    return libs


def find_game_dirs(roots, name_hint=""):
    """Jogos Unity instalados nas bibliotecas da Steam."""
    found = []
    for lib in steam_libraries(roots):
        common = os.path.join(lib, "common")
        if not os.path.isdir(common):
            continue
        try:
            names = sorted(os.listdir(common))
        except OSError:
            continue
        for name in names:
            if name_hint and name_hint.lower() not in name.lower():
                continue
            path = os.path.join(common, name)
            if _unity_data_dir(path) and os.path.normcase(path) not in {os.path.normcase(f) for f in found}:
                found.append(path)
    return found


def resolve_game_dir(a):
    """--game-dir, senão procura na(s) biblioteca(s) da Steam."""
    if a.game_dir:
        if not os.path.isdir(a.game_dir):
            raise SystemExit(f"pasta do jogo nao encontrada: {a.game_dir}")
        return a.game_dir
    roots = steam_roots(a.steam_root)
    found = find_game_dirs(roots, a.game or "")
    if len(found) == 1:
        print(f"Jogo localizado automaticamente: {found[0]}")
        return found[0]
    if not found:
        raise SystemExit("nao achei nenhum jogo Unity nas bibliotecas da Steam; "
                         "passe --game-dir \"<pasta do jogo>\"")
    raise SystemExit("mais de um jogo encontrado; passe --game-dir:\n  " + "\n  ".join(found))


def cmd_apply(a) -> int:
    if a.list_games:
        roots = steam_roots(a.steam_root)
        found = find_game_dirs(roots, a.game or "")
        print(json.dumps({"steam_roots": roots, "games": found}, indent=1, ensure_ascii=False))
        return 0 if found else 1
    if not a.manifest:
        raise SystemExit("--manifest obrigatorio (patch_offsets.jsonl)")
    game_dir = resolve_game_dir(a)
    entries = []
    with open(a.manifest, encoding="utf-8") as fh:
        for line in fh:
            if line.strip():
                entries.append(json.loads(line))
    full_items = [e for e in entries if e.get("type") == "replace_file"]
    entries = [e for e in entries if e.get("type") != "replace_file"]
    by_file = {}
    for e in entries:
        by_file.setdefault(e["file"], []).append(e)
    applied = unchanged = failed = skipped = replaced = 0
    problems = []
    written = []
    for rel, items in sorted(by_file.items()):
        path = os.path.join(game_dir, rel)
        if not os.path.exists(path):
            skipped += len(items)
            problems.append({"file": rel, "reason": "arquivo ausente"})
            continue
        items.sort(key=lambda e: e["offset"])
        resizes = any(len(unb64(e["old"])) != len(unb64(e["new"])) for e in items)
        if resizes:
            # Trecho que muda o tamanho (metadado do .assets): reescreve o arquivo
            # inteiro, aplicando na ordem e deslocando o restante.
            with open(path, "rb") as fh:
                data = fh.read()
            expected = next((int(e["size"]) for e in items if e.get("size")), len(data))
            if len(data) != expected:
                unchanged += len(items)
                problems.append({"file": rel, "reason": f"tamanho atual {len(data)} != {expected} (ja aplicado?)"})
                continue
            out = bytearray()
            cursor = 0
            for e in items:
                old = unb64(e["old"])
                new = unb64(e["new"])
                off = int(e["offset"])
                if e.get("slot_from_file"):
                    slot = int.from_bytes(data[off - 4:off], "little") if off >= 4 else -1
                    if slot < len(old) or off + slot > len(data):
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": f"slot invalido ({slot})"})
                        continue
                    chunk = data[off:off + slot]
                    if len(new) > slot:
                        failed += 1
                        problems.append({"file": rel, "offset": off,
                                         "reason": f"traducao maior que o slot ({len(new)}>{slot})"})
                        continue
                    replacement = new + b" " * (slot - len(new))
                    if chunk == replacement:
                        unchanged += 1
                        continue
                    if not (chunk[:len(old)] == old and chunk[len(old):].strip(b" ") == b""):
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": "texto de origem nao casa"})
                        continue
                    size_in_file = slot
                else:
                    if off + len(old) > len(data):
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": "fora do arquivo"})
                        continue
                    chunk = data[off:off + len(old)]
                    replacement = new
                    if chunk == new:
                        unchanged += 1
                        continue
                    if chunk != old:
                        failed += 1
                        problems.append({"file": rel, "offset": off, "reason": "bytes originais nao casam"})
                        continue
                    size_in_file = len(old)
                if off < cursor:
                    failed += 1
                    problems.append({"file": rel, "offset": off, "reason": "sobreposto a trecho anterior"})
                    continue
                out += data[cursor:off]
                out += replacement
                cursor = off + size_in_file
                applied += 1
                written.append(rel)
            out += data[cursor:]
            if applied and not a.dry_run and not a.verify_only:
                with open(path, "wb") as fh:
                    fh.write(out)
            continue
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
    # Arquivos entregues inteiros (o diff nao os representa: crescem de tamanho).
    pkg_dir = os.path.dirname(os.path.abspath(a.manifest))
    for e in full_items:
        rel = e["file"]
        dest = os.path.join(game_dir, rel.replace("/", os.sep))
        src = os.path.join(pkg_dir, (e.get("source") or f"files/{rel}").replace("/", os.sep))
        if not os.path.exists(src):
            skipped += 1
            problems.append({"file": rel, "reason": f"arquivo do pacote ausente ({e.get('source')})"})
            continue
        if not os.path.exists(dest):
            skipped += 1
            problems.append({"file": rel, "reason": "arquivo ausente no jogo"})
            continue
        current = md5_path(dest)
        if current == e.get("md5"):
            unchanged += 1
            continue
        if e.get("orig_md5") and current != e["orig_md5"]:
            failed += 1
            problems.append({"file": rel, "reason": "arquivo atual nao e o original (versao diferente ou ja modificado)"})
            continue
        if md5_path(src) != e.get("md5"):
            failed += 1
            problems.append({"file": rel, "reason": "arquivo do pacote corrompido (MD5 nao confere)"})
            continue
        if a.dry_run or a.verify_only:
            applied += 1
            continue
        tmp = dest + ".ptbr-new"
        shutil.copyfile(src, tmp)
        os.replace(tmp, dest)
        if md5_path(dest) != e.get("md5"):
            failed += 1
            problems.append({"file": rel, "reason": "MD5 pos-copia nao confere"})
            continue
        replaced += 1
        applied += 1
        written.append(rel)
    result = {
        "ok": failed == 0,
        "manifest": a.manifest,
        "entries": len(entries) + len(full_items),
        "applied": applied,
        "unchanged": unchanged,
        "failed": failed,
        "skipped": skipped,
        "dry_run": bool(a.dry_run or a.verify_only),
        "files_replaced": replaced,
        "full_files": [e["file"] for e in full_items],
        "files_touched": len(sorted(set(written))),
        "problems": problems[:20],
        "game_dir": game_dir,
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
    em.add_argument("--build-dir", default="", help="arvore empacotada (06_build/patch) para diff direto")
    em.add_argument("--orig-dir", default="", help="pasta do jogo pristino (para o diff direto)")
    em.add_argument("--full-file", action="append", default=[],
                    help="arquivo entregue inteiro em files/ (ex.: resources.assets com fonte injetada)")
    em.add_argument("--force", action="store_true",
                    help="gera mesmo se a origem nao parecer pristina (patch nao serve para a comunidade)")
    em.set_defaults(func=cmd_emit)

    ap_ = sub.add_parser("apply", help="aplica na pasta do jogo")
    ap_.add_argument("--manifest", default="")
    ap_.add_argument("--game-dir", default="", help="pasta do jogo (omitido: procura na Steam)")
    ap_.add_argument("--game", default="", help="filtro pelo nome da pasta do jogo (ex.: BloodySpell)")
    ap_.add_argument("--steam-root", default="", help="pasta da Steam (teste/instalação fora do padrão)")
    ap_.add_argument("--list-games", action="store_true", help="lista os jogos Unity achados na Steam")
    ap_.add_argument("--dry-run", action="store_true")
    ap_.add_argument("--verify-only", action="store_true")
    ap_.set_defaults(func=cmd_apply)

    a = ap.parse_args(argv)
    return a.func(a)


if __name__ == "__main__":
    sys.exit(main())
