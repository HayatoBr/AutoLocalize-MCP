/**
 * Guia de tradução — fonte única de verdade para PT-BR natural em jogos.
 *
 * Modelo padrão de TRADUÇÃO DE TEXTO: qwen3.5:9b (Ollama local).
 * ATENÇÃO: não confundir com o modelo de VISÃO (qwen3-vl:8b), usado só para
 * classificar textura/fonte na tool externa de imagens.
 *
 * Fluxo obrigatório (glossário-primeiro):
 *   1. build_glossary  -> extrai candidatos, propõe traduções fixas, salva rascunho
 *   2. revisão humana  -> aprova nomes próprios (translate:false) e termos de jogo
 *   3. translate_texts -> traduz com glossário + regras anti-literal aplicadas
 */
export const TRANSLATE_MODEL = "qwen3.5:9b";
export const VISION_MODEL = "qwen3-vl:8b";
export const TRANSLATE_TARGET = "Brazilian Portuguese (PT-BR)";
export const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";

/** Regras anti-literal / anti-robotizado — valem para todo idioma de origem. */
export const STYLE_RULES_PTBR = [
  "Traduza o SENTIDO para um jogador brasileiro, nunca palavra por palavra (evite calques como 'fazer sentido' por 'make sense' quando soar estranho).",
  "Use o tom de cada tipo de texto: UI curta e direta ('Salvar jogo'), diálogo com voz própria do personagem, item/lore com sabor sem inventar mecânica.",
  "Prefira o presente e a 2ª pessoa como nos jogos BR ('Você encontrou', 'Pressione E'), salvo se o original pedir outro tratamento.",
  "Nunca traduza nomes próprios de pessoas/lugares fictícios, siglas de facção e termos de sistema salvo se o glossário mandar (ex.: ACID fica ACID).",
  "Mantenha EXATAMENTE placeholders ({0}, %s, %1$s), tags (<color>, <b>, <size>), quebras (\\n) e ordem dos parâmetros — nem um espaço a mais dentro deles.",
  "UI tem limite de largura: escolha a forma mais curta natural ('Inventário' > 'Gerenciamento de itens'); nunca estoure ~1.6x do original sem avisar.",
  "Concordância e gênero: resolva pelo contexto do jogo (jogador = 'você'); se ambíguo, prefira a forma neutra mais comum em PT-BR de jogos.",
  "Nada de inglês residual nem de português de Portugal ('ecrã', 'autocarro', 'telemóvel' são proibidos; use 'tela', 'ônibus', 'celular').",
  "Sem explicações, sem aspas extras, sem markdown: devolva SÓ a tradução na mesma estrutura pedida.",
  "Quando houver glossário, ele tem prioridade ABSOLUTA sobre o resto da frase.",
];

/** Armadilhas por idioma de origem -> PT-BR. */
export const SOURCE_NOTES = {
  en: "Inglês: phrasal verbs e gerúndios ('You are carrying too much') viram construção natural ('Você está com peso demais'); 'you' genérico vira 'você'; humor e gírias ganham equivalente BR sem virar meme datado; 'Save/Load/Quit' seguem o glossário.",
  zh: "Chinês: texto é denso e sem espaços — segmente pelo SENTIDO antes de traduzir; partículas modais (了/过/会) viram tempo verbal, não palavra extra; títulos de 4 caracteres (chengyu) viram expressão idiomática curta, nunca tradução caractere a caractere; UI chinesa costuma ser curtíssima, expanda só o necessário.",
  es: "Espanhol: falsos cognatos são o perigo ('exquisito'=esquisito/estranho, 'embarazada'=grávida, 'largo'=longo, 'apellido'=sobrenome); 'tú/vosotros' viram 'você/vocês'; respeite que o espanhol omite sujeito — recupere-o em PT-BR quando a frase ficar capenga.",
  ja: "Japonês: níveis de formalidade (keigo) viram registro, não título literal ('-san/-sama' somem salvo em nome próprio consagrado); ordem SOV vira SVO natural; onomatopeias e frases sem sujeito ganham sujeito implícito ('...shita' = 'Você fez ...'); evite tradução mecânica de 'ganbatte/kawaii' — ache o equivalente de cena.",
};

export const SUPPORTED_SOURCE_LANGS = Object.keys(SOURCE_NOTES);

