#!/usr/bin/env node
/**
 * Adapter Flexi 3.0 — pacotes `.package` PCK0 (v16 desta instalação).
 *
 * Layout (índice em texto claro, payload zstd ou cru):
 *   header 20 B: "PCK0" | u16 version | u32 patchVersion | u8 flag1 |
 *                u32 totalFiles @0x0b | u32 indexSize/dataOffset @0x0f | u8 flag2
 *   entrada: u16 recLen | u64 offset | u32 dsize | u32 csize | 7 B data/hora |
 *            u16 flag | nome NUL-terminado (ASCII/GBK); recLen = 27 + len(nome) + 1
 *   payload: zstd quando csize != dsize; cru quando csize == dsize.
 *
 * Uso:
 *   node scripts/flexi-package.mjs probe <arquivo.package>
 *   node scripts/flexi-package.mjs list <arquivo.package> [regex]
 *   node scripts/flexi-package.mjs extract <arquivo.package> <dirSaida> [regex]
 *   node scripts/flexi-package.mjs selftest
 *
 * Como lib: parsePackage(file), readEntry(file, entry), buildPackage(parsed, payloads).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pathToFileURL } from "node:url";

export const MAGIC = "PCK0";
export const HEADER_SIZE = 20;
const REC_FIXED = 27;

export function parseHeader(buf) {
  if (buf.length < HEADER_SIZE || buf.toString("latin1", 0, 4) !== MAGIC) {
    throw new Error("não é um pacote PCK0");
  }
  return {
    header: Buffer.from(buf.subarray(0, HEADER_SIZE)),
    version: buf.readUInt16LE(4),
    patchVersion: buf.readUInt32LE(6),
    flag1: buf.readUInt8(10),
    totalFiles: buf.readUInt32LE(0x0b),
    indexSize: buf.readUInt32LE(0x0f),
    flag2: buf.readUInt8(0x13),
  };
}

/** Lê cabeçalho + índice de um `.package` (não carrega payloads). */
export function parsePackage(file) {
  const fd = fs.openSync(file, "r");
  try {
    const h = Buffer.alloc(HEADER_SIZE);
    fs.readSync(fd, h, 0, HEADER_SIZE, 0);
    const head = parseHeader(h);
    const idxLen = Math.max(0, head.indexSize - HEADER_SIZE);
    const idx = Buffer.alloc(idxLen);
    if (idxLen) fs.readSync(fd, idx, 0, idxLen, HEADER_SIZE);
    const entries = [];
    let pos = 0;
    for (let i = 0; i < head.totalFiles; i++) {
      if (pos + 2 > idx.length) break;
      const recLen = idx.readUInt16LE(pos);
      if (recLen < REC_FIXED || pos + recLen > idx.length) break;
      const off = Number(idx.readBigUInt64LE(pos + 2));
      const dsize = idx.readUInt32LE(pos + 10);
      const csize = idx.readUInt32LE(pos + 14);
      const date = Buffer.from(idx.subarray(pos + 18, pos + 25));
      const flag = idx.readUInt16LE(pos + 25);
      const nameBuf = idx.subarray(pos + 27, pos + recLen);
      const z = nameBuf.indexOf(0);
      const name = nameBuf.subarray(0, z < 0 ? undefined : z).toString("latin1");
      entries.push({ name, off, dsize, csize, date, flag, recLen });
      pos += recLen;
    }
    return { ...head, entries, idxLen: pos, file };
  } finally {
    fs.closeSync(fd);
  }
}

