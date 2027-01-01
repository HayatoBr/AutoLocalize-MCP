#!/usr/bin/env node
/**
 * Flexi 3.0 — reempacota um `.package` trocando arquivos por versões corrigidas
 * (usado pelas fontes PT-BR: `res_1.package` com os TTF sem acento quebrado).
 *
 * Uso:
 *   node scripts/flexi-font-build.mjs --orig <res_1.package> --patched <dir> --out <pkg>
 *
 * `--patched` tem a mesma árvore relativa extraída (ex.: `01_client/res/font/sgktjw.ttf`).
 * Entradas sem arquivo correspondente em `--patched` são copiadas byte a byte.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { parsePackage, compressLike, buildPackage, verifyPackage, normName } from "./flexi-package.mjs";

const md5 = (b) => crypto.createHash("md5").update(b).digest("hex");

export function injectFiles({ orig, patchedDir, out }) {
  const parsed = parsePackage(orig);
  const payloads = [];
  const replaced = [];
  const srcFd = fs.openSync(orig, "r");
  try {
    for (let i = 0; i < parsed.entries.length; i++) {
      const e = parsed.entries[i];
      const name = normName(e.name).replace(/^\/+/, "");
      const cand = path.join(patchedDir, name);
      let file = fs.existsSync(cand) ? cand : null;
      if (!file && name.toLowerCase().endsWith(".ttf")) {
        // o pacote tem `font/x.ttf` e `fonts/x.ttf`: tenta o irmão pelo basename
        const base = path.basename(name).toLowerCase();
        const dir = path.join(patchedDir, path.dirname(name));
        if (fs.existsSync(dir)) {
          const hit = fs.readdirSync(dir).find((f) => f.toLowerCase() === base);
          if (hit) file = path.join(dir, hit);
        }
      }
      if (file) {
        const buf = fs.readFileSync(file);
        parsed.entries[i].dsize = buf.length;
        payloads.push(compressLike(e, buf));
        replaced.push({ name, size: buf.length, md5: md5(buf) });
        continue;
      }
      const b = Buffer.alloc(e.csize);
      if (e.csize) fs.readSync(srcFd, b, 0, e.csize, e.off);
      payloads.push(b);
    }
  } finally {
    fs.closeSync(srcFd);
  }
  const outBuf = buildPackage(parsed, payloads);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, outBuf);
  const ver = verifyPackage(out);
  return { out, size: outBuf.length, md5: md5(outBuf), replaced, verify: ver };
}

function main() {
  const args = process.argv.slice(2);
  const get = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : ""; };
  const orig = get("--orig"), patchedDir = get("--patched"), out = get("--out");
  if (!orig || !patchedDir || !out) {
    console.error("uso: node scripts/flexi-font-build.mjs --orig <pkg> --patched <dir> --out <pkg>");
    process.exit(2);
  }
  const r = injectFiles({ orig, patchedDir, out });
  console.log(JSON.stringify({ ok: true, out: r.out, size: r.size, md5: r.md5,
    replaced: r.replaced.map((x) => `${x.name} (${x.size} B)`), verify: r.verify }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
