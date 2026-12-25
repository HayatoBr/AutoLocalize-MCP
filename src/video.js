/** Tool `translate_video` (30ª): tira a legenda queimada e coloca a PT-BR.
 *
 * Chama `scripts/video/video_pipeline.py`. Motor padrão `band` (tarja opaca
 * #0A0A0C com o texto PT-BR, Pillow + ffmpeg, sem GPU); `lama` e `propainter`
 * ficam como inpainting por IA legado (exigem CUDA). Etapas: frames → OCR
 * temporal → tradução → tarja/inpainting → render/remux, com
 * `logs/progress.json` + HUD nativos. Toda a validação de parâmetro vive aqui
 * para o teste offline não precisar de GPU, rede ou vídeo real. Regra
 * fundamental do modo `band` (validada no vídeo real): nenhum resquício da
 * legenda original pode aparecer — o pipeline confere `validate_band_coverage`
 * (bbox original dentro da tarja em todo cue) antes de renderizar e aborta se
 * alguma tarja deixaria o texto antigo de fora.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { PROJECT_ROOT } from "./config.js";
import { projectContext, touchProject, registerProjectTool } from "./project-manager.js";
import { logEvent } from "./logger.js";

// `.unt` é o vídeo do jogo (contêiner ASF com WMV3/WMA, igual a `.asf`/`.wmv`).
const VIDEO_EXTS = [".mp4", ".webm", ".mkv", ".bik", ".avi", ".mov",
  ".unt", ".asf", ".wmv"];

export function pickPythonVideo() {
  const candidatos = [
    path.join(PROJECT_ROOT, "tools", "env", "Scripts", "python.exe"),
    path.join(PROJECT_ROOT, "tools", "env", "bin", "python"),
    path.join(PROJECT_ROOT, ".venv", "Scripts", "python.exe"),
    "python",
  ];
  for (const c of candidatos) {
    if (c === "python") return c;
    if (fs.existsSync(c)) return c;
  }
  return "python";
}

/** Normaliza e valida os parâmetros da tool (puro: o teste chama direto). */
export function validateVideoOptions(a = {}) {
  const videoPath = String(a.videoPath || "").trim();
  if (!videoPath) throw new Error("videoPath é obrigatório.");
  const ext = path.extname(videoPath).toLowerCase();
  if (!VIDEO_EXTS.includes(ext)) {
    throw new Error(`extensão não suportada: ${ext || "(sem extensão)"} (use ${VIDEO_EXTS.join(" | ")}).`);
  }
  const roi = a.roiBottomRatio == null ? 0.35 : Number(a.roiBottomRatio);
  if (!Number.isFinite(roi) || roi <= 0 || roi > 1) {
    throw new Error(`roiBottomRatio inválido: ${a.roiBottomRatio} (entre 0 (exclusivo) e 1.0).`);
  }
  const subvideo = a.subvideoLength == null ? 30 : Math.round(Number(a.subvideoLength));
  if (!Number.isFinite(subvideo) || subvideo < 10 || subvideo > 200) {
    throw new Error(`subvideoLength inválido: ${a.subvideoLength} (10 a 200 quadros; 30 é o padrão seguro para 8 GB).`);
  }
  // `band` = tarja opaca (padrão); `lama`/`propainter` = inpainting legado.
  // `videoMode` é aceito como apelido de `inpaintEngine`.
  const engineInformado = a.inpaintEngine || a.videoMode;
  const engine = String(engineInformado || "band").toLowerCase();
  if (!["band", "lama", "propainter"].includes(engine)) {
    throw new Error(`inpaintEngine inválido: ${engineInformado} (use band | lama | propainter).`);
  }
  const fontSize = a.fontSize == null || a.fontSize === 0 ? 0 : Math.round(Number(a.fontSize));
  if (fontSize && (fontSize < 12 || fontSize > 200)) {
    throw new Error(`fontSize inválido: ${a.fontSize} (12 a 200; vazio calcula pela altura).`);
  }
  // Avisos de VRAM (RTX 2060 Super, 8 GB): o motor `band` não usa GPU; LaMa e
  // ProPainter rodam em CUDA e dependem de ROI recortada, FP16 e segmentos curtos.
  const vramNotes = [];
  if (engine === "band") {
    vramNotes.push("inpaintEngine=band: tarja opaca (Pillow + ffmpeg), não usa GPU/VRAM.");
  } else {
    vramNotes.push(`inpaintEngine=${engine} usa CUDA em GPU de 8 GB (RTX 2060 Super): mantenha `
      + "roiBottomRatio 0.35, FP16 ligado no pipeline e subvideoLength curto.");
    if (subvideo > 48) {
      vramNotes.push(`subvideoLength=${subvideo} > 48 pode estourar 8 GB de VRAM em 1080p; reduza o valor ou aumente roiBottomRatio.`);
    }
  }
  return {
    videoPath: path.resolve(videoPath),
    projectSlug: a.projectSlug ? String(a.projectSlug) : "",
    sourceLang: a.sourceLang ? String(a.sourceLang) : "",
    roiBottomRatio: roi,
    subvideoLength: subvideo,
    inpaintEngine: engine,
    fontSize,
    reuseAss: a.reuseAss ? path.resolve(String(a.reuseAss)) : "",
    vramNotes,
    dryRun: a.dryRun === true,
  };
}

