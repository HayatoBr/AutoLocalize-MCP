#!/usr/bin/env node
/**
 * Flexi 3.0 — build do patch PT-BR: aplica traduções (`03_translated/flexi_translations.json`),
 * alarga caixas de texto nos XML de skin (UI) e reempacota só os `.package` alterados.
 *
 * Saída: `projects/<slug>/06_build/packages/<pkg>` + `06_build/build_report.json`
 * + `06_build/ui_widen_report.json`. Nunca toca na pasta do jogo.
 *
 * Uso:
 *   node scripts/flexi-build.mjs --project wushu-chronicles-2 [--no-widen-ui] [--packages res_2.package]
 *
 * Largura (estouro de texto): o PT-BR ocupa ~1.45x o chinês. Para cada controle de
 * texto dos XML de `res/skin` (Label/Button/Edit/... ou prop com Text/HtmlText),
 * `Width` é multiplicado por `factor` (05_review/ui_widen.json opcional), limitado
 * à largura do controle pai; `Left`/`Right` deslocam para manter o alinhamento
 * (centro: -delta/2 nos dois; esquerda: Right -= delta; direita: Left -= delta).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import { parsePackage, readEntry, compressLike, buildPackage, verifyPackage, normName } from "./flexi-package.mjs";
import { decodeText, applyOffsets, switchXmlDeclarationToUtf8 } from "./flexi-text.mjs";
import { surfaceKind, relFileOf, gamePaths, extractRecordsFromFile } from "./flexi-extract.mjs";

const PROJECTS_ROOT = process.env.AUTOLOCALIZE_PROJECTS || path.join(process.cwd(), "projects");

export function md5(buf) {
  return crypto.createHash("md5").update(buf).digest("hex");
}

function loadWidenConfig(projDir) {
  const defaults = {
    enabled: true,
    factor: 1.35,
    minWidth: 36,
    entities: ["Label", "Button", "RadioButton", "CheckBox", "Edit", "RichText", "HyperLink", "Static", "Tab", "Text", "MultiTextBox"],
    skipNameRe: "icon|img|image|close|min|max|num|hp|mp|exp|bar|slider|thumb|arrow|bg|mask|line|frame|dot|circle|cursor|check$|value|count|gold|money|coin|time|level|lvl|point|slot|cell|grid|page|index|hot|key|tag$|mark$|new$|red$|select$",
    overrides: {},
  };
  const file = path.join(projDir, "05_review", "ui_widen.json");
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch {
    return defaults;
  }
}

const TEXT_ENTITIES = new Set(["Label", "Button", "RadioButton", "CheckBox", "Edit", "RichText", "HyperLink", "Static", "Tab", "Text", "MultiTextBox"]);
const IMAGE_PROPS = ["BackImage", "NormalImage", "HoverImage", "PressImage", "DownImage", "FocusImage", "DisableImage", "CheckedImage", "UncheckedImage", "PushImage"];

/** Tabela de avanços das fontes de UI (gerada por scripts/flexi-font-metrics.py). */
const METRICS_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "engines", "flexi", "ui_font_metrics.json");
let _fontMetrics = null;
export function loadFontMetrics() {
  if (_fontMetrics) return _fontMetrics;
  try { _fontMetrics = JSON.parse(fs.readFileSync(METRICS_FILE, "utf8")); } catch { _fontMetrics = {}; }
  return _fontMetrics;
}

/** Lê as definições `<font name font_file height>` de res_font*.xml/.fonts. */
export function parseFontDefs(text, out = {}) {
  const re = /<font\s+([^>]+?)\/?>/g;
  let m;
  while ((m = re.exec(text))) {
    const attrs = {};
    const aRe = /(\w+)="([^"]*)"/g;
    let a;
    while ((a = aRe.exec(m[1]))) attrs[a[1]] = a[2];
    if (!attrs.name) continue;
    const file = String(attrs.font_file || "").split(/[\\/]/).pop().toLowerCase();
    out[attrs.name] = { file, height: Number(attrs.height) || 20, raw: m[1] };
  }
  return out;
}

