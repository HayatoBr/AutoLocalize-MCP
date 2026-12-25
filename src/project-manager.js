/**
 * Gerenciador de projetos isolados.
 *
 * Cada jogo traduzido vira um projeto em `projects/<slug>/`, com pastas por
 * fase (01_extracted .. 06_build). Nada de misturar glossário/checkpoint/textura
 * de jogos diferentes em `temp/workspace`.
 *
 * Resolução do projeto ativo (ordem):
 *   1. argumento `project` da tool
 *   2. env `AUTOLOCALIZE_PROJECT`
 *   3. `projects/_active.json`
 *   4. fallback legado `temp/workspace` (mantém compatibilidade; nada é criado)
 *
 * Espelho Python: `scripts/project_paths.py` (mesmas chaves de caminho).
 */
import fs from "node:fs";
import path from "node:path";
import { CONFIG, PROJECT_ROOT, PROJECTS_ROOT } from "./config.js";
import { eventSummaryFor, logEvent } from "./logger.js";
import { ensureContinueBat } from "./progress-tracker.js";
// Reexportado para as tools que só querem "regerar o painel" sem saber do logger.
export function syncProjectStatus(slugOrName) {
  return writeProjectStatus(slugOrName);
}

export { PROJECTS_ROOT };
export const PROJECTS_DIR = CONFIG.projectsDir;
export const ACTIVE_FILE = CONFIG.activeProjectFile;
export const SHARED_DIR = path.join(PROJECTS_DIR, "_shared");
export const SHARED_GLOSSARY = CONFIG.sharedGlossaryFile;

/** Subpastas criadas em todo projeto novo. */
export const PROJECT_SUBDIRS = [
  "01_extracted",
  "02_glossaries",
  "03_translated",
  "04_textures/original",
  "04_textures/clean",
  "04_textures/pt",
  "04_textures/checkpoints",
  "05_review",
  "06_build",
  "logs",
];

/** Termos universais de UI gamer (PT-BR). Servem de semente, nunca sobrescrevem. */
export const SHARED_GLOSSARY_SEED = [
  ["Save", "Salvar"], ["Save Game", "Salvar Jogo"], ["Load", "Carregar"],
  ["Load Game", "Carregar Jogo"], ["New Game", "Novo Jogo"], ["Continue", "Continuar"],
  ["Settings", "Configurações"], ["Options", "Opções"], ["Quit", "Sair"],
  ["Exit", "Sair"], ["Back", "Voltar"], ["Cancel", "Cancelar"],
  ["Confirm", "Confirmar"], ["Accept", "Aceitar"], ["Yes", "Sim"], ["No", "Não"],
  ["Start", "Iniciar"], ["Play", "Jogar"], ["Pause", "Pausa"], ["Resume", "Retomar"],
  ["Restart", "Reiniciar"], ["Main Menu", "Menu Principal"], ["Inventory", "Inventário"],
  ["Items", "Itens"], ["Equipment", "Equipamento"], ["Skills", "Habilidades"],
  ["Stats", "Atributos"], ["Level", "Nível"], ["Experience", "Experiência"],
  ["HP", "HP"], ["MP", "MP"], ["Health", "Vida"], ["Mana", "Mana"],
  ["Stamina", "Vigor"], ["Gold", "Ouro"], ["Coins", "Moedas"], ["Potion", "Poção"],
  ["Quest", "Missão"], ["Journal", "Diário"], ["Map", "Mapa"], ["Shop", "Loja"],
  ["Buy", "Comprar"], ["Sell", "Vender"], ["Equip", "Equipar"], ["Use", "Usar"],
  ["Drop", "Descartar"], ["Attack", "Ataque"], ["Defense", "Defesa"], ["Damage", "Dano"],
  ["Strength", "Força"], ["Dexterity", "Destreza"], ["Intelligence", "Inteligência"],
  ["Speed", "Velocidade"], ["Difficulty", "Dificuldade"], ["Easy", "Fácil"],
  ["Normal", "Normal"], ["Hard", "Difícil"], ["Audio", "Áudio"], ["Video", "Vídeo"],
  ["Controls", "Controles"], ["Language", "Idioma"], ["Subtitles", "Legendas"],
  ["Credits", "Créditos"], ["Tutorial", "Tutorial"], ["Loading", "Carregando"],
  ["Saving", "Salvando"], ["Game Over", "Fim de Jogo"], ["Victory", "Vitória"],
  ["Defeat", "Derrota"], ["Warning", "Aviso"], ["Danger", "Perigo"],
  ["Locked", "Bloqueado"], ["Unlocked", "Desbloqueado"], ["Empty", "Vazio"],
  ["Full", "Cheio"],
];

const META_KEYS = ["name", "gameDir", "exePath", "engine", "sourceLang", "tone", "textSurfaces", "uiLang"];

/**
 * Créditos do projeto (v0.23.2).
 *
 * Todo projeto carrega `credits` em project.json: translator, reviewer e a lista
 * de ferramentas usadas (com autor e função). O registro é **contínuo** — cada
 * etapa do pipeline anota a biblioteca/ferramenta de terceiro que entrou em ação
 * (sem duplicar por nome) —, e só vira `.exe` quando o usuário confirma o gate
 * de release. O instalador NSIS e o LEIA-ME leem daqui.
 *
 * **Fonte única dos dados:** `core/credits.json` — o mesmo arquivo lido por
 * `scripts/project_paths.py` e `scripts/build-nsis-installer.py`. Autor padrão,
 * catálogo de ferramentas e ferramentas por etapa não podem ser reescritos em
 * outro lugar (instalador, LEIA-ME e STATUS divergiriam).
 */
export const CREDITS_CATALOG_PATH = path.join(PROJECT_ROOT, "core", "credits.json");

export const CREDITS_CATALOG = (() => {
  try {
    return JSON.parse(fs.readFileSync(CREDITS_CATALOG_PATH, "utf8"));
  } catch (err) {
    throw new Error(`catálogo de créditos ilegível (${CREDITS_CATALOG_PATH}): ${err.message}`);
  }
})();

export const DEFAULT_CREDIT_AUTHOR = String(CREDITS_CATALOG.defaultAuthor || "").trim();

/** Catálogo de ferramentas de terceiro com autor e papel no pipeline. */
export const KNOWN_TOOLS = CREDITS_CATALOG.tools || {};

/** Ferramentas que cada etapa do pipeline marca automaticamente. */
export const STAGE_TOOLS = CREDITS_CATALOG.stageTools || {};

