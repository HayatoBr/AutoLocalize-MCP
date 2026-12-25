#!/usr/bin/env python3
"""Espelho Python de `src/project-manager.js` (mesmas pastas e chaves).

Todo projeto de traducao mora em `projects/<slug>/` com pastas por fase:
01_extracted, 02_glossaries, 03_translated, 04_textures/{original,clean,pt,checkpoints},
05_review, 06_build. O modo legado (`temp/workspace`) continua valido quando nao
ha projeto ativo, para nao quebrar chamadas antigas.

Fonte unica da semente de glossario: `projects/_shared/shared_glossary.json`,
criado/gerido pelo JS. Este modulo NAO mantem copia da lista e NAO escreve
`STATUS.md` (quem escreve e `project_status`, no JS).

Fonte unica dos creditos: `core/credits.json` (autor padrao, catalogo de
ferramentas e ferramentas por etapa). Este modulo NAO mantem copia: o mesmo
arquivo alimenta o instalador, o LEIA-ME e o STATUS.

Uso:
    python scripts/project_paths.py --project gujian-1 --json
    python scripts/project_paths.py --list
    python scripts/project_paths.py --create "Gujian 3" --slug gujian-3 --activate
    python scripts/project_paths.py --project gujian-1 --status
"""
import argparse
import json
import os
import re
import sys
import unicodedata
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# Raiz única de projetos (espelho de PROJECTS_ROOT do JS): padrão <repo>/projects;
# AUTOLOCALIZE_PROJECTS só aponta para outra raiz em caso explícito.
PROJECTS_DIR = os.environ.get("AUTOLOCALIZE_PROJECTS") or os.path.join(ROOT, "projects")
ACTIVE_FILE = os.path.join(PROJECTS_DIR, "_active.json")
SHARED_DIR = os.path.join(PROJECTS_DIR, "_shared")
SHARED_GLOSSARY = os.path.join(SHARED_DIR, "shared_glossary.json")
WORKSPACE_DIR = os.path.join(ROOT, "temp", "workspace")
TRANSLATED_DIR = os.path.join(ROOT, "temp", "translated")

# Créditos: fonte única em `core/credits.json` (o mesmo arquivo que o JS lê em
# `src/project-manager.js`). Autor padrão, catálogo de ferramentas e o que cada
# etapa registra não são reescritos aqui — instalador, LEIA-ME e STATUS leem
# sempre o mesmo catálogo.
CREDITS_CATALOG_PATH = os.path.join(ROOT, "core", "credits.json")


def _load_credits_catalog():
    with open(CREDITS_CATALOG_PATH, encoding="utf-8") as fh:
        return json.load(fh)


CREDITS_CATALOG = _load_credits_catalog()
DEFAULT_CREDIT_AUTHOR = str(CREDITS_CATALOG.get("defaultAuthor") or "").strip()
KNOWN_TOOLS = CREDITS_CATALOG.get("tools") or {}
STAGE_TOOLS = CREDITS_CATALOG.get("stageTools") or {}


def tool_entry(name, author="", role="", stage=""):
    """Entrada de crédito preenchida pelo catálogo (autor/papel/etapa)."""
    known = KNOWN_TOOLS.get(name) or {}
    return {
        "name": str(name or "").strip(),
        "author": str(author or known.get("author") or "").strip() or "desconhecido",
        "role": str(role or known.get("role") or "").strip(),
        "stage": str(stage or known.get("stage") or "manual"),
    }


def normalize_credits(credits=None):
    """Mesma regra do `normalizeCredits` do JS: dedupe por `name` e
    preenchimento de autor/papel/etapa pelo catálogo."""
    c = credits if isinstance(credits, dict) else {}
    tools = []
    for raw in list(c.get("tools") or []):
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("name") or "").strip()
        if not name:
            continue
        entry = tool_entry(name, raw.get("author"), raw.get("role"), raw.get("stage"))
        i = next((k for k, t in enumerate(tools) if t["name"] == name), -1)
        if i == -1:
            tools.append(entry)
        else:
            merged = dict(tools[i])
            for key, value in entry.items():
                if value:
                    merged[key] = value
            tools[i] = merged
    return {
        "translator": str(c.get("translator") or "").strip() or DEFAULT_CREDIT_AUTHOR,
        "reviewer": str(c.get("reviewer") or "").strip() or DEFAULT_CREDIT_AUTHOR,
        "tools": tools,
    }