function fontInfo(fontName, fonts = {}) {
  const def = fonts[fontName];
  if (def) return def;
  const digits = String(fontName || "").match(/(\d+)/);
  return { file: "sgktjw.ttf", height: digits ? Number(digits[1]) : 24 };
}

/** Largura estimada do texto em px (CJK = 1 em; acentos = letra base). */
export function measureText(text, fontName, ctx = {}) {
  const info = fontInfo(fontName, ctx.fonts);
  const metrics = ctx.metrics || loadFontMetrics();
  const key = Object.keys(metrics).find((k) => info.file.startsWith(k)) || "sgktjw";
  const adv = (metrics[key] || {}).adv || {};
  let units = 0;
  for (const ch of String(text || "")) {
    const cp = ch.codePointAt(0);
    if (cp < 32) continue;
    if (cp >= 0x2e80) { units += 1000; continue; }
    let a = adv[String(cp)];
    if (a === undefined) {
      const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      a = adv[String(base.codePointAt(0))];
    }
    units += a === undefined ? 520 : a;
  }
  return (units * info.height) / 1000;
}

function lineHeight(fontName, ctx = {}) {
  return fontInfo(fontName, ctx.fonts).height * 1.35;
}

/** Conta linhas do texto quebrado por palavra na largura dada. */
export function wrapLines(text, maxWidth, fontName, ctx = {}) {
  const lines = [];
  for (const para of String(text || "").split(/\r?\n|<br\s*\/?>/i)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(""); continue; }
    let cur = "";
    for (const w of words) {
      const cand = cur ? `${cur} ${w}` : w;
      if (cur && measureText(cand, fontName, ctx) > maxWidth) { lines.push(cur); cur = w; } else cur = cand;
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

/** Fontes menores da mesma família + versões sintéticas (mesmo arquivo, corpo menor). */
export function fontVariants(fontName, fonts = {}, ctx = {}) {
  const out = [];
  const seen = new Set();
  const push = (name, height) => { if (seen.has(name) || height >= fontInfo(fontName, fonts).height) return; seen.add(name); out.push({ name, height }); };
  const m = String(fontName || "").match(/^(.*?)(\d+)(_?.*)$/);
  if (m) {
    const [, prefix, , suffix] = m;
    for (const [name, def] of Object.entries(fonts)) {
      const v = name.match(/^(.*?)(\d+)(_?.*)$/);
      if (!v || v[1] !== prefix || v[3] !== suffix) continue;
      push(name, def.height);
    }
  }
  // Sem variante na família: cria entradas `_fitNN` no res_font_new.fonts (mesmo estilo).
  const base = fonts[fontName];
  if (Array.isArray(ctx.newFontDefs) && ctx.fontDefs && base) {
    for (const scale of [0.85, 0.75, 0.65]) {
      const h = Math.max(12, Math.round(base.height * scale));
      const name = `${fontName}_fit${h}`;
      if (!fonts[name]) {
        const raw = String(base.raw || "").replace(/name="[^"]*"/, `name="${name}"`).replace(/height="[^"]*"/, `height="${h}"`);
        fonts[name] = { file: base.file, height: h, raw, synthetic: true };
        ctx.newFontDefs.push(raw);
      }
      push(name, h);
    }
  }
  out.sort((a, b) => b.height - a.height);
  return out;
}

/** Calcula e aplica o alargamento das caixas de texto de um XML de skin. */
export function widenSkinXml(text, cfg = {}, fileName = "", ctx = {}) {
  const factor = Number(cfg.factor) > 0 ? Number(cfg.factor) : 1.35;
  const minWidth = Number(cfg.minWidth) >= 0 ? Number(cfg.minWidth) : 36;
  const entities = new Set((cfg.entities || []).map((e) => String(e).toLowerCase()));
  for (const e of TEXT_ENTITIES) entities.add(e.toLowerCase());
  const skipEntities = new Set(["form", "groupbox", "panel", "picture", "image", "progressbar", "slider", "scrollbar", "scrollbarh", "scrollbarv", "panelgroup", "pagecontrol", "tabcontrol"]);
  const skipRe = new RegExp(cfg.skipNameRe || "$^", "i");
  const overrides = cfg.overrides || {};
  const edits = [];
  const changes = [];
  const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const stack = [];
  const controls = [];
  let m;
  while ((m = tagRe.exec(text))) {
    const closing = m[1] === "/";
    const tag = m[2].toLowerCase();
    if (tag === "control" || tag === "subor") {
      if (closing) {
        stack.pop();
      } else {
        const attrsText = m[3] || "";
        const nameM = attrsText.match(/\bname\s*=\s*"([^"]*)"/i) || attrsText.match(/\bname\s*=\s*'([^']*)'/i);
        const entM = attrsText.match(/\bentity\s*=\s*"([^"]*)"/i) || attrsText.match(/\bentity\s*=\s*'([^']*)'/i);
        const ctrl = {
          name: nameM ? nameM[1] : "", entity: entM ? entM[1] : "",
          parent: stack.length ? stack[stack.length - 1] : null,
          prop: null, start: m.index, attrs: attrsText,
        };
        controls.push(ctrl);
        stack.push(ctrl);
      }
      continue;
    }
    if (tag === "prop" && stack.length) {
      const owner = stack[stack.length - 1];
      if (owner.prop) continue;
      const attrsText = m[3] || "";
      const attrsStart = m.index + 1 + m[2].length;
      const attrs = {};
      const aRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = aRe.exec(attrsText))) {
        const val = a[2] !== undefined ? a[2] : a[3];
        const quotePos = a[0].length - val.length - 2;
        const start = attrsStart + a.index + quotePos + 1;
        attrs[a[1]] = { value: val, start, end: start + val.length };
      }
      owner.prop = attrs;
      owner.propTagEnd = m.index + m[0].length;
    }
  }
  const widthOf = (ctrl) => {
    if (!ctrl || !ctrl.prop) return 0;
    const w = ctrl.prop.Width ? Number(ctrl.prop.Width.value) : 0;
    return Number.isFinite(w) ? w : 0;
  };
  for (const ctrl of controls) {
    if (!ctrl.prop) continue;
    const props = ctrl.prop;
    if (!props.Width) continue;
    const nameLower = String(ctrl.name || "").toLowerCase();
    const entLower = String(ctrl.entity || "").toLowerCase();
    if (skipEntities.has(entLower)) continue;
    const hasText = Boolean(props.Text || props.HtmlText);
    const entOk = entities.has(entLower);
    // Controles só de imagem (ícones, botões-imagem, fundos) não têm texto para
    // acomodar: alargá-los aumenta o desenho (ex.: Golpes: ícones 136->184,
    // Background 1920->2592). Textos de runtime sem placeholder continuam a
    // receber o fator (descrições, valores), salvo esses nomes de imagem.
    const hasImage = IMAGE_PROPS.some((k) => Boolean(props[k]));
    const iconName = /(^|_)(item|icon|img|image|pic|picture|cover|background|bg|btn|button|effect|ani|frame)(_|$|\d)/i.test(nameLower);
    if (!hasText && (hasImage || entLower === "button" || iconName)) continue;
    if (!hasText && !entOk) continue;
    if (nameLower && skipRe.test(nameLower) && !hasText) continue;
    const oldW = Number(props.Width.value);
    if (!Number.isFinite(oldW) || oldW <= 0) continue;
    if (oldW < minWidth) continue;
    if (props.AutoSize && /^true$/i.test(props.AutoSize.value)) continue;
    let f = factor;
    for (const [pat, val] of Object.entries(overrides)) {
      try { if (new RegExp(pat, "i").test(`${ctrl.name}|${ctrl.entity}`)) f = Number(val) || factor; } catch { /* ignora */ }
    }
    // Texto conhecido: estático no XML, resolvido pelo mapa de traduções.
    const rawText = props.Text ? props.Text.value : (props.HtmlText ? props.HtmlText.value : "");
    const staticText = rawText && !/^@/.test(rawText) ? rawText : "";
    const knownText = staticText ? (ctx.translations && ctx.translations.get(staticText)) || staticText : "";
    const isMulti = entLower === "multitextbox" || entLower === "richtext" || entLower === "textbox";
    const left = props.Left ? Number(props.Left.value) || 0 : 0;
    // Limites: área interna do pai e o irmão à direita na mesma linha.
    let limit = Infinity;
    for (let anc = ctrl.parent; anc; anc = anc.parent) {
      const aw = widthOf(anc);
      const b = aw - left - 4;
      // caixas decorativas pequenas (slots, ícones) não cortam o texto: ignora
      if (aw > 0 && aw >= 200 && b >= oldW) { limit = Math.min(limit, b); break; }
    }
    const ourTop = props.Top ? Number(props.Top.value) : 0;
    const ourH = props.Height ? Number(props.Height.value) : 0;
    for (const sib of controls) {
      if (sib === ctrl || sib.parent !== ctrl.parent || !sib.prop) continue;
      const sp = sib.prop;
      if (!sp.Left || !sp.Width) continue;
      const sLeft = Number(sp.Left.value);
      if (!Number.isFinite(sLeft) || sLeft < left + oldW - 2) continue;
      const sTop = sp.Top ? Number(sp.Top.value) : 0;
      const sH = sp.Height ? Number(sp.Height.value) : 0;
      if (ourH > 0 && sH > 0 && (sTop + sH <= ourTop || sTop >= ourTop + ourH)) continue;
      limit = Math.min(limit, sLeft - left - 4);
    }
    let newW;
    let need = 0;
    if (knownText && !isMulti) {
      need = Math.ceil(measureText(knownText, props.Font ? props.Font.value : "", ctx) + 8);
      newW = need > oldW ? Math.min(need, limit === Infinity ? need : limit) : oldW;
    } else {
      newW = Math.round(oldW * f);
      if (limit !== Infinity) newW = Math.min(newW, limit);
      newW = Math.max(oldW, Math.round(newW));
    }
    if (!Number.isFinite(newW) || newW <= oldW) {
      newW = oldW;
    }
    let fontTo = null;
    if (knownText && props.Font && props.Font.value) {
      const curFont = props.Font.value;
      if (!isMulti) {
        const nd = Math.ceil(measureText(knownText, curFont, ctx) + 8);
        if (nd > newW) {
          const v = fontVariants(curFont, ctx.fonts || {}, ctx).find((x) => Math.ceil(measureText(knownText, x.name, ctx) + 8) <= newW);
          if (v) fontTo = v.name;
        }
      } else {
        const boxH = props.Height ? Number(props.Height.value) : 0;
        if (boxH > 0) {
          const fits = (nm) => wrapLines(knownText, Math.max(20, newW - 8), nm, ctx).length * lineHeight(nm, ctx) <= boxH;
          if (!fits(curFont)) {
            const v = fontVariants(curFont, ctx.fonts || {}, ctx).find((x) => fits(x.name));
            if (v) fontTo = v.name;
          }
        }
      }
    }
    const realDelta = newW - oldW;
    if (realDelta <= 0 && !fontTo) continue;
    if (fontTo) edits.push({ ...props.Font, value: fontTo });
    const anchor = props.HAnchor ? props.HAnchor.value.toLowerCase() : "";
    const minA = props.HAnchorMin ? Number(props.HAnchorMin.value) : null;
    const maxA = props.HAnchorMax ? Number(props.HAnchorMax.value) : null;
    const centered = anchor.includes("center") || (minA === 0.5 && maxA === 0.5);
    const rightAnchored = anchor.includes("right");
    if (realDelta > 0) {
      edits.push({ ...props.Width, value: String(newW) });
      // MultiTextBox: ViewRect="l,t,w,h" define a área visível; acompanha a nova largura
      if (props.ViewRect) {
        const vr = props.ViewRect.value.split(",").map((s) => Number(s.trim()));
        if (vr.length >= 4 && vr.every((n) => Number.isFinite(n)) && vr[2] !== newW) {
          edits.push({ ...props.ViewRect, value: `${vr[0]},${vr[1]},${newW},${vr[3]}` });
        }
      }
      if (centered) {
        const half = Math.round(realDelta / 2);
        if (props.Left) edits.push({ ...props.Left, value: String(Number(props.Left.value) - half) });
        if (props.Right) edits.push({ ...props.Right, value: String(Number(props.Right.value) - half) });
      } else if (rightAnchored) {
        if (props.Left) edits.push({ ...props.Left, value: String(Number(props.Left.value) - realDelta) });
      } else if (props.Right) {
        edits.push({ ...props.Right, value: String(Number(props.Right.value) - realDelta) });
      }
    }
    changes.push({ control: ctrl.name, entity: ctrl.entity, oldWidth: oldW, newWidth: newW, factor: f, hasText, ...(fontTo ? { font: fontTo, needed: need } : {}) });
  }
  // Ajustes explícitos por tela (05_review/ui_widen.json -> edits), aplicados depois
  // do alargamento: { file: "regex", name: "regex", prop: "Left", value: "40" }.
  for (const ed of cfg.edits || []) {
    const fRe = ed.file ? new RegExp(ed.file, "i") : null;
    if (fRe && !fRe.test(fileName)) continue;
    const nRe = new RegExp(ed.name, "i");
    for (const ctrl of controls) {
      if (!ctrl.prop) continue;
      if (!nRe.test(ctrl.name) && !nRe.test(ctrl.entity)) continue;
      const p = ctrl.prop[ed.prop];
      if (!p) continue;
      // Sempre registra como explícito (mesmo com o valor original igual) para
      // cancelar um edit automático da mesma prop (ex.: troca de Font por fit).
      edits.push({ start: p.start, end: p.end, value: String(ed.value), explicit: true });
      changes.push({ control: ctrl.name, entity: ctrl.entity, edit: `${ed.prop}=${ed.value}`, hasText: Boolean(ctrl.prop.Text || ctrl.prop.HtmlText) });
    }
  }
  // Um edit explícito substitui o edit automático da mesma prop (senão as duas
  // trocas usariam offsets do texto original e corromperiam o valor).
  const exRanges = edits.filter((e) => e.explicit);
  const finalEdits = exRanges.length
    ? edits.filter((e) => e.explicit || !exRanges.some((x) => x.start < e.end && e.start < x.end))
    : edits;
  finalEdits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of finalEdits) out = out.slice(0, e.start) + e.value + out.slice(e.end);
  return { text: out, changes };
}

