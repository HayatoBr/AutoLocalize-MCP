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
import { pathToFileURL } from "node:url";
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

/** Calcula e aplica o alargamento das caixas de texto de um XML de skin. */
export function widenSkinXml(text, cfg = {}, fileName = "") {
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
    if (!hasText && !entOk) continue;
    if (nameLower && skipRe.test(nameLower) && !hasText) continue;
    const oldW = Number(props.Width.value);
    if (!Number.isFinite(oldW) || oldW <= 0) continue;
    if (oldW < minWidth) continue;
    let f = factor;
    for (const [pat, val] of Object.entries(overrides)) {
      try { if (new RegExp(pat, "i").test(`${ctrl.name}|${ctrl.entity}`)) f = Number(val) || factor; } catch { /* ignora */ }
    }
    const delta = Math.round(oldW * (f - 1));
    if (delta <= 0) continue;
    let newW = oldW + delta;
    // Limite: largura do primeiro ancestral que comporta o controle (contêineres
    // como GroupBox às vezes têm Width menor que o filho e não cortam o texto).
    let bound = 0;
    for (let anc = ctrl.parent; anc; anc = anc.parent) {
      const aw = widthOf(anc);
      if (aw >= oldW) { bound = aw; break; }
    }
    if (bound > 0 && newW > bound - 4) newW = Math.max(oldW, Math.round(bound - 4));
    const realDelta = newW - oldW;
    if (realDelta <= 0) continue;
    const anchor = props.HAnchor ? props.HAnchor.value.toLowerCase() : "";
    const minA = props.HAnchorMin ? Number(props.HAnchorMin.value) : null;
    const maxA = props.HAnchorMax ? Number(props.HAnchorMax.value) : null;
    const centered = anchor.includes("center") || (minA === 0.5 && maxA === 0.5);
    const rightAnchored = anchor.includes("right");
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
    changes.push({ control: ctrl.name, entity: ctrl.entity, oldWidth: oldW, newWidth: newW, factor: f, hasText });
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
      if (p.value === String(ed.value)) continue;
      edits.push({ start: p.start, end: p.end, value: String(ed.value) });
      changes.push({ control: ctrl.name, entity: ctrl.entity, edit: `${ed.prop}=${ed.value}`, hasText: Boolean(ctrl.prop.Text || ctrl.prop.HtmlText) });
    }
  }
  edits.sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of edits) out = out.slice(0, e.start) + e.value + out.slice(e.end);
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
    const payloads = [];
    let changedFiles = 0;
    let applied = 0;
    let widened = 0;
    for (let entryIdx = 0; entryIdx < parsed.entries.length; entryIdx++) {
      const entry = parsed.entries[entryIdx];
      const relFile = relFileOf(entry.name);
      const kind = surfaceKind(relFile);
      const isSkin = /^res\/skin\/.*\.xml$/i.test(relFile);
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
        const w = widenSkinXml(text, widenCfg, relFile);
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