function normalizeCredits(raw, fallbackTools = []) {
  const c = raw && typeof raw === "object" ? raw : {};
  const tools = [];
  const push = (t) => {
    if (!t || typeof t !== "object") return;
    const name = String(t.name || "").trim();
    if (!name) return;
    const known = KNOWN_TOOLS[name] || {};
    const entry = {
      name,
      author: String(t.author || known.author || "").trim() || "desconhecido",
      role: String(t.role || known.role || "").trim(),
      stage: String(t.stage || known.stage || "manual"),
    };
    const i = tools.findIndex((x) => x.name === name);
    if (i === -1) tools.push(entry);
    else tools[i] = { ...tools[i], ...Object.fromEntries(Object.entries(entry).filter(([, v]) => v)) };
  };
  for (const t of Array.isArray(c.tools) ? c.tools : []) push(t);
  for (const name of fallbackTools) push({ name });
  return {
    translator: String(c.translator || "").trim() || DEFAULT_CREDIT_AUTHOR,
    reviewer: String(c.reviewer || "").trim() || DEFAULT_CREDIT_AUTHOR,
    tools,
  };
}

function nowIso() {
  return new Date().toISOString();
}

/** "Gujian 3" -> "gujian-3"; tira acento, espaço e símbolo. */
export function slugify(value) {
  const slug = String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");
  if (!slug) throw new Error("slug inválido: use letras/números (ex.: gujian-1).");
  return slug;
}

/** Rejeita slug explícito com separador, drive ou '..' (nunca sai de PROJECTS_ROOT). */
export function assertSafeSlugInput(value, field = "slug") {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "." || raw === ".." || raw.includes("..") || /[\\/:\u0000]/.test(raw)) {
    throw new Error(`${field} inválido: "${raw}" (use letras/números; sem separador, drive ou "..").`);
  }
  return raw;
}

/** Garante que o caminho resolvido fica dentro de PROJECTS_ROOT. */
export function assertInsideProjectsRoot(dir) {
  const rootAbs = path.resolve(PROJECTS_ROOT);
  const abs = path.resolve(dir);
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) {
    throw new Error(`Projeto fora da raiz oficial (PROJECTS_ROOT=${rootAbs}): ${abs}`);
  }
  return abs;
}

export function ensureProjectsRoot() {
  fs.mkdirSync(SHARED_DIR, { recursive: true });
  if (!fs.existsSync(SHARED_GLOSSARY)) {
    const entries = SHARED_GLOSSARY_SEED.map(([source, target]) => ({ source, target, translate: true }));
    fs.writeFileSync(
      SHARED_GLOSSARY,
      JSON.stringify({ meta: { kind: "shared-gamer-glossary", updatedAt: nowIso() }, entries }, null, 1),
      "utf8",
    );
  }
  if (!fs.existsSync(ACTIVE_FILE)) writeActiveSlug("");
  return PROJECTS_DIR;
}

/**
 * Semente canônica do glossário: o próprio `_shared/shared_glossary.json`.
 * O espelho Python lê o mesmo arquivo (nenhuma lista duplicada).
 */
export function loadSharedGlossary() {
  ensureProjectsRoot();
  try {
    const doc = JSON.parse(fs.readFileSync(SHARED_GLOSSARY, "utf8"));
    const entries = Array.isArray(doc) ? doc : doc.entries;
    if (Array.isArray(entries)) {
      const valid = entries.filter((e) => e && e.source && e.target);
      if (valid.length) return valid;
    }
  } catch { /* arquivo ilegível: cai na semente em memória */ }
  return SHARED_GLOSSARY_SEED.map(([source, target]) => ({ source, target, translate: true }));
}

/** Caminhos canônicos de um projeto (não cria nada). */
export function projectPaths(slugOrName) {
  const slug = slugify(slugOrName);
  const baseDir = assertInsideProjectsRoot(path.join(PROJECTS_DIR, slug));
  const textures = path.join(baseDir, "04_textures");
  const glossaries = path.join(baseDir, "02_glossaries");
  const translated = path.join(baseDir, "03_translated");
  const review = path.join(baseDir, "05_review");
  return {
    slug,
    baseDir,
    projectJson: path.join(baseDir, "project.json"),
    statusMd: path.join(baseDir, "STATUS.md"),
    extracted: path.join(baseDir, "01_extracted"),
    glossaries,
    glossary: path.join(glossaries, "glossary.json"),
    glossaryDraft: path.join(glossaries, "glossary-draft.json"),
    textureGlossary: path.join(glossaries, "texture_glossary.json"),
    textureGlossaryDraft: path.join(glossaries, "texture_glossary.draft.json"),
    coverage: path.join(baseDir, "01_extracted", "coverage.json"),
    translated,
    translationMemory: path.join(translated, "translation_memory.json"),
    textures,
    original: path.join(textures, "original"),
    clean: path.join(textures, "clean"),
    pt: path.join(textures, "pt"),
    checkpoints: path.join(textures, "checkpoints"),
    review,
    needsReview: path.join(review, "needs_review.json"),
    patches: path.join(review, "patches.jsonl"),
    build: path.join(baseDir, "06_build"),
    logs: path.join(baseDir, "logs"),
    events: path.join(baseDir, "logs", "events.jsonl"),
    errors: path.join(baseDir, "logs", "errors.jsonl"),
    journal: path.join(baseDir, "logs", "fixes.jsonl"),
    journalMd: path.join(baseDir, "RESUMO.md"),
  };
}

/**
 * Escopo de uma entrada do diário: "project" (só este jogo, padrão), "global"
 * (descoberta universal) ou "engine:<nome>" (vale para toda engine, ex.:
 * "engine:unity"). Valor desconhecido cai em "project" — melhor guardar sem
 * etiqueta do que inventar reuso.
 */
export function normalizeJournalScope(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return "project";
  if (raw === "project" || raw === "global") return raw;
  const m = /^engine:([a-z0-9][a-z0-9_-]{0,23})$/.exec(raw);
  return m ? `engine:${m[1]}` : "project";
}

/** Diário do projeto: log append-only de correções + RESUMO.md legível. */
export function readJournal(slugOrName) {
  const p = projectPaths(slugOrName);
  if (!fs.existsSync(p.journal)) return [];
  return fs.readFileSync(p.journal, "utf8").split("\n").filter(Boolean)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter(Boolean)
    // entradas antigas (v0.18.x) não têm `scope`: leem como "project" sem
    // reescrever o arquivo append-only.
    .map((e) => ({ ...e, scope: normalizeJournalScope(e.scope ?? e.escopo) }));
}

export function addJournalEntry(slugOrName, input = {}) {
  const meta = readProject(slugOrName);
  const p = projectPaths(meta.slug);
  const problem = String(input.problem || input.title || "").trim();
  const fix = String(input.fix || input.solution || "").trim();
  if (!problem || !fix) throw new Error("project_journal: informe `problem` e `fix` (o que estava errado e o que mudou).");
  const entry = {
    ts: nowIso(),
    project: meta.slug,
    stage: String(input.stage || "manual"),
    scope: normalizeJournalScope(input.scope ?? input.escopo),
    area: String(input.area || "geral"),
    problem,
    cause: String(input.cause || ""),
    fix,
    files: Array.isArray(input.files) ? input.files.map(String) : (input.files ? [String(input.files)] : []),
    verification: String(input.verification || ""),
    next: String(input.next || ""),
  };
  fs.mkdirSync(p.logs, { recursive: true });
  fs.appendFileSync(p.journal, JSON.stringify(entry) + "\n", "utf8");
  return entry;
}

