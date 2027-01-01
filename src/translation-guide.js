/**
 * Guia de tradução — fonte única de verdade para PT-BR natural em jogos.
 *
 * Arquitetura híbrida (v0.28.0), todos locais no Ollama:
 *   - Fase 1 (rascunho fiel ZH->PT): `ali6parmak/hy-mt1.5:latest` (4,6 GB).
 *   - Fase 2 (polimento literário): `MHKetbi/Unsloth_gemma3-12b-it:q3_K_M` (6,0 GB).
 *   - UI curta / glossário / visão (v0.37.0): modelo único `qwen3-vl-8b-gpu`,
 *     perfil Ollama de `qwen3-vl:8b-instruct-q4_K_M` (multimodal, 6,2 GB,
 *     `num_gpu 99`: cabe inteiro nos 8 GB; sem modo CPU).
 * O motor de rascunho é descarregado da VRAM (`keep_alive: 0`) entre as fases:
 * a RTX 2060 Super tem 8 GB e não cabe o 4,6 GB + o 6,0 GB ao mesmo tempo.
 * O mesmo modelo de texto atende o fallback de leitura de imagem (OCR).
 *
 * Fluxo obrigatório (glossário-primeiro):
 *   1. build_glossary  -> extrai candidatos, propõe traduções fixas, salva rascunho
 *   2. revisão humana  -> aprova nomes próprios (translate:false) e termos de jogo
 *   3. translate_texts -> traduz com glossário + regras anti-literal aplicadas
 */
import fs from "node:fs";
import path from "node:path";
import { CONFIG, LLM_MODEL } from "./config.js";

export const TRANSLATE_MODEL = LLM_MODEL;
export const VISION_MODEL = LLM_MODEL;
export { LLM_MODEL };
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
  wuxia: {
    label: "Wuxia",
    rules: "Artes marciais chinesas: registro firme e respeitoso, tratamento por 'você'/'senhor(a)'; termos de cultivo conforme glossário (energia interna, qi verdadeiro, seita, discípulo); sem gíria moderna; nomes próprios em pinyin.",
  },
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

/** Inglês residual comum em UI (acusa quando o PT repete o termo do original). */
export const EN_LEFTOVERS = ["save game", "load game", "press start", "game over", "settings", "continue", "new game", "quit"];

/** Resíduo CJK/kana/pontuação chinesa: proibido em texto PT-BR (salvo translate:false). */
export const CJK_RESIDUAL_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff。，、；：！？「」『』【】《》]/;
export const hasResidualCjk = (text) => CJK_RESIDUAL_RE.test(String(text ?? ""));
/** Placeholders/tags/quebras unificados (mascaramento e comparação estrutural). */
export const MASK_STRUCTURE_RE = /<[^>]+>|\{[^{}]+\}|%[0-9]+\$[sdif]|%[sdif]|\\n|\\t|\n/g;

/**
 * Dominios de glossario: cada campo/coluna pede um tipo de termo.
 * Permite gerar candidatos segmentados (nome de NPC != coluna de tecla != item).
 */
export const GLOSSARY_DOMAINS = ["character", "item", "skill", "attribute", "effect", "series", "controls", "ui", "system", "term"];

const DOMAIN_RULES = [
  { domain: "controls", re: /(key|keys|keys2|hotkey|button|bind|input|gamepad|joystick|tecla|controle)/i },
  { domain: "character", re: /(npc|hero|boss|unit|character|enemy|monster|dialog|personagem|chefe)/i },
  { domain: "item", re: /(equip|item|weapon|armor|consumable|material|loot|drop|item|arma|armadura)/i },
  { domain: "skill", re: /(skill|spell|ability|talent|rune|buff|passive|habilidade|magia)/i },
  { domain: "series", re: /(series|set|group|family|tier|conjunto|serie)/i },
  { domain: "attribute", re: /(attr|stat|effect|propert|modifier|bonus|resist|atributo|efeito)/i },
  { domain: "ui", re: /(ui|menu|tip|hint|label|msg|message|interface|dica)/i },
];

/** Dominio provavel de um campo/tabela (para segmentar glossario e QA). */
export function classifyFieldDomain(field = "", table = "") {
  const probe = `${table} ${field}`;
  for (const rule of DOMAIN_RULES) if (rule.re.test(probe)) return rule.domain;
  return "term";
}

/** Colunas que NAO sao texto visivel (id, tecla, caminho): QA de tamanho/estilo nao vale. */
export function isKeyField(field = "") {
  return /(^|[._])(keys?|keys2|hotkey|button|bind|input|id|path|url|icon|prefab|anim|tag|guid)([._]|$)/i.test(String(field));
}

/** Campo exibido na tela (so esses sofrem limite de largura). */
export function isVisualField(field = "", kind = "") {
  if (isKeyField(field)) return false;
  if (["key", "keyed-row", "id"].includes(String(kind))) return false;
  return true;
}

/** Termo que nao se traduz: teclas, siglas curtas e nomes de sistema. */
export const INVARIANT_TERMS = new Set([
  "LB", "LT", "RB", "RT", "LS", "RS", "HP", "MP", "SP", "XP", "ACID", "UI", "FPS",
  "Shift", "Ctrl", "Alt", "Tab", "Esc", "Escape", "Enter", "Space", "Mouse", "DPad", "OK",
]);

export function isInvariantTerm(term) {
  const t = String(term ?? "").trim();
  if (!t) return false;
  if (INVARIANT_TERMS.has(t)) return true;
  // Siglas/teclas curtas em caixa alta (LB, HP, ACID): não se traduz.
  return /^[A-Z0-9]{1,5}$/.test(t) && /[A-Z]/.test(t);
}

