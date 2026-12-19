#!/usr/bin/env python3
"""Espelho Python do guia de tradução (src/translation-guide.js).

Fonte única de verdade para prompts PT-BR: mantém o mesmo MODEL, regras
anti-literal e notas por idioma (en/zh/es/ja). unity-translate.py importa daqui.
"""
import json
import os
import re
from collections import Counter

# Modelo unico texto+visao (perfis Ollama config/ollama/Modelfile.{cpu,hibrido}).
# Alternar: LLM_MODE=cpu|hibrido (env, tem prioridade) ou "mode" em config/llm.json.
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LLM_CONFIG_FILE = os.environ.get("AUTOLOCALIZE_LLM_CONFIG") or os.path.join(_ROOT, "config", "llm.json")
DEFAULT_LLM_MODELS = {"cpu": "qwen3-vl-30b-cpu", "hibrido": "qwen3-vl-30b-hibrido"}


def normalize_llm_mode(value):
    m = str(value or "").strip().lower()
    return "hibrido" if m in ("hibrido", "híbrido", "hybrid", "gpu") else "cpu"


def _llm_config_file():
    try:
        with open(LLM_CONFIG_FILE, encoding="utf-8") as fh:
            return json.load(fh) or {}
    except Exception:
        return {}


def resolve_llm_mode(env=None):
    env = os.environ if env is None else env
    doc = _llm_config_file()
    return normalize_llm_mode(env.get("LLM_MODE") or doc.get("mode") or "cpu")


def resolve_llm_model(env=None):
    env = os.environ if env is None else env
    if str(env.get("LLM_MODEL") or "").strip():
        return str(env["LLM_MODEL"]).strip()
    doc = _llm_config_file()
    mode = normalize_llm_mode(env.get("LLM_MODE") or doc.get("mode") or "cpu")
    models = {**DEFAULT_LLM_MODELS, **(doc.get("models") or {})}
    return models.get(mode) or DEFAULT_LLM_MODELS[mode]


TRANSLATE_MODEL = resolve_llm_model()
VISION_MODEL = TRANSLATE_MODEL
TRANSLATE_TARGET = "Brazilian Portuguese (PT-BR)"

STYLE_RULES_PTBR = [
    "Traduza o SENTIDO para um jogador brasileiro, nunca palavra por palavra (evite calques).",
    "Use o tom de cada tipo de texto: UI curta e direta ('Salvar jogo'), diálogo com voz própria, item/lore com sabor sem inventar mecânica.",
    "Prefira o presente e a 2ª pessoa como nos jogos BR ('Você encontrou', 'Pressione E'), salvo se o original pedir outro tratamento.",
    "Nunca traduza nomes próprios, siglas de facção e termos de sistema salvo se o glossário mandar.",
    "Mantenha EXATAMENTE placeholders ({0}, %s, %1$s), tags (<color>, <b>, <size>), quebras (\\n) e ordem dos parâmetros.",
    "UI tem limite de largura: escolha a forma mais curta natural; nunca estoure ~1.6x do original sem avisar.",
    "Concordância e gênero: resolva pelo contexto do jogo (jogador = 'você'); se ambíguo, prefira a forma neutra mais comum em PT-BR de jogos.",
    "Nada de inglês residual nem de português de Portugal ('ecrã', 'autocarro', 'telemóvel' são proibidos; use 'tela', 'ônibus', 'celular').",
    "Sem explicações, sem aspas extras, sem markdown: devolva SÓ a tradução na mesma estrutura pedida.",
    "Quando houver glossário, ele tem prioridade ABSOLUTA sobre o resto da frase.",
]

SOURCE_NOTES = {
    "en": "Inglês: phrasal verbs e gerúndios viram construção natural; 'you' genérico vira 'você'; 'Save/Load/Quit' seguem o glossário.",
    "zh": "Chinês: segmente pelo SENTIDO (texto denso, sem espaços); partículas modais viram tempo verbal; chengyu viram expressão idiomática curta, nunca caractere a caractere.",
    "es": "Espanhol: cuidado com falsos cognatos (exquisito/esquisito, embarazada/grávida, largo/longo); 'tú/vosotros' viram 'você/vocês'.",
    "ja": "Japonês: keigo vira registro (-san/-sama somem salvo nome consagrado); ordem SOV vira SVO natural; complete sujeito implícito; evite tradução mecânica de 'ganbatte/kawaii'.",
}

SUPPORTED_SOURCE_LANGS = sorted(SOURCE_NOTES)