/** Perfis de tom por jogo — escolhe 1 por projeto e mantém do início ao fim. */
export const TONE_PROFILES = {
  neutro: {
    label: "Neutro (padrão)",
    rules: "Tom padrão de jogos BR: direto, sem arcaísmo e sem gíria datada.",
  },
  souls: {
    label: "Sombrio/formal (souls-like, terror gótico)",
    rules: "Registro elevado e solene: prefira 'Descanse', 'Pereça', 'Ó' vocativo; evite gírias, diminutivos e humor; frases curtas e pesadas.",
  },
  jrpg: {
    label: "JRPG/anime",
    rules: "Entusiasmo juvenil com honra e amizade: 'Eu vou te proteger!', interjeições leves; mantenha sufixos só em nomes consagrados; nada de meme brasileiro datado.",
  },
  comedia: {
    label: "Comédia/casual",
    rules: "Piadas localizadas (não traduzidas ao pé da letra): trocadilhos ganham equivalente BR atual e familiar; pode usar gíria leve e atual, sem ofensa e sem meme morto.",
  },
  terror: {
    label: "Terror moderno",
    rules: "Clima de ameaça: frases secas, presente contínuo, sussurro ('Ele está atrás de você'); evite solenidade arcaica e evite piada.",
  },
};
export const SUPPORTED_TONES = Object.keys(TONE_PROFILES);

/** Calques clássicos EN->PT que denunciam tradução literal (só acusa se o original pedir). */
export const PT_CALQUES = [
  { pt: /\bfazer sentido\b/i, src: /make sense/i, hint: "calque de 'make sense' — prefira 'faz sentido na história' só se o original trouxer a ideia; senão reformule" },
  { pt: /\btomar uma decis[ãa]o\b/i, src: /make (a )?decision/i, hint: "prefira 'decidir'" },
  { pt: /\bfazer uma pergunta\b/i, src: /ask (a )?question/i, hint: "prefira 'perguntar'" },
  { pt: /\bno final do dia\b/i, src: /at the end of the day/i, hint: "idiom literal — prefira 'no fim das contas'" },
  { pt: /\bcomo um todo\b/i, src: /as a whole/i, hint: "quase sempre sobra; corte ou reformule" },
  { pt: /\bisso [ée] o que [ée]\b/i, src: /it is what it is/i, hint: "prefira 'é o que é' só em diálogo resignado; senão reformule" },
  { pt: /\bvocê est[aá] carregando demais\b/i, src: /carrying too much/i, hint: "prefira 'Você está com peso demais'" },
];

/** Palavras de Portugal proibidas em PT-BR de jogos. */
export const PT_PT_WORDS = ["ecrã", "autocarro", "telemóvel", "fixe", "casa de banho", "comboio", "telemovel", "ecra"];

/** Inglês residual comum em UI (acusa quando sourceLang=en e o PT repete o termo). */
export const EN_LEFTOVERS = ["save game", "load game", "press start", "game over", "settings", "continue", "new game", "quit"];

/**
 * QA puro (sem rede): devolve issues [{kind, detail}] para um par origem->tradução.
 * kinds: calque | pt-pt | english-leftover | placeholder-mismatch | length-blowup | identical
 */