/** Mapas/listas que guardam as decisões de tradução (o que se perde sem contexto). */
function projectArtifacts(p) {
  const out = [];
  const scan = (dir, label, re) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (!fs.statSync(full).isFile() || !re.test(name)) continue;
      const bytes = fs.statSync(full).size;
      let count = 0;
      const raw = fs.readFileSync(full, "utf8");
      if (/\.jsonl$/.test(name)) count = raw.split("\n").filter(Boolean).length;
      else {
        try {
          const j = JSON.parse(raw);
          count = Array.isArray(j) ? j.length : (j && typeof j === "object" ? Object.keys(j).length : 0);
        } catch { count = 0; }
      }
      out.push({ path: `${label}/${name}`, count, bytes });
    }
  };
  scan(p.translated, "03_translated", /\.jsonl$/);
  scan(p.review, "05_review", /\.(json|jsonl)$/);
  return out;
}

/** Regenera RESUMO.md (contexto entre sessões): correções, artefatos e build. */
export function writeProjectSummary(slugOrName) {
  const meta = readProject(slugOrName);
  const p = projectPaths(meta.slug);
  const s = projectSummary(p.slug);
  const entries = readJournal(p.slug);
  const artifacts = projectArtifacts(p);
  const ts = nowIso();
  const lines = [
    `# ${meta.name} — resumo do projeto`,
    "",
    `> Gerado por \`project_journal\` em ${ts}. Leia este arquivo antes de mexer no projeto;`,
    "> ele guarda o porquê de cada correção (o `STATUS.md` só tem as contagens).",
    "",
    `- **slug**: \`${meta.slug}\` · **engine**: ${meta.engine || "(não detectado)"} · **idioma**: ${meta.sourceLang || "en"} → PT-BR`,
    `- **gameDir**: ${meta.gameDir || "(não informado)"}`,
    `- **correções registradas**: ${entries.length} · **eventos**: ${s.events.total} (${s.events.errors} erro(s), ${s.events.openErrors} aberto(s))`,
    `- **build**: ${s.buildManifest ? `${s.buildManifest.injected}/${s.buildManifest.records} registros em ${s.buildManifest.tables} tabela(s)${s.buildManifest.artifactMd5 ? ` · MD5 \`${s.buildManifest.artifactMd5}\`` : ""}` : "(ainda não gerado)"}`,
    "",
    "## Correções registradas",
    "",
  ];
  if (!entries.length) {
    lines.push("_Nenhuma ainda. Registre com `project_journal` (problem/cause/fix/verification) sempre que cair uma correção._", "");
  } else {
    for (const e of entries.slice().reverse().slice(0, 60)) {
      const scope = normalizeJournalScope(e.scope ?? e.escopo);
      lines.push(`### ${e.ts.slice(0, 10)} · \`${scope}\` · ${e.area} — ${e.problem}`);
      lines.push("");
      if (e.cause) lines.push(`- **Causa:** ${e.cause}`);
      lines.push(`- **Correção:** ${e.fix}`);
      if (e.files?.length) lines.push(`- **Arquivos:** ${e.files.map((f) => `\`${f}\``).join(", ")}`);
      if (e.verification) lines.push(`- **Verificado:** ${e.verification}`);
      if (e.next) lines.push(`- **Próximo:** ${e.next}`);
      lines.push("");
    }
  }
  // Descoberta com scope `global`/`engine:<x>` vale para os próximos jogos; o
  // que é mapa do jogo (ui_table_pt.json, dll_strings_pt.json, glossário) fica
  // isolado em projects/<slug>/ e não é promovido por aqui.
  const reusable = entries.filter((e) => normalizeJournalScope(e.scope ?? e.escopo) !== "project");
  lines.push("## Descobertas reutilizáveis (`global` / `engine:*`)", "");
  lines.push("> Mapas específicos do jogo (`05_review/ui_table_pt.json`, `dll_strings_pt.json`, `dll_metadata_pt.json`, glossário) continuam em `projects/<slug>/`; só o que está listado aqui vale para outros jogos.", "");
  if (!reusable.length) {
    lines.push("_Nenhuma ainda — registre com `project_journal(scope: \"engine:unity\" | \"global\")` quando a descoberta valer para outros jogos._", "");
  } else {
    for (const e of reusable.slice().reverse()) {
      const scope = normalizeJournalScope(e.scope ?? e.escopo);
      lines.push(`- \`${scope}\` · ${e.ts.slice(0, 10)} · ${e.area} — ${e.problem} → ${e.fix}`);
    }
    lines.push("");
  }
  lines.push("## Mapas e listas do projeto", "", "| Arquivo | Entradas | Tamanho |", "| --- | --- | --- |");
  for (const a of artifacts) {
    lines.push(`| \`${a.path}\` | ${a.count} | ${(a.bytes / 1024).toFixed(0)} KB |`);
  }
  if (!artifacts.length) lines.push("| (nenhum ainda) | 0 | 0 KB |");
  lines.push("", `## Próximo passo`, "", `- ${nextStepFor(s)}`, "");
  fs.writeFileSync(p.journalMd, lines.join("\n"), "utf8");
  return { ok: true, slug: p.slug, summaryPath: p.journalMd, entries: entries.length, artifacts: artifacts.length };
}

/** project_journal: registra uma correção (append-only) e regenera o RESUMO.md. */
export function toolProjectJournal(input = {}) {
  const ctx = projectContext(input.projectSlug ?? input.project);
  if (ctx.legacy) throw new Error("project_journal precisa de um projeto (projectSlug).");
  const action = String(input.action || "").trim()
    || (input.problem || input.title || input.entry ? "add" : "summary");
  if (action === "list") {
    const all = readJournal(ctx.slug);
    const limit = Math.max(1, Number(input.limit) || 10);
    return {
      ok: true, action, slug: ctx.slug, total: all.length, entries: all.slice(-limit),
      nextReminder: "Leia RESUMO.md antes de decidir; registre cada correção com project_journal(..., scope).",
    };
  }
  if (action === "add") {
    const entry = input.entry && typeof input.entry === "object" ? input.entry : input;
    const saved = addJournalEntry(ctx.slug, entry);
    const md = writeProjectSummary(ctx.slug);
    logEvent(ctx.slug, {
      stage: saved.stage === "manual" ? "06_build" : String(saved.stage).slice(0, 20),
      severity: "info", code: "I_JOURNAL_ENTRY",
      target: { file: ctx.dirs.journal },
      message: `${saved.area}: ${saved.problem} → ${saved.fix}`.slice(0, 300),
      auto_fixed: true,
    });
    return {
      ok: true, action, entry: saved, ...md, total: readJournal(ctx.slug).length,
      nextReminder: "Rebuild + validate_patch(syncManifest:false) e aplique no jogo; confirme com aplicar_patch.py --verify-only (applied: 0, failed: 0).",
    };
  }
  return {
    ok: true, action: "summary", ...writeProjectSummary(ctx.slug),
    nextReminder: "Use action:add para registrar correções; RESUMO.md é a memória que sobrevive a rebuild.",
  };
}