TONE_PROFILES = {
    "neutro": "Tom padrão de jogos BR: direto, sem arcaísmo e sem gíria datada.",
    "souls": "Registro elevado e solene (souls-like/terror gótico): 'Descanse', 'Pereça'; sem gírias, diminutivos ou humor; frases curtas e pesadas.",
    "jrpg": "Entusiasmo juvenil com honra e amizade; interjeições leves; sem meme brasileiro datado.",
    "comedia": "Piadas localizadas (não literais): trocadilhos ganham equivalente BR atual e familiar; gíria leve, sem ofensa e sem meme morto.",
    "terror": "Clima de ameaça: frases secas no presente ('Ele está atrás de você'); sem solenidade arcaica e sem piada.",
}
SUPPORTED_TONES = sorted(TONE_PROFILES)

PT_PT_WORDS = ["ecrã", "autocarro", "telemóvel", "fixe", "casa de banho", "comboio"]
EN_LEFTOVERS = ["save game", "load game", "press start", "game over", "settings", "continue", "new game", "quit"]
CALQUE_RES = [
    (re.compile(r"\bfazer sentido\b", re.I), "calque de 'make sense' — reformule"),
    (re.compile(r"\btomar uma decis[ãa]o\b", re.I), "prefira 'decidir'"),
    (re.compile(r"\bno final do dia\b", re.I), "idiom literal — prefira 'no fim das contas'"),
]


def check_literalness(source, translation, source_lang="en"):
    """QA puro (sem rede): lista de (kind, detail). Espelha checkLiteralness do JS."""
    issues = []
    if not (translation or "").strip():
        return [("empty", "Tradução vazia.")]
    if source.strip() and source.strip().lower() == translation.strip().lower():
        issues.append(("identical", "Tradução idêntica ao original — confirme se é nome próprio/sigla."))
    for pattern, hint in CALQUE_RES:
        if pattern.search(translation or ""):
            issues.append(("calque", hint))
    for word in PT_PT_WORDS:
        if re.search(r"\b" + re.escape(word) + r"\b", translation or "", re.I):
            issues.append(("pt-pt", f"'{word}' é de Portugal — use o equivalente BR."))
            break
    if source_lang == "en":
        low = (translation or "").lower()
        if source.strip().lower() in EN_LEFTOVERS and low == source.strip().lower():
            issues.append(("english-leftover", f"Inglês residual: '{source.strip()}' não traduzido."))
    return issues


def build_translation_prompt(texts, source_lang="en", target=TRANSLATE_TARGET, glossary=(), tone="neutro"):
    note = SOURCE_NOTES.get(source_lang, SOURCE_NOTES["en"])
    tone_line = f"TOM DO JOGO ({tone}): {TONE_PROFILES.get(tone, TONE_PROFILES['neutro'])}"
    if glossary:
        lines = [f"- {s} => {t}" for s, t in glossary]
        gloss = "GLOSSÁRIO FIXO (prioridade absoluta — use exatamente assim):\n" + "\n".join(lines) + "\n"
    else:
        gloss = "GLOSSÁRIO: (vazio — traduza nomes próprios com cautela).\n"
    numbered = "\n".join(f"[{i+1}] {t}" for i, t in enumerate(texts))
    rules = "\n".join(f"{i+1}. {r}" for i, r in enumerate(STYLE_RULES_PTBR))
    return (
        f"Translate each numbered video-game text from {source_lang} to {target}.\n"
        f"{note}\n{tone_line}\n\n{gloss}\nREGRAS DE ESTILO PT-BR:\n{rules}\n\n"
        "Reply with the SAME numbering, one per line, ONLY the translations. "
        f"No quotes, no commentary, no markdown.\n\n{numbered}"
    )


def build_glossary_prompt(candidates, source_lang="en"):
    sample = "\n".join(candidates[:80])
    return (
        f"You are building a game localization glossary ({source_lang} -> {TRANSLATE_TARGET}).\n"
        "From the candidate terms below, return a JSON array ONLY (no markdown, no commentary) "
        'with objects {"source","target","translate":true|false,"note"}.\n'
        "Rules: proper names/factions/system acronyms => translate:false; "
        "recurring game terms/UI => translate:true with a SHORT natural PT-BR equivalent.\n\n"
        f"CANDIDATES:\n{sample}"
    )


def glossary_candidates(texts, min_count=2, limit=200):
    freq = Counter()
    for t in texts:
        s = (t or "").strip()
        if not s or len(s) < 3 or len(s) > 60:
            continue
        if re.search(r"[{}%<>\\/\\n]", s):
            continue
        freq[s] += 1
    out = []
    for term, count in freq.items():
        is_caps = term == term.upper() and re.search(r"[A-Z]{3,}", term)
        is_title = bool(re.match(r"^(?:[A-ZÀ-Þ][a-zà-ÿ]+)(?: [A-ZÀ-Þ][a-zà-ÿ]+)+$", term))
        if count >= min_count or is_caps or is_title:
            out.append({"term": term, "count": count})
    return sorted(out, key=lambda d: (-d["count"], d["term"]))[:limit]
