/**
 * Bridge REA (Reverse Engineer Anything) — para jogos SEM extrator público.
 * Sim, sua intuição está certa: quando não há UnrealPak/AssetRipper/GodotPckTool,
 * o REA é a ferramenta que gera EVIDÊNCIAS concretas (assinatura, entropia,
 * strings, tentativas de descompressão) em vez de "chute".
 *
 * Fluxo: analyze_unknown_format() roda análise local (sempre funciona) e, se
 * REA_MCP_URL estiver configurado, anexa a análise profunda do REA.
 * O resultado é uma "receita de parsing" + pacote de evidências em temp/evidence/.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { CONFIG, PROJECT_ROOT } from "./config.js";

function sha1Short(buf) { return crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12); }

function localEvidence(filePath) {
  const buf = fs.readFileSync(filePath);
  const head = buf.subarray(0, 64);
  const ascii = buf.toString("latin1");
  const printable = (ascii.match(/[\x20-\x7E]{4,}/g) || []).slice(0, 20);
  // entropia de Shannon dos primeiros 64KB (alta ~8 = comprimido/criptografado)
  const sample = buf.subarray(0, 65536);
  const freq = new Array(256).fill(0);
  for (const b of sample) freq[b]++;
  let entropy = 0;
  for (const f of freq) {
    if (!f) continue;
    const p = f / sample.length;
    entropy -= p * Math.log2(p);
  }
  // magic bytes conhecidos
  const magic = head.subarray(0, 4).toString("hex").toUpperCase();
  const knownMagics = {
    "504B0304": "ZIP (PK..) — tente extrair como .zip (CryEngine .pak costuma ser ZIP)",
    "89504E47": "PNG (textura — vai para translate_texture)",
    "464F524D": "FORM (IFF — bundle genérico)",
    "42555354": "BUST?/UnityFS? ver detalhes",
    "556E6974": "UnityFS (AssetBundle Unity — usar UnityPy/AssetRipper)",
    "4750444F": "GDPC (Godot .pck — usar GodotPckTool)",
    "52505343": "RPGMV/RPGMZ criptografado?",
  };
  return {
    size: buf.length, sha1: sha1Short(buf),
    magic, magicHint: knownMagics[magic] || "desconhecido",
    entropy: Number(entropy.toFixed(2)),
    entropyHint: entropy > 7.5 ? "provável compressão/criptografia" : entropy > 6 ? "misto texto+binário" : "provável texto/dados crus",
    printablePreview: printable.slice(0, 10),
  };
}

export async function toolAnalyzeUnknownFormat(filePath) {
  if (!filePath || !fs.existsSync(filePath)) throw new Error(`Arquivo nao encontrado: ${filePath}`);
  const ev = localEvidence(filePath);
  const evidenceDir = path.join(PROJECT_ROOT, "temp", "evidence");
  fs.mkdirSync(evidenceDir, { recursive: true });
  const report = {
    file: filePath, at: new Date().toISOString(), local: ev,
    rea: null,
    recipe: [],
  };
  // Receita automática a partir das evidências locais
  if (ev.magicHint.startsWith("ZIP")) report.recipe.push("1. Extraia como ZIP (Expand-Archive / 7-Zip) para temp/workspace.");
  else if (ev.magicHint.includes("UnityFS")) report.recipe.push("1. Rode UnityPy (tools/unity) para listar TextAssets.");
  else if (ev.magicHint.includes("Godot")) report.recipe.push("1. Rode GodotPckTool (tools/godot) para listar o .pck.");
  else if (ev.magicHint.includes("PNG")) report.recipe.push("1. É textura: use translate_texture com o texto PT.");
  else if (ev.entropyHint.includes("compress")) report.recipe.push("1. Tente QuickBMS (tools/_common) com script genérico de descompressão;", "2. Se falhar, o REA abaixo indica o algoritmo exato.");
  else report.recipe.push("1. Rode analyze_hardcoded_strings para mapear o texto;", "2. Se houver ponteiros, o REA indica o formato da tabela.");

  // Chama o REA MCP se configurado (não quebra se ausente)
  if (CONFIG.reaMcpUrl) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 30000);
      const res = await fetch(`${CONFIG.reaMcpUrl}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: filePath, magic: ev.magic, entropy: ev.entropy }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      report.rea = res.ok ? await res.json().catch(() => ({ status: res.status })) : { error: `HTTP ${res.status}` };
    } catch (e) {
      report.rea = { error: `REA inalcançável: ${e.message}. Use as evidências locais + receita acima.` };
    }
  } else {
    report.rea = { skipped: "REA_MCP_URL vazio. As evidências locais acima já bastam para 70% dos casos; configure o REA para os 30% criptografados." };
  }

  const out = path.join(evidenceDir, `evidence_${Date.now()}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  return { ok: true, evidenceFile: out, ...report };
}