/** Caminhos do modo legado (temp/workspace) — usado só quando não há projeto. */
export function legacyPaths() {
  return {
    slug: null,
    baseDir: CONFIG.workspaceDir,
    projectJson: null,
    statusMd: null,
    extracted: CONFIG.workspaceDir,
    glossaries: CONFIG.workspaceDir,
    glossary: path.join(PROJECT_ROOT, "glossary.json"),
    glossaryDraft: path.join(CONFIG.workspaceDir, "glossary-draft.json"),
    textureGlossary: path.join(CONFIG.workspaceDir, "texture_glossary.json"),
    textureGlossaryDraft: path.join(CONFIG.workspaceDir, "texture_glossary.draft.json"),
    coverage: path.join(CONFIG.workspaceDir, "coverage.json"),
    translated: CONFIG.translatedDir,
    translationMemory: path.join(CONFIG.translatedDir, "translation_memory.json"),
    textures: path.join(CONFIG.workspaceDir, "textures-pt"),
    original: CONFIG.workspaceDir,
    clean: CONFIG.workspaceDir,
    pt: path.join(CONFIG.workspaceDir, "textures-pt"),
    checkpoints: path.join(CONFIG.workspaceDir, "textures-pt"),
    review: CONFIG.workspaceDir,
    needsReview: path.join(CONFIG.workspaceDir, "needs_review.json"),
    patches: path.join(CONFIG.workspaceDir, "patches.jsonl"),
    build: CONFIG.workspaceDir,
    logs: path.join(CONFIG.workspaceDir, "logs"),
    events: path.join(CONFIG.workspaceDir, "logs", "events.jsonl"),
    errors: path.join(CONFIG.workspaceDir, "logs", "errors.jsonl"),
  };
}

export function ensureProjectDirs(slugOrName) {
  const p = projectPaths(slugOrName);
  for (const sub of PROJECT_SUBDIRS) fs.mkdirSync(path.join(p.baseDir, sub), { recursive: true });
  return p;
}

export function projectExists(slugOrName) {
  try {
    return fs.existsSync(projectPaths(slugOrName).projectJson);
  } catch {
    return false;
  }
}

export function readProject(slugOrName) {
  const p = projectPaths(slugOrName);
  if (!fs.existsSync(p.projectJson)) throw new Error(`Projeto não encontrado: ${p.slug}`);
  try {
    return JSON.parse(fs.readFileSync(p.projectJson, "utf8"));
  } catch {
    throw new Error(`project.json inválido: ${p.projectJson}`);
  }
}

function writeActiveSlug(slug) {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  fs.writeFileSync(ACTIVE_FILE, JSON.stringify({ slug: slug || null, updatedAt: nowIso() }, null, 1), "utf8");
}

export function readActiveSlug() {
  try {
    const doc = JSON.parse(fs.readFileSync(ACTIVE_FILE, "utf8"));
    return typeof doc?.slug === "string" ? doc.slug : "";
  } catch {
    return "";
  }
}

export function clearActive() {
  ensureProjectsRoot();
  writeActiveSlug("");
  return { ok: true, active: "" };
}

export function setActiveProject(slugOrName) {
  const slug = slugify(slugOrName);
  if (!projectExists(slug)) throw new Error(`Projeto não existe: ${slug}. Use project_create primeiro.`);
  ensureProjectsRoot();
  writeActiveSlug(slug);
  return { ok: true, slug, activeFile: ACTIVE_FILE };
}

/** Projetos salvos (ordem alfabética), com o ativo marcado. */
export function listProjects() {
  ensureProjectsRoot();
  const active = readActiveSlug();
  const out = [];
  for (const e of fs.readdirSync(PROJECTS_DIR, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name.startsWith("_")) continue;
    const p = projectPaths(e.name);
    if (!fs.existsSync(p.projectJson)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(p.projectJson, "utf8"));
      out.push({
        slug: e.name,
        name: meta.name || e.name,
        engine: meta.engine || "",
        sourceLang: meta.sourceLang || "",
        tone: meta.tone || "",
        gameDir: meta.gameDir || "",
        createdAt: meta.createdAt || "",
        updatedAt: meta.updatedAt || "",
        active: e.name === active,
      });
    } catch {
      out.push({ slug: e.name, name: e.name, broken: true, active: e.name === active });
    }
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

export function createProject(input = {}) {
  const name = String(input.name || input.slug || "").trim();
  if (!name) throw new Error("project_create precisa de `name` (ou `slug`).");
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== "") {
    assertSafeSlugInput(input.slug);
  }
  const slug = slugify(input.slug || name);
  ensureProjectsRoot();
  const p = projectPaths(slug);
  if (fs.existsSync(p.projectJson)) {
    throw new Error(`Projeto "${slug}" já existe. Use project_use para ativá-lo.`);
  }
  ensureProjectDirs(slug);
  const ts = nowIso();
  const meta = {
    name,
    slug,
    gameDir: input.gameDir || "",
    exePath: input.exePath || "",
    engine: input.engine || "",
    sourceLang: input.sourceLang || "en",
    tone: input.tone || "neutro",
    credits: normalizeCredits({
      translator: input.translator,
      reviewer: input.reviewer,
      tools: input.creditsTools,
    }),
    createdAt: ts,
    updatedAt: ts,
    schema: 1,
  };
  fs.writeFileSync(p.projectJson, JSON.stringify(meta, null, 1), "utf8");

  seedGlossaries(p, ts);
  const migrated = input.migrateLegacy ? migrateFromLegacy(slug) : null;
  // Todo projeto nasce com RESUMO.md (mesmo vazio): é o arquivo que uma sessão
  // nova lê antes de decidir qualquer coisa.
  if (!fs.existsSync(p.journalMd)) writeProjectSummary(slug);
  ensureContinueBat(slug); // projects/<slug>/continuar_traducao.bat
  const status = writeProjectStatus(slug);
  const activate = input.activate !== false;
  if (activate) writeActiveSlug(slug);
  return { ok: true, slug, dir: p.baseDir, paths: p, project: meta, activated: activate, migrated, status: status.summary };
}

/**
 * Semente vai para o RASCUNHO (revisão humana); o glossário aprovado nasce
 * vazio até alguém revisar. Textura usa mapa plano (aplicado direto no render).
 * Idempotente: nunca sobrescreve arquivo já existente.
 */