export function buildProject({ projectSlug, packages = [], widenUI = true, dryRun = false }) {
  const projDir = path.join(PROJECTS_ROOT, projectSlug);
  const project = JSON.parse(fs.readFileSync(path.join(projDir, "project.json"), "utf8"));
  const paths = gamePaths(project.gameDir);
  const res = paths.resDir;
  const outDir = path.join(projDir, "06_build");
  const pkgOutDir = path.join(outDir, "packages");
  const transFile = path.join(projDir, "03_translated", "flexi_translations.json");
  let translations = new Map();
  try {
    const doc = JSON.parse(fs.readFileSync(transFile, "utf8"));
    for (const [src, v] of Object.entries(doc.entries || {})) if (v && v.pt) translations.set(src, v.pt);
  } catch { /* build sem tradução: só widening test */ }
  const widenCfg = widenUI ? loadWidenConfig(projDir) : { enabled: false };
  const wanted = new Set(packages.length ? packages : null);
  const report = {
    generatedAt: new Date().toISOString(), project: projectSlug, engine: "flexi",
    translations: translations.size, widenUI: Boolean(widenUI && widenCfg.enabled),
    packages: [], totals: { filesChanged: 0, recordsApplied: 0, controlsWidened: 0, bytesWritten: 0 },
    widenReport: [], warnings: [],
  };
  fs.mkdirSync(pkgOutDir, { recursive: true });
  const pkgFiles = fs.readdirSync(res).filter((f) => f.toLowerCase().endsWith(".package")).sort();
  for (const pkgFile of pkgFiles) {
    if (wanted.size && !wanted.has(pkgFile)) continue;
    const srcPath = path.join(res, pkgFile);
    const parsed = parsePackage(srcPath);
    const widenCtx = { fonts: {}, fontDefs: null, newFontDefs: [], metrics: loadFontMetrics(), translations };
    widenCtx.fontDefs = widenCtx.fonts;
    for (const e of parsed.entries) {
      const fn = relFileOf(e.name);
      if (!/(^|\/)res_font[^/]*[.](xml|fonts)$/i.test(fn)) continue;
      try { parseFontDefs(decodeText(readEntry(srcPath, e)).text, widenCtx.fonts); } catch { /* ignora */ }
    }
    const payloads = [];
    let changedFiles = 0;
    let applied = 0;
    let widened = 0;
    let fontDefsIdx = -1;
    for (let entryIdx = 0; entryIdx < parsed.entries.length; entryIdx++) {
      const entry = parsed.entries[entryIdx];
      const relFile = relFileOf(entry.name);
      if (/res_font_new[.]fonts$/i.test(relFile)) { fontDefsIdx = entryIdx; payloads.push(null); continue; }
      const kind = surfaceKind(relFile);
      // skins XML + as duas dicas de item (.ui) do form_equip, que também são XML de skin
      const isSkin = /^res\/skin\/(?:.*\.xml|form_equip\/itemtips_[^/]*\.ui)$/i.test(relFile);
      if (!kind && !isSkin) {
        payloads.push(null); // copiado depois do arquivo original
        continue;
      }
      let raw;
      try { raw = readEntry(srcPath, entry); } catch (e) { payloads.push(null); report.warnings.push({ file: relFile, error: e.message }); continue; }
      const dec = decodeText(raw);
      let text = dec.text;
      let changed = false;
      let fileApplied = 0;
      let fileWidened = 0;
      if (kind) {
        const { records } = extractRecordsFromFile(relFile, text);
        const reps = [];
        for (const r of records) {
          const pt = translations.get(r.source);
          if (pt === undefined) continue;
          if (pt === r.source) continue;
          reps.push({ start: r.start, end: r.end, translation: pt, field: r.field });
        }
        if (reps.length) {
          const res2 = applyOffsets(text, reps, { kind });
          text = res2.text;
          fileApplied = res2.updated;
          changed = true;
        }
      }
      if (isSkin && widenCfg.enabled) {
        const w = widenSkinXml(text, widenCfg, relFile, widenCtx);
        if (w.changes.length) {
          text = w.text;
          fileWidened = w.changes.length;
          changed = true;
          report.widenReport.push(...w.changes.map((c) => ({ file: relFile, ...c })));
        }
      }
      if (!changed) { payloads.push(null); continue; }
      let outBuf;
      if (dec.encoding === "utf-8") {
        outBuf = Buffer.from(text, "utf8");
        if (dec.bom) outBuf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), outBuf]);
      } else {
        // GBK não representa acentos PT-BR; grava o arquivo alterado em UTF-8.
        const utf8Text = /<\?xml/.test(text) ? switchXmlDeclarationToUtf8(text) : text;
        outBuf = Buffer.from(utf8Text, "utf8");
      }
      if (outBuf.length === raw.length && outBuf.equals(raw)) { payloads.push(null); continue; }
      parsed.entries[entryIdx].dsize = outBuf.length;
      payloads.push(compressLike(entry, outBuf));
      changedFiles++;
      applied += fileApplied;
      widened += fileWidened;
    }
    // Fontes sintéticas (corpo menor) pedidas pelo alargamento: entram no res_font_new.fonts.
    if (fontDefsIdx >= 0 && widenCtx.newFontDefs.length) {
      const entry = parsed.entries[fontDefsIdx];
      try {
        const raw = readEntry(srcPath, entry);
        const dec = decodeText(raw);
        let txt = dec.text;
        const add = widenCtx.newFontDefs.map((r) => `\t<font ${r}/>`).join("\n");
        txt = /<\/fonts>/i.test(txt) ? txt.replace(/<\/fonts>/i, `${add}\n</fonts>`) : `${txt}\n${add}`;
        const outBuf = Buffer.concat([dec.bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(txt, dec.encoding === "utf-8" ? "utf8" : "utf8")]);
        parsed.entries[fontDefsIdx].dsize = outBuf.length;
        payloads[fontDefsIdx] = compressLike(entry, outBuf);
        changedFiles++;
      } catch (e) { report.warnings.push({ file: "res_font_new.fonts", error: e.message }); }
    }
    if (!changedFiles) { report.packages.push({ file: pkgFile, changed: false }); continue; }
    const finalPayloads = payloads.map((p, i) => {
      if (p) return p;
      // copia o payload original byte a byte (sem recomprimir)
      const e = parsed.entries[i];
      const fd = fs.openSync(srcPath, "r");
      try {
        const b = Buffer.alloc(e.csize);
        if (e.csize) fs.readSync(fd, b, 0, e.csize, e.off);
        return b;
      } finally { fs.closeSync(fd); }
    });
    const outBuf = buildPackage(parsed, finalPayloads);
    const outPath = path.join(pkgOutDir, pkgFile);
    if (!dryRun) fs.writeFileSync(outPath, outBuf);
    report.packages.push({
      file: pkgFile, changed: true, filesChanged: changedFiles, recordsApplied: applied,
      controlsWidened: widened, out: dryRun ? "(dryRun)" : outPath,
      size: outBuf.length, md5: md5(outBuf), originalSize: fs.statSync(srcPath).size,
    });
    report.totals.filesChanged += changedFiles;
    report.totals.recordsApplied += applied;
    report.totals.controlsWidened += widened;
    report.totals.bytesWritten += outBuf.length;
  }
  if (!dryRun) {
    fs.writeFileSync(path.join(outDir, "build_report.json"), JSON.stringify(report, null, 1), "utf8");
    if (report.widenReport.length) {
      fs.writeFileSync(path.join(outDir, "ui_widen_report.json"), JSON.stringify(report.widenReport, null, 1), "utf8");
    }
  }
  return report;
}

function main() {
  const args = process.argv.slice(2);
  const get = (name, def = "") => { const i = args.indexOf(name); return i >= 0 ? (args[i + 1] ?? def) : def; };
  const projectSlug = get("--project", "wushu-chronicles-2");
  const pkgs = get("--packages") ? get("--packages").split(",").map((s) => s.trim()).filter(Boolean) : [];
  const report = buildProject({
    projectSlug, packages: pkgs,
    widenUI: !args.includes("--no-widen-ui"), dryRun: args.includes("--dry-run"),
  });
  console.log(JSON.stringify({
    ok: true, project: projectSlug, translations: report.translations,
    widenUI: report.widenUI, totals: report.totals,
    packages: report.packages.map((p) => ({ file: p.file, changed: p.changed, filesChanged: p.filesChanged, recordsApplied: p.recordsApplied, controlsWidened: p.controlsWidened, size: p.size, md5: p.md5 })),
    warnings: report.warnings.length,
  }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