export function toolTranslateVideo(opts = {}) {
  const o = validateVideoOptions(opts);
  if (!fs.existsSync(o.videoPath)) throw new Error(`vídeo não encontrado: ${o.videoPath}`);
  const ctx = projectContext(o.projectSlug || undefined);
  // Sem projeto ativo o contexto devolve slug null: o pipeline precisa de um nome
  // para a pasta de trabalho (`projects/<slug>/04_textures/video_work/...`).
  const slug = ctx.slug || "video";
  const idioma = o.sourceLang || ctx.meta?.sourceLang || "zh";
  if (o.inpaintEngine !== "band") {
    // A tarja opaca não usa rede neural; LaMa/ProPainter são os créditos legados.
    try {
      registerProjectTool(slug, { name: "ProPainter", author: "sczhou", stage: "04_textures" });
    } catch { /* crédito é acessório: nunca derruba o lote */ }
  }

  const script = path.join(PROJECT_ROOT, "scripts", "video", "video_pipeline.py");
  const args = [script, "--video", o.videoPath, "--slug", slug,
    "--roi-ratio", String(o.roiBottomRatio),
    "--subvideo-length", String(o.subvideoLength),
    "--inpaint-engine", o.inpaintEngine,
    "--lang", idioma === "zh" ? "ch" : idioma];
  if (o.fontSize) args.push("--font-size", String(o.fontSize));
  if (o.reuseAss) args.push("--reuse-ass", o.reuseAss);
  if (o.dryRun) args.push("--dry-run");

  const r = spawnSync(pickPythonVideo(), args, {
    encoding: "utf8", cwd: PROJECT_ROOT, timeout: 24 * 3600 * 1000,
    env: { ...process.env },
  });
  // O pipeline imprime o JSON de resultado com `indent=1` (varias linhas):
  // parseia o stdout completo e, se houver ruido antes, tenta a ultima linha.
  const bruto = (r.stdout || "").trim();
  let resultado = null;
  try { resultado = JSON.parse(bruto); } catch { resultado = null; }
  if (!resultado) {
    const saida = (bruto.split("\n").pop() || "").trim();
    try { resultado = JSON.parse(saida); } catch { resultado = null; }
  }
  if (r.status !== 0 || !resultado?.ok) {
    const detalhe = ((r.stderr || "") + (r.stdout || "")).slice(-800);
    logEvent(slug, {
      stage: "04_textures", severity: "error", code: "E_VIDEO_FAILED",
      target: { file: o.videoPath },
      message: `translate_video falhou (exit ${r.status}): ${detalhe.slice(-300)}`,
      suggested_action: "Rodar `python scripts/video/setup_propainter.py --selftest` e conferir ffmpeg/PaddleOCR.",
    });
    throw new Error(`translate_video falhou (exit ${r.status}): ${detalhe.slice(-400)}`);
  }
  logEvent(slug, {
    stage: "04_textures", severity: "info", code: "I_VIDEO_TRANSLATED",
    target: { file: o.videoPath },
    message: `Legenda queimada trocada (${resultado.engine || o.inpaintEngine}) em ${resultado.blocks} bloco(s)`
      + `${resultado.frames ? `, ${resultado.frames} frame(s)` : ""}`
      + `${resultado.output ? ` → ${path.basename(resultado.output)}` : " (dryRun)"}.`,
  });
  touchProject(slug);
  return {
    ok: true, project: slug, ...o, ...resultado,
    nextReminder: "Confira transições/fade, áudio e overlay em 04_textures/videos; no motor band rode "
      + "`scripts/video/check_band_residual.py --work-dir <video_work>` e refaça o build se o vídeo for do jogo.",
  };
}