function seedGlossaries(p, ts) {
  const shared = loadSharedGlossary();
  if (!fs.existsSync(p.glossaryDraft)) {
    fs.writeFileSync(p.glossaryDraft, JSON.stringify({
      meta: { seededFrom: "_shared/shared_glossary.json", createdAt: ts },
      entries: shared.map((e) => ({ source: e.source, target: e.target, translate: e.translate !== false })),
    }, null, 1), "utf8");
  }
  if (!fs.existsSync(p.glossary)) {
    fs.writeFileSync(p.glossary, JSON.stringify({ meta: { status: "draft-pending-review", createdAt: ts }, entries: [] }, null, 1), "utf8");
  }
  if (!fs.existsSync(p.textureGlossary)) {
    const flat = Object.fromEntries(shared.filter((e) => e.translate !== false).map((e) => [e.source, e.target]));
    fs.writeFileSync(p.textureGlossary, JSON.stringify(flat, null, 1), "utf8");
  }
}

/**
 * init_project: cria (ou atualiza) o projeto do jogo e o define como ativo.
 * `gameDir` é obrigatório; o slug sai de projectName (ou do nome da pasta).
 */
export function initProject(input = {}) {
  const gameDir = String(input.gameDir || input.game_dir || "").trim();
  if (!gameDir) throw new Error("init_project precisa de `gameDir`.");
  if (!fs.existsSync(gameDir)) throw new Error(`Pasta do jogo não encontrada: ${gameDir}`);
  if (input.slug !== undefined && input.slug !== null && String(input.slug).trim() !== "") {
    assertSafeSlugInput(input.slug);
  }
  const name = String(input.projectName || input.name || path.basename(gameDir) || "projeto").trim();
  const slug = slugify(input.slug || name);
  const existed = projectExists(slug);
  let project;
  if (existed) {
    const dirs = ensureProjectDirs(slug);
    seedGlossaries(dirs, nowIso());
    const patch = { gameDir, engine: input.engine, exePath: input.exePath, tone: input.tone, sourceLang: input.sourceLang };
    if (input.projectName || input.name) patch.name = name;
    project = updateProject(slug, patch);
    if (!project.credits || typeof project.credits !== "object") {
      const creditos = writeCredits(slug, {
        translator: input.translator, reviewer: input.reviewer, tools: input.creditsTools,
      });
      project = { ...project, credits: creditos };
    }
  } else {
    project = createProject({ name, slug, gameDir, engine: input.engine, exePath: input.exePath, sourceLang: input.sourceLang, tone: input.tone, activate: false }).project;
  }
  const activate = input.activate !== false;
  if (activate) writeActiveSlug(slug);
  const st = writeProjectStatus(slug);
  return {
    ok: true, created: !existed, slug, projectsRoot: PROJECTS_ROOT,
    project: readProject(slug), paths: projectPaths(slug), status: st.summary, statusPath: st.statusPath, activated: activate,
    nextReminder: "Rode detect_engine e locate_text_surfaces (leia logs/events.jsonl) e leia o playbook novo_jogo_e_extracao; o projeto vive em PROJECTS_ROOT/<slug>.",
  };
}

/** select_project: troca o ativo e devolve project.json + resumo do STATUS.md. */
export function selectProject(slugOrName) {
  const slug = slugify(slugOrName);
  if (!projectExists(slug)) throw new Error(`Projeto não existe: ${slug}. Use init_project ou list_projects.`);
  ensureProjectsRoot();
  writeActiveSlug(slug);
  const st = writeProjectStatus(slug);
  return {
    ok: true,
    slug,
    active: slug,
    project: readProject(slug),
    status: st.summary,
    nextStep: st.nextStep,
    statusPath: st.statusPath,
    statusMd: fs.readFileSync(st.statusPath, "utf8"),
  };
}

/** list_projects: ativo + engine + contagens (extraídas/traduzidas/texturas/revisão). */
export function listProjectsDetailed() {
  const active = readActiveSlug();
  const projects = listProjects().map((p) => {
    if (p.broken) return { ...p, extractedStrings: 0, translatedStrings: 0, texturesDone: 0, reviewOpen: 0 };
    const s = projectSummary(p.slug);
    return {
      ...p,
      extractedStrings: s.extractedStrings,
      translatedStrings: s.translatedStrings,
      texturesDone: s.texturesPt,
      reviewOpen: s.reviewOpen,
    };
  });
  return { ok: true, projectsDir: PROJECTS_DIR, active, sharedGlossary: SHARED_GLOSSARY, count: projects.length, projects };
}

/**
 * detect_engine + projeto: com `projectSlug` explícito cria/atualiza; sem ele,
 * atualiza um projeto que já aponte para o mesmo gameDir (ou nome de pasta) e
 * cria automaticamente só para jogos fora do repositório (evita registrar
 * pastas de teste/scrap em `projects/`).
 */
export function registerProjectForGame(gameDir, opts = {}) {
  const explicit = opts.projectSlug !== undefined && String(opts.projectSlug).trim() !== "";
  const slugFromName = slugify(path.basename(gameDir));
  const slug = explicit ? slugify(opts.projectSlug) : slugFromName;
  const byGameDir = listProjects().find((p) => p.gameDir && path.resolve(p.gameDir) === path.resolve(gameDir));
  const insideRepo = path.resolve(gameDir).startsWith(PROJECT_ROOT + path.sep);
  const target = byGameDir?.slug || slug;
  if (projectExists(target)) {
    const patch = { gameDir, engine: opts.engine };
    if (opts.exePath) patch.exePath = opts.exePath;
    updateProject(target, patch);
    writeProjectStatus(target);
    return { ok: true, slug: target, created: false, updated: true, active: target === readActiveSlug() };
  }
  if (!explicit && insideRepo) return null;
  const r = initProject({ gameDir, slug: target, projectName: opts.projectName || path.basename(gameDir), engine: opts.engine, activate: false });
  return { ok: true, slug: target, created: r.created, updated: false, active: target === readActiveSlug() };
}

export function updateProject(slugOrName, patch = {}) {
  const meta = readProject(slugOrName);
  for (const k of META_KEYS) if (patch[k] !== undefined) meta[k] = patch[k];
  meta.updatedAt = nowIso();
  const p = projectPaths(slugOrName);
  fs.writeFileSync(p.projectJson, JSON.stringify(meta, null, 1), "utf8");
  return meta;
}

/**
 * Créditos efetivos do projeto: padrão + `project.json -> credits` +
 * `05_review/credits_extra.json` (ferramentas usadas fora do MCP).
 */
export function readCredits(slugOrName) {
  const meta = readProject(slugOrName);
  const p = projectPaths(slugOrName);
  let extra = [];
  try {
    const doc = JSON.parse(fs.readFileSync(path.join(p.baseDir, "05_review", "credits_extra.json"), "utf8"));
    extra = Array.isArray(doc) ? doc : doc.tools || [];
  } catch { /* arquivo opcional */ }
  const base = meta.credits && typeof meta.credits === "object" ? meta.credits : {};
  return normalizeCredits({ ...base, tools: [...(Array.isArray(base.tools) ? base.tools : []), ...extra] });
}