export function checkLiteralness(source, translation, opts = {}) {
  const issues = [];
  const src = String(source ?? "");
  const pt = String(translation ?? "");
  const sourceLang = opts.sourceLang || "en";
  if (!pt.trim()) return [{ kind: "empty", detail: "Tradução vazia." }];
  if (src.trim() && src.trim().toLowerCase() === pt.trim().toLowerCase()) {
    issues.push({ kind: "identical", detail: "Tradução idêntica ao original — confirme se é nome próprio/sigla." });
  }
  for (const c of PT_CALQUES) {
    if (c.pt.test(pt) && !(c.src && c.src.test(src))) {
      issues.push({ kind: "calque", detail: `Suspeita de literal: ${c.hint}.` });
    }
  }
  for (const w of PT_PT_WORDS) {
    // Fronteira Unicode (\b falha em ã/ç/é): lookarounds com \p{L}.
    const esc = String(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<![\\p{L}])${esc}(?![\\p{L}])`, "iu").test(pt)) {
      issues.push({ kind: "pt-pt", detail: `'${w}' é português de Portugal — use o equivalente BR.` });
    }
  }
  if (sourceLang === "en") {
    for (const term of EN_LEFTOVERS) {
      if (pt.toLowerCase().includes(term) && src.toLowerCase().includes(term)) {
        issues.push({ kind: "english-leftover", detail: `Inglês residual: '${term}' não traduzido.` });
      }
    }
  }
  // placeholders/tags do original precisam sobreviver intactos
  const tok = (s) => [...s.matchAll(/(\{[0-9]+\}|%[sdif]|%[0-9]+\$[sdif]|<[a-z/][^<>]*>|\\n|\\t)/gi)].map((m) => m[0]);
  const a = tok(src).sort().join("\u0000");
  const b = tok(pt).sort().join("\u0000");
  if (a !== b) issues.push({ kind: "placeholder-mismatch", detail: `Placeholders/tags divergem (origem: ${tok(src).join(" ") || "—"} | PT: ${tok(pt).join(" ") || "—"}).` });
  if (src.length > 10 && pt.length > src.length * (opts.maxGrowth ?? 1.6)) {
    issues.push({ kind: "length-blowup", detail: `PT com ${pt.length} chars para origem de ${src.length} (>1.6x) — UI pode estourar.` });
  }
  return issues;
}

/** QA em lote puro: soma checkLiteralness + divergência de glossário. */
export function validateTranslations(pairs, opts = {}) {
  const glossary = opts.glossary || [];
  const out = [];
  pairs.forEach((p, i) => {
    const issues = checkLiteralness(p.source, p.translation, opts);
    for (const e of glossary) {
      if (!e.translate || !e.source || !e.target) continue;
      const re = new RegExp(`\\b${String(e.source).replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}\\b`, "i");
      if (re.test(p.source) && !String(p.translation || "").includes(e.target)) {
        issues.push({ kind: "glossary-divergence", detail: `Glossário manda '${e.source} => ${e.target}' e a tradução não aplica.` });
      }
    }
    if (issues.length) out.push({ index: i, source: p.source, translation: p.translation, issues });
  });
  return out;
}

/** Monta o prompt de tradução em lote (numerado, SÓ traduções na resposta). */
export function buildTranslationPrompt(texts, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  const target = opts.target || TRANSLATE_TARGET;
  const glossary = opts.glossary || [];
  const tone = TONE_PROFILES[opts.tone] ? opts.tone : "neutro";
  const note = SOURCE_NOTES[sourceLang] || SOURCE_NOTES.en;
  const toneBlock = `TOM DO JOGO (${tone} — ${TONE_PROFILES[tone].label}): ${TONE_PROFILES[tone].rules}`;
  const glossBlock = glossary.length
    ? `GLOSSÁRIO FIXO (prioridade absoluta — use exatamente assim):\n${glossary.map((e) => `- ${e.source} => ${e.target}${e.translate === false ? " [NÃO TRADUZIR]" : ""}`).join("\n")}\n`
    : "GLOSSÁRIO: (vazio — traduza nomes próprios com cautela e marque candidatos para o glossário com [GLOSSÁRIO? termo]).\n";
  const numbered = texts.map((t, i) => `[${i + 1}] ${t}`).join("\n");
  const rules = STYLE_RULES_PTBR.map((r, i) => `${i + 1}. ${r}`).join("\n");
  return (
    `Translate each numbered video-game text from ${sourceLang} to ${target}.\n` +
    `${note}\n${toneBlock}\n\n${glossBlock}\nREGRAS DE ESTILO PT-BR:\n${rules}\n\n` +
    `Reply with the SAME numbering, one per line, ONLY the translations. ` +
    `No quotes, no commentary, no markdown.\n\n${numbered}`
  );
}

/** Prompt para a fase 1 (glossário-primeiro): propor termos fixos. */
export function buildGlossaryPrompt(candidates, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  const sample = candidates.slice(0, 80).join("\n");
  return (
    `You are building a game localization glossary (${sourceLang} -> ${TRANSLATE_TARGET}).\n` +
    `From the candidate terms below, return a JSON array ONLY (no markdown, no commentary) ` +
    `with objects {"source","target","translate":true|false,"note"}.\n` +
    `Rules: proper names/factions/system acronyms => translate:false (keep original); ` +
    `recurring game terms/UI => translate:true with a SHORT natural PT-BR equivalent; ` +
    `apply the same PT-BR style as game translations (no Portugal words, no literal calques).\n\n` +
    `CANDIDATES:\n${sample}`
  );
}

/** Heurística local (sem LLM): candidatos a glossário por frequência/padrão. */
export function buildGlossaryCandidates(texts, opts = {}) {
  const minCount = opts.minCount ?? 2;
  const freq = new Map();
  for (const t of texts) {
    const s = String(t ?? "").trim();
    if (!s || s.length < 3 || s.length > 60) continue;
    if (/[{}%<>\\/\n]/.test(s)) continue; // com placeholder/tag/caminho não é termo
    freq.set(s, (freq.get(s) ?? 0) + 1);
  }
  const cands = [];
  for (const [term, count] of freq) {
    const isAllCaps = term === term.toUpperCase() && /[A-Z]{3,}/.test(term);
    const isTitle = /^(?:[A-ZÀ-Þ][a-zà-ÿ]+)(?: [A-ZÀ-Þ][a-zà-ÿ]+)+$/.test(term);
    const isSingleCap = /^[A-ZÀ-Þ][a-zà-ÿ]{3,}$/.test(term);
    if (count >= minCount || isAllCaps || isTitle) {
      cands.push({ term, count, kind: isAllCaps ? "ui-shout" : isTitle ? "proper-multi" : isSingleCap ? "proper-single" : "frequent" });
    }
  }
  return cands.sort((a, b) => b.count - a.count || a.term.localeCompare(b.term)).slice(0, opts.limit ?? 200);
}