PROJECT_SUBDIRS = [
    "01_extracted",
    "02_glossaries",
    "03_translated",
    "04_textures/original",
    "04_textures/clean",
    "04_textures/pt",
    "04_textures/checkpoints",
    "05_review",
    "06_build",
]


def load_shared_glossary():
    """Le a semente do arquivo do JS (nada de lista duplicada aqui)."""
    if not os.path.exists(SHARED_GLOSSARY):
        raise FileNotFoundError(
            f"{SHARED_GLOSSARY} nao existe. Rode o servidor MCP uma vez "
            "(project_create/project_status) para semear o glossario compartilhado."
        )
    with open(SHARED_GLOSSARY, encoding="utf-8") as fh:
        doc = json.load(fh)
    entries = doc.get("entries") if isinstance(doc, dict) else doc
    if not isinstance(entries, list):
        raise ValueError(f"{SHARED_GLOSSARY} invalido: esperava {{entries: [...]}}")
    return [e for e in entries if isinstance(e, dict) and e.get("source") and e.get("target")]


def now_iso():
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def slugify(value):
    s = unicodedata.normalize("NFD", str(value or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn").lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:64].rstrip("-")
    if not s:
        raise ValueError("slug invalido: use letras/numeros (ex.: gujian-1).")
    return s


def safe_project_slug(value):
    """Rejeita slug explicito com separador, drive ou '..'; devolve o texto limpo."""
    raw = str(value or "").strip()
    if not raw or raw in (".", "..") or ".." in raw:
        return ""
    if any(ch in raw for ch in ("/", "\\", ":", "\x00")):
        return ""
    return raw


def safe_project_dir(slug):
    """Caminho do projeto dentro de PROJECTS_DIR (ou '' se sair da raiz)."""
    raw = safe_project_slug(slug)
    if not raw:
        return ""
    base = os.path.realpath(PROJECTS_DIR)
    cand = os.path.realpath(os.path.join(base, raw))
    if os.path.dirname(cand) != base:
        return ""
    return cand


def project_paths(slug):
    """Caminhos canonicos. As chaves sao identicas as de src/project-manager.js."""
    slug = slugify(slug)
    base = safe_project_dir(slug) or os.path.join(PROJECTS_DIR, slug)
    textures = os.path.join(base, "04_textures")
    glossaries = os.path.join(base, "02_glossaries")
    translated = os.path.join(base, "03_translated")
    review = os.path.join(base, "05_review")
    return {
        "slug": slug,
        "baseDir": base,
        "projectJson": os.path.join(base, "project.json"),
        "statusMd": os.path.join(base, "STATUS.md"),
        "extracted": os.path.join(base, "01_extracted"),
        "glossaries": glossaries,
        "glossary": os.path.join(glossaries, "glossary.json"),
        "glossaryDraft": os.path.join(glossaries, "glossary-draft.json"),
        "textureGlossary": os.path.join(glossaries, "texture_glossary.json"),
        "textureGlossaryDraft": os.path.join(glossaries, "texture_glossary.draft.json"),
        "coverage": os.path.join(base, "01_extracted", "coverage.json"),
        "translated": translated,
        "translationMemory": os.path.join(translated, "translation_memory.json"),
        "textures": textures,
        "original": os.path.join(textures, "original"),
        "clean": os.path.join(textures, "clean"),
        "pt": os.path.join(textures, "pt"),
        "checkpoints": os.path.join(textures, "checkpoints"),
        "review": review,
        "needsReview": os.path.join(review, "needs_review.json"),
        "credits": os.path.join(base, "06_build", "credits.json"),
        "creditsExtra": os.path.join(review, "credits_extra.json"),
        "installer": os.path.join(base, "06_build", "installer"),
        "build": os.path.join(base, "06_build"),
    }


def ensure_projects_root():
    """Cria pastas-base. O glossario compartilhado e semeado pelo JS."""
    os.makedirs(SHARED_DIR, exist_ok=True)
    if not os.path.exists(ACTIVE_FILE):
        write_active("")
    return PROJECTS_DIR


def ensure_dirs(slug):
    p = project_paths(slug)
    for sub in PROJECT_SUBDIRS:
        os.makedirs(os.path.join(p["baseDir"], sub), exist_ok=True)
    return p


def read_active():
    try:
        with open(ACTIVE_FILE, encoding="utf-8") as fh:
            doc = json.load(fh)
        return doc.get("slug") or ""
    except Exception:
        return ""


def write_active(slug):
    os.makedirs(PROJECTS_DIR, exist_ok=True)
    with open(ACTIVE_FILE, "w", encoding="utf-8") as fh:
        json.dump({"slug": slug or None, "updatedAt": now_iso()}, fh, ensure_ascii=False, indent=1)


def load_project(slug):
    p = project_paths(slug)
    if not os.path.exists(p["projectJson"]):
        raise FileNotFoundError(f"projeto nao encontrado: {p['slug']}")
    with open(p["projectJson"], encoding="utf-8") as fh:
        return json.load(fh)


def read_project(slug):
    """Alias de `load_project` (nome usado pelos scripts de build)."""
    return load_project(slug)


def project_dir(slug):
    return project_paths(slug)["baseDir"]


def read_credits(slug):
    """Créditos efetivos: project.json -> credits + 05_review/credits_extra.json."""
    p = project_paths(slug)
    try:
        meta = load_project(slug)
    except Exception:
        meta = {}
    credits = meta.get("credits") if isinstance(meta.get("credits"), dict) else {}
    tools = [t for t in (credits.get("tools") or []) if isinstance(t, dict) and t.get("name")]
    if os.path.exists(p["creditsExtra"]):
        try:
            with open(p["creditsExtra"], encoding="utf-8") as fh:
                doc = json.load(fh)
            extras = doc if isinstance(doc, list) else doc.get("tools") or []
            conhecidos = {t["name"] for t in tools}
            tools += [t for t in extras if isinstance(t, dict) and t.get("name") and t["name"] not in conhecidos]
        except Exception:
            pass
    return normalize_credits({
        "translator": credits.get("translator"),
        "reviewer": credits.get("reviewer"),
        "tools": tools,
    })


def write_credits(slug, credits):
    """Grava `credits` no project.json (mesmo formato do JS) e espelha em 06_build."""
    p = ensure_dirs(slug)
    meta = load_project(slug)
    meta["credits"] = normalize_credits(credits)
    meta["updatedAt"] = now_iso()
    with open(p["projectJson"], "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    with open(p["credits"], "w", encoding="utf-8") as fh:
        json.dump(meta["credits"], fh, ensure_ascii=False, indent=1)
    return meta["credits"]


def list_projects():
    ensure_projects_root()
    active = read_active()
    out = []
    for name in sorted(os.listdir(PROJECTS_DIR)):
        if name.startswith("_") or not os.path.isdir(os.path.join(PROJECTS_DIR, name)):
            continue
        p = project_paths(name)
        if not os.path.exists(p["projectJson"]):
            continue
        try:
            with open(p["projectJson"], encoding="utf-8") as fh:
                meta = json.load(fh)
        except Exception:
            meta = {"name": name, "broken": True}
        meta["slug"] = name
        meta["active"] = name == active
        out.append(meta)
    return out


def create_project(name, slug=None, activate=True, **meta):
    name = (name or slug or "").strip()
    if not name:
        raise ValueError("create_project precisa de name")
    slug = slugify(slug or name)
    ensure_projects_root()
    p = project_paths(slug)
    if os.path.exists(p["projectJson"]):
        raise FileExistsError(f'projeto "{slug}" ja existe')
    ensure_dirs(slug)
    shared = load_shared_glossary()  # falha cedo se o JS ainda nao semeou
    ts = now_iso()
    doc = {
        "name": name, "slug": slug,
        "gameDir": meta.get("gameDir", ""), "exePath": meta.get("exePath", ""),
        "engine": meta.get("engine", ""), "sourceLang": meta.get("sourceLang", "en"),
        "tone": meta.get("tone", "neutro"), "createdAt": ts, "updatedAt": ts, "schema": 1,
        "credits": normalize_credits({
            "translator": meta.get("translator"),
            "reviewer": meta.get("reviewer"),
        }),
    }
    with open(p["projectJson"], "w", encoding="utf-8") as fh:
        json.dump(doc, fh, ensure_ascii=False, indent=1)
    if not os.path.exists(p["glossary"]):
        with open(p["glossary"], "w", encoding="utf-8") as fh:
            json.dump({"meta": {"seededFrom": "_shared/shared_glossary.json", "createdAt": ts},
                       "entries": [{"source": e["source"], "target": e["target"],
                                    "translate": e.get("translate") is not False} for e in shared]},
                      fh, ensure_ascii=False, indent=1)
    if not os.path.exists(p["textureGlossary"]):
        with open(p["textureGlossary"], "w", encoding="utf-8") as fh:
            json.dump({e["source"]: e["target"] for e in shared if e.get("translate") is not False},
                      fh, ensure_ascii=False, indent=1)
    if activate:
        write_active(slug)
    return doc


def _lines(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return sum(1 for line in fh if line.strip())
    except Exception:
        return 0


def _jsonl_stats(folder):
    files = lines = 0
    try:
        names = os.listdir(folder)
    except Exception:
        return {"files": 0, "lines": 0}
    for n in names:
        if n.endswith(".jsonl"):
            files += 1
            lines += _lines(os.path.join(folder, n))
    return {"files": files, "lines": lines}


def _count(folder, pattern):
    try:
        return sum(1 for n in os.listdir(folder) if re.search(pattern, n))
    except Exception:
        return 0


def _size(path):
    try:
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
        if isinstance(doc.get("entries"), list):
            return len(doc["entries"])
        return len(doc) if isinstance(doc, (list, dict)) else 0
    except Exception:
        return 0


def summary(slug):
    """Contadores read-only (o mesmo conjunto que projectSummary do JS)."""
    p = project_paths(slug)
    ex = _jsonl_stats(p["extracted"])
    tr = _jsonl_stats(p["translated"])
    cov = {}
    try:
        with open(p["coverage"], encoding="utf-8") as fh:
            cov = json.load(fh)
    except Exception:
        pass
    review = read_review(slug)
    return {
        "slug": p["slug"],
        "extractedFiles": ex["files"], "extractedStrings": ex["lines"],
        "coverage": cov.get("coverage"), "orphans": cov.get("orphansTotal"),
        "glossaryEntries": _size(p["glossary"]), "textureGlossaryEntries": _size(p["textureGlossary"]),
        "translatedFiles": tr["files"], "translatedStrings": tr["lines"],
        "texturesOriginal": _count(p["original"], r"\.(png|tga|dds)$"),
        "texturesClean": _count(p["clean"], r"_clean\.png$"),
        "texturesPt": _count(p["pt"], r"_pt\.(png|tga)$"),
        "doneCheckpoints": _lines(os.path.join(p["checkpoints"], ".done")),
        "reviewOpen": len(review),
        "buildFiles": _count(p["build"], r"\."),
    }


def read_review(slug):
    try:
        with open(project_paths(slug)["needsReview"], encoding="utf-8") as fh:
            doc = json.load(fh)
        return doc if isinstance(doc, list) else list(doc.get("items") or [])
    except Exception:
        return []


def add_review(slug, item):
    """Fila unificada: strings reprovadas + texturas barradas no gate."""
    p = ensure_dirs(slug)
    items = read_review(slug)
    type_ = str(item.get("type") or item.get("kind") or "text")
    ref = str(item.get("path") or item.get("source") or item.get("ref") or item.get("file") or "")
    original = str(item.get("original") or item.get("source") or "")
    item_id = "|".join([type_, ref, original, str(item.get("reason") or "")])
    ts = now_iso()
    for i, cur in enumerate(items):
        if cur.get("id") == item_id:
            items[i] = {**cur, **item, "id": item_id, "type": type_, "path": ref, "original": original, "updatedAt": ts}
            break
    else:
        items.append({"addedAt": ts, **item, "id": item_id, "type": type_, "path": ref, "original": original})
    with open(p["needsReview"], "w", encoding="utf-8") as fh:
        json.dump({"updatedAt": ts, "items": items}, fh, ensure_ascii=False, indent=1)
    return p["needsReview"]


def resolve(project=None):
    """projeto explicito > env > _active.json > legado (retorna None)."""
    explicit = bool(project and str(project).strip())
    slug = slugify(project) if explicit else (
        slugify(os.environ.get("AUTOLOCALIZE_PROJECT", "")) if os.environ.get("AUTOLOCALIZE_PROJECT") else read_active())
    if not slug:
        return None
    if not os.path.exists(project_paths(slug)["projectJson"]):
        if not explicit:
            return None
        raise FileNotFoundError(f"projeto nao encontrado: {slug}")
    return slug


def legacy_paths():
    """Compatibilidade: chamadas antigas sem projeto continuam em temp/workspace."""
    return {
        "slug": None, "baseDir": WORKSPACE_DIR, "projectJson": None, "statusMd": None,
        "extracted": WORKSPACE_DIR, "glossaries": WORKSPACE_DIR,
        "glossary": os.path.join(ROOT, "glossary.json"),
        "glossaryDraft": os.path.join(WORKSPACE_DIR, "glossary-draft.json"),
        "textureGlossary": os.path.join(WORKSPACE_DIR, "texture_glossary.json"),
        "textureGlossaryDraft": os.path.join(WORKSPACE_DIR, "texture_glossary.draft.json"),
        "coverage": os.path.join(WORKSPACE_DIR, "coverage.json"),
        "translated": TRANSLATED_DIR,
        "translationMemory": os.path.join(TRANSLATED_DIR, "translation_memory.json"),
        "textures": os.path.join(WORKSPACE_DIR, "textures-pt"),
        "original": WORKSPACE_DIR, "clean": WORKSPACE_DIR,
        "pt": os.path.join(WORKSPACE_DIR, "textures-pt"),
        "checkpoints": os.path.join(WORKSPACE_DIR, "textures-pt"),
        "review": WORKSPACE_DIR,
        "needsReview": os.path.join(WORKSPACE_DIR, "needs_review.json"),
        "build": WORKSPACE_DIR,
    }


def paths_for(project=None):
    slug = resolve(project)
    return legacy_paths() if slug is None else project_paths(slug)


def main():
    # JSON com acentos sai sempre em UTF-8 (console do Windows usa cp1252/cp850).
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--project")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--create")
    ap.add_argument("--slug")
    ap.add_argument("--activate", action="store_true")
    ap.add_argument("--status", action="store_true")
    ap.add_argument("--active", action="store_true")
    ap.add_argument("--ensure", action="store_true")
    a = ap.parse_args()

    if a.list:
        print(json.dumps({"projectsDir": PROJECTS_DIR, "active": read_active(), "projects": list_projects()},
                         ensure_ascii=False, indent=1))
        return
    if a.active:
        print(json.dumps({"active": read_active()}, ensure_ascii=False))
        return
    if a.create:
        doc = create_project(a.create, slug=a.slug, activate=a.activate or not read_active())
        print(json.dumps({"ok": True, "project": doc, "paths": project_paths(doc["slug"]),
                          "note": "STATUS.md e gerado pelo project_status (src/project-manager.js)"},
                         ensure_ascii=False, indent=1))
        return
    slug = resolve(a.project)
    if a.ensure and slug:
        ensure_dirs(slug)
    if a.status:
        if not slug:
            print(json.dumps({"ok": False, "legacy": True, "paths": legacy_paths()}, ensure_ascii=False))
            sys.exit(2)
        print(json.dumps({"ok": True, "slug": slug, "summary": summary(slug),
                          "statusPath": project_paths(slug)["statusMd"],
                          "note": "read-only: STATUS.md e escrito por project_status (JS)"},
                         ensure_ascii=False, indent=1))
        return
    paths = paths_for(a.project)
    if a.json:
        print(json.dumps({"ok": True, "legacy": slug is None, "slug": slug, "paths": paths}, ensure_ascii=False))
    else:
        print(json.dumps(paths, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