/** Grava os créditos completos no project.json (idempotente). */
export function writeCredits(slugOrName, credits = {}) {
  const meta = readProject(slugOrName);
  const p = projectPaths(slugOrName);
  meta.credits = normalizeCredits(credits);
  meta.updatedAt = nowIso();
  fs.writeFileSync(p.projectJson, JSON.stringify(meta, null, 1), "utf8");
  return meta.credits;
}

/**
 * Registra uma ferramenta de terceiro nos créditos do projeto.
 * Deduplica por `name` (mesma ferramenta em etapas diferentes continua uma linha:
 * o papel/etapa mais recente completa a entrada, sem repetir autor).
 */
export function registerProjectTool(slugOrName, tool = {}) {
  const nome = String(tool.name || "").trim();
  if (!nome) return { ok: false, message: "registerProjectTool precisa de `name`." };
  const credits = readCredits(slugOrName);
  const known = KNOWN_TOOLS[nome] || {};
  const entrada = {
    name: nome,
    author: String(tool.author || known.author || "").trim() || "desconhecido",
    role: String(tool.role || known.role || "").trim(),
    stage: String(tool.stage || known.stage || "manual"),
  };
  const i = credits.tools.findIndex((t) => t.name === nome);
  const existia = i !== -1;
  if (existia) {
    credits.tools[i] = {
      ...credits.tools[i],
      author: credits.tools[i].author && credits.tools[i].author !== "desconhecido" ? credits.tools[i].author : entrada.author,
      role: credits.tools[i].role || entrada.role,
      stage: credits.tools[i].stage || entrada.stage,
    };
  } else {
    credits.tools.push(entrada);
  }
  const salvo = writeCredits(slugOrName, credits);
  return { ok: true, added: !existia, credits: salvo };
}

/** Marca todas as ferramentas de uma etapa (01_extract, 04_textures, 06_build, installer). */
export function registerStageTools(slugOrName, stage, extra = []) {
  const nomes = [...(STAGE_TOOLS[stage] || []), ...extra].filter(Boolean);
  const marcas = [];
  for (const nome of nomes) {
    const r = registerProjectTool(slugOrName, { name: nome, stage });
    if (r.ok && r.added) marcas.push(nome);
  }
  return { ok: true, stage, tools: nomes, added: marcas };
}

export function touchProject(slugOrName) {
  if (!projectExists(slugOrName)) return null;
  try {
    return updateProject(slugOrName, {});
  } catch {
    return null;
  }
}

/** Copia o legado temp/workspace para o projeto novo (nunca move). */
export function migrateFromLegacy(slugOrName) {
  const p = ensureProjectDirs(slugOrName);
  const src = CONFIG.workspaceDir;
  if (!fs.existsSync(src)) return { copied: 0, textures: 0, note: "temp/workspace não existe" };
  let copied = 0;
  const copy = (from, to) => {
    if (!fs.existsSync(from) || fs.existsSync(to)) return false;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    copied++;
    return true;
  };
  for (const f of fs.readdirSync(src, { withFileTypes: true })) {
    if (!f.isFile()) continue;
    const from = path.join(src, f.name);
    if (f.name.endsWith(".jsonl")) copy(from, path.join(p.extracted, f.name));
    else if (/^coverage\.json$/.test(f.name)) copy(from, path.join(p.extracted, f.name));
    else if (/^(glossary|texture_glossary).*\.json$/.test(f.name)) copy(from, path.join(p.glossaries, f.name));
    else if (/\.(zip|pak)$/i.test(f.name)) copy(from, path.join(p.build, f.name));
  }
  let textures = 0;
  const legacyTex = path.join(src, "textures-pt");
  if (fs.existsSync(legacyTex)) {
    fs.cpSync(legacyTex, p.pt, { recursive: true, force: false, errorOnExist: false });
    for (const f of fs.readdirSync(p.pt)) {
      if (f.endsWith("_clean.png")) fs.copyFileSync(path.join(p.pt, f), path.join(p.clean, f));
      if (f.endsWith(".png") || f.endsWith(".tga")) textures++;
    }
  }
  return { copied, textures };
}

/**
 * Resolve/limpa itens aprovados na fila de revisão.
 * selector: array de ids, ou {ids, reason, path, type, original, all:true}.
 * Remove os aprovados e registra em 05_review/resolved.jsonl (histórico auditável).
 */
export function resolveNeedsReview(slugOrName, selector = {}, options = {}) {
  const p = ensureProjectDirs(slugOrName);
  const doc = readNeedsReview(p.slug);
  const opts = Array.isArray(selector) ? { ids: selector } : (selector || {});
  const dryRun = options.dryRun === true || opts.dryRun === true;
  const ids = new Set((opts.ids || []).map(String));
  const match = (item) => {
    if (!item) return false;
    if (opts.all === true) return true;
    if (ids.size && ids.has(String(item.id))) return true;
    if (!ids.size && (opts.reason || opts.path || opts.type || opts.original)) {
      if (opts.reason && String(item.reason) !== String(opts.reason)) return false;
      if (opts.path && String(item.path) !== String(opts.path)) return false;
      if (opts.type && String(item.type) !== String(opts.type)) return false;
      if (opts.original && String(item.original) !== String(opts.original)) return false;
      return true;
    }
    return false;
  };
  const removed = doc.items.filter(match);
  const kept = doc.items.filter((i) => !match(i));
  if (removed.length && !dryRun) {
    const ts = nowIso();
    fs.appendFileSync(p.needsReview.replace(/needs_review\.json$/, "resolved.jsonl"),
      removed.map((i) => JSON.stringify({ resolvedAt: ts, ...i })).join("\n") + "\n", "utf8");
    fs.writeFileSync(p.needsReview, JSON.stringify({ updatedAt: ts, items: kept }, null, 1), "utf8");
  }
  return {
    ok: true, dryRun, slug: p.slug, removed: removed.length, remaining: kept.length, path: p.needsReview,
    ...(dryRun ? { wouldRemove: removed.slice(0, 100), wouldRemoveTotal: removed.length } : { resolvedIds: removed.slice(0, 100).map((i) => i.id) }),
  };
}

/** Fila unificada de revisão (strings reprovadas + texturas barradas no gate). */
export function readNeedsReview(slugOrName) {
  const p = projectPaths(slugOrName);
  let doc = null;
  try {
    doc = JSON.parse(fs.readFileSync(p.needsReview, "utf8"));
  } catch { /* fila vazia */ }
  const items = (Array.isArray(doc) ? doc : (Array.isArray(doc?.items) ? doc.items : []))
    .map((i) => ({ ...i, type: i.type || i.kind || "text" }));
  return { items, updatedAt: doc?.updatedAt || "", path: p.needsReview };
}