/** Lê e descomprime o payload de uma entrada. */
export function readEntry(file, entry) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(entry.csize);
    if (entry.csize) fs.readSync(fd, buf, 0, entry.csize, entry.off);
    if (entry.csize === entry.dsize) return buf;
    try {
      return zlib.zstdDecompressSync(buf, { maxOutputLength: Math.max(entry.dsize * 2, 1 << 26) });
    } catch {
      return zlib.zstdDecompressSync(buf);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Comprime no mesmo modo da entrada original (zstd se era zstd, cru se cru). */
export function compressLike(entry, data) {
  if (entry.csize === entry.dsize) return Buffer.from(data);
  return zlib.zstdCompressSync(data);
}

/**
 * Monta o pacote: ordem das entradas preservada, offsets recalculados,
 * bytes de data/hora/flag mantidos. `payloads[i]` já vem comprimido.
 */
export function buildPackage(parsed, payloads) {
  if (!Array.isArray(payloads) || payloads.length !== parsed.entries.length) {
    throw new Error("payloads deve ter uma entrada por arquivo do pacote");
  }
  const recs = parsed.entries.map((e, i) => {
    const nameLen = Buffer.byteLength(e.name, "latin1") + 1;
    return { ...e, recLen: REC_FIXED + nameLen, csize: payloads[i].length, dsize: e.dsize };
  });
  let idxLen = HEADER_SIZE;
  for (const r of recs) idxLen += r.recLen;
  const header = Buffer.from(parsed.header);
  header.writeUInt32LE(recs.length, 0x0b);
  header.writeUInt32LE(idxLen, 0x0f);
  const parts = [header];
  let cur = idxLen;
  recs.forEach((r, i) => {
    const rec = Buffer.alloc(r.recLen);
    rec.writeUInt16LE(r.recLen, 0);
    rec.writeBigUInt64LE(BigInt(cur), 2);
    rec.writeUInt32LE(r.dsize, 10);
    rec.writeUInt32LE(r.csize, 14);
    (r.date || Buffer.alloc(7)).copy(rec, 18, 0, 7);
    rec.writeUInt16LE(r.flag || 0, 25);
    rec.write(r.name, 27, "latin1");
    parts.push(rec);
    cur += payloads[i].length;
  });
  parts.push(...payloads);
  return Buffer.concat(parts);
}

/** Confere o pacote gerado relendo cada entrada e comparando com `expect`. */
export function verifyPackage(file, expect = null) {
  const parsed = parsePackage(file);
  let ok = 0, bad = 0;
  for (let i = 0; i < parsed.entries.length; i++) {
    const e = parsed.entries[i];
    try {
      const data = readEntry(file, e);
      if (data.length !== e.dsize) { bad++; continue; }
      if (expect && expect[i] && !data.equals(expect[i])) { bad++; continue; }
      ok++;
    } catch { bad++; }
  }
  return { entries: parsed.entries.length, ok, bad, version: parsed.version };
}

export function normName(name) {
  return String(name || "").replace(/\\/g, "/");
}

function cli() {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === "probe") {
    const p = parsePackage(args[0]);
    console.log(JSON.stringify({ file: args[0], version: p.version, patchVersion: p.patchVersion, files: p.entries.length, indexSize: p.indexSize, idxLen: p.idxLen + HEADER_SIZE }));
  } else if (cmd === "list") {
    const re = args[1] ? new RegExp(args[1], "i") : null;
    const p = parsePackage(args[0]);
    for (const e of p.entries) if (!re || re.test(normName(e.name))) console.log(`${e.dsize}\t${e.csize}\t${normName(e.name)}`);
  } else if (cmd === "extract") {
    const [pkg, outDir, reSrc] = args;
    const re = reSrc ? new RegExp(reSrc, "i") : null;
    const p = parsePackage(pkg);
    let n = 0;
    for (const e of p.entries) {
      if (re && !re.test(normName(e.name))) continue;
      const out = path.join(outDir, normName(e.name));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, readEntry(pkg, e));
      n++;
    }
    console.log(`extraídos=${n}`);
  } else if (cmd === "selftest") {
    // Round-trip sintético: índice + zstd + cru.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flexi-"));
    const a = Buffer.from("texto cru", "utf8");
    const b = Buffer.from("texto comprimido ".repeat(50), "utf8");
    const h = Buffer.alloc(HEADER_SIZE);
    h.write(MAGIC, 0, "latin1"); h.writeUInt16LE(16, 4); h.writeUInt32LE(1, 6); h.writeUInt8(0, 10);
    h.writeUInt32LE(2, 0x0b); h.writeUInt8(0, 0x13);
    const mk = (name, data, comp) => ({ name, dsize: data.length, csize: comp.length, date: Buffer.alloc(7), flag: 0 });
    const names = ["a.txt", "b.txt"];
    const payloads = [a, compressLike({ csize: 1, dsize: 1 }, b)];
    const ent = [mk(names[0], a, payloads[0]), mk(names[1], b, payloads[1])];
    // monta um falso parsed para usar buildPackage
    let idxLen = HEADER_SIZE;
    for (const e of ent) idxLen += REC_FIXED + Buffer.byteLength(e.name, "latin1") + 1;
    h.writeUInt32LE(idxLen, 0x0f);
    const fake = { header: h, entries: ent };
    const out = path.join(dir, "t.package");
    fs.writeFileSync(out, buildPackage(fake, payloads));
    const r = verifyPackage(out, [a, b]);
    const p = parsePackage(out);
    const ok = r.ok === 2 && r.bad === 0 && p.version === 16 && p.entries.length === 2;
    fs.rmSync(dir, { recursive: true, force: true });
    console.log(ok ? "selftest ok" : `selftest FALHOU ${JSON.stringify(r)}`);
    if (!ok) process.exit(1);
  } else {
    console.error("uso: flexi-package.mjs probe|list|extract|selftest ...");
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cli();