/** Fronteira Unicode real (\b falha em acento): evita "continue" dentro de "Continue". */
export function wordBoundaryRegex(needle, flags = "iu") {
  const esc = String(needle ?? "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, flags);
}

const SEVERITY = {
  empty: "error",
  // Trava do glossário (v0.28.0): termo obrigatório ausente/trocado bloqueia o QA.
  "glossary-miss": "error",
  "placeholder-mismatch": "error",
  "cjk-residual": "error",
  "tag-mismatch": "error",
  calque: "warning",
  "pt-pt": "warning",
  "english-leftover": "warning",
  // Glossário é prioridade absoluta: divergir dele quebra consistência de nomes.
  "glossary-divergence": "error",
  "length-blowup": "warning",
  identical: "info",
};

export const issueSeverity = (kind) => SEVERITY[kind] || "warning";

/**
 * QA puro (sem rede): devolve issues [{kind, severity, detail}] para um par origem->tradução.
 * kinds: empty | calque | pt-pt | english-leftover | placeholder-mismatch |
 *        length-blowup | identical | cjk-residual
 * Falsos positivos evitados: `translate:false` do glossário, fronteira Unicode no
 * inglês residual e limite de largura só em campo visual.
 */
/**
 * Largura aproximada em colunas de UI: ideograma ocupa ~2, tags `<...>`, quebras
 * `\\n` e o prefixo de falante (`无面：`) não ocupam nada visível no corpo da fala.
 * Comparar `length` cru de ZH com PT superestima o PT em ~2x por causa do CJK.
 */
export function visibleWidth(text = "") {
  const body = String(text ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\\[nt]/g, "")
    .replace(PREFIX_RE, "");
  return [...body].reduce((n, ch) => n + (CJK_ANY.test(ch) ? 2 : 1), 0);
}

/**
 * Largura visível MANTENDO o prefixo de falante ("Sem Rosto: ").
 * O `visibleWidth` remove o prefixo porque o corpo é o que o modelo reescreve;
 * a legenda do jogo, porém, desenha `<Falante>: corpo` numa linha só — o teto de
 * 102 colunas conta o prefixo.
 */
export function visibleWidthRaw(text = "") {
  const body = String(text ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/\\[nt]/g, "");
  return [...body].reduce((n, ch) => n + (CJK_ANY.test(ch) ? 2 : 1), 0);
}

/**
 * Encurtamento determinístico (último recurso do teto de 1 linha). O gemma 12B
 * não conta caracteres e erra o alvo por poucos; aqui a fala perde o aposto
 * final, a última frase, ou o último trecho depois de `;`/`,` — sempre em
 * fronteira de palavra, mantendo tags `<color>` e sem perder termo obrigatório.
 * Devolve `null` quando não consegue encolher sem quebrar esses invariantes.
 */
export function shrinkToBudget(text = "", maxChars = 0, opts = {}) {
  const limit = Number(maxChars) || 0;
  const body = String(text ?? "").trim();
  if (!limit || !body || visibleWidth(body) <= limit) return body;
  const tagSig = (s) => (String(s).match(/<color=[^>]*>|<\/color>/gi) || []).join("|");
  const tags = tagSig(body);
  const miss = (s) => (opts.entries?.length
    ? glossaryMisses({ source: opts.source || "", pivot: opts.pivot || "", translation: s }, opts.entries).length
    : 0);
  // Fronteiras em ordem de preferência: fim de frase (mantém o texto como
  // está), fim de oração (ganha reticências) e, por último, fim de palavra.
  const cuts = [];
  const scan = (re, kind, offset) => {
    for (const m of body.matchAll(re)) cuts.push({ index: m.index + offset, kind });
  };
  scan(/[.!?…](?=\s)/gu, 0, 1);
  scan(/[;:](?=\s)|,(?=\s)/gu, 1, 1);
  scan(/\s/gu, 2, 0);
  cuts.sort((a, b) => a.kind - b.kind || b.index - a.index);
  for (const { index, kind } of cuts) {
    if (index < 12) continue;
    let next = body.slice(0, index).trim();
    if (kind > 0 && !/[.!?…]$/.test(next)) next = `${next.replace(/[,;:—-]+$/, "")}…`;
    if (!next || next === body) continue;
    if (visibleWidth(next) > limit) continue;
    if (tags && tagSig(next) !== tags) continue;
    if (miss(next)) continue;
    return next;
  }
  return null;
}

export function checkLiteralness(source, translation, opts = {}) {
  const issues = [];
  const src = String(source ?? "");
  const pt = String(translation ?? "");
  const sourceLang = opts.sourceLang || "en";
  const field = opts.field || "";
  const kind = opts.kind || "";
  const push = (k, detail) => issues.push({ kind: k, severity: issueSeverity(k), detail });
  if (!pt.trim()) return [{ kind: "empty", severity: "error", detail: "Tradução vazia." }];
  const untranslatable = opts.translate === false || isInvariantTerm(src.trim());
  if (src.trim() && src.trim().toLowerCase() === pt.trim().toLowerCase()) {
    push("identical", untranslatable
      ? "Idêntico ao original por ser nome próprio/sigla/tecla — esperado."
      : "Tradução idêntica ao original — confirme se é nome próprio/sigla.");
  }
  for (const c of PT_CALQUES) {
    if (c.pt.test(pt) && !(c.src && c.src.test(src))) {
      push("calque", `Suspeita de literal: ${c.hint}.`);
    }
  }
  for (const w of PT_PT_WORDS) {
    if (new RegExp(`(?<![\\p{L}])${String(w).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "iu").test(pt)) {
      push("pt-pt", `'${w}' é português de Portugal — use o equivalente BR.`);
    }
  }
  // Inglês residual com fronteira de palavra: 'continue' dentro de 'Continue' em
  // PT-BR (verbo conjugado) não é resíduo.
  const exemptTerm = (term) => (opts.glossary || []).some((e) => e.translate === false && String(e.source).toLowerCase() === term);
  if (!untranslatable) {
    // Projetos não-ingleses não usam a lista: "continue" é verbo PT-BR legítimo.
    const list = sourceLang === "en" ? EN_LEFTOVERS : [];
    for (const term of list) {
      if (!wordBoundaryRegex(term, "i").test(pt)) continue;
      if (sourceLang === "en" ? !wordBoundaryRegex(term, "i").test(src) : wordBoundaryRegex(term, "i").test(src)) continue;
      if (!exemptTerm(term)) push("english-leftover", `Inglês residual: '${term}' não traduzido.`);
    }
  }
  // CJK/kana/pontuação chinesa sobrando num texto que deve sair em PT-BR (inclusive em projetos zh/ja).
  if (!untranslatable && hasResidualCjk(pt)) {
    push("cjk-residual", "Caractere CJK/kana/pontuação chinesa sobrou na tradução.");
  }
  // placeholders/tags do original precisam sobreviver intactos (mesma lista do maskStructure)
  const tok = (s) => [...s.matchAll(MASK_STRUCTURE_RE)].map((m) => m[0]);
  const a = tok(src).sort().join("\u0000");
  const b = tok(pt).sort().join("\u0000");
  if (a !== b) push("placeholder-mismatch", `Placeholders/tags divergem (origem: ${tok(src).join(" ") || "—"} | PT: ${tok(pt).join(" ") || "—"}).`);
  if (isVisualField(field, kind)) {
    const ptLines = String(pt).split(/\\n|\n/).map((line) => visibleWidth(line));
    const ptTotal = ptLines.reduce((n, x) => n + x, 0);
    const ptWidest = ptLines.reduce((n, x) => Math.max(n, x), 0);
    if (Number(opts.maxColumns) > 0) {
      // Orçamento medido no jogo (painel em px / avanço do glifo): limite
      // absoluto em colunas, sem fator de crescimento estimado. A caixa QUEBRA
      // linha, então o limite por linha só barra palavra inquebrável.
      const maxTotal = Number(opts.maxColumns);
      // Legenda de UMA linha (diálogo com caixa fixa): conta o prefixo do
      // falante, não quebra e pode invadir os botões da cena. O teto
      // vem de qa_limits (`singleLine: true`) e a severidade é configurável no
      // slot (`severity: "error"` = bloqueia o build daquele projeto).
      const singleLine = opts.slot?.singleLine === true;
      const lineCap = singleLine ? maxTotal
        : (Number(opts.maxLineColumns) > 0 ? Number(opts.maxLineColumns) : maxTotal);
      const measured = singleLine ? visibleWidthRaw(pt) : ptTotal;
      const lengthSeverity = opts.slot?.severity === "error" ? "error" : issueSeverity("length-blowup");
      const pushLength = (detail) => issues.push({ kind: "length-blowup", severity: lengthSeverity, detail });
      const widestWord = String(pt).split(/\\n|\n/)
        .flatMap((line) => line.replace(/<[^>]*>/g, "").split(/\s+/))
        .reduce((n, word) => Math.max(n, visibleWidth(word)), 0);
      const capacityLines = Math.max(1, Math.round(maxTotal / lineCap));
      const proven = opts.slot?.evidence?.provenRecordEn;
      const note = proven ? `; o jogo já exibe ${proven} colunas aqui` : "";
      if (singleLine) {
        if (measured > maxTotal) {
          pushLength(`Fala de uma linha com ${measured} colunas (inclui "Falante: ") — o teto é ${maxTotal}; a legenda pode cortar nas bordas ou invadir os botões da cena.`);
        }
      } else if (widestWord > lineCap) {
        pushLength(`Palavra de ${widestWord} colunas não quebra na caixa medida de ${lineCap} por linha — UI vai cortar.`);
      } else if (ptTotal > maxTotal) {
        pushLength(`PT com ${ptTotal} colunas = ${Math.ceil(ptTotal / lineCap)} linhas de ${lineCap}, acima das ${capacityLines} linhas medidas (${maxTotal} colunas)${note} — UI pode estourar.`);
      }
    } else {
      // Superfície sem slot medido: limite relativo continua como fallback.
      const srcW = visibleWidth(src);
      const maxGrowth = opts.maxGrowth ?? (CJK_ANY.test(src) ? 2.2 : 1.6);
      if (srcW > 10 && ptWidest > srcW * maxGrowth) {
        push("length-blowup", `PT com ${ptWidest} colunas na linha mais larga para origem de ${srcW} (>${maxGrowth}x, fallback sem slot medido) — UI pode estourar.`);
      }
    }
  }
  return issues;
}

/** QA em lote puro: soma checkLiteralness + divergência de glossário. */
export function validateTranslations(pairs, opts = {}) {
  const glossary = opts.glossary || [];
  const out = [];
  pairs.forEach((p, i) => {
    const issues = checkLiteralness(p.source, p.translation, {
      ...opts,
      field: p.field ?? opts.field,
      kind: p.kind ?? opts.kind,
      translate: p.translate ?? opts.translate,
    });
    for (const e of glossary) {
      if (e.translate === false || !e.source || !e.target) continue;
      if (wordBoundaryRegex(e.source, "i").test(p.source) && !String(p.translation || "").includes(e.target)) {
        issues.push({
          kind: "glossary-divergence",
          severity: "error",
          detail: `Glossário manda '${e.source} => ${e.target}' e a tradução não aplica.`,
        });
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

/** Prompt para a fase 1 (glossário-primeiro): propor termos fixos por domínio. */
export function buildGlossaryPrompt(candidates, opts = {}) {
  const sourceLang = opts.sourceLang || "en";
  const rows = (candidates || []).slice(0, 80).map((c) => {
    if (typeof c === "string") return c;
    const where = [c.domain, ...(c.fields || [])].filter(Boolean).join("/");
    return `${c.term}${where ? `  [${where}]` : ""}`;
  });
  return (
    `You are building a game localization glossary (${sourceLang} -> ${TRANSLATE_TARGET}).\n` +
    `From the candidate terms below, return a JSON array ONLY (no markdown, no commentary) ` +
    `with objects {"source","target","translate":true|false,"domain","aliases","note"}.\n` +
    `Rules: proper names/factions/system acronyms/control keys (LB, Shift) => translate:false; ` +
    `recurring game terms/UI => translate:true with a SHORT natural PT-BR equivalent; ` +
    `aliases must list OTHER spellings/variants of the same term found in the game ` +
    `(they are normalized to "target" after translation), never a different character; ` +
    `domain is one of ${GLOSSARY_DOMAINS.join(", ")}; ` +
    `apply the same PT-BR style as game translations (no Portugal words, no literal calques).\n\n` +
    `CANDIDATES:\n${rows.join("\n")}`
  );
}

/**
 * Prompt de tradução estruturada (idioma primário + pivô inglês).
 * O primário manda no sentido; o inglês serve só de apoio estrutural/desambiguação.
 * Campos irmãos do mesmo id já chegam no mesmo lote (nome/descrição/detalhe).
 */
export function buildStructuredTranslationPrompt(records, opts = {}) {
  const sourceLang = opts.sourceLang || "zh";
  const pivotLang = opts.pivotLang || "en";
  const tone = TONE_PROFILES[opts.tone] ? opts.tone : "neutro";
  const glossary = opts.glossary || [];
  const note = SOURCE_NOTES[sourceLang] || SOURCE_NOTES.en;
  const glossBlock = glossary.length
    ? `GLOSSÁRIO FIXO (prioridade absoluta):\n${glossary.map((e) => `- ${e.source} => ${e.target}${e.translate === false ? " [NÃO TRADUZIR]" : ""}${e.aliases?.length ? ` (aliases: ${e.aliases.join(", ")})` : ""}`).join("\n")}\n`
    : "GLOSSÁRIO: (vazio — nomes próprios com cautela).\n";
  const lines = records.map((r, i) => {
    const meta = [r.table, r.id, r.field].filter(Boolean).join(" / ");
    const pivot = r.pivot ? `\n   ${pivotLang.toUpperCase()} (apoio estrutural): ${r.pivot}` : "";
    return `[${i + 1}] ${meta}\n   ${sourceLang.toUpperCase()} (sentido original): ${r.source}${pivot}`;
  });
  return (
    `Translate structured video-game fields to ${TRANSLATE_TARGET}.\n` +
    `Each item has a table/record/field header. The ${sourceLang.toUpperCase()} line is the ` +
    `ORIGINAL and dictates meaning; the ${pivotLang.toUpperCase()} line is only a structural ` +
    `reference (never overrides the original, never copied verbatim).\n` +
    `${note}\nTOM DO JOGO (${tone}): ${TONE_PROFILES[tone].rules}\n\n${glossBlock}\n` +
    `REGRAS:\n${STYLE_RULES_PTBR.map((r, i) => `${i + 1}. ${r}`).join("\n")}\n` +
    `12. Keep sibling fields of the same record coherent: short description and long detail must not contradict each other.\n` +
    `13. Control-key columns (keys/keys2) keep the gamepad/keyboard token; translate only the label around it.\n\n` +
    `Reply with the SAME numbering, one per line, ONLY the translations. No quotes, no commentary, no markdown.\n\n` +
    lines.join("\n")
  );
}

/**
 * Heurística local (sem LLM): candidatos a glossário por frequência/padrão.
 * Aceita strings soltas (compatibilidade) ou registros estruturados
 * {text|source, field, table, id, kind, translatable}. Registros segmentam por
 * domínio e por campo: nome de NPC (minCount 1) != coluna de tecla != item.
 */
export function buildGlossaryCandidates(items, opts = {}) {
  const minCount = opts.minCount ?? 2;
  const freq = new Map();
  for (const raw of items || []) {
    const record = typeof raw === "string" ? { text: raw } : (raw || {});
    const s = String(record.text ?? record.source ?? "").trim();
    if (!s || s.length > 60) continue;
    if (/[{}%<>\\/\n]/.test(s)) continue; // com placeholder/tag/caminho não é termo
    const field = String(record.field ?? "");
    const table = String(record.table ?? "");
    const domain = record.domain || classifyFieldDomain(field, table);
    // Teclas (LB, LT, Shift) têm 2-4 caracteres e continuam sendo candidatas.
    if (s.length < 3 && !(domain === "controls" || isInvariantTerm(s))) continue;
    const key = `${domain}\u0000${s}`;
    const cur = freq.get(key) || { term: s, count: 0, domain, fields: new Set(), tables: new Set(), ids: [] };
    cur.count++;
    if (field) cur.fields.add(field);
    if (table) cur.tables.add(table);
    if (record.id && cur.ids.length < 5) cur.ids.push(String(record.id));
    freq.set(key, cur);
  }
  const cands = [];
  for (const c of freq.values()) {
    const term = c.term;
    const isAllCaps = term === term.toUpperCase() && /[A-Z]{3,}/.test(term);
    const isTitle = /^(?:[A-ZÀ-Þ][a-zà-ÿ]+)(?: [A-ZÀ-Þ][a-zà-ÿ]+)+$/.test(term);
    const isSingleCap = /^[A-ZÀ-Þ][a-zà-ÿ]{3,}$/.test(term);
    const properDomain = ["character", "item", "skill", "series"].includes(c.domain);
    const floor = opts.minCountByDomain?.[c.domain] ?? (properDomain ? 1 : minCount);
    if (c.count >= floor || isAllCaps || isTitle || (properDomain && isSingleCap)) {
      cands.push({
        term,
        count: c.count,
        kind: isAllCaps ? "ui-shout" : isTitle ? "proper-multi" : isSingleCap ? "proper-single" : "frequent",
        domain: c.domain,
        fields: [...c.fields].slice(0, 6),
        tables: [...c.tables].slice(0, 4),
        ids: c.ids,
        translateHint: !(c.domain === "controls" && isInvariantTerm(term)),
      });
    }
  }
  return cands.sort((a, b) => b.count - a.count || a.term.localeCompare(b.term)).slice(0, opts.limit ?? 200);
}

/** Normaliza uma entrada de glossário (aliases/domain/translate) sem perder dados. */
export function normalizeGlossaryEntry(entry) {
  const e = entry || {};
  const aliases = Array.isArray(e.aliases) ? e.aliases.map(String).filter(Boolean) : [];
  return {
    source: String(e.source ?? ""),
    target: String(e.target ?? e.source ?? ""),
    translate: e.translate !== false,
    aliases,
    domain: e.domain || classifyFieldDomain(e.field || "", e.table || ""),
    field: e.field || "",
    note: e.note || "",
    ...(e.mandatory === true ? { mandatory: true } : {}),
  };
}

/**
 * Que tipo de texto é este lote? UI curta/controles vão para o modelo de UI
 * (TRANSLATE_MODEL: obedece teto de largura e concisão); diálogo/lore/itens vão para
 * o localizador literário (gemma3 12B). Determinístico, sem chamada extra.
 */
const UI_TABLE_RE = /(^|[^a-z])(ui|uitable|msgtips|controls?|tips?|help|tutorial)([^a-z]|$)/i;
const UI_FIELD_RE = /^(keys?|keys2|hotkey|button|bind|input|label|title|tip)$/i;

export function classifyTranslationTask(records = []) {
  const list = (Array.isArray(records) ? records : []).filter((r) => r && String(r.source ?? "").trim());
  if (!list.length) return "literary";
  let ui = 0;
  for (const r of list) {
    const table = String(r.table ?? "");
    const field = String(r.field ?? "");
    const source = String(r.source ?? "");
    if (UI_TABLE_RE.test(table) || UI_FIELD_RE.test(field)) ui++;
    else if (!table && !field && source.length <= 40) ui++; // string solta e curta = UI
  }
  return ui * 2 >= list.length ? "ui" : "literary";
}

/** Palavras de ligação que não identificam termo nenhum. */
const GLOSSARY_STOPWORDS = new Set([
  "de", "da", "do", "das", "dos", "e", "a", "o", "as", "os", "um", "uma",
  "no", "na", "nos", "nas", "para", "com", "por", "que", "the", "of", "and",
]);

/**
 * Formas aceitas de um termo do glossário na tradução: o alvo canônico, os
 * aliases já em PT-BR e cada palavra de conteúdo do alvo (flexão/elipse natural:
 * "barreira mágica" aceita "barreira"). Variantes em inglês/chinês não contam.
 */
export function allowedGlossaryForms(entry) {
  const e = normalizeGlossaryEntry(entry);
  const forms = new Set();
  const add = (v) => { const s = String(v ?? "").trim(); if (s) forms.add(s); };
  add(e.target);
  for (const alias of e.aliases) if (!CJK_ANY.test(alias)) add(alias);
  for (const word of String(e.target).split(/[^\p{L}\p{N}]+/u)) {
    if (word.length >= 4 && !GLOSSARY_STOPWORDS.has(word.toLowerCase())) add(word);
  }
  return [...forms];
}

/** Comparação sem acento e sem caixa: "encantacao" casa "encantação". */
export function foldForGlossary(text) {
  return String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Trava do glossário (E_GLOSSARY_MISS): termo obrigatório que aparece na origem
 * (ZH) ou no pivô (EN) tem de reaparecer na tradução numa forma autorizada.
 * Determinístico: nenhuma chamada de modelo, nenhuma heurística de similaridade.
 *
 * Quem é obrigatório: termo com origem CJK (curadoria de lore, onde o erro
 * "结界 = selo" nasceu) ou entrada marcada `mandatory: true`. Glossário legado
 * de palavra comum em EN ("disciple => discípulo") não vira erro: em ZH o sujeito
 * oculto é a regra e exigir o substantivo em toda fala criaria falso positivo.
 * `translate:false` (nomes próprios/siglas/teclas) fica fora da checagem.
 */
export function glossaryMisses(pair = {}, entries = []) {
  const pt = String(pair.translation ?? "");
  if (!pt.trim() || pair.translate === false) return [];
  const source = String(pair.source ?? "");
  // Prefixo de falante (`Seriously injured disciple:`) não é texto da fala.
  const pivot = String(pair.pivot ?? pair.pivotText ?? "").replace(/^\s*[^:\n]{1,40}:\s*/, "");
  const folded = foldForGlossary(pt);
  const issues = [];
  const seen = new Set();
  for (const raw of entries || []) {
    const e = normalizeGlossaryEntry(raw);
    if (!e.translate || !e.source || !e.target) continue;
    if (!CJK_ANY.test(e.source) && raw?.mandatory !== true) continue;
    const key = e.source.toLowerCase();
    if (seen.has(key)) continue;
    const forms = [e.source, ...e.aliases].filter(Boolean);
    // Termo com origem CJK só é obrigatório quando o CJK está na ORIGEM. O pivô
    // EN é paráfrase: "old man"/"sect" aparecem em fala que não tem 老翁/师门 e
    // criavam erro falso. Num projeto de origem EN (sem CJK) o pivô volta a valer.
    const sourceHasCjk = CJK_ANY.test(source);
    const latinRef = sourceHasCjk ? "" : (pivot || source);
    const inSource = forms.some((form) => (CJK_ANY.test(form)
      ? source.includes(form)
      : Boolean(latinRef) && wordBoundaryRegex(form, "iu").test(latinRef)));
    if (!inSource) continue;
    seen.add(key);
    if (allowedGlossaryForms(e).some((form) => folded.includes(foldForGlossary(form)))) continue;
    issues.push({
      kind: "glossary-miss",
      severity: "error",
      source: e.source,
      target: e.target,
      detail: `Glossário manda '${e.source} => ${e.target}' e a tradução não aplica (nem uma variante aceita: ${allowedGlossaryForms(e).join(" / ")}).`,
    });
  }
  return issues;
}

/**
 * Normalização pós-tradução: variações do mesmo personagem/termo viram o alvo
 * canônico do glossário (aliases -> target). `translate:false` fica intocado.
 */
export function normalizeAliases(text, entries = [], opts = {}) {
  let out = String(text ?? "");
  const replaced = [];
  for (const raw of entries) {
    const e = normalizeGlossaryEntry(raw);
    if (!e.translate || !e.target) continue;
    for (const alias of e.aliases) {
      if (!alias || alias === e.target) continue;
      const re = wordBoundaryRegex(alias, opts.ignoreCase ? "giu" : "gu");
      if (re.test(out)) {
        out = out.replace(re, e.target);
        replaced.push({ alias, target: e.target });
      }
    }
  }
  return { text: out, replaced };
}

// ---------------------------------------------------------------------------
// Pipeline em 2 fases (rascunho fiel -> polimento contextual) + blindagens
// ---------------------------------------------------------------------------

/** Modelo da Fase 1 (tradução automática fiel, roda sem contexto grande). */
export const DRAFT_MODEL = "ali6parmak/hy-mt1.5:latest";
/** Modelo da Fase 2 (polimento literário de diálogo/lore em PT-BR). */
export const POLISH_MODEL = "MHKetbi/Unsloth_gemma3-12b-it:q3_K_M";
/**
 * Modelo do polimento de texto ESTRUTURADO (tags/placeholders) ou com termo do
 * glossário (A/B de 31/12/2026 no Wushu Chronicles 2: qwen3:8b 5/5 tags contra
 * 3/5 do qwen3-vl-8b; é o mesmo modelo do lote complexo do adaptador Flexi).
 */
export const COMPLEX_MODEL = "qwen3:8b";

/** Texto estruturado: tags `<...>`, placeholders `{...}` ou termo CJK do glossário. */
const COMPLEX_STRUCT_RE = /<[^<>]+>|\{[^{}\s]{0,40}\}/;

export function isComplexSource(source, entries = []) {
  const s = String(source ?? "");
  if (!s.trim()) return false;
  if (COMPLEX_STRUCT_RE.test(s)) return true;
  return (entries || []).some((e) => {
    if (!e || e.translate === false) return false;
    const term = String(e.source ?? "");
    return Boolean(term) && CJK_ANY.test(term) && s.includes(term);
  });
}
/** UI curta, controles e MsgTips: concisão e teto de largura vencem estilo. */
export const UI_MODEL = LLM_MODEL;
/** Glossário/candidatos: mesmo modelo único de texto/visão. */
export const GLOSSARY_MODEL = LLM_MODEL;
export const POLISH_NUM_CTX = 3072;
export const POLISH_TEMPERATURE = 0.3;
export const DRAFT_TEMPERATURE = 0.1;
export const POLISH_WINDOW_SIZE = 6;

/**
 * Homófonos do projeto (corrigidos ANTES da Fase 1). O núcleo é genérico:
 * termos/nomes de um jogo vivem em `projects/<slug>/language_pack.json`
 * (`homophones: [{pattern, flags, to, reason}]`).
 */
export const ZH_HOMOPHONE_FIXES = [];

/** Pacote de língua do projeto (falantes, glossário base, homófonos). */
export function loadLanguagePack(projectDir) {
  const empty = { speakers: {}, defaultGlossary: [], homophones: [] };
  if (!projectDir) return empty;
  const file = path.join(projectDir, "language_pack.json");
  try {
    if (!fs.existsSync(file)) {
      console.warn(`[language_pack] Aviso: ${file} não encontrado; usando pacote de língua vazio.`);
      return empty;
    }
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    return {
      speakers: doc?.speakers && typeof doc.speakers === "object" ? doc.speakers : {},
      defaultGlossary: Array.isArray(doc?.defaultGlossary) ? doc.defaultGlossary : [],
      homophones: Array.isArray(doc?.homophones) ? doc.homophones : [],
    };
  } catch (e) {
    console.warn(`[language_pack] Aviso: ${file} inválido (${e?.message || e}); usando pacote de língua vazio.`);
    return empty;
  }
}

/** Entidades e controles canônicos em ZH -> PT-BR (base, o glossário do projeto vence). */
export const DEFAULT_GLOSSARY_ZH = [
  { source: "右摇杆", target: "analógico direito", domain: "controls", aliases: ["analógico da direita", "controle direito", "stick direito"] },
  { source: "左摇杆", target: "analógico esquerdo", domain: "controls", aliases: ["analógico da esquerda", "controle esquerdo", "stick esquerdo"] },
  // Termos/nomes específicos do jogo vêm de projects/<slug>/language_pack.json
  // (defaultGlossary); o núcleo só carrega controles genéricos.
];

export const CJK_ANY = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

/** Limite real do nome do falante (o mesmo de splitSpeakerLine e pivotSpeakerName). */
export const SPEAKER_NAME_MAX = 60;

/** `<falante>：corpo` — o nome sai ANTES de mascarar e de chamar os modelos. */
export const PREFIX_RE = new RegExp(`^\\s*([^:：\\n]{1,${SPEAKER_NAME_MAX}})\\s*[:：]\\s*`);

/** Nomes de falante do projeto (language_pack.json -> speakers). */
export const SPEAKER_PTBR = {};

/** Separa prefixo de falante do corpo; prefixo com pontuação não é nome. */
export function splitSpeakerLine(text) {
  const raw = String(text ?? "");
  const m = PREFIX_RE.exec(raw);
  if (!m) return { speaker: "", body: raw.trim() };
  const speaker = m[1].trim();
  const body = raw.slice(m[0].length).trim();
  if (!body || /[。！？，、；.!?,]/.test(speaker)) return { speaker: "", body: raw.trim() };
  return { speaker, body };
}

/**
 * Nome do falante no pivô EN sem o limite de 24 chars do `PREFIX_RE`:
 * "Seriously injured disciple:Why..." tem 26 caracteres e o limite existe para
 * não tratar "Notice: ..." como nome, não para cortar nome de personagem. Só é
 * chamado quando a origem ZH **já provou** que a linha tem falante.
 */
export function pivotSpeakerName(text) {
  const raw = String(text ?? "");
  const at = raw.search(/[:：]/);
  if (at <= 0 || at > SPEAKER_NAME_MAX) return "";
  const speaker = raw.slice(0, at).trim();
  const body = raw.slice(at + 1).trim();
  if (!body || !speaker || /[。！？，、；.!?,]/.test(speaker)) return "";
  return speaker;
}

/** Recoloca o nome canônico em PT-BR na frente da fala traduzida. */
export function joinSpeakerLine(speaker, body) {
  const name = String(speaker ?? "").trim();
  const text = String(body ?? "").trim();
  return name ? `${name}: ${text}` : text;
}

/** Nome canônico do falante: nome local -> glossário (zh ou en) -> prefixo EN. */
export function canonicalSpeaker(speaker, pivotSpeaker = "", entries = [], opts = {}) {
  const local = String(speaker ?? "").trim();
  const speakers = { ...(opts.speakers || {}), ...SPEAKER_PTBR };
  if (local && speakers[local]) return speakers[local];
  for (const name of [local, String(pivotSpeaker ?? "").trim()].filter(Boolean)) {
    const hit = (entries || []).find((raw) => {
      const e = normalizeGlossaryEntry(raw);
      if (String(e.source).toLowerCase() === name.toLowerCase()) return true;
      return e.aliases.some((a) => String(a).toLowerCase() === name.toLowerCase());
    });
    const target = hit ? normalizeGlossaryEntry(hit).target : "";
    if (target && !CJK_ANY.test(target)) return target;
  }
  const pivot = String(pivotSpeaker ?? "").trim();
  return pivot && !CJK_ANY.test(pivot) ? pivot : "";
}

/** Corrige homófonos conhecidos na origem antes de qualquer tradução. */
export function normalizeSourceText(text, sourceLang = "en", opts = {}) {
  let out = String(text ?? "");
  const applied = [];
  if (sourceLang !== "zh") return { text: out, applied, changed: false };
  const fixes = [...(opts.homophones || []), ...ZH_HOMOPHONE_FIXES];
  for (const fix of fixes) {
    const pattern = fix.pattern instanceof RegExp ? fix.pattern : new RegExp(fix.pattern, fix.flags || "g");
    const next = out.replace(pattern, fix.to);
    if (next !== out) {
      applied.push({ from: String(pattern), to: fix.to, reason: fix.reason || "" });
      out = next;
    }
  }
  return { text: out, applied, changed: applied.length > 0 };
}

/** Base canônica de termos ZH (controles + entidades), sem sobrescrever o projeto. */
export function mergeGlossaryDefaults(entries = [], sourceLang = "en", opts = {}) {
  const pack = opts.pack || null;
  const base = sourceLang === "zh"
    ? [...DEFAULT_GLOSSARY_ZH, ...((pack && pack.defaultGlossary) || [])]
    : [];
  if (!base.length) return entries || [];
  const seen = new Set((entries || []).map((e) => String(e.source ?? "").toLowerCase()));
  const extra = base
    .filter((e) => e && e.source && !seen.has(String(e.source).toLowerCase()))
    .map((e) => normalizeGlossaryEntry(e));
  return [...(entries || []), ...extra];
}

const MASK_RE = MASK_STRUCTURE_RE;
const PH_TOKEN_RE = /__PH_(\d+)__/g;

/** Troca tags/placeholders/quebras por __PH_n__ (o modelo vê texto, não markup). */
export function maskStructure(text) {
  const tokens = [];
  const masked = String(text ?? "").replace(MASK_RE, (m) => {
    tokens.push(m);
    return `__PH_${tokens.length - 1}__`;
  });
  return { masked, tokens };
}

/** Devolve o texto com o markup original e lista tokens perdidos pelo modelo. */
export function restoreStructure(text, tokens = []) {
  const present = new Set([...String(text ?? "").matchAll(PH_TOKEN_RE)].map((m) => Number(m[1])));
  const missing = tokens.map((_t, i) => i).filter((i) => !present.has(i)).map((i) => `__PH_${i}__`);
  return { text: String(text ?? "").replace(PH_TOKEN_RE, (m, i) => tokens[Number(i)] ?? m), missing };
}

/**
 * Validação estrutural: todos os tokens, uma vez cada, na ordem original, e
 * texto substantivo de verdade (só tokens não é tradução).
 */
export function structureStatus(text, tokens = []) {
  const counts = new Map();
  for (const m of String(text ?? "").matchAll(PH_TOKEN_RE)) {
    const i = Number(m[1]);
    counts.set(i, (counts.get(i) || 0) + 1);
  }
  const missing = tokens.map((_t, i) => i).filter((i) => !counts.has(i)).map((i) => `__PH_${i}__`);
  const duplicated = [];
  const stray = [];
  for (const [i, count] of counts) {
    if (i >= tokens.length) stray.push(`__PH_${i}__`);
    else if (count > 1) duplicated.push(`__PH_${i}__x${count}`);
  }
  const substantive = String(text ?? "").replace(/__PH_\d+__/g, "").trim().length >= 3;
  return { ok: !missing.length && !duplicated.length && !stray.length && substantive, missing, duplicated, stray, substantive };
}

/**
 * Blindagem das tags de destaque: se o modelo esvaziar o `<color=...>` (deixando
 * só 'e', 'de'...) e empurrar o termo do glossário para fora, o termo volta para
 * dentro da tag. Só age quando o conteúdo interno ficou degenerado.
 */
export function fixHighlightTags(source, translation, entries = []) {
  const sourceHighlights = [...String(source ?? "").matchAll(/<color=[^>]*>([\s\S]*?)<\/color>/gi)].map((m) => m[1]);
  let out = String(translation ?? "");
  if (!sourceHighlights.length) return { text: out, moved: [] };
  const moved = [];
  const edits = [];
  const tags = [...out.matchAll(/(<color=[^>]*>)([\s\S]*?)(<\/color>)/gi)];
  for (let i = 0; i < tags.length; i++) {
    const match = tags[i];
    const sourceText = sourceHighlights[i];
    if (!sourceText) continue;
    const entry = (entries || []).map((raw) => normalizeGlossaryEntry(raw)).find((e) => {
      if (!e.translate || !e.target) return false;
      return [e.source, ...e.aliases].some((form) => form && sourceText.includes(form));
    });
    if (!entry) continue;
    const inner = match[2];
    if (inner.toLowerCase().includes(entry.target.toLowerCase())) {
      // Artigo preso dentro do destaque ('<color>o analógico direito</color>') sai
      // para fora da tag: o destaque cobre só o termo do glossário.
      const lead = /^\s*(o|a|os|as|um|uma|do|da|dos|das|no|na)\s+/i.exec(inner);
      if (lead) {
        edits.push({ start: match.index, end: match.index + match[0].length,
          text: lead[1] + " " + match[1] + inner.slice(lead[0].length) + match[3] });
        moved.push({ from: lead[1], to: "(fora da tag)" });
      }
      continue;
    }
    if (inner.replace(/[^\p{L}\p{N}]/gu, "").length > 3) continue; // não é conteúdo degenerado
    const before = out.slice(0, match.index);
    const at = before.toLowerCase().lastIndexOf(entry.target.toLowerCase());
    if (at < 0) continue;
    if (before.slice(at + entry.target.length).trim()) continue; // termo não está colado na tag
    edits.push({ start: at, end: match.index + match[0].length, text: `${match[1]}${entry.target}${match[3]}` });
    moved.push({ from: inner.trim(), to: entry.target });
  }
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return { text: out, moved };
}

/** Limpa espaços acidentais colados nas bordas internas de tags (mantém os de fora). */
export function cleanTagEdges(text) {
  return String(text ?? "")
    .replace(/(<[a-zA-Z][^<>]*>)[ \t]+/g, "$1")
    .replace(/[ \t]+(<\/[a-zA-Z][^<>]*>)/g, "$1");
}

function glossaryBlock(glossary = []) {
  if (!glossary.length) return "(nenhum termo obrigatório neste lote)";
  return glossary.map((e) => (e.translate === false
    ? `- "${e.source}" => MANTER IGUAL (não traduzir)`
    : `- "${e.source}" => "${e.target}"`)).join("\n");
}

/** Só os termos presentes no lote (prompt curto, janela de contexto pequena). */
export function selectGlossaryTerms(entries = [], sourceText = "", pivotText = "", limit = 25) {
  const matches = (form) => {
    if (!form) return false;
    if (CJK_ANY.test(form)) return String(sourceText).includes(form);
    return pivotText ? wordBoundaryRegex(form, "iu").test(String(pivotText)) : false;
  };
  return (entries || [])
    .filter((raw) => {
      const e = normalizeGlossaryEntry(raw);
      return e.source && [e.source, ...e.aliases].some(matches);
    })
    .sort((a, b) => String(b.source).length - String(a.source).length)
    .slice(0, limit);
}

/** Fase 2 agrupada por (tabela, id): cena/registro distinto nunca divide janela. */
export function planPolishWindows(items = [], windowSize = POLISH_WINDOW_SIZE) {
  const size = Math.max(1, Number(windowSize) || 1);
  const groups = new Map();
  const order = [];
  for (const item of items) {
    const key = `${item.table ?? ""}\u0000${item.id || `#${item.index}`}`;
    if (!groups.has(key)) { groups.set(key, []); order.push(key); }
    groups.get(key).push(item);
  }
  const windows = [];
  for (const key of order) {
    const list = groups.get(key);
    for (let i = 0; i < list.length; i += size) windows.push(list.slice(i, i + size));
  }
  return windows;
}

export const DRAFT_SYSTEM_PROMPT =
  "Você é um motor de tradução automática chinês -> português brasileiro. " +
  "Sua única tarefa é traduzir. Não explique, não comente, não resuma, não omita " +
  "e não acrescente linhas. Preserve exatamente os tokens __PH_0__, __PH_1__ etc., " +
  "na mesma posição relativa da frase. Traduza TODO o texto restante, inclusive " +
  "palavras que estejam entre dois tokens. Preserve a pontuação final. " +
  "Responda uma linha por fala, no formato 'N|tradução'.";

export const POLISH_SYSTEM_PROMPT =
  "Você é localizador profissional de jogos para português brasileiro. Sua tarefa é " +
  "reescrever um rascunho de tradução automática em fala natural de brasileiro, " +
  "mantendo fidelidade total ao original e o tom do projeto.\n" +
  "Regras obrigatórias:\n" +
  "1. Use [RASCUNHO_MT] como âncora de significado: não invente fatos, nomes ou relações que não estejam lá.\n" +
  "2. Consulte [ZH] para recuperar emoção, ironia, desprezo, urgência e registro.\n" +
  "3. Elimine calques literais e ordens sintáticas do chinês: nada de 'o irmão mais velho está aqui', 'pedra de sede de sangue'. Fale como um personagem brasileiro falaria em dublagem.\n" +
  "4. Frases curtas e secas, sem floreio, sem tom de novela. Tom: sombrio, marcial, ameaçador quando for o caso.\n" +
  "15. Registro firme e respeitoso: português brasileiro natural, PROIBIDO coloquialismo — nada de 'tá', 'pra', 'pro', 'tô', 'né', 'cê'. Prefira 'está', 'para', 'veja bem'.\n" +
  "16. CONCISÃO OBRIGATÓRIA: quando a fala trouxer [LIMITE], o corpo do texto (sem o nome do falante) NUNCA pode passar do número de caracteres informado — é uma legenda de UMA linha. Corte redundância sem perder o sentido do [ZH] ('barreira de proteção' → 'barreira'; 'no momento' → nada).\n" +
  "17. FIDELIDADE DE SUJEITO/PERSPECTIVA: quem fala, com quem fala e o parentesco vêm do [ZH] e do [RASCUNHO_MT]. Nunca inverta sujeito, ancestral/descendente, 'eu'/'você' nem quem pratica a ação.\n" +
  "5. Preserve exatamente todos os tokens __PH_n__, na mesma ordem relativa, sem duplicar, mover nem remover. Traduza o texto que fica entre os tokens: ele será reinserido dentro da tag original.\n" +
  "6. Não junte nem divida falas: uma linha de saída por fala de entrada, no formato 'N|texto', sem comentários, sem markdown. NUNCA copie os rótulos [ZH], [PIVOT_EN], [RASCUNHO_MT], [LIMITE] nem o texto chinês para a resposta — eles são só referência.\n" +
  "7. Não invente metáforas, imagens ou superlativos que não estejam no [ZH] nem no [RASCUNHO_MT]. Traduza o que está escrito.\n" +
  "8. Revise a concordância de gênero e número do português brasileiro antes de responder.\n" +
  "9. Não acrescente prefixo de falante: a fala já vem sem o nome de quem fala.\n" +
  "10. Tags de destaque: quando o [ZH] destacar um termo dentro de <color=...>...</color> (mascarado como __PH_i__termo__PH_j__), mantenha DENTRO da tag exclusivamente o termo destacado — não mova palavras de fora para dentro, não acrescente texto extra e não vaze o fechamento.\n" +
  "11. Sujeito oculto: quando o falante comenta a própria ação ou estado sem pronome explícito no [ZH] (ex.: 终于出来了), conjugue o verbo em 1ª pessoa do singular em PT-BR ('Finalmente saí'), nunca em 3ª pessoa ('saiu').\n" +
  "12. Concisão: 1 ideograma ocupa ~2 colunas, então o PT-BR pode ter no máximo ~1,6x a largura do [ZH]. Corte artigo antes de comando/tecla ('aperte a tecla X' → 'aperte X'), advérbios vazios ('continuamente', 'realmente'), muletas ('você pode', 'por aqui') e fechos longos ('e depois termine com ele' → 'e finalize').\n" +
  "13. Quantidade: [ZH] '消耗<item>×n' é verbo + item + quantidade ('Consome <item> ×n'), nunca locução nominal ('do consumo de <item>').\n" +
  "14. Modal 可以/能/会 + verbo é CAPACIDADE: a frase DEVE conter 'consegue/conseguem' (ou 'é capaz de') antes do verbo — nunca só o verbo no presente nem no passado.";

export const CONDENSE_SYSTEM_PROMPT =
  "Você é localizador de jogos para português brasileiro. Reescreva a fala recebida em UMA linha pura, " +
  "no formato final (sem numeração, sem prefixo de falante, sem comentários), cabendo no limite de caracteres " +
  "informado. Preserve os marcadores __CT_n__ e o sentido original; nada de gíria ou contração coloquial.";

export const REPAIR_SYSTEM_PROMPT =
  "Você é revisor de ESTRUTURA de strings de jogo. Recebe uma fala com tokens " +
  "__PH_n__ (tags e quebras de linha). Reescreva em português brasileiro natural, " +
  "mas a saída DEVE conter exatamente os mesmos tokens, cada um uma única vez, na " +
  "mesma ordem relativa e NA MESMA POSIÇÃO da frase, sem alterar, traduzir, " +
  "duplicar, remover nem mover para o início. Traduza o texto que fica entre os " +
  "tokens. Responda apenas o texto final, sem numeração e sem prefixo.";

/** Prompt da Fase 1: rascunho fiel, numerado, sobre os corpos mascarados. */
export function buildDraftPrompt(items = [], glossary = []) {
  const lines = [
    "Glossário obrigatório (quando o termo aparecer, use exatamente o alvo):",
    glossaryBlock(glossary),
    "",
    "Traduza do chinês para o português brasileiro, de forma literal e fiel (rascunho de máquina). Preserve os tokens __PH_n__.",
    "",
  ];
  items.forEach((item, i) => lines.push(`${i + 1}|${item.maskedBody ?? item.masked ?? item.source ?? ""}`));
  return lines.join("\n");
}

/** Prompt da Fase 2: ZH + pivô EN + rascunho, uma janela do mesmo registro. */
export function buildPolishPrompt(items = [], glossary = []) {
  const lines = [
    "Glossário obrigatório:",
    glossaryBlock(glossary),
    "",
    "Reescreva cada fala em português brasileiro natural, tom wuxia firme e respeitoso (dublagem de jogo marcial).",
    "Sem gíria ou contração coloquial (tá, pra, pro, tô, né, cê). Sempre que houver [LIMITE], o CORPO da fala (sem o nome do falante) precisa caber nele.",
    "",
  ];
  items.forEach((item, i) => {
    lines.push(`### ${i + 1}`);
    lines.push(`[ZH] ${item.maskedBody ?? item.masked ?? ""}`);
    const bodyZh = item.bodyZh ?? item.maskedBody ?? item.masked ?? "";
    if (Number(item.maxChars) > 0) {
      // Orçamento de UMA linha medido no jogo (qa_limits.singleLine): o corpo
      // sem o prefixo do falante não pode passar disso.
      lines.push(`[LIMITE] corpo da fala (sem o nome do falante): no máximo ${Number(item.maxChars)} caracteres, uma linha só, incluindo espaços e pontuação.`);
    } else if (bodyZh) {
      lines.push(`[LIMITE] até ${Math.round(visibleWidth(bodyZh) * 1.6)} colunas de largura (1 ideograma = 2 colunas).`);
    }
    if (item.bodyEn) lines.push(`[PIVOT_EN] ${item.bodyEn}`);
    lines.push(`[RASCUNHO_MT] ${item.draftBody ?? item.draft ?? ""}`);
    lines.push("");
  });
  lines.push("Responda apenas as linhas no formato N|texto.");
  return lines.join("\n");
}

/**
 * Prompt de condensação para estourar o teto de UMA linha: recebe a tradução
 * pronta e o limite exato (caracteres do corpo), mantendo tokens/tags.
 */
export function buildCondensePrompt(item = {}, text = "", maxChars = 0, opts = {}) {
  const missing = Number(opts.missing) || 0;
  return [
    "Reescreva a fala abaixo em português brasileiro, tom wuxia firme e respeitoso,",
    `com NO MÁXIMO ${Number(maxChars) || 1} caracteres (contando espaços e pontuação).`,
    missing > 0 ? `Faltam ${missing} caracteres: a versão atual de [ATUAL] está ${missing} acima do teto, corte exatamente isso.` : "",
    "É uma legenda de UMA linha do jogo. Corte redundância e adjetivos vazios sem perder o sentido do chinês.",
    "Sem gíria ou contração coloquial (tá, pra, pro, tô, né, cê). Não escreva __PH_n__; mantenha cada __CT_n__ que aparecer em [ATUAL] uma única vez (ele vira tag de cor depois).",
    "Não invente fatos nem troque quem fala/ouve. Conte os caracteres antes de responder; se passar, corte mais.",
    "",
    `[ZH] ${String(item.maskedBody ?? item.bodyZh ?? "").replace(/__PH_\d+__/g, " ").replace(/\s+/g, " ").trim()}`,
    item.bodyEn ? `[PIVOT_EN] ${item.bodyEn}` : "",
    `[ATUAL] ${text}`,
    `[LIMITE] ${Number(maxChars) || 1} caracteres`,
    "",
    "Responda só a fala final, sem numeração e sem comentários.",
  ].filter((line) => line !== "").join("\n");
}

/** Prompt de reparo estrito (mantém tokens na posição original). */
export function buildRepairPrompt(item, glossary = []) {
  const tokens = (item.tokens || []).map((_t, i) => `__PH_${i}__`).join(", ");
  const lines = [
    "Glossário:",
    glossaryBlock(glossary),
    "",
    `Tokens obrigatórios (todos, uma vez cada, nesta ordem): ${tokens}`,
    "",
    `[ZH] ${item.maskedBody ?? item.masked ?? ""}`,
  ];
  if (item.bodyEn) lines.push(`[PIVOT_EN] ${item.bodyEn}`);
  lines.push(`[RASCUNHO_MT] ${item.draftBody ?? item.draft ?? ""}`, "", "Responda apenas o texto final, sem numeração.");
  return lines.join("\n");
}

/** Traduz um segmento já mascarado (usado no reparo por segmentos). */
export function buildSegmentPrompt(masked, opts = {}) {
  return buildPolishPrompt(
    [{ maskedBody: masked, bodyEn: opts.pivot || "", draftBody: masked }],
    opts.glossary || [],
  );
}