export function addNeedsReview(slugOrName, items) {
  const p = ensureProjectDirs(slugOrName);
  const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
  if (!list.length) return { ok: true, added: 0, updated: 0, total: readNeedsReview(p.slug).items.length, path: p.needsReview };
  const doc = readNeedsReview(p.slug);
  const ts = nowIso();
  let added = 0, updated = 0;
  for (const raw of list) {
    const item = { ...raw };
    const type = String(item.type || item.kind || "text");
    const ref = String(item.path || item.source || item.ref || item.file || "");
    const original = String(item.original ?? item.source ?? "");
    const id = [type, ref, original, String(item.reason || "")].join("|");
    const idx = doc.items.findIndex((x) => x && x.id === id);
    if (idx >= 0) {
      doc.items[idx] = { ...doc.items[idx], ...item, id, type, path: ref, original, updatedAt: ts };
      updated++;
    } else {
      doc.items.push({ addedAt: ts, ...item, id, type, path: ref, original });
      added++;
    }
  }
  fs.writeFileSync(p.needsReview, JSON.stringify({ updatedAt: ts, items: doc.items }, null, 1), "utf8");
  return { ok: true, slug: p.slug, added, updated, total: doc.items.length, path: p.needsReview };
}

function countLines(file) {
  try {
    return fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).length;
  } catch {
    return 0;
  }
}

function jsonlStats(dir) {
  const stats = { files: 0, lines: 0 };
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return stats; }
  for (const e of entries) {
    if (!e.isFile() || !e.name.endsWith(".jsonl")) continue;
    stats.files++;
    stats.lines += countLines(path.join(dir, e.name));
  }
  return stats;
}

function countFiles(dir, re) {
  try {
    return fs.readdirSync(dir).filter((f) => re.test(f)).length;
  } catch {
    return 0;
  }
}

function glossarySize(file) {
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(doc?.entries)) return doc.entries.length;
    if (Array.isArray(doc)) return doc.length;
    return Object.keys(doc || {}).length;
  } catch {
    return 0;
  }
}

/** Manifesto de build (06_build/build_manifest.json) resumido para o STATUS.md. */
export function readBuildManifest(buildDir) {
  const file = path.join(buildDir || "", "build_manifest.json");
  let doc = null;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
  const counts = { tables: 0, records: 0, injected: 0, qaErrors: 0, qaWarnings: 0, artifact: doc?.artifact || null };
  for (const [table, ids] of Object.entries(doc?.tables || {})) {
    counts.tables++;
    for (const fields of Object.values(ids || {})) {
      for (const meta of Object.values(fields || {})) {
        const n = meta?.occurrences || 1;
        counts.records += n;
        if (meta?.injected === true) counts.injected += n;
        if (meta?.qa_status === "error") counts.qaErrors++;
        else if (meta?.qa_status === "warning") counts.qaWarnings++;
      }
    }
  }
  return {
    ...counts, file, builtAt: doc?.builtAt || "",
    artifactMd5: doc?.counts?.artifactMd5 || doc?.artifact?.md5 || null,
    artifactBytes: doc?.counts?.artifactBytes || 0,
  };
}

/** Contadores do projeto (sem side effects). */
export function projectSummary(slugOrName) {
  const p = projectPaths(slugOrName);
  const extracted = jsonlStats(p.extracted);
  const translated = jsonlStats(p.translated);
  let coverage = null;
  try { coverage = JSON.parse(fs.readFileSync(p.coverage, "utf8")); } catch { /* sem coverage */ }
  let batch = null;
  try { batch = JSON.parse(fs.readFileSync(path.join(p.checkpoints, "summary.json"), "utf8")); } catch { /* sem lote */ }
  let batchStats = { ok: 0, needs_review: 0, error: 0 };
  if (batch && typeof batch === "object") {
    for (const r of Object.values(batch)) {
      const st = r?.status || (r?.ok ? "success" : "error");
      if (st === "success") batchStats.ok++;
      else if (st === "needs_review") batchStats.needs_review++;
      else batchStats.error++;
    }
  }
  const review = readNeedsReview(p.slug);
  // Manifesto do pacote: contagem REAL do que foi empacotado (não o log inicial).
  const manifest = readBuildManifest(p.build);
  const reviewOpen = review.items.filter((i) => i.status !== "resolved").length;
  const events = eventSummaryFor(p.slug);
  return {
    slug: p.slug,
    buildManifest: manifest,
    events,
    extractedFiles: extracted.files,
    extractedStrings: extracted.lines,
    coverage: coverage?.coverage || null,
    orphans: coverage?.orphansTotal ?? null,
    glossaryEntries: glossarySize(p.glossary),
    textureGlossaryEntries: glossarySize(p.textureGlossary),
    translatedFiles: translated.files,
    translatedStrings: translated.lines,
    texturesOriginal: countFiles(p.original, /\.(png|tga|dds)$/i),
    texturesClean: countFiles(p.clean, /_clean\.png$/i),
    texturesPt: countFiles(p.pt, /_pt\.(png|tga)$/i),
    batchOk: batchStats.ok,
    batchNeedsReview: batchStats.needs_review,
    batchErrors: batchStats.error,
    doneCheckpoints: countLines(path.join(p.checkpoints, ".done")),
    reviewOpen,
    reviewByKind: review.items.reduce((acc, i) => {
      const k = i.type || i.kind || "text";
      acc[k] = (acc[k] || 0) + 1;
      return acc;
    }, {}),
    buildFiles: countFiles(p.build, /\./),
  };
}

function nextStepFor(s) {
  if (!s.extractedStrings) return "locate_text_surfaces + plan_extraction + extrair (dados -> levels -> tabelas -> sweep -> coverage)";
  if (!s.glossaryEntries) return "build_glossary e revisar 02_glossaries/glossary.json";
  if (!s.translatedStrings) return "translate_texts (lotes vão para 03_translated/)";
  if (s.reviewOpen) return "resolver 05_review/needs_review.json (resolve_review) antes do lote final";
  if (s.events?.openErrors) return `${s.events.openErrors} erro(s) aberto(s) em logs/errors.jsonl: apply_patches -> review_translation -> promote_fix`;
  const m = s.buildManifest;
  if (m && m.injected < m.records) return `build_translation_patch: ${m.records - m.injected} registro(s) do manifesto ainda não injetados`;
  if (!s.buildFiles) return "build_translation_patch (árvore do jogo + backup + manifesto em 06_build/)";
  return "rodar validate_patch (auditoria do artefato) e smoke_test_game";
}

/** Gera STATUS.md do projeto a partir do conteúdo real das pastas. */
export function writeProjectStatus(slugOrName) {
  const meta = readProject(slugOrName);
  const p = projectPaths(slugOrName);
  const credits = readCredits(slugOrName);
  let instalador = null;
  try {
    instalador = JSON.parse(fs.readFileSync(path.join(p.build, "installer", "installer.json"), "utf8"));
    if (!instalador || !instalador.installerPath) instalador = null;
  } catch { instalador = null; }
  const s = projectSummary(p.slug);
  const ts = nowIso();
  const cov = s.coverage ? `${s.coverage}${s.orphans ? ` · ${s.orphans} órfão(s)` : ""}` : "ainda não rodou";
  const lines = [
    `# ${meta.name} — status do projeto`,
    "",
    `> Gerado automaticamente por \`project_status\` em ${ts}. Não edite à mão: rode a tool de novo.`,
    "",
    `- **slug**: \`${meta.slug}\``,
    `- **engine**: ${meta.engine || "(não detectado)"} · **idioma**: ${meta.sourceLang || "en"} → PT-BR · **tom**: ${meta.tone || "neutro"}`,
    `- **gameDir**: ${meta.gameDir || "(não informado)"}`,
    `- **exePath**: ${meta.exePath || "(não informado)"}`,
    `- **criado**: ${meta.createdAt} · **atualizado**: ${meta.updatedAt}`,
    `- **telemetria**: ${s.events.total} evento(s) · ${s.events.errors} erro(s) / ${s.events.warnings} aviso(s) · ${s.events.autoFixed} auto-corrigido(s) · abertos: ${s.events.openErrors}`,
    `- **resumo/contexto**: \`RESUMO.md\` (${readJournal(p.slug).length} correção(ões) registrada(s) via \`project_journal\`)`,
    `- **diário**: \`logs/fixes.jsonl\` (append-only, sobrevive a rebuild e a \`project_status\`)`,
    `- **créditos**: tradução e revisão por ${credits.translator} · ${credits.tools.length} ferramenta(s) registrada(s)`,
    ...(instalador ? [`- **instalador**: \`${instalador.installerPath}\` · MD5 \`${instalador.md5}\` · ${(instalador.sizeBytes / (1024 * 1024)).toFixed(1)} MB`] : []),
    "",
    "| Fase | Pasta | Conteúdo |",
    "| --- | --- | --- |",
    `| 01 Extração | \`01_extracted/\` | ${s.extractedFiles} JSONL · ${s.extractedStrings} strings · cobertura: ${cov} |`,
    `| 02 Glossários | \`02_glossaries/\` | ${s.glossaryEntries} termos (texto) · ${s.textureGlossaryEntries} (textura) |`,
    `| 03 Tradução | \`03_translated/\` | ${s.translatedFiles} JSONL · ${s.translatedStrings} strings traduzidas${s.buildManifest ? ` · ${s.buildManifest.records} registros estruturados` : ""} |`,
    `| 04 Texturas | \`04_textures/\` | original: ${s.texturesOriginal} · clean: ${s.texturesClean} · PT: ${s.texturesPt} · lote: ${s.batchOk} ok / ${s.batchNeedsReview} revisão / ${s.batchErrors} erro |`,
    `| 05 Revisão | \`05_review/\` | ${s.reviewOpen} item(ns) aberto(s)${s.reviewOpen ? ` (${Object.entries(s.reviewByKind).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""} |`,
    `| 06 Build | \`06_build/\` | ${s.buildManifest
      ? `${s.buildManifest.injected}/${s.buildManifest.records} registros injetados em ${s.buildManifest.tables} tabela(s)${s.buildManifest.qaErrors ? ` · ${s.buildManifest.qaErrors} erro(s) de QA` : ""}`
      : `${s.buildFiles} arquivo(s)`}${s.buildManifest?.artifactMd5 ? ` · MD5 \`${s.buildManifest.artifactMd5}\`` : ""} |`,
    `| Telemetria | \`logs/events.jsonl\` | ${s.events.total} evento(s) · ${s.events.errors} erro(s) / ${s.events.warnings} aviso(s) · abertos: ${s.events.openErrors}${s.events.autoFixed ? ` · ${s.events.autoFixed} auto-corrigido(s)` : ""} |`,
    "",
    ...(s.events.openErrors
      ? ["## Erros abertos", "", ...s.events.open.slice(0, 8).map((e) => `- \`${e.code}\` ${[e.target?.table, e.target?.id, e.target?.field].filter(Boolean).join(":") || "(sem alvo)"} — ${e.message}`), ""]
      : []),
    `## Créditos`,
    "",
    `- **Tradução**: ${credits.translator}`,
    `- **Revisão**: ${credits.reviewer}`,
    ...credits.tools.map((t) => `- ${t.name} — ${t.author}${t.role ? ` (${t.role})` : ""}`),
    "",
    `## Próximo passo`,
    "",
    `- ${nextStepFor(s)}`,
    "",
  ];
  fs.writeFileSync(p.statusMd, lines.join("\n"), "utf8");
  return { ok: true, slug: p.slug, statusPath: p.statusMd, summary: s, nextStep: nextStepFor(s), updatedAt: ts };
}

/** Resolve o slug do projeto (explícito > env > ativo) ou "" para o modo legado. */
export function resolveProjectSlug(projectName) {
  const explicit = projectName !== undefined && projectName !== null && String(projectName).trim() !== "";
  let candidate = "";
  if (explicit) candidate = slugify(projectName);
  else if (CONFIG.projectSlug) candidate = slugify(CONFIG.projectSlug);
  else candidate = readActiveSlug();
  if (!candidate) return "";
  if (!projectExists(candidate)) {
    if (!explicit) return ""; // ativo aponta para projeto removido → segue legado
    throw new Error(`Projeto não encontrado: ${candidate}. Crie com project_create ou veja project_list.`);
  }
  return candidate;
}

/** Contexto usado pelas tools: diretórios do projeto ou o legado temp/workspace. */
export function projectContext(projectName) {
  const slug = resolveProjectSlug(projectName);
  if (!slug) return { slug: null, legacy: true, dirs: legacyPaths() };
  return { slug, legacy: false, dirs: projectPaths(slug) };
}

// ---------------- Tools MCP ----------------

export function toolProjectCreate(input = {}) {
  return createProject(input);
}

export function toolProjectList() {
  const projects = listProjects();
  return { ok: true, projectsDir: PROJECTS_DIR, active: readActiveSlug(), sharedGlossary: SHARED_GLOSSARY, count: projects.length, projects };
}

export function toolProjectUse(slug) {
  const r = setActiveProject(slug);
  const meta = readProject(r.slug);
  return { ok: true, ...r, project: meta, dir: projectPaths(r.slug).baseDir };
}

export function toolProjectStatus(project) {
  const slug = resolveProjectSlug(project);
  if (!slug) {
    const dirs = legacyPaths();
    return { ok: false, legacy: true, message: "Nenhum projeto ativo. Crie com project_create ou passe `project`.", workspaceDir: dirs.baseDir };
  }
  const st = writeProjectStatus(slug);
  return { ...st, project: readProject(slug), dirs: projectPaths(slug) };
}

export function toolProjectPaths(project) {
  const ctx = projectContext(project);
  return {
    ok: true,
    legacy: ctx.legacy,
    slug: ctx.slug,
    projectsDir: PROJECTS_DIR,
    active: readActiveSlug(),
    paths: ctx.dirs,
  };
}
