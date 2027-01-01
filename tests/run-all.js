/** Testes locais: tools originais + P0 + pipeline interno de texturas (sem GPU/rede). */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const { CONFIG } = await import("../src/config.js");
const tools = await import("../src/tools.js");
const tex = await import("../src/textures.js");
const engines = await import("../src/engines.js");
const textkit = await import("../src/textkit.js");
const rea = await import("../src/rea.js");
// Nenhum teste pode abrir a janela do HUD: o tracker/scripts respeitam esta env
// (e `npm test` também marca npm_lifecycle_event=test).
process.env.AUTOLOCALIZE_NO_HUD = "1";
let pass = 0;
const ok = (name) => { pass++; console.log(`PASS ${name}`); };
// Estado limpo: uma execucao abortada no meio deixa projetos de teste para tras
// (o que faria "created" virar false na proxima rodada).
for (const e of fs.readdirSync(path.join(root, "projects"), { withFileTypes: true })) {
  if (e.isDirectory() && /^(test-.*|jogo-[ab]|detect|review)-\d+$/.test(e.name)) {
    fs.rmSync(path.join(root, "projects", e.name), { recursive: true, force: true });
  }
}
// Mesma limpeza para camadas de teste (engines/qa_rules e fixtures promovidas).
for (const base of ["engines", path.join("tests", "fixtures")]) {
  const dir = path.join(root, base);
  if (!fs.existsSync(dir)) continue;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() && /^(qa-test|adapter-test|engine-test)-\d+$/.test(e.name)) {
      fs.rmSync(path.join(dir, e.name), { recursive: true, force: true });
    }
  }
}
// 1. pipeline interno: resolve scripts/textures sem executar modelo pesado
{
  const info = tex.textureToolInfo();
  assert(info.internal === true, "pipeline deve ser interno");
  assert(info.entry.endsWith("texture_pipeline.py"), info.entry);
  assert(info.batch.endsWith("batch_processor.py"), info.batch);
  assert(fs.existsSync(path.join(root, "scripts", "textures", "comfy_inpaint_workflow.json")));
  assert(fs.existsSync(path.join(root, "scripts", "textures", "ocr_and_style.py")));
  assert(fs.existsSync(path.join(root, "scripts", "textures", "setup_comfy_models.py")));
  ok(`texturas internas: resolve scripts (${info.pythonFound ? "venv ok" : "venv ausente, usa python do PATH"})`);
}
// 1b. pipeline interno: valida entradas sem chamar Python pesado
{
  assert.throws(() => tex.toolTranslateTexture("relativo.png", "Portuguese (Brazil)"), /absoluto/);
  assert.throws(() => tex.toolImportCanvaTexture("C:/nao-existe.png", "C:/nao-existe2.png"), /não encontrado|nao encontrado/i);
  assert.throws(() => tex.toolTextureGlossaryValidate("C:/manifesto-inexistente.json"), /não encontrado|nao encontrado|Manifesto/i);
  ok("texturas internas: validacao de entradas");
}
// 2. extract zip roundtrip
{
  const dir = path.join(root, "temp", "test-extract");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "hello.txt"), "ola");
  const zip = path.join(root, "temp", "teste.zip");
  const { spawnSync } = await import("node:child_process");
  spawnSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${dir}\\*' -DestinationPath '${zip}' -Force`]);
  const out = path.join(root, "temp", "test-out");
  fs.rmSync(out, { recursive: true, force: true });
  const r = tools.toolExtractArchive(zip, out);
  assert(r.ok && fs.existsSync(path.join(out, "hello.txt")));
  ok("extract_archive (.zip)");
}
// 3. analyze strings
{
  const exe = path.join(root, "temp", "fake.exe");
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("START_GAME_OPTIONS_MENU_PT", "ascii"), Buffer.from([0, 0])]));
  const r = tools.toolAnalyzeHardcodedStrings(exe);
  assert(r.strings.some((s) => s.preview.includes("START_GAME")));
  assert(/^0x[0-9A-F]+$/.test(r.strings[0].offset_hex));
  ok("analyze_hardcoded_strings (offsets hex)");
}
// 4. build patch
{
  const work = path.join(root, "temp", "test-out");
  const outZip = path.join(root, "temp", "mod_pt.zip");
  const r = tools.toolBuildPatch(work, outZip, "zip");
  assert(r.ok && fs.existsSync(outZip));
  ok("build_translation_patch (.zip)");
}
// 5. config: pipeline interno (Comfy), sem defaults externos
{
  assert(!("textureToolDir" in CONFIG) && !("textureToolPython" in CONFIG), "vars externas devem ter sumido do config");
  assert(CONFIG.comfyDir && CONFIG.comfyUrl.startsWith("http"), JSON.stringify({ comfyDir: CONFIG.comfyDir, comfyUrl: CONFIG.comfyUrl }));
  assert(CONFIG.comfyGpu === true && CONFIG.comfyManageServer === true, "GPU + ciclo por chamada ligados por padrão");
  assert(["auto", "force", "keep"].includes(CONFIG.comfyShutdown), CONFIG.comfyShutdown);
  assert(CONFIG.textureDefaultLanguage.includes("Portugu"));
  assert(!("comfyHost" in CONFIG), "comfyHost deveria ter sido removido do config");
  ok("config: texturas 100% internas (COMFYUI_DIR/URL)");
}
// 6. P0: detect_engine (fake unity)
{
  const fake = path.join(root, "temp", "fake-unity");
  fs.rmSync(fake, { recursive: true, force: true });
  fs.mkdirSync(fake, { recursive: true });
  fs.writeFileSync(path.join(fake, "globalgamemanagers"), "x");
  fs.writeFileSync(path.join(fake, "UnityPlayer.dll"), "x");
  const r = engines.toolDetectEngine(fake);
  assert(r.engine === "unity", `esperava unity, veio ${r.engine}`);
  ok("detect_engine (unity)");
}
// 7. P0: placeholders protegidos na traducao
{
  const { protected: p, tokens } = textkit.protectPlaceholders("Use {0} to open <color=red>%s</color>");
  assert(!p.includes("{0}") && tokens.includes("{0}"));
  const back = textkit.restorePlaceholders(p, tokens);
  assert(back.includes("{0}") && back.includes("%s"));
  ok("placeholders: protect/restore");
}
// 8. P0: glossario
{
  const r = textkit.applyGlossary("Drink a Potion, Dragonborn");
  assert(r.text.includes("Poção"), `glossario nao aplicou: ${r.text}`);
  assert(r.text.includes("Dragonborn"));
  ok("apply_glossary (Potion->Poção, nome próprio intacto)");
}
// 9. P0: validate_patch
{
  const dir = path.join(root, "temp", "test-validate");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ok.txt"), "Linha 1\nLinha 2\nLinha 3");
  fs.writeFileSync(path.join(dir, "quebrado.txt"), "<color>sem fechar\nLinha 2\nLinha 3");
  // projeto descartável: a fila de revisão não pode cair no projeto ativo do usuário
  const pm = await import("../src/project-manager.js");
  const tslug = `test-validate-${process.pid}`;
  pm.createProject({ name: "Validate", slug: tslug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", tslug, "language_pack.json"));
  const r = textkit.toolValidatePatch(dir, { projectSlug: tslug });
  assert(!r.ok && r.issues.some((i) => i.kind === "tag-mismatch"));
  ok("validate_patch (detecta tag quebrada)");
}
// 10. REA: evidencia local sem servidor
{
  const f = path.join(root, "temp", "fake-unk.bin");
  fs.writeFileSync(f, Buffer.concat([Buffer.from("PK\x03\x04"), Buffer.from("hello world game data ".repeat(50))]));
  const r = await rea.toolAnalyzeUnknownFormat(f);
  assert(r.ok && r.local.magic === "504B0304");
  assert(fs.existsSync(r.evidenceFile));
  ok("analyze_unknown_format (evidencia ZIP local)");
}
// 11. Guards do Gedonia: clean_map nunca traduz identificadores
{
  const { clean, dropped } = textkit.cleanMap({
    "MediumStr__x66_z87.unity": "MediumStr__x66_z87..unity",
    "AnimationPlayableAsset of Trot": "X",
    "small healing potion": "pocao pequena de cura",
  });
  assert(!("MediumStr__x66_z87.unity" in clean) && dropped["MediumStr__x66_z87.unity"] === "scene-coords");
  assert(clean["small healing potion"] === "pocao pequena de cura");
  assert(textkit.coverageCheck({ types: ["MonoBehaviour"] }).warns.length >= 2);
  assert(textkit.coverageCheck({ types: textkit.UNITY_TEXT_TYPES, levelFiles: true, cleanMap: true, smokeTest: true }).ok);
  ok("clean_map + coverageCheck (licoes do Gedonia)");
}
// 12. smoke: parser de Player.log (puro, sem jogo)
{
  const { parsePlayerLog } = await import("../src/smoke.js");
  const bad = parsePlayerLog("Initialize engine version: 2019.4.20f1\nThe file 'X/sharedassets0.assets' is corrupted!\nCrash!!!\n  at Streamer.PrepareScenesArray ()");
  assert(!bad.ok && bad.corruptedFiles.length === 1 && bad.streamerFail && bad.crashes === 1);
  const good = parsePlayerLog("Initialize engine version: 2019.4.20f1\nCompleted reload");
  assert(good.ok && good.engineInit.includes("2019.4"));
  ok("parsePlayerLog (corrupted/streamer/crash vs limpo)");
}
// 13. detect_engine Unity retorna checklist de cobertura
{
  const gedoniaDir = "F:/SteamLibrary/steamapps/common/Gedonia";
  if (!fs.existsSync(gedoniaDir)) { ok("detect_engine Unity + unityCoverage (SKIP: jogo-exemplo ausente)"); }
  else {
    const r = engines.toolDetectEngine(gedoniaDir);
    assert(r.engine === "unity" && Array.isArray(r.unityCoverage?.surfaces) && r.unityCoverage.guards.length >= 3);
    ok("detect_engine Unity + unityCoverage");
  }
}
// 14. modelo único texto+visão qwen3-vl-8b-gpu (sem modo CPU; LLM_MODEL força override)
{
  const guide = await import("../src/translation-guide.js");
  const cfg = await import("../src/config.js");
  const llmFile = JSON.parse(fs.readFileSync(path.join(root, "config", "llm.json"), "utf8"));
  assert.strictEqual(llmFile.model, "qwen3-vl-8b-gpu", `config/llm.json: ${JSON.stringify(llmFile)}`);
  assert(!("mode" in llmFile) && !("models" in llmFile), "config/llm.json ainda tem modo CPU");
  assert(!("resolveLlmMode" in cfg) && !("normalizeLlmMode" in cfg) && !("LLM_MODE" in cfg) && !("LLM_MODE" in guide), "modo CPU ainda exportado");
  const expected = "qwen3-vl-8b-gpu";
  assert(guide.TRANSLATE_MODEL === expected, `modelo errado: ${guide.TRANSLATE_MODEL}`);
  assert(CONFIG.translateModel === expected, `config fora: ${CONFIG.translateModel}`);
  assert(CONFIG.llmModel === expected && guide.VISION_MODEL === expected, `${CONFIG.llmModel}/${guide.VISION_MODEL}`);
  assert(guide.UI_MODEL === expected && guide.GLOSSARY_MODEL === expected, `${guide.UI_MODEL}/${guide.GLOSSARY_MODEL}`);
  assert(cfg.resolveLlmModel({}) === expected && cfg.resolveLlmModel({ LLM_MODE: "cpu" }) === expected, "modo CPU ainda aceito");
  assert(cfg.resolveLlmModel({ LLM_MODEL: "outro-modelo" }) === "outro-modelo");
  ok("modelo único qwen3-vl-8b-gpu (config + guia; sem modo CPU; LLM_MODEL força override)");
}
// 15. prompt anti-literal com regras PT-BR + notas por idioma
{
  const guide = await import("../src/translation-guide.js");
  for (const lang of ["en", "zh", "es", "ja"]) {
    const p = guide.buildTranslationPrompt(["Hello"], { sourceLang: lang, glossary: [{ source: "Potion", target: "Poção" }] });
    assert(p.includes("Potion => Poção"), `glossário ausente (${lang})`);
    assert(/palavra por palavra|calque/i.test(p), `regra anti-literal ausente (${lang})`);
    assert(p.includes("[1] Hello"), `numeração ausente (${lang})`);
  }
  const g = guide.buildGlossaryPrompt(["Dragonborn", "Save Game"], { sourceLang: "en" });
  assert(g.includes("JSON array ONLY") && g.includes("Dragonborn"));
  ok("prompt anti-literal EN/ZH/ES/JA + glossário no prompt");
}
// 16. candidatos a glossário (heurística local, sem rede)
{
  const guide = await import("../src/translation-guide.js");
  const c = guide.buildGlossaryCandidates(["Dragonborn", "Dragonborn", "Save Game", "Save Game", "ok", "{0} vars", "a"], { minCount: 2 });
  const terms = c.map((x) => x.term);
  assert(terms.includes("Dragonborn") && terms.includes("Save Game"), `candidatos: ${terms}`);
  assert(!terms.some((t) => t.includes("{0}")), "placeholder não pode virar glossário");
  ok("buildGlossaryCandidates (frequência + filtro técnico)");
}
// 17. QA literalidade: calque/PT-PT/inglês residual/placeholder (puro, sem rede)
{
  const guide = await import("../src/translation-guide.js");
  const cal = guide.checkLiteralness("That works here", "Isso vai fazer sentido aqui");
  assert(cal.some((i) => i.kind === "calque"), `calque não detectado: ${JSON.stringify(cal)}`);
  const pt = guide.checkLiteralness("Save", "Guarde no ecrã");
  assert(pt.some((i) => i.kind === "pt-pt"), `PT-PT não detectado: ${JSON.stringify(pt)}`);
  const en = guide.checkLiteralness("Press Start", "Press Start para jogar");
  assert(en.some((i) => i.kind === "english-leftover"), `inglês residual não detectado`);
  const ph = guide.checkLiteralness("Use {0} now", "Use agora");
  assert(ph.some((i) => i.kind === "placeholder-mismatch"), `placeholder não detectado`);
  const clean = guide.checkLiteralness("You found a potion", "Você encontrou uma poção");
  assert(clean.length === 0, `falso positivo: ${JSON.stringify(clean)}`);
  ok("checkLiteralness (calque/PT-PT/residual/placeholder)");
}
// 18. tons por jogo entram no prompt (fallback neutro)
{
  const guide = await import("../src/translation-guide.js");
  assert(guide.SUPPORTED_TONES.includes("souls") && guide.SUPPORTED_TONES.includes("comedia"));
  const p = guide.buildTranslationPrompt(["Rest now"], { tone: "souls" });
  assert(p.includes("TOM DO JOGO (souls"), "bloco de tom ausente");
  const fallback = guide.buildTranslationPrompt(["Hi"], { tone: "inexistente" });
  assert(fallback.includes("TOM DO JOGO (neutro"), "tom inválido deveria cair em neutro");
  ok("tons (souls/jrpg/comedia/terror/neutro + fallback)");
}
// 19. validate_patch acusa divergência de glossário
{
  const dir = path.join(root, "temp", "test-gloss-div");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "div.txt"), "Drink a Potion to heal\nLinha 2\nLinha 3");
  // glossário explícito: com projeto ativo o padrão seria o glossário do projeto
  // (vazio até a revisão humana), e este teste é sobre divergência, não resolução.
  const pmG = await import("../src/project-manager.js");
  const gslug = `test-gloss-div-${process.pid}`;
  pmG.createProject({ name: "Gloss Div", slug: gslug, activate: false });
  const glossOpts = { glossaryPath: path.join(root, "glossary.json"), projectSlug: gslug };
  const r = textkit.toolValidatePatch(dir, glossOpts);
  assert(!r.ok && r.issues.some((i) => i.kind === "glossary-divergence" && i.detail.includes("Poção")), `issues: ${JSON.stringify(r.issues)}`);
  fs.writeFileSync(path.join(dir, "div.txt"), "Beba uma Poção para curar\nLinha 2\nLinha 3");
  const r2 = textkit.toolValidatePatch(dir, glossOpts);
  assert(r2.ok, `falso positivo: ${JSON.stringify(r2.issues)}`);
  // memoria de traducao / relatorio de QA nao sao texto entregavel (pacote real)
  fs.writeFileSync(path.join(dir, "translation_memory.json"), JSON.stringify([{ source: "Continue", translation: "Continue" }]));
  fs.writeFileSync(path.join(dir, "qa_report.json"), JSON.stringify({ note: "上传" }));
  const r3 = textkit.toolValidatePatch(dir, glossOpts);
  assert(r3.ok && !r3.issues.length, `artefato interno vazou para a validacao: ${JSON.stringify(r3.issues)}`);
  fs.rmSync(path.join(dir, "translation_memory.json"), { force: true });
  fs.rmSync(path.join(dir, "qa_report.json"), { force: true });
  ok("validate_patch (glossary-divergence + artefatos internos ignorados)");
}
// 20. glossário de texturas interno + workflow LaMa válido (sem GPU/rede)
{
  const ext = await import("../src/textures.js");
  const c = ext.textureGlossaryCandidates(["Warning", "Warning", "Danger", "Danger", "ok", "{0}"], { minCount: 2 });
  const terms = c.map((x) => x.term);
  assert(terms.includes("Warning") && terms.includes("Danger"));
  assert.throws(() => ext.toolTextureGlossaryValidate("C:/manifesto-inexistente.json"), /não encontrada|não encontrado|Manifesto/i);
  const wf = JSON.parse(fs.readFileSync(path.join(root, "scripts", "textures", "comfy_inpaint_workflow.json"), "utf8"));
  assert(wf["3"]?.class_type === "LaMaInpainting", `workflow sem LaMaInpainting: ${wf["3"]?.class_type}`);
  assert(wf["1"]?.class_type === "LoadImage" && wf["4"]?.class_type === "SaveImage");
  assert(!JSON.stringify(wf).includes("translate_game_texture") && !JSON.stringify(wf).includes("TEXTURE_TOOL"));
  ok("textureGlossaryCandidates + workflow LaMa (sem OCR/rede)");
}
// 20b. gate anti-sobreposição: render sem limpeza validada BLOQUEIA (sem GPU)
{
  const { spawnSync } = await import("node:child_process");
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  const pys = [venv, "py", "python3", "python"].filter((p, i) => i === 0 ? fs.existsSync(p) : true);
  let py = null;
  for (const cand of pys) {
    const t = cand === "py" ? spawnSync(cand, ["-3", "--version"], { encoding: "utf8" }) : spawnSync(cand, ["--version"], { encoding: "utf8" });
    if (t.status === 0) { py = cand; break; }
  }
  assert(py, "sem python para o teste do gate");
  const baseArgs = py === "py" ? ["-3"] : [];
  // Gate 1: validate_clean com zero polígonos é limpo (nada a provar).
  const r1 = spawnSync(py, [...baseArgs, "-c", "import sys;sys.path.insert(0,'scripts/textures');import ocr_and_style as o;import json;print(json.dumps(o.validate_clean('x.png',[])))"], { encoding: "utf8", cwd: root });
  assert(r1.status === 0, `validate_clean falhou: ${(r1.stderr || r1.stdout || "").slice(0, 300)}`);
  assert(JSON.parse(r1.stdout.trim().split("\n").pop()).clean === true);
  // Gate 2: render_translation sem clean_validated=true levanta RESIDUAL_TEXT e NÃO desenha.
  const code = ["import sys", "sys.path.insert(0,'scripts/textures')", "from texture_pipeline import render_translation", "try:", " render_translation('clean.png',None,['Oi'],[[0,0,10,10]],{},'out.png',clean_validated=False)", "except RuntimeError as e:", " print('BLOQUEADO:'+str(e)[:40])", "else:", " print('FALHA: desenhou sem validacao')"].join("\n");
  const r2 = spawnSync(py, [...baseArgs, "-c", code], { encoding: "utf8", cwd: root });
  assert(r2.status === 0, `gate falhou: ${(r2.stderr || r2.stdout || "").slice(0, 300)}`);
  assert((r2.stdout || "").includes("BLOQUEADO:RESIDUAL_TEXT"), `gate não bloqueou: ${(r2.stdout || r2.stderr || "").slice(0, 200)}`);
  ok("gate anti-sobreposição (render bloqueado sem clean validado)");
}
// 20c. comfy_server: flags de GPU + sessão manage=False NÃO sobe processo (sem GPU)
{
  const { spawnSync } = await import("node:child_process");
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  let py = null;
  for (const cand of [venv, "py", "python3", "python"]) {
    if (cand === venv && !fs.existsSync(venv)) continue;
    const t = cand === "py" ? spawnSync(cand, ["-3", "--version"], { encoding: "utf8" }) : spawnSync(cand, ["--version"], { encoding: "utf8" });
    if (t.status === 0) { py = cand; break; }
  }
  assert(py, "sem python para o teste do comfy_server");
  const baseArgs = py === "py" ? ["-3"] : [];
  const code = ["import sys, json", "sys.path.insert(0,'scripts/textures')", "import comfy_server as cs",
    "cmd = cs.build_launch_cmd('C:/ComfyUI', 'http://127.0.0.1:8188', gpu=True)",
    "with cs.comfy_session(url='http://127.0.0.1:9', manage=False) as s:",
    "    sess = {'managed': s.get('managed'), 'started_by_us': s.get('started_by_us')}",
    "print(json.dumps({'gpu_flag': '--gpu-only' in cmd, 'port': '8188' in cmd, 'no_autolaunch': '--disable-auto-launch' in cmd, 'no_preview': 'none' in cmd, 'session': sess}))"].join("\n");
  const r = spawnSync(py, [...baseArgs, "-c", code], { encoding: "utf8", cwd: root, timeout: 30000 });
  assert(r.status === 0, `comfy_server falhou: ${(r.stderr || r.stdout || "").slice(0, 300)}`);
  const o = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(o.gpu_flag && o.port && o.no_autolaunch && o.no_preview, JSON.stringify(o));
  assert(o.session.managed === false && o.session.started_by_us === false, `manage=False não pode subir: ${JSON.stringify(o.session)}`);
  ok("comfy_server (GPU flags + sessão sem spawn)");
}
// 21. plan_extraction: inventário classifica superfícies e ordena passos
{
  const plan = await import("../src/extract-plan.js");
  const fake = path.join(root, "temp", "fake-game", "Game_Data");
  fs.rmSync(path.join(root, "temp", "fake-game"), { recursive: true, force: true });
  fs.mkdirSync(fake, { recursive: true });
  for (const f of ["sharedassets0.assets", "resources.assets", "level0", "game.dll"]) fs.writeFileSync(path.join(fake, f), "x");
  const r = plan.toolPlanExtraction(path.join(root, "temp", "fake-game"));
  assert(r.bySurface["unity-data"] >= 1 && r.bySurface["unity-level"] === 1, JSON.stringify(r.bySurface));
  assert(r.steps.some((s) => s.tool.startsWith("extract levels")), "passo de levels ausente");
  assert(r.steps.some((s) => s.tool.startsWith("sweep_raw_strings")), "passo de sweep ausente");
  assert(r.steps.at(-1).tool === "extraction_coverage", "coverage deve ser o último passo");
  assert(plan.classifyFile("x/level10") === "unity-level" && plan.classifyFile("y/game.EXE") === "exe");
  ok("plan_extraction (inventário + ordem dados->levels->sweep->coverage)");
}
// 22. extraction_coverage: aponta órfãos, zera quando tudo varrido
{
  const plan = await import("../src/extract-plan.js");
  const gdir = path.join(root, "temp", "fake-game");
  const j = path.join(root, "temp", "cov.jsonl");
  const dat = path.join(gdir, "Game_Data");
  fs.writeFileSync(j, JSON.stringify({ file: path.join(dat, "sharedassets0.assets"), lang: "en", text: "Hi" }) + "\n");
  const r1 = plan.toolExtractionCoverage(gdir, [j]);
  assert(!r1.ok && r1.orphansTotal >= 2, `deveria haver órfãos: ${JSON.stringify(r1).slice(0, 200)}`);
  assert(r1.stringsByLang.en === 1);
  const j2 = path.join(root, "temp", "cov2.jsonl");
  fs.writeFileSync(j2, ["sharedassets0.assets", "resources.assets", "level0", "game.dll"].map((f) => JSON.stringify({ file: path.join(dat, f), lang: "en", text: "Hi " + f })).join("\n"));
  const r2 = plan.toolExtractionCoverage(gdir, [j2]);
  assert(r2.ok && r2.orphansTotal === 0, JSON.stringify(r2).slice(0, 200));
  ok("extraction_coverage (órfãos -> 100%)");
}
// 23. unity-extract: mantém UI single-word, filtra técnico, langs zh/ja/es
{
  const { spawnSync } = await import("node:child_process");
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  if (!fs.existsSync(venv)) { ok("unity-extract (SKIP: venv ausente)"); }
  else {
    const code = "import json,importlib.util;" +
      "spec=importlib.util.spec_from_file_location('ux','scripts/unity-extract.py');ux=importlib.util.module_from_spec(spec);spec.loader.exec_module(ux);" +
      "keep,lang_of=ux.keep,ux.lang_of;" +
      "print(json.dumps({'keep_Options':keep('Options'),'keep_quit':keep('quit'),'drop_SaveGame':keep('SaveGame')," +
      "'drop_scene':keep('MediumStr__x66_z87.unity'),'zh':lang_of('保存'),'ja':lang_of('オプション'),'es':lang_of('¡Hola!'),'en':lang_of('Hello')}))";
    const r = spawnSync(venv, ["-c", code], { encoding: "utf8" });
    assert(r.status === 0, `venv falhou: ${(r.stderr || "").slice(0, 300)}`);
    const o = JSON.parse(r.stdout.trim().split("\n").pop());
    assert(o.keep_Options && o.keep_quit, JSON.stringify(o));
    assert(!o.drop_SaveGame && !o.drop_scene, JSON.stringify(o));
    assert(o.zh === "zh" && o.ja === "ja" && o.es === "es" && o.en === "en", JSON.stringify(o));
    ok("unity-extract (single-word + técnico + zh/ja/es)");
  }
}
// 24. raw-strings-sweep: acha UTF-8 e UTF-16LE em binário qualquer (stdlib)
{
  const { spawnSync } = await import("node:child_process");
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  const pys = [venv, "py", "python3", "python"].filter((p, i) => i === 0 ? fs.existsSync(p) : true);
  let py = null;
  for (const c of pys) {
    const t = c === "py" ? spawnSync(c, ["-3", "--version"], { encoding: "utf8" }) : spawnSync(c, ["--version"], { encoding: "utf8" });
    if (t.status === 0) { py = c; break; }
  }
  if (!py) { ok("raw-strings-sweep (SKIP: sem python)"); }
  else {
    const bin = path.join(root, "temp", "fake-sweep.bin");
    const u16 = Buffer.from("Quit Game", "utf16le");
    fs.writeFileSync(bin, Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from("Press Start to continue", "utf8"), Buffer.from([0, 0, 255]), u16]));
    const out = path.join(root, "temp", "sweep.jsonl");
    const args = py === "py" ? ["-3", path.join("scripts", "raw-strings-sweep.py"), bin, "--out", out] : [path.join("scripts", "raw-strings-sweep.py"), bin, "--out", out];
    const r = spawnSync(py, args, { encoding: "utf8", cwd: root });
    assert(r.status === 0, `sweep falhou: ${(r.stderr || r.stdout || "").slice(0, 300)}`);
    const texts = fs.readFileSync(out, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    assert(texts.some((t) => t.text.includes("Press Start")), JSON.stringify(texts).slice(0, 200));
    assert(texts.some((t) => t.encoding === "utf-16le" && t.text.includes("Quit")), JSON.stringify(texts).slice(0, 200));
    ok("raw-strings-sweep (UTF-8 + UTF-16LE, sem UnityPy)");
  }
}
// 25. projetos isolados: estrutura 01..06 + project.json + glossário-semente
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-proj-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const r = pm.createProject({ name: "Test Game", slug, gameDir: "F:/fake-game", engine: "unity", sourceLang: "en", tone: "souls", activate: false });
  assert(r.ok && r.slug === slug);
  for (const key of ["projectJson", "statusMd", "extracted", "glossaries", "translated", "original", "clean", "pt", "checkpoints", "review", "build"]) {
    assert(fs.existsSync(r.paths[key]), `faltando ${key}`);
  }
  const meta = JSON.parse(fs.readFileSync(r.paths.projectJson, "utf8"));
  assert(meta.name === "Test Game" && meta.slug === slug && meta.engine === "unity" && meta.tone === "souls" && meta.createdAt && meta.updatedAt, JSON.stringify(meta));
  const draft = JSON.parse(fs.readFileSync(r.paths.glossaryDraft, "utf8"));
  assert(Array.isArray(draft.entries) && draft.entries.some((e) => e.source === "Save" && e.target === "Salvar"), "rascunho sem a semente compartilhada");
  const gl = JSON.parse(fs.readFileSync(r.paths.glossary, "utf8"));
  assert(Array.isArray(gl.entries) && gl.entries.length === 0, "glossário aprovado deve nascer vazio (revisão humana)");
  const tg = JSON.parse(fs.readFileSync(r.paths.textureGlossary, "utf8"));
  assert(tg.Settings === "Configurações" && tg.HP === "HP", JSON.stringify(tg).slice(0, 120));
  assert(pm.slugify("Gujian 3 — Ação") === "gujian-3-acao", pm.slugify("Gujian 3 — Ação"));
  ok("project_create (estrutura 01..06 + project.json + glossário semente)");
}
// 26. isolamento: dois projetos não compartilham revisão, traduções nem glossário
{
  const pm = await import("../src/project-manager.js");
  const a = `test-iso-a-${process.pid}`, b = `test-iso-b-${process.pid}`;
  for (const s of [a, b]) {
    fs.rmSync(path.join(root, "projects", s), { recursive: true, force: true });
    pm.createProject({ name: s, slug: s, activate: false });
  }
  pm.addNeedsReview(a, { type: "texture", path: "ui_menu.png", original: "ui_menu.png", reason: "residual-text" });
  pm.addNeedsReview(b, { type: "text", path: "translations.jsonl", original: "Hello", reason: "calque" });
  const ra = pm.readNeedsReview(a), rb = pm.readNeedsReview(b);
  assert(ra.items.length === 1 && ra.items[0].type === "texture" && ra.items[0].path === "ui_menu.png", JSON.stringify(ra.items));
  assert(rb.items.length === 1 && rb.items[0].type === "text" && rb.items[0].original === "Hello", JSON.stringify(rb.items));
  const pathsA = pm.projectPaths(a);
  fs.writeFileSync(path.join(pathsA.translated, "translations.jsonl"), '{"source":"Hi","translation":"Oi"}\n');
  assert(pm.projectSummary(a).translatedStrings === 1 && pm.projectSummary(b).translatedStrings === 0);
  const gA = JSON.parse(fs.readFileSync(pathsA.glossary, "utf8"));
  gA.entries.push({ source: "Qi", target: "Qi", translate: false });
  fs.writeFileSync(pathsA.glossary, JSON.stringify(gA));
  assert(pm.projectSummary(a).glossaryEntries === pm.projectSummary(b).glossaryEntries + 1, "glossário vazou entre projetos");
  ok("isolamento (fila de revisão + traduções + glossário por projeto)");
}
// 27. projeto ativo (_active.json) + fallback legado temp/workspace
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-active-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Ativo", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const prev = pm.readActiveSlug();
  pm.setActiveProject(slug);
  assert(pm.readActiveSlug() === slug);
  assert(pm.toolProjectList().active === slug);
  const ctx = pm.projectContext();
  assert(ctx.slug === slug && ctx.legacy === false && ctx.dirs.pt.endsWith(path.join("04_textures", "pt")));
  // modo legado só existe SEM projeto ativo — limpa antes (o usuário pode ter um ativo).
  pm.clearActive();
  const legacy = pm.projectContext();
  assert(legacy.legacy === true && legacy.slug === null && legacy.dirs.pt === path.join(CONFIG.workspaceDir, "textures-pt"));
  if (prev && pm.projectExists(prev)) pm.setActiveProject(prev);
  ok("projeto ativo (_active.json) + fallback temp/workspace");
}
// 28. espelho Python: mesmos caminhos e mesma semente de glossário
{
  const { spawnSync } = await import("node:child_process");
  const pm = await import("../src/project-manager.js");
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  let py = null;
  for (const cand of [venv, "py", "python3", "python"]) {
    if (cand === venv && !fs.existsSync(venv)) continue;
    const t = cand === "py" ? spawnSync(cand, ["-3", "--version"], { encoding: "utf8" }) : spawnSync(cand, ["--version"], { encoding: "utf8" });
    if (t.status === 0) { py = cand; break; }
  }
  assert(py, "sem python para o espelho project_paths");
  const base = py === "py" ? ["-3"] : [];
  const slug = `test-py-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Py Mirror", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const r = spawnSync(py, [...base, path.join("scripts", "project_paths.py"), "--project", slug, "--json"], { encoding: "utf8", cwd: root });
  assert(r.status === 0, (r.stderr || r.stdout).slice(0, 300));
  const out = JSON.parse(r.stdout.trim().split("\n").pop());
  const js = pm.projectPaths(slug);
  for (const k of ["extracted", "glossary", "textureGlossary", "translated", "original", "clean", "pt", "checkpoints", "needsReview", "build"]) {
    assert(path.resolve(out.paths[k]) === path.resolve(js[k]), `${k}: py=${out.paths[k]} js=${js[k]}`);
  }
  // Semente: Python lê projects/_shared/shared_glossary.json (fonte única, sem lista duplicada).
  const seedCode = "import sys,json;sys.stdout.reconfigure(encoding='utf-8');sys.path.insert(0,'scripts');import project_paths as p;print(json.dumps(p.load_shared_glossary(),ensure_ascii=False))";
  const seed = spawnSync(py, [...base, "-c", seedCode], { encoding: "utf8", cwd: root });
  assert(seed.status === 0, `load_shared_glossary falhou: ${(seed.stderr || seed.stdout).slice(0, 300)}`);
  const pyEntries = JSON.parse(seed.stdout.trim().split("\n").pop());
  const jsEntries = pm.loadSharedGlossary();
  assert(pyEntries.length > 0 && pyEntries.length === jsEntries.length, `tamanho divergiu: py=${pyEntries.length} js=${jsEntries.length}`);
  for (let i = 0; i < pyEntries.length; i++) {
    assert(pyEntries[i].source === jsEntries[i].source && pyEntries[i].target === jsEntries[i].target,
      `entrada ${i} divergiu: py=${pyEntries[i].source}=>${pyEntries[i].target} js=${jsEntries[i].source}=>${jsEntries[i].target}`);
  }
  // Python não pode manter a lista nem escrever STATUS.md (só o JS escreve).
  const pySrc = fs.readFileSync(path.join(root, "scripts", "project_paths.py"), "utf8");
  assert(!pySrc.includes("SHARED_GLOSSARY_SEED"), "python nao pode duplicar a semente");
  assert(!/def write_status/.test(pySrc), "so o JS escreve STATUS.md");
  // STATUS.md: JS escreve; --status do Python é read-only e os contadores batem.
  const dirs = pm.projectPaths(slug);
  fs.writeFileSync(path.join(dirs.extracted, "u.jsonl"), '{"file":"x","text":"Hi"}\n');
  pm.writeProjectStatus(slug);
  const before = fs.readFileSync(dirs.statusMd, "utf8");
  const st = spawnSync(py, [...base, path.join("scripts", "project_paths.py"), "--project", slug, "--status"], { encoding: "utf8", cwd: root });
  assert(st.status === 0, `--status falhou: ${(st.stderr || st.stdout).slice(0, 300)}`);
  const pyStatus = JSON.parse(st.stdout.trim());
  assert(fs.readFileSync(dirs.statusMd, "utf8") === before, "python nao pode reescrever STATUS.md");
  const jsSummary = pm.projectSummary(slug);
  for (const k of ["extractedStrings", "glossaryEntries", "translatedStrings", "texturesPt", "reviewOpen"]) {
    assert(pyStatus.summary[k] === jsSummary[k], `${k}: py=${pyStatus.summary[k]} js=${jsSummary[k]}`);
  }
  ok("project_paths.py (semente do _shared + STATUS.md só no JS, conteúdo igual)");
}
// 29. project_status gera STATUS.md; build e glossário de textura usam o projeto
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-status-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const created = pm.createProject({ name: "Status Game", slug, engine: "unity", activate: false });
  fs.writeFileSync(path.join(created.paths.extracted, "u.jsonl"), '{"file":"x","text":"Hi"}\n{"file":"x","text":"Bye"}\n');
  fs.writeFileSync(path.join(created.paths.translated, "strings.jsonl"), '{"source":"Hi","translation":"Oi"}\n');
  const st = pm.toolProjectStatus(slug);
  assert(st.ok && fs.existsSync(st.statusPath));
  const md = fs.readFileSync(st.statusPath, "utf8");
  assert(md.includes("Status Game") && md.includes("01_extracted") && md.includes("2 strings"), md.slice(0, 300));
  assert(st.summary.extractedStrings === 2 && st.summary.glossaryEntries === 0, JSON.stringify(st.summary));
  const zip = tools.toolBuildPatch(null, null, "zip", slug);
  assert(zip.ok && zip.project === slug && path.resolve(zip.out) === path.resolve(path.join(created.paths.build, "mod_pt.zip")), JSON.stringify(zip));
  assert(fs.existsSync(zip.out));
  const manifest = path.join(root, "temp", "manifesto-proj.json");
  fs.writeFileSync(manifest, JSON.stringify([{ source_png: path.join(root, "temp", "fake-proj.png") }]));
  const gv = tex.toolTextureGlossaryValidate(manifest, { projectSlug: slug });
  assert(gv.project === slug && path.resolve(gv.glossaryPath) === path.resolve(created.paths.textureGlossary), JSON.stringify(gv));
  ok("project_status (STATUS.md) + build/glossário na pasta do projeto");
}
// 30. init_project / select_project / list_projects (ativos + contagens)
{
  const pm = await import("../src/project-manager.js");
  const toolsMod = await import("../src/tools.js");
  const a = `jogo-a-${process.pid}`, b = `jogo-b-${process.pid}`;
  const gameA = path.join(root, "temp", "gameA");
  const gameB = path.join(root, "temp", "gameB");
  fs.mkdirSync(gameA, { recursive: true });
  fs.mkdirSync(gameB, { recursive: true });
  for (const s of [a, b]) fs.rmSync(path.join(root, "projects", s), { recursive: true, force: true });
  const ra = toolsMod.toolInitProject({ gameDir: gameA, projectName: `Jogo A ${process.pid}`, sourceLang: "en", tone: "jrpg" });
  assert(ra.ok && ra.created && ra.slug === a && ra.activated, JSON.stringify(ra).slice(0, 300));
  const draft = JSON.parse(fs.readFileSync(ra.paths.glossaryDraft, "utf8"));
  assert(draft.entries.some((e) => e.source === "New Game" && e.target === "Novo Jogo"), "draft sem termos base");
  assert(JSON.parse(fs.readFileSync(ra.paths.glossary, "utf8")).entries.length === 0, "aprovado deve nascer vazio");
  const rb = toolsMod.toolInitProject({ gameDir: gameB, projectName: `Jogo B ${process.pid}` });
  assert(rb.slug === b && rb.activated && pm.readActiveSlug() === b);
  const list = toolsMod.toolListProjects();
  const ea = list.projects.find((p) => p.slug === a), eb = list.projects.find((p) => p.slug === b);
  assert(list.active === b && ea && eb, JSON.stringify(list.projects).slice(0, 400));
  assert(typeof ea.extractedStrings === "number" && typeof ea.texturesDone === "number" && typeof ea.reviewOpen === "number", JSON.stringify(ea));
  const sel = toolsMod.toolSelectProject(a);
  assert(sel.active === a && sel.project.name === `Jogo A ${process.pid}`, JSON.stringify(sel).slice(0, 300));
  assert(sel.statusMd.includes("Jogo A") && typeof sel.status.extractedStrings === "number", "STATUS.md/resumo ausente");
  ok("init_project / select_project / list_projects (ativo + resumo + contagens)");
}
// 31. detect_engine + projectSlug registra/atualiza project.json
{
  const fake = path.join(root, "temp", "fake-unity-proj");
  fs.rmSync(fake, { recursive: true, force: true });
  fs.mkdirSync(fake, { recursive: true });
  fs.writeFileSync(path.join(fake, "globalgamemanagers"), "x");
  fs.writeFileSync(path.join(fake, "UnityPlayer.dll"), "x");
  const slug = `detect-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const r = engines.toolDetectEngine(fake, slug);
  assert(r.engine === "unity" && r.project?.slug === slug && r.project.created === true, JSON.stringify(r.project));
  const meta = JSON.parse(fs.readFileSync(path.join(root, "projects", slug, "project.json"), "utf8"));
  assert(meta.engine === "unity" && path.resolve(meta.gameDir) === path.resolve(fake), JSON.stringify(meta));
  assert(r.project.active === false, "detect_engine não deve roubar o projeto ativo");
  ok("detect_engine + projectSlug registra project.json");
}
// 32. validate_patch alimenta a fila 05_review/needs_review.json
{
  const pm = await import("../src/project-manager.js");
  const slug = `review-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Review", slug, activate: false });
  fs.writeFileSync(path.join(p.paths.translated, "bad.txt"), "Isso vai fazer sentido aqui\nLinha 2\nLinha 3");
  const r = textkit.toolValidatePatch(null, { projectSlug: slug });
  assert(r.project === slug && r.queued >= 1, JSON.stringify(r.issues).slice(0, 300));
  const q = pm.readNeedsReview(slug).items;
  assert(q.some((i) => i.type === "text" && i.reason === "calque" && i.path.endsWith("bad.txt") && i.original), JSON.stringify(q).slice(0, 400));
  const tr = await import("../src/translate.js");
  const rv = await tr.toolReviewTranslation([{ source: "Save", translation: "Guarde no ecrã" }], { projectSlug: slug });
  // v0.13: severidade — pt-pt é aviso (não bloqueia), mas continua indo para a fila.
  assert(rv.summary.warnings >= 1 && rv.flagged.some((f) => f.issues.some((i) => i.kind === "pt-pt" && i.severity === "warning")), JSON.stringify(rv).slice(0, 400));
  assert(fs.existsSync(path.join(p.paths.translated, "qa_report.json")), "qa_report ausente");
  const q2 = pm.readNeedsReview(slug).items;
  assert(q2.some((i) => i.type === "text" && i.reason.includes("pt-pt")), JSON.stringify(q2).slice(0, 400));
  ok("validate_patch + review_translation alimentam a fila e o qa_report");
}
// 33. translation_memory indexada por sha1: só aprovado, sem duplicar, com lookup
{
  const tr = await import("../src/translate.js");
  const file = path.join(root, "temp", "mem-test.json");
  fs.rmSync(file, { force: true });
  const key = tr.translationMemoryKey("Save Game");
  assert(/^[0-9a-f]{40}$/.test(key), key);
  const r1 = tr.rememberApproved(file, [
    { source: "Save Game", translation: "Salvar Jogo" },
    { source: "Bad", translation: "Ruim" },
  ], new Set([1]));
  assert(r1.added === 1 && r1.updated === 0, JSON.stringify(r1));
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  assert(doc.version === 2 && doc.entries[key]?.translation === "Salvar Jogo" && Object.keys(doc.entries).length === 1, JSON.stringify(doc));
  assert(tr.lookupTranslation(file, "Save Game") === "Salvar Jogo");
  assert(tr.lookupTranslation(file, "Bad") === null, "par reprovado não pode ir para a memória");
  const r2 = tr.rememberApproved(file, [{ source: "Save Game", translation: "Salvar Jogo" }]);
  assert(r2.added === 0 && r2.updated === 0 && Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).entries).length === 1, JSON.stringify(r2));
  ok("translation_memory (sha1 + só aprovado + sem duplicar)");
}
// 34. scripts Python aceitam --project-slug (texturas, sweep e extratores Unity)
{
  const { spawnSync } = await import("node:child_process");
  for (const f of ["scripts/textures/texture_pipeline.py", "scripts/textures/batch_processor.py", "scripts/raw-strings-sweep.py", "scripts/unity-extract-all.py", "scripts/unity-extract.py"]) {
    const src = fs.readFileSync(path.join(root, f), "utf8");
    assert(src.includes("--project-slug"), `${f} sem --project-slug`);
  }
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  let py = null;
  for (const cand of [venv, "py", "python3", "python"]) {
    if (cand === venv && !fs.existsSync(venv)) continue;
    const t = cand === "py" ? spawnSync(cand, ["-3", "--version"], { encoding: "utf8" }) : spawnSync(cand, ["--version"], { encoding: "utf8" });
    if (t.status === 0) { py = cand; break; }
  }
  assert(py, "sem python para o teste de flags");
  const base = py === "py" ? ["-3"] : [];
  const help = spawnSync(py, [...base, "scripts/raw-strings-sweep.py", "--help"], { encoding: "utf8", cwd: root });
  assert(help.status === 0 && help.stdout.includes("--project-slug"), (help.stderr || help.stdout).slice(0, 300));
  ok("scripts Python aceitam --project-slug");
}
// ---- v0.12.0: nucleo visual oficial (mascara poligonal, manchete, perfil, render) ----
const { spawnSync: spawnSyncCore } = await import("node:child_process");
function pythonBin() {
  const venv = path.join(root, "tools", "env", "Scripts", "python.exe");
  const cands = [venv, "py", "python3", "python"].filter((p, i) => (i === 0 ? fs.existsSync(p) : true));
  for (const cand of cands) {
    const t = cand === "py" ? spawnSyncCore(cand, ["-3", "--version"], { encoding: "utf8" }) : spawnSyncCore(cand, ["--version"], { encoding: "utf8" });
    if (t.status === 0) return cand;
  }
  return null;
}
function runPy(code, args = []) {
  const py = pythonBin();
  if (!py) return null;
  const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []), "-c", code, ...args], { encoding: "utf8", cwd: root });
  assert(r.status === 0, `python falhou: ${(r.stderr || r.stdout || "").slice(0, 500)}`);
  return JSON.parse((r.stdout || "").trim().split("\n").pop());
}
// 35. build_mask_refined: arte clara FORA do poligono do OCR fica zerada
{
  const o = runPy([
    "import sys, json",
    "sys.path.insert(0, 'scripts/textures')",
    "import numpy as np",
    "from PIL import Image, ImageDraw",
    "import ocr_and_style as oas",
    "img = Image.new('RGB', (200, 100), (0, 0, 0))",
    "d = ImageDraw.Draw(img)",
    "d.rectangle([0, 10, 40, 90], fill=(255, 255, 255))",
    "d.rectangle([70, 35, 170, 65], fill=(250, 250, 250))",
    "poly = [[60, 25], [180, 25], [180, 75], [60, 75]]",
    "m = np.asarray(oas.build_mask_refined(img, [poly], 9)).astype(np.uint8) > 10",
    "print(json.dumps({'outside': int(m[:, :50].sum()), 'inside': int(m[25:75, 60:180].sum())}))",
  ].join("\n"));
  if (!o) ok("build_mask_refined (SKIP: sem python)");
  else {
    assert(o.outside === 0, `mascara vazou para a ilustracao: ${JSON.stringify(o)}`);
    assert(o.inside > 0, `mascara vazia no texto: ${JSON.stringify(o)}`);
    ok("build_mask_refined (AND poligonal: arte clara fora do OCR fica zerada)");
  }
}
// 36. select_blocks: manchete escolhida, rotulo de selo/emblema preservado
{
  const o = runPy([
    "import sys, json",
    "sys.path.insert(0, 'scripts/textures')",
    "import ocr_and_style as oas",
    "def rec(t, y0, y1):",
    "    return {'text': t, 'conf': 0.9, 'polygon': [[10, y0], [190, y0], [190, y1], [10, y1]]}",
    "recs = [rec('Super Sucesso', 20, 120), rec('Bellatia', 130, 160)]",
    "picked, mode = oas.select_blocks(recs, '')",
    "single, mode1 = oas.select_blocks([recs[0]], '')",
    "by_src, mode2 = oas.select_blocks(recs, 'Bellatia')",
    "print(json.dumps({'texts': [r['text'] for r in picked], 'mode': mode,",
    "                  'single': len(single), 'mode1': mode1,",
    "                  'src': [r['text'] for r in by_src], 'mode2': mode2}))",
  ].join("\n"));
  if (!o) ok("select_blocks (SKIP: sem python)");
  else {
    assert(o.texts.length === 1 && o.texts[0] === "Super Sucesso", JSON.stringify(o));
    assert(o.mode === "dominant-height", JSON.stringify(o));
    assert(o.single === 1 && o.mode1 === "all", JSON.stringify(o));
    assert(o.src.length === 1 && o.src[0] === "Bellatia" && o.mode2 === "source-match", JSON.stringify(o));
    ok("select_blocks (manchete por altura dominante; selo/emblema intocado)");
  }
}
// 37. classify + render_styled_text: perfil detectado e tipografia PT-BR renderizada
{
  const uiPng = path.join(root, "temp", "classify-test.png");
  const outPng = path.join(root, "temp", "styled-out.png");
  const o = runPy([
    "import sys, json",
    "sys.path.insert(0, 'scripts/textures')",
    "import numpy as np",
    "from PIL import Image, ImageDraw",
    "import ocr_and_style as oas",
    "ui = Image.new('RGB', (200, 80), (225, 225, 225))",
    "ui.save(sys.argv[1])",
    "poly = [[50, 15], [150, 15], [150, 65], [50, 65]]",
    "m_ui, metrics_ui = oas.classify(sys.argv[1], ui, [poly], {'_text': 'Novo Jogo', 'font_lum': 30})",
    "art = Image.new('RGB', (200, 80), (0, 0, 0))",
    "ImageDraw.Draw(art).rectangle([60, 25, 140, 60], fill=(250, 240, 200))",
    "art_path = sys.argv[1].replace('classify-test', 'classify-art')",
    "art.save(art_path)",
    "m_art, metrics_art = oas.classify(art_path, art, [poly], {'_text': 'Super Sucesso', 'font_lum': 240})",
    "style = oas.sample_art_style(art_path, oas.build_mask_refined(art, [poly], 6))",
    "info = oas.render_styled_text(art, None, 'Super Sucesso', [10, 10, 190, 70], style, sys.argv[2])",
    "px = np.asarray(Image.open(sys.argv[2]).convert('RGB'))",
    "print(json.dumps({'ui': m_ui, 'ui_std': metrics_ui['bg_std'], 'art': m_art,",
    "                  'art_lum': metrics_art['bg_lum'], 'art_std': metrics_art['bg_std'],",
    "                  'font_px': info['font_px'], 'stroke_px': info['stroke_px'],",
    "                  'expected_stroke': max(2, int(info['font_px'] * 0.042)),",
    "                  'lines': info['lines'], 'lit': int((px.max(axis=2) > 60).sum()),",
    "                  'fill': style['fill'], 'outline': style['outline']}))",
  ].join("\n"), [uiPng, outPng]);
  if (!o) ok("classify + render_styled_text (SKIP: sem python)");
  else {
    assert(o.ui === "ui_clean", `perfil UI errado: ${JSON.stringify(o)}`);
    assert(o.art === "art_title", `perfil arte errado: ${JSON.stringify(o)}`);
    assert(o.font_px > 8 && o.stroke_px === o.expected_stroke, JSON.stringify(o));
    assert(Array.isArray(o.lines) && o.lines.length >= 1, JSON.stringify(o));
    assert(o.lit > 100, `render nao desenhou o PT-BR: ${JSON.stringify(o)}`);
    assert(fs.existsSync(outPng) && fs.existsSync(uiPng.replace("classify-test", "classify-art")));
    ok(`classify + render_styled_text (ui_clean/art_title, contorno ${o.stroke_px}px)`);
  }
}
// 38. gate anti-sobreposicao: degenerate-clean so em arte escura + render bloqueado
{
  for (const f of ["scripts/textures/texture_pipeline.py", "scripts/textures/batch_processor.py"]) {
    assert(fs.readFileSync(path.join(root, f), "utf8").includes("--style-mode"), `${f} sem --style-mode`);
  }
  assert(fs.readFileSync(path.join(root, "src", "textures.js"), "utf8").includes("--style-mode"), "textures.js nao repassa --style-mode");
  const o = runPy([
    "import sys, json",
    "sys.path.insert(0, 'scripts/textures')",
    "import texture_pipeline as tp",
    "dark = {'bg_lum': 8.0, 'bg_std': 3.0}",
    "light = {'bg_lum': 120.0, 'bg_std': 3.0}",
    "deg = {'clean': False, 'method': 'degenerate-clean', 'residual': [{'reason': 'blank-image'}]}",
    "res = {'clean': False, 'method': 'paddleocr-recheck', 'residual': [{'text': 'Success'}]}",
    "out = {'deg_art': tp.accept_gate(deg, 'art_title', dark),",
    "       'deg_phrase': tp.accept_gate(deg, 'art_phrase', dark),",
    "       'deg_ui': tp.accept_gate(deg, 'ui_clean', dark),",
    "       'deg_light': tp.accept_gate(deg, 'art_title', light),",
    "       'residual': tp.accept_gate(res, 'art_title', dark),",
    "       'clean_ok': tp.accept_gate({'clean': True}, 'ui_clean', light)}",
    "blocked = []",
    "for m in ('art_title', 'art_phrase', 'ui_clean'):",
    "    try:",
    "        tp.render_translation('clean.png', None, ['Super Sucesso'], [[0, 0, 10, 10]], {}, 'out.png', clean_validated=False, mode=m)",
    "    except RuntimeError as e:",
    "        blocked.append(str(e).startswith('RESIDUAL_TEXT'))",
    "out['blocked'] = blocked",
    "print(json.dumps(out))",
  ].join("\n"));
  if (!o) ok("gate v0.12.0 (SKIP: sem python)");
  else {
    assert(o.deg_art && o.deg_phrase, `degenerate-clean deveria passar em arte: ${JSON.stringify(o)}`);
    assert(!o.deg_ui, `degenerate-clean nao pode passar em ui_clean: ${JSON.stringify(o)}`);
    assert(!o.deg_light, `degenerate-clean com fundo claro deve bloquear: ${JSON.stringify(o)}`);
    assert(!o.residual, `residual de OCR deve bloquear: ${JSON.stringify(o)}`);
    assert(o.clean_ok);
    assert(o.blocked.length === 3 && o.blocked.every(Boolean), `render sem gate deveria bloquear nos 3 perfis: ${JSON.stringify(o.blocked)}`);
    ok("gate anti-sobreposicao (art bloqueado sem clean + degenerate-clean seguro)");
  }
}
// 39. TextAsset estruturado: XML/CSV/JSON com id + campo (sem UnityPy)
{
  const o = runPy([
    "import sys, json",
    "sys.path.insert(0, 'scripts')",
    "from textasset_structured import build_records, sniff_format",
    "def rec(t, v): return build_records(v, table=t, asset_file='x', path_id=1)",
    "x = rec('x', '<root><item id=\"7\" name=\"Sword\"><desc>Hi</desc></item></root>')",
    "c = rec('c', 'id,title,description\\n3,Potion,Heals 10 HP\\n')",
    "j = rec('j', '{\"items\":[{\"id\":\"9\",\"title\":\"Shield\",\"stats\":{\"def\":5}}]}')",
    "print(json.dumps({'xf': sniff_format('<a/>'), 'cf': sniff_format('id,name\\n1,x\\n'), 'jf': sniff_format('{\"a\":1}'),",
    "  'xid': x[0]['id'], 'xfields': [r['field'] for r in x], 'xnode': x[0]['node'],",
    "  'cid': c[0]['id'], 'cfields': [r['field'] for r in c],",
    "  'jid': j[0]['id'], 'jnum': [r['translatable'] for r in j if r['field'] == 'def'][0],",
    "  'keys': [sorted([r['table'], r['id'], r['node'], r['field']]) for r in x]}))",
  ].join("\n"));
  if (!o) ok("TextAsset estruturado (SKIP: sem python)");
  else {
    assert(o.xf === "xml" && o.cf === "csv" && o.jf === "json", JSON.stringify(o));
    assert(o.xid === "7" && o.xfields.includes("name") && o.xfields.includes("desc"), JSON.stringify(o));
    assert(o.xnode === "root/item[7]" && o.keys.length === 2, JSON.stringify(o));
    assert(o.cid === "3" && o.cfields.includes("description"), JSON.stringify(o));
    assert(o.jid === "9" && o.jnum === false, JSON.stringify(o));
    ok("TextAsset estruturado (XML/CSV/JSON com id + campo + node)");
  }
}
// ---- v0.13.0: pipeline estruturado end-to-end (superfícies -> pivô -> QA -> build) ----
// 40. tabela MonoBehaviour (UITable): parser chave->idioma + patch preservando tamanho
{
  const o = runPy([
    "import sys, struct, json",
    "sys.path.insert(0, 'scripts')",
    "from monobehaviour_table import locate_tabular_tables, records_from_table, patch_table_values",
    "def s(t):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * ((-len(b)) % 4)",
    "rows = b''",
    "for ident, vals in [('ui/ok', ['确定', 'OK']), ('ui/quit', ['退出', 'Quit'])]:",
    "    rows += s(ident) + struct.pack('<II', 0, 0) + struct.pack('<I', len(vals)) + b''.join(s(v) for v in vals) + b'\\x00' * 24",
    "langs = struct.pack('<I', 2) + (s('Chinese (Simplified)') + s('zh-CN') + b'\\x00' * 4) + (s('English') + s('en') + b'\\x00' * 4)",
    "raw = b'\\x00' * 0x38 + struct.pack('<I', 2) + rows + langs + b'\\x00' * 8",
    "p = locate_tabular_tables(raw)",
    "recs = records_from_table('UITable', p, lang='en')",
    "new, rep = patch_table_values(raw, {'ui/ok': 'Ir'})",
    "recs2 = records_from_table('UITable', locate_tabular_tables(new), lang='en')",
    "print(json.dumps({'slots': [x['code'] for x in p['slots']], 'rows': p['count'],",
    "  'fields': sorted({r['field'] for r in recs}), 'texts': [r['text'] for r in recs],",
    "  'parallel': recs[0]['parallel'], 'applied': len(rep['applied']),",
    "  'sameSize': rep['unchangedSize'], 'after': [r['text'] for r in recs2],",
    "  'zhAfter': recs2[0]['parallel']['zh-CN']}))",
  ].join("\n"));
  if (!o) ok("tabela MonoBehaviour (SKIP: sem python)");
  else {
    assert(o.slots.join(",") === "zh-CN,en", JSON.stringify(o));
    assert(o.rows === 2 && o.fields.join(",") === "ui_en", JSON.stringify(o));
    assert(o.texts.join("|") === "OK|Quit", JSON.stringify(o));
    assert(o.parallel["zh-CN"] === "确定" && o.parallel.en === "OK", JSON.stringify(o));
    assert(o.applied === 1 && o.sameSize === true, JSON.stringify(o));
    assert(o.after[0] === "Ir" && o.zhAfter === "确定", JSON.stringify(o));
    ok("tabela MonoBehaviour (chave->idioma, field ui_en, patch do mesmo tamanho)");
  }
}
// 41. extração: MonoBehaviour tabular entra como registro estruturado (sem UnityPy real)
{
  const o = runPy([
    "import sys, struct, json, importlib.util",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('ux', 'scripts/unity-extract.py')",
    "ux = importlib.util.module_from_spec(spec); spec.loader.exec_module(ux)",
    "def s(t):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * ((-len(b)) % 4)",
    "row = s('menu/start') + struct.pack('<II', 0, 0) + struct.pack('<I', 2) + s('开始') + s('Start') + b'\\x00' * 24",
    "row += s('menu/quit') + struct.pack('<II', 0, 0) + struct.pack('<I', 2) + s('退出') + s('Quit') + b'\\x00' * 24",
    "langs = struct.pack('<I', 2) + (s('Chinese') + s('zh-CN') + b'\\x00' * 4) + (s('English') + s('en') + b'\\x00' * 4)",
    "raw = b'\\x00' * 0x38 + struct.pack('<I', 2) + row + langs",
    "class T: name = 'MonoBehaviour'",
    "class Stub:",
    "    type = T(); path_id = 77",
    "    def get_raw_data(self): return raw",
    "    def read(self): return type('D', (), {'m_Name': 'UITable'})()",
    "recs = ux.structured_records(Stub(), 'x.assets', 'en')",
    "print(json.dumps({'n': len(recs), 'table': recs[0]['table'], 'id': recs[0]['id'],",
    "  'field': recs[0]['field'], 'text': recs[0]['text'], 'format': recs[0]['format'],",
    "  'translatable': recs[0]['translatable']}))",
  ].join("\n"));
  if (!o) ok("extração MonoBehaviour (SKIP: sem python)");
  else {
    assert(o.n === 2 && o.table === "UITable" && o.id === "menu/start", JSON.stringify(o));
    assert(o.field === "ui_en" && o.text === "Start" && o.format === "monobehaviour-table", JSON.stringify(o));
    assert(o.translatable === true);
    ok("extração MonoBehaviour tabular (table/id/field ao lado do TextAsset)");
  }
}
// 42. glossário por campo/domínio + aliases + translate:false
{
  const guide = await import("../src/translation-guide.js");
  const records = [
    { text: "Faceless", table: "HeroProperty_en", field: "name", id: "1" },
    { text: "Faceless", table: "Dialog_en", field: "speaker", id: "2" },
    { text: "LB", table: "UITable", field: "keys", id: "ui/lb" },
    { text: "LB", table: "UITable", field: "keys", id: "ui/lb2" },
    { text: "Sword of Dawn", table: "equipment_en", field: "name", id: "9" },
  ];
  const cands = guide.buildGlossaryCandidates(records, { minCount: 2 });
  const faceless = cands.find((c) => c.term === "Faceless");
  const sword = cands.find((c) => c.term === "Sword of Dawn");
  const lb = cands.find((c) => c.term === "LB");
  assert(faceless && faceless.domain === "character", JSON.stringify(cands));
  assert(sword && sword.domain === "item", JSON.stringify(cands));
  assert(lb && lb.domain === "controls" && lb.translateHint === false, JSON.stringify(cands));
  const gpath = path.join(root, "temp", "glossary-alias.json");
  fs.writeFileSync(gpath, JSON.stringify({ entries: [
    { source: "Faceless", target: "Sem Rosto", aliases: ["O Invisível", "Invisivel"], translate: true },
    { source: "Shift", target: "Shift", translate: false },
    { source: "Potion", target: "Poção", translate: true },
  ] }));
  const applied = textkit.applyGlossary("O Invisível usa Potion com Shift", gpath);
  assert(applied.text === "Sem Rosto usa Poção com Shift", applied.text);
  assert(applied.normalized.some((n) => n.alias === "O Invisível"), JSON.stringify(applied));
  const np = guide.buildGlossaryPrompt([{ term: "Faceless", domain: "character", fields: ["name"] }]);
  assert(np.includes("aliases") && np.includes("character") && np.includes("Faceless  [character/name]"), np.slice(0, 300));
  ok("build_glossary segmentado (character/item/controls + aliases + translate:false)");
}
// 43. memória contextual + lotes com irmãos + prompt primário/pivô
{
  const tr = await import("../src/translate.js");
  const guide = await import("../src/translation-guide.js");
  assert(tr.translationMemoryKey("Sombra") !== tr.translationMemoryKey("Sombra", { table: "item_en", field: "name" }));
  assert(tr.translationMemoryKey("Sombra", { table: "a", field: "b" }) === tr.translationMemoryKey("Sombra", { table: "a", field: "b" }));
  const records = [
    { index: 0, table: "eq", id: "1", field: "name", source: "Sword" },
    { index: 1, table: "eq", id: "1", field: "description", source: "A sword." },
    { index: 2, table: "eq", id: "2", field: "name", source: "Shield" },
    { index: 3, table: "eq", id: "3", field: "name", source: "Ring" },
  ];
  const batches = tr.planTranslationBatches(records, { batchSize: 2 });
  assert(batches[0].length === 2 && batches[0].every((r) => r.id === "1"), JSON.stringify(batches.map((b) => b.map((r) => r.field))));
  assert(batches.flat().length === 4);
  const prompt = guide.buildStructuredTranslationPrompt(
    [{ table: "equipment_en", id: "7", field: "name", source: "桃木剑", pivot: "Peach Sword" }],
    { sourceLang: "zh", pivotLang: "en" },
  );
  assert(prompt.includes("桃木剑") && prompt.includes("Peach Sword"), prompt.slice(0, 300));
  assert(/sentido original/i.test(prompt) && /apoio estrutural/i.test(prompt), "prompt sem papéis primário/pivô");
  ok("memória contextual (table+field) + lote com irmãos + prompt primário/pivô");
}
// 44. translate_texts estruturado offline: lotes, retomada e JSONL por campo
{
  const tr = await import("../src/translate.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-tr-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Translate Structured", slug, activate: false });
  const records = [
    { table: "equipment_en", id: "10113", field: "name", source: "Sword of Dawn" },
    { table: "equipment_en", id: "10113", field: "description", source: "A blade that shines." },
  ];
  let prompts = [];
  const r = await tr.toolTranslateTexts([], {
    records, projectSlug: slug, batchSize: 10,
    generate: async (prompt) => {
      prompts.push(prompt);
      return "[1] Lâmina da Aurora\n[2] Uma lâmina que brilha.";
    },
  });
  assert(r.translated === 2 && r.batches === 1, JSON.stringify(r).slice(0, 400));
  assert(prompts.length === 1 && prompts[0].includes("Sword of Dawn") && prompts[0].includes("10113 / description"), prompts[0]?.slice(0, 300));
  assert(r.records[0].translation === "Lâmina da Aurora" && r.records[1].field === "description", JSON.stringify(r.records));
  const lines = fs.readFileSync(path.join(p.paths.translated, "translations.jsonl"), "utf8").split("\n").filter(Boolean);
  const last = JSON.parse(lines[lines.length - 1]);
  assert(last.table === "equipment_en" && last.id === "10113" && last.field === "description", JSON.stringify(last));
  assert(fs.existsSync(path.join(p.paths.translated, "translate_resume.json")), "resume ausente");
  let calls = 0;
  const r2 = await tr.toolTranslateTexts([], {
    records, projectSlug: slug,
    generate: async () => { calls++; return ""; },
  });
  assert(calls === 0 && r2.translated === 0 && r2.reused === 2, JSON.stringify(r2).slice(0, 300));
  assert(r2.records[0].translation === "Lâmina da Aurora");
  ok("translate_texts estruturado (lote por id, JSONL com table/id/field, retomada sem tokens)");
}
// 45. QA estrutural: CJK, divergência desc/detail, duplicata, colunas de teclas (sem falso positivo)
{
  const clean = textkit.checkStructural([
    { table: "eq", id: "1", field: "name", source: "Sword", translation: "Espada" },
    { table: "eq", id: "1", field: "description", source: "A sword.", translation: "Uma espada." },
    { table: "eq", id: "1", field: "detail", source: "A sword.", translation: "Uma espada." },
  ]);
  assert(clean.ok && clean.issues.length === 0, JSON.stringify(clean.issues));
  const cjk = textkit.checkStructural([{ table: "eq", id: "1", field: "name", source: "Sword", translation: "Espada剑" }]);
  assert(!cjk.ok && cjk.issues.some((i) => i.kind === "cjk-residual" && i.severity === "error"), JSON.stringify(cjk.issues));
  // aspas curvas em PT-BR nao podem virar "CJK residual" (falso positivo real do corpus)
  const quotes = textkit.checkStructural([
    { table: "level4", id: "x", field: "label", source: "Learn and use ‘BloodySpell’ to destroy large enemies.", translation: "Use ‘BloodySpell’ para destruir inimigos grandes." },
    { table: "UI", id: "y", field: "label", source: "Press “Start”", translation: "Pressione “Iniciar”" },
  ]);
  assert(!quotes.issues.some((i) => i.kind === "cjk-residual"), JSON.stringify(quotes.issues));
  const num = textkit.checkStructural([
    { table: "eq", id: "2", field: "description", source: "Deals 10 damage", translation: "Causa 10 de dano" },
    { table: "eq", id: "2", field: "detail", source: "Deals 10 damage", translation: "Causa 25 de dano" },
  ]);
  assert(num.issues.some((i) => i.kind === "numeric-divergence"), JSON.stringify(num.issues));
  const dup = textkit.checkStructural([
    { table: "eq", id: "3", field: "description", source: "Fire blade.", translation: "Uma lâmina de fogo." },
    { table: "eq", id: "4", field: "description", source: "Ice shield.", translation: "Uma lâmina de fogo." },
  ]);
  assert(dup.issues.some((i) => i.kind === "duplicate-description" && i.severity === "error"), JSON.stringify(dup.issues));
  const keys = textkit.checkStructural([
    { table: "UI", id: "a", field: "keys", source: "LB", translation: "Botão esquerdo" },
    { table: "UI", id: "b", field: "keys", source: "LT", translation: "LT" },
  ]);
  assert(keys.issues.some((i) => i.kind === "keys-format"), JSON.stringify(keys.issues));
  const guide = await import("../src/translation-guide.js");
  assert(guide.checkLiteralness("Press to continue", "Pressione para continuar").length === 0, "falso positivo em 'continuar'");
  const longKey = guide.checkLiteralness("LB", "Botão esquerdo do mouse", { field: "keys", kind: "keyed-row" });
  assert(!longKey.some((i) => i.kind === "length-blowup"), JSON.stringify(longKey));
  // Largura visível: ideograma = 2 colunas; tags, `\\n` e prefixo de falante = 0.
  assert(guide.visibleWidth("无面：") === 0, String(guide.visibleWidth("无面：")));
  const zhTight = guide.checkLiteralness("无面：连续按<color=#42CE00FF>X</color>键使用轻攻击。", "Sem Rosto: Aperte X para o ataque leve.", { field: "content" });
  assert(!zhTight.some((i) => i.kind === "length-blowup"), JSON.stringify(zhTight));
  const zhPadded = guide.checkLiteralness("无面：连续按X键使用轻攻击。", "Sem Rosto: Você pode apertar continuamente a tecla X para usar o ataque leve repetidamente sem parar.", { field: "content" });
  assert(zhPadded.some((i) => i.kind === "length-blowup"), JSON.stringify(zhPadded));
  // Limite de crescimento depende do script: 2,2x para origem CJK, 1,6x latina.
  const zhSrc = "无面：按下右摇杆锁定敌人";
  const wz = guide.visibleWidth(zhSrc);
  assert(wz === 18, String(wz));
  const fill = (n) => "a".repeat(n); // enchimento sintético: só a largura importa aqui
  const okCjk = guide.checkLiteralness(zhSrc, fill(Math.round(wz * 2.1)), { field: "content" });
  assert(!okCjk.some((i) => i.kind === "length-blowup"), JSON.stringify(okCjk));
  const badCjk = guide.checkLiteralness(zhSrc, fill(Math.round(wz * 2.4)), { field: "content" });
  assert(badCjk.some((i) => i.kind === "length-blowup"), JSON.stringify(badCjk));
  const badLatin = guide.checkLiteralness("Press the right stick to lock on.", fill(60), { field: "content" });
  assert(badLatin.some((i) => i.kind === "length-blowup"), JSON.stringify(badLatin));
  // Orçamento medido (slot/fonte) tem precedência sobre o fator de crescimento.
  const limits = textkit.loadQaLimits("", "");
  const msgSlot = textkit.columnBudget(limits.slots, "MsgTips", "value");
  assert(msgSlot && msgSlot.maxColumns === 300 && msgSlot.maxLineColumns === 50, JSON.stringify(msgSlot));
  const words = (n) => "palavra ".repeat(n).trim(); // 8 colunas por palavra
  // Caixa quebra linha: 63 colunas (8 palavras) cabem em 2 linhas das 6 medidas.
  const budgetWrap = textkit.reviewPairs(
    [{ table: "MsgTips", id: "x", field: "value", source: "点击", translation: words(8) }],
    { sourceLang: "zh", qaSlots: limits.slots },
  );
  assert(budgetWrap.summary.warnings === 0, JSON.stringify(budgetWrap.summary));
  // 319 colunas passam das 300 medidas (6 linhas x 50), mesmo quebrando linha.
  const budgetOver = textkit.reviewPairs(
    [{ table: "MsgTips", id: "x", field: "value", source: "点击", translation: words(40) }],
    { sourceLang: "zh", qaSlots: limits.slots },
  );
  assert(budgetOver.flagged.some((f) => f.issues.some((i) => i.kind === "length-blowup")), JSON.stringify(budgetOver.flagged));
  // Palavra inquebrável maior que a linha medida também avisa.
  const budgetWord = textkit.reviewPairs(
    [{ table: "MsgTips", id: "x", field: "value", source: "点击", translation: `${fill(55)} fim` }],
    { sourceLang: "zh", qaSlots: limits.slots },
  );
  assert(budgetWord.flagged.some((f) => f.issues.some((i) => i.kind === "length-blowup")), JSON.stringify(budgetWord.flagged));
  const budgetFit = textkit.reviewPairs(
    [{ table: "MsgTips", id: "x", field: "value", source: "点\\n击\\n", translation: `${fill(45)}\\n${fill(45)}\\n` }],
    { sourceLang: "zh", qaSlots: limits.slots },
  );
  assert(budgetFit.summary.warnings === 0 && budgetFit.summary.errors === 0, JSON.stringify(budgetFit.summary));
  ok("QA estrutural (CJK, desc/detail, duplicata, teclas) sem falsos positivos");
}
// 46. review_translation com severidade + limpeza de item aprovado na fila
{
  const tr = await import("../src/translate.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-review-sev-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Review Severity", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const bad = await tr.toolReviewTranslation(
    [{ source: "Use {0} now", translation: "Use agora", table: "UITable", id: "x", field: "ui_en" }],
    { projectSlug: slug },
  );
  assert(bad.ok === false && bad.summary.errors >= 1, JSON.stringify(bad).slice(0, 400));
  assert(bad.flagged.some((f) => f.issues.some((i) => i.kind === "placeholder-mismatch" && i.severity === "error")));
  const queued = pm.readNeedsReview(slug).items.filter((i) => i.type === "text");
  assert(queued.length >= 1, JSON.stringify(queued).slice(0, 300));
  const good = await tr.toolReviewTranslation(
    [{ source: "Use {0} now", translation: "Use {0} agora", table: "UITable", id: "x", field: "ui_en" }],
    { projectSlug: slug, resolve: true },
  );
  assert(good.ok === true, JSON.stringify(good).slice(0, 400));
  assert(good.resolved && good.resolved.removed >= 1, JSON.stringify(good.resolved));
  assert(pm.readNeedsReview(slug).items.filter((i) => i.reason === "placeholder-mismatch").length === 0, "item aprovado ficou na fila");
  ok("review_translation (severidade: erro bloqueia, aviso informa) + resolve de aprovados");
}
// 47. build_translation_patch: manifesto table->id->field + LEIA-ME + STATUS derivado
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-build-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Build Manifest", slug, activate: false });
  const rows = [
    { table: "equipment_en", id: "10113", field: "name", source: "Sword of Dawn", translation: "Lâmina da Aurora" },
    { table: "equipment_en", id: "10113", field: "description", source: "A blade that shines.", translation: "Uma lâmina que brilha." },
    { table: "UITable", id: "Adv/close", field: "ui_en", source: "Close", translation: "Fechar" },
  ];
  fs.writeFileSync(path.join(p.paths.translated, "translations.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const build = tools.toolBuildPatch(null, null, "zip", slug);
  assert(build.manifestPath && fs.existsSync(build.manifestPath), JSON.stringify(build).slice(0, 400));
  const manifest = JSON.parse(fs.readFileSync(build.manifestPath, "utf8"));
  const entry = manifest.tables.equipment_en["10113"].name;
  assert(entry && entry.hash.length === 16 && entry.qa_status === "ok" && entry.injected === false, JSON.stringify(entry));
  assert(manifest.tables.UITable["Adv/close"].ui_en.translation === "Fechar");
  assert(manifest.counts.records === 3 && manifest.counts.injected === 0, JSON.stringify(manifest.counts));
  assert(manifest.injection.skipped === true && /sem \.assets/.test(manifest.injection.reason), JSON.stringify(manifest.injection));
  assert(fs.existsSync(path.join(p.paths.build, "LEIA-ME_PTBR.txt")), "LEIA-ME ausente");
  const st = pm.writeProjectStatus(slug);
  assert(st.summary.buildManifest.records === 3 && st.summary.buildManifest.tables === 2, JSON.stringify(st.summary.buildManifest));
  assert(fs.readFileSync(st.statusPath, "utf8").includes("0/3 registros injetados"), "STATUS.md não veio do manifesto");
  ok("build_translation_patch (manifesto table/id/field + LEIA-ME + STATUS do manifesto)");
}
// 48. validate_patch: auditoria do artefato é pulada sem .assets e reportada no resultado
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-audit-skip-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Audit Skip", slug, activate: false });
  fs.writeFileSync(path.join(p.paths.translated, "ok.txt"), "Linha 1\nLinha 2\n");
  const r = textkit.toolValidatePatch(null, { projectSlug: slug });
  assert(r.ok === true && r.artifact && r.artifact.skipped === true, JSON.stringify(r).slice(0, 500));
  assert(r.summary && r.summary.errors === 0, JSON.stringify(r.summary));
  ok("validate_patch (artefato: auditoria pulada sem .assets, severidade no resumo)");
}
// 49. cobertura de glifos: leitor de cmap TTF acha acentos do PT-BR
{
  const o = runPy([
    "import sys, json, os, importlib.util",
    "sys.path.insert(0, 'scripts')",
    "spec = importlib.util.spec_from_file_location('uvb', 'scripts/unity-validate-build.py')",
    "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "paths = [p for p in ['C:/Windows/Fonts/arial.ttf', 'C:/Windows/Fonts/segoeui.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'] if os.path.exists(p)]",
    "cov = [m.font_coverage([(p, open(p, 'rb').read())]) for p in paths]",
    "print(json.dumps({'fonts': len(paths), 'coverage': [c.get('coverage') for c in cov],",
    "  'status': [c.get('status') for c in cov], 'a': m.ttf_codepoints(open(paths[0], 'rb').read()).issuperset({ord('ç'), ord('ã')}) if paths else None}))",
  ].join("\n"));
  if (!o) ok("cmap de fonte (SKIP: sem python)");
  else if (o.fonts === 0) ok("cmap de fonte (SKIP: nenhuma fonte do sistema)");
  else {
    assert(o.coverage.every((c) => c >= 0.9), JSON.stringify(o));
    assert(o.status.every((s) => s === "ok"), JSON.stringify(o));
    assert(o.a === true, JSON.stringify(o));
    ok("cobertura de glifos (cmap TTF: ç/ã presentes, status ok)");
  }
}
// 50. reinjeção TextAsset: compacta, valida e preserva o tamanho exato do campo
{
  const o = runPy([
    "import sys, struct, json, importlib.util",
    "spec = importlib.util.spec_from_file_location('utp', 'scripts/unity-textasset-patch.py')",
    "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "payload = b'<root><a/></root>'",
    "raw = struct.pack('<I', 4) + b'test' + struct.pack('<I', 40) + payload + b' ' * (40 - len(payload)) + b'\\x00' * 2",
    "new, rep = m.patch_textasset_bytes(raw, payload)",
    "name, sp, slen = m.textasset_layout(new)",
    "broken = m.compact_xml('<a><b></a>')",
    "big = m.patch_textasset_bytes(raw, b'x' * 41)",
    "print(json.dumps({'ok': rep['ok'], 'sameSize': len(new) == len(raw), 'name': name,",
    "  'slen': slen, 'head': new[sp + 4:sp + 4 + 18].decode(), 'broken': broken,",
    "  'overflow': big[1]['reason'], 'compact': m.compact_xml('<a>\\n  <b/>\\n</a>').decode()}))",
  ].join("\n"));
  if (!o) ok("reinjeção TextAsset (SKIP: sem python)");
  else {
    assert(o.ok && o.sameSize && o.name === "test" && o.slen === 40, JSON.stringify(o));
    assert(o.head.startsWith("<root><a/></root>"), JSON.stringify(o));
    assert(o.broken === null && o.overflow === "nao-cabe", JSON.stringify(o));
    assert(o.compact === "<a><b/></a>", JSON.stringify(o));
    ok("reinjeção TextAsset (XML compacto + tamanho preservado + overflow reportado)");
  }
}
// 51. regressão Bloody Spell: 1 tabela MonoBehaviour (330 rótulos) + TextAssets
{
  const assets = "C:/Program Files (x86)/Steam/steamapps/common/BloodySpell/BloodySpell_Data/resources.assets";
  if (!fs.existsSync(assets)) ok("Bloody Spell: tabela UITable 330 rótulos (SKIP: jogo ausente)");
  else {
    const o = runPy([
      "import sys, json",
      "sys.path.insert(0, 'scripts')",
      "import UnityPy",
      "from monobehaviour_table import locate_tabular_tables, records_from_table",
      "assets = sys.argv[1]",
      "env = UnityPy.load(assets)",
      "sf = next(x for x in env.files.values() if hasattr(x, 'objects'))",
      "tables = ui = tas = 0",
      "for obj in sf.objects.values():",
      "    if obj.type.name == 'TextAsset':",
      "        tas += 1",
      "        continue",
      "    if obj.type.name != 'MonoBehaviour':",
      "        continue",
      "    p = locate_tabular_tables(obj.get_raw_data())",
      "    if not p:",
      "        continue",
      "    tables += 1",
      "    try: name = str(obj.read().m_Name or '') or 'UITable'",
      "    except Exception: name = 'UITable'",
      "    ui += len(records_from_table(name, p, lang='en'))",
      "print(json.dumps({'tables': tables, 'ui': ui, 'textAssets': tas}))",
    ].join("\n"), [assets]);
    if (!o) ok("Bloody Spell (SKIP: sem python)");
    else {
      // o jogo pode estar com a tabela já traduzida (330 linhas + a que ganhou texto PT)
      assert(o.tables === 1 && o.ui >= 330, JSON.stringify(o));
      assert(o.textAssets >= 60, JSON.stringify(o));
      ok(`Bloody Spell: 1 tabela MonoBehaviour (${o.ui} rótulos) + ${o.textAssets} TextAssets`);
    }
  }
}
// 52. telemetria: events.jsonl + espelho errors.jsonl + STATUS derivado
{
  const logger = await import("../src/logger.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-log-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Telemetry", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  logger.logEvent(slug, { stage: "01_extract", severity: "info", code: "I_SURFACES_LOCATED", message: "ok" });
  logger.logEvent(slug, {
    stage: "05_review", severity: "error", code: "E_CJK_RESIDUAL",
    target: { table: "UITable", id: "x", field: "ui_en" }, message: "CJK residual",
    suggested_action: "corrigir",
  });
  const paths = logger.projectLogPaths(slug);
  const events = fs.readFileSync(paths.events, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert(events.length === 2, JSON.stringify(events).slice(0, 300));
  for (const k of ["ts", "project", "engine", "stage", "severity", "code", "target", "message", "auto_fixed", "suggested_action"]) {
    assert(k in events[1], `evento sem campo ${k}`);
  }
  assert(events[1].project === slug && events[1].severity === "error" && events[1].auto_fixed === false);
  const errors = fs.readFileSync(paths.errors, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert(errors.length === 1 && errors[0].code === "E_CJK_RESIDUAL", JSON.stringify(errors));
  assert(logger.summarizeEvents(events).openErrors === 1);
  logger.logEvent(slug, {
    stage: "05_review", severity: "info", code: "E_CJK_RESIDUAL", auto_fixed: true,
    target: { table: "UITable", id: "x", field: "ui_en" }, message: "corrigido",
  });
  assert(logger.summarizeEvents(logger.readEvents(slug)).openErrors === 0, "erro corrigido continuou aberto");
  const st = await logger.syncProjectStatus(slug);
  const body = fs.readFileSync(st.statusPath, "utf8");
  assert(body.includes("telemetria") && body.includes("logs/events.jsonl"), body.slice(0, 500));
  ok("telemetria (events/errors JSONL + STATUS com métricas de eventos)");
}
// 53. applyPatches: cascata global -> engine -> projeto, dry-run, idempotência e W_STALE_PATCH
{
  const pm = await import("../src/project-manager.js");
  const patcher = await import("../src/patcher.js");
  const logger = await import("../src/logger.js");
  const slug = `test-patch-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Patch Cascade", slug, engine: "unity", activate: false });
  const rows = [
    { table: "Dialog_en", id: "1", field: "text", translation: "O Faceless abriu o ficheiro." },
    { table: "Dialog_en", id: "2", field: "text", translation: "O Faceless olhou o ecrã." },
  ];
  const file = path.join(p.paths.translated, "dialog.jsonl");
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(p.paths.patches, JSON.stringify({
    id: "P001", scope: "project", match: { table: "Dialog_en", id: "*", field: "text", regex: "\\bFaceless\\b", flags: "g" },
    replace: "Sem Rosto", expected_hits: 2, reason: "unificação de personagem", created_at: new Date().toISOString(),
  }) + "\n");
  const before = fs.readFileSync(file, "utf8");
  const dry = patcher.applyPatches(slug, { dryRun: true });
  assert(dry.hits === 4 && dry.applied === 4, JSON.stringify({ hits: dry.hits, applied: dry.applied }));
  assert(fs.readFileSync(file, "utf8") === before, "dry-run gravou arquivo");
  const scopes = new Set(dry.results.filter((r) => r.actual_hits > 0).map((r) => r.scope));
  assert(scopes.has("global") && scopes.has("project"), JSON.stringify([...scopes]));
  const real = patcher.applyPatches(slug);
  assert(real.applied === 4 && real.hits === 4, JSON.stringify({ applied: real.applied, hits: real.hits }));
  const text = fs.readFileSync(file, "utf8");
  assert(!/Faceless|ficheiro|ecrã/.test(text) && text.includes("Sem Rosto") && text.includes("arquivo") && text.includes("tela"), text);
  const again = patcher.applyPatches(slug);
  assert(again.applied === 0 && again.hits === 0 && again.stale.length === 0, JSON.stringify(again).slice(0, 300));
  fs.appendFileSync(p.paths.patches, JSON.stringify({
    id: "P002", scope: "project", match: { regex: "\\bInexistente\\b", flags: "g" },
    replace: "nada", expected_hits: 9, reason: "regra obsoleta",
  }) + "\n");
  const stale = patcher.applyPatches(slug);
  assert(stale.stale.includes("P002"), JSON.stringify(stale.stale));
  assert(stale.rulesByLayer.reduce((n, l) => n + l.rules, 0) === stale.rules, JSON.stringify(stale.rulesByLayer));
  assert(logger.readEvents(slug).some((e) => e.code === "W_STALE_PATCH" && e.severity === "warning"), "W_STALE_PATCH ausente");
  // Regra que já vive na tabela XML não pode virar W_STALE_PATCH (idempotência no XML).
  const tablesDir = path.join(p.paths.translated, "tables");
  fs.mkdirSync(tablesDir, { recursive: true });
  const tableFile = path.join(tablesDir, "Dialog_en.xml");
  fs.writeFileSync(tableFile, '<dialog id = "9"><content>Texto velho do sino</content></dialog>\n');
  fs.appendFileSync(p.paths.patches, JSON.stringify({
    id: "P003", scope: "project", match: { table: "Dialog_en", id: "9", field: "content", regex: "^Texto velho do sino$", flags: "u" },
    replace: "Texto novo do sino", expected_hits: 1, reason: "regra de tabela",
  }) + "\n");
  const t1 = patcher.applyPatches(slug);
  assert(t1.tables.updated === 1 && fs.readFileSync(tableFile, "utf8").includes("Texto novo do sino"), JSON.stringify(t1.tables));
  const t2 = patcher.applyPatches(slug);
  assert(!t2.stale.includes("P003") && t2.tables.updated === 0, JSON.stringify({ stale: t2.stale, tables: t2.tables }));
  ok("applyPatches (cascata global->engine->projeto, dry-run, idempotência, W_STALE_PATCH, tabela XML)");
}
// 54. promote_fix: glossary_alias + normalizer_patch + qa_rule consumido pelo review
{
  const pm = await import("../src/project-manager.js");
  const promote = await import("../src/promote.js");
  const patcher = await import("../src/patcher.js");
  const logger = await import("../src/logger.js");
  const tr = await import("../src/translate.js");
  const engine = `qa-test-${process.pid}`;
  const slug = `test-promote-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  fs.rmSync(path.join(root, "engines", engine), { recursive: true, force: true });
  const p = pm.createProject({ name: "Promote", slug, engine, activate: false });
  const g1 = promote.toolPromoteFix({
    projectSlug: slug, fixType: "glossary_alias", targetScope: "project",
    rule: { source: "Faceless", aliases: ["Invisível"], target: "Sem Rosto", domain: "character" }, reason: "alias",
  });
  assert(g1.ok && g1.rule.updated === false && g1.rule.entry.aliases.includes("Invisível"), JSON.stringify(g1).slice(0, 300));
  const g2 = promote.toolPromoteFix({
    projectSlug: slug, fixType: "glossary_alias", targetScope: "project",
    rule: { source: "Faceless", aliases: ["Oculto"], target: "Sem Rosto", domain: "character" }, reason: "alias 2",
  });
  assert(g2.rule.updated === true && g2.rule.entries === 1, JSON.stringify(g2.rule));
  assert(g2.rule.entry.aliases.sort().join("|") === "Invisível|Oculto", JSON.stringify(g2.rule.entry));
  const glossary = textkit.loadGlossary(p.paths.glossary);
  assert(glossary.entries.length === 1 && glossary.entries[0].target === "Sem Rosto", JSON.stringify(glossary.entries));
  // A camada de engine criada aqui é temporária (removida no fim do teste).

  fs.writeFileSync(path.join(p.paths.translated, "dialog.jsonl"), [
    { table: "Dialog_en", id: "1", field: "text", translation: "Fale com Faceless." },
    { table: "Dialog_en", id: "2", field: "text", translation: "Faceless espera." },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n");
  const n = promote.toolPromoteFix({
    projectSlug: slug, fixType: "normalizer_patch", targetScope: "project",
    rule: { match: { table: "Dialog_en", regex: "\\bFaceless\\b", flags: "g" }, replace: "Sem Rosto" },
    reason: "nome canônico",
  });
  assert(n.rule.expected_hits === 2 && n.rule.id === "P001", JSON.stringify(n.rule));
  const applied = patcher.applyPatches(slug);
  assert(applied.applied === 2, JSON.stringify({ applied: applied.applied }));

  const qa = promote.toolPromoteFix({
    projectSlug: slug, fixType: "qa_rule", targetScope: "engine",
    rule: { id: "QA_KEYS", checkType: "keys-format", pattern: ".*", suppress: true, when: { fieldIsKey: true } },
    reason: "falso positivo em coluna de teclas",
  });
  assert(qa.rule.id === "QA_KEYS" && fs.existsSync(path.join(root, "engines", engine, "qa_rules.json")), JSON.stringify(qa).slice(0, 300));
  const rev = await tr.toolReviewTranslation(
    [{ source: "LB", translation: "Botão esquerdo", table: "UITable", id: "k", field: "keys" }],
    { projectSlug: slug },
  );
  assert(rev.summary.warnings === 0, JSON.stringify(rev.summary));
  assert(rev.suppressed.length >= 1 && rev.suppressed[0].suppressed_by === "QA_KEYS", JSON.stringify(rev.suppressed));
  assert(logger.readEvents(slug).filter((e) => e.code === "I_FIX_PROMOTED").length === 4, "I_FIX_PROMOTED por chamada");
  fs.rmSync(path.join(root, "engines", engine), { recursive: true, force: true });
  ok("promote_fix (glossary_alias mescla aliases, normalizer com expected_hits, qa_rule suprime no review)");
}
// 55. promote_fix(engine_adapter): fixture em tests/fixtures + entrada no ROADMAP
{
  const pm = await import("../src/project-manager.js");
  const promote = await import("../src/promote.js");
  const logger = await import("../src/logger.js");
  const engine = `adapter-test-${process.pid}`;
  const slug = `test-adapter-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const roadmapFile = path.join(root, "ROADMAP.md");
  const roadmapBefore = fs.readFileSync(roadmapFile, "utf8");
  try {
    pm.createProject({ name: "Adapter", slug, engine, activate: false });
    const r = promote.toolPromoteFix({
      projectSlug: slug, fixType: "engine_adapter", targetScope: "engine", engine,
      rule: { id: "FIXTURE1" }, reason: "layout tabular desconhecido", fixtureSample: { bytes: "00 01 02", table: "XTable" },
    });
    const fixture = path.join(root, "tests", "fixtures", engine, "FIXTURE1.json");
    assert(fs.existsSync(fixture), JSON.stringify(r.files));
    const doc = JSON.parse(fs.readFileSync(fixture, "utf8"));
    assert(doc.engine === engine && doc.sample.table === "XTable", JSON.stringify(doc).slice(0, 300));
    const roadmap = fs.readFileSync(roadmapFile, "utf8");
    assert(roadmap.includes("engine-adapters:start") && roadmap.includes(engine), roadmap.slice(-400));
    assert(logger.readEvents(slug).some((e) => e.code === "I_FIX_PROMOTED"), "evento de promoção ausente");
    ok("promote_fix engine_adapter (fixture em tests/fixtures + entrada no ROADMAP)");
  } finally {
    fs.writeFileSync(roadmapFile, roadmapBefore, "utf8");
    fs.rmSync(path.join(root, "tests", "fixtures", engine), { recursive: true, force: true });
    fs.rmSync(path.join(root, "engines", engine), { recursive: true, force: true });
  }
}
// 56. unity-patch-font.py: parse de argumentos, charset automático e dry-run sem escrita
{
  const o = runPy([
    "import contextlib, importlib.util, io, json, os",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    "game = os.path.join('temp', 'fake-unity-proj', 'Game_Data')",
    "assets = os.path.join(game, 'resources.assets')",
    "os.makedirs(game, exist_ok=True)",
    "open(assets, 'wb').write(b'nao-e-um-assets')",
    "tr = os.path.join('temp', 'fake-unity-proj', '03_translated')",
    "os.makedirs(tr, exist_ok=True)",
    "open(os.path.join(tr, 'x.jsonl'), 'w', encoding='utf-8').write(json.dumps({'translation': 'coracao \u017c'}) + '\\n')",
    "charset = pf.build_charset('\u00ab', tr)",
    "out = os.path.join('temp', 'fake-unity-proj', '06_build')",
    "buf = io.StringIO()",
    "with contextlib.redirect_stdout(buf):",
    "    rc = pf.main(['--game-dir', game, '--out-dir', out, '--charset', '\u00ab', '--font-names', 'a', 'b', '--dry-run', '--json', os.path.join(out, 'report.json'), '--quiet'])",
    "report = json.load(open(os.path.join(out, 'report.json'), encoding='utf-8'))",
    "files = sorted(os.listdir(out))",
    "print(json.dumps({'rc': rc, 'ok': report['ok'], 'apply': report['apply'], 'dry': report['dryRun'],",
    "  'charset': report['charset'], 'hasCharset': all(c in charset for c in ['ç', 'ã', '«', '\u017c']),",
    "  'untouched': open(assets, 'rb').read() == b'nao-e-um-assets', 'files': files,",
    "  'noAssets': not any(f.endswith('.assets') for f in files), 'warn': ' '.join(report['warnings'])}))",
  ].join("\n"));
  if (!o) ok("patch_font CLI/dry-run (SKIP: sem python)");
  else {
    assert(o.rc === 1 && o.ok === false && o.apply === false && o.dry === true, JSON.stringify(o));
    assert(o.hasCharset && o.charset.includes("ç") && o.charset.includes("«"), JSON.stringify(o.charset));
    assert(o.untouched === true, "dry-run alterou o gameDir");
    assert(o.noAssets === true && o.files.includes("report.json"), JSON.stringify(o.files));
    assert(/nenhuma fonte/.test(o.warn), o.warn);
    ok("patch_font CLI/dry-run (charset PT-BR + traduções, JSON estruturado, jogo intocado)");
  }
}
// 57. patch_font: injeção em Font bitmap sintético (missing -> ok) + expansão de atlas
{
  const o = runPy([
    "import importlib.util, json",
    "from types import SimpleNamespace as NS",
    "from PIL import Image",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    "spec2 = importlib.util.spec_from_file_location('uvb', 'scripts/unity-validate-build.py')",
    "uvb = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(uvb)",
    "donor = pf.pick_donor('')",
    "rect = NS(index=ord('a'), uv=NS(x=0.0, y=0.0, width=0.1, height=-0.1), vert=NS(x=0, y=14.0, width=8.0, height=-8.0), advance=8.0, flipped=False)",
    "font = NS(m_CharacterRects=[rect], m_Name='fake')",
    "tex = NS(image=Image.new('RGBA', (64, 64), (0, 0, 0, 0)), m_Width=64, m_Height=64)",
    "before = uvb.font_coverage([{'name': 'fake', 'data': b'', 'codepoints': {ord('a')}}], 'çãõáé')",
    "res = pf.patch_bitmap_font(font, tex, list('çãõáé'), donor, apply=True)",
    "codes = {int(r.index) for r in font.m_CharacterRects}",
    "after = uvb.font_coverage([{'name': 'fake', 'data': b'', 'codepoints': codes}], 'çãõáé')",
    "alpha = tex.image.convert('RGBA').getchannel('A')",
    "W, H = tex.image.size",
    "inks = []",
    "for r in font.m_CharacterRects:",
    "    if int(r.index) == ord('a'):",
    "        continue",
    "    x = int(round(r.uv.x * W)); w = max(1, int(round(r.uv.width * W)))",
    // Unity: uv.y é a borda de baixo e altura negativa desce; (1 - uv.y) é a
    // PRIMEIRA linha do glifo na imagem (mesma convenção dos glifos originais).
    "    y = int(round((1 - r.uv.y) * H)); h = max(1, int(round(abs(r.uv.height) * H)))",
    "    inks.append(sum(1 for p in alpha.crop((x, y, x + w, y + h)).getdata() if p > 8))",
    "full = NS(image=Image.new('RGBA', (32, 32), (255, 255, 255, 255)), m_Width=32, m_Height=32)",
    "f2 = NS(m_CharacterRects=[NS(index=97, uv=NS(x=0.0, y=0.0, width=0.5, height=-0.5), vert=NS(x=0.0, y=14.0, width=8.0, height=-8.0), advance=8.0, flipped=False)], m_Name='full')",
    "r2 = pf.patch_bitmap_font(f2, full, list('ç'), donor, apply=True)",
    "print(json.dumps({'donor': bool(donor), 'before': before['status'], 'after': after['status'],",
    "  'missingAfter': after['missing'], 'codes': sorted(chr(c) for c in codes), 'inks': inks,",
    "  'minInk': min(inks) if inks else 0, 'grew': full.image.size[1] > 32,",
    "  'uvOk': all(0 < r.uv.width <= 1 and -1 <= r.uv.height < 0 for r in f2.m_CharacterRects), 'injected2': r2['injected'],",
    "  'noRoom2': r2.get('noRoom'), 'resized': res.get('resized')}))",
  ].join("\n"));
  if (!o) ok("patch_font bitmap (SKIP: sem python)");
  else {
    assert(o.donor === true, "sem fonte doadora no sistema para o teste");
    assert(o.before !== "ok", JSON.stringify(o));
    assert(o.after === "ok" && o.missingAfter === "", JSON.stringify(o));
    for (const ch of ["ç", "ã", "õ", "á", "é"]) assert(o.codes.includes(ch), `${ch} ausente: ${JSON.stringify(o.codes)}`);
    assert(o.minInk > 10, JSON.stringify(o.inks));
    // v0.27.1: crescer o atlas por conta própria foi o que deixou o texto
    // invisível no jogo; sem folga o glifo é recusado (noRoom).
    assert(o.grew === false, `atlas nao pode crescer sozinho: ${JSON.stringify(o)}`);
    assert(o.uvOk === true, JSON.stringify(o));
    assert(o.injected2 === 0 && Array.isArray(o.noRoom2) && o.noRoom2.includes("ç"), JSON.stringify(o));
    ok("patch_font bitmap (glifos ç/ã/õ/á/é desenhados, validate ok; atlas cheio recusa em vez de crescer)");
  }
}
// 58. patch_font: guardas de gameDir, dry-run sem escrita no jogo + evento/recomendação
{
  const pm = await import("../src/project-manager.js");
  const logger = await import("../src/logger.js");
  const slug = `test-font-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "FontPatch", slug, engine: "unity", activate: false });
  const missing = tools.toolPatchFont({ gameDir: path.join(root, "temp", "nao-existe-font") });
  assert(missing.ok === false && /não encontrado/.test(missing.message), JSON.stringify(missing));
  const gameDir = path.join(root, "temp", "fake-unity-proj", "Game_Data");
  const asset = path.join(gameDir, "resources.assets");
  const before = fs.readFileSync(asset);
  const r = tools.toolPatchFont({ projectSlug: slug, gameDir, dryRun: true });
  assert(r.ok === false && r.files.length === 0, JSON.stringify(r).slice(0, 400));
  assert(fs.readFileSync(asset).equals(before), "gameDir foi alterado");
  assert(!fs.readdirSync(p.paths.build).some((f) => f.endsWith(".assets")), "assets gravado em 06_build sem fonte válida");
  assert(fs.existsSync(r.reportPath), "relatório font_patch.json ausente");
  const events = logger.readEvents(slug);
  assert(events.some((e) => e.code === "W_FONT_MISSING_GLYPH" || e.code === "I_FONT_PATCHED"), JSON.stringify(events.slice(-1)));
  const hint = textkit.fontPatchHint({ status: "partial", missing: "çãõ", font: "font_small" }, slug);
  assert(hint.includes(`patch_font("${slug}")`) && hint.includes("çãõ"), hint);
  ok("patch_font (gameDir intocado, só 06_build, evento de telemetria, recomendação do validate_patch)");
}
// 59. patch_font: acentos herdam advance/bearing da letra base (corrige e injeta)
{
  const o = runPy([
    "import importlib.util, json",
    "from types import SimpleNamespace as NS",
    "from PIL import Image",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    "donor = pf.pick_donor('')",
    "def rect(ch, adv, x):",
    "    return NS(index=ord(ch), uv=NS(x=0.0, y=0.0, width=0.1, height=-0.1),",
    "              vert=NS(x=x, y=14.0, width=6.0, height=-8.0), advance=adv, flipped=False)",
    "# 'a' saudável (12/1) e 'á' com métrica de célula CJK (21/3), como no jogo",
    "font = NS(m_CharacterRects=[rect('a', 12.0, 1.0), rect('á', 21.0, 3.0)], m_Name='met')",
    "tex = NS(image=Image.new('RGBA', (96, 96), (0, 0, 0, 0)), m_Width=96, m_Height=96)",
    "dry = pf.patch_bitmap_font(font, tex, ['á'], donor, apply=False)",
    "dryAdv = float({int(r.index): r for r in font.m_CharacterRects}[ord('á')].advance)",
    "res = pf.patch_bitmap_font(font, tex, ['á'], donor, apply=True)",
    "idx = {int(r.index): r for r in font.m_CharacterRects}",
    "res2 = pf.patch_bitmap_font(font, tex, ['á', 'ã'], donor, apply=True)",
    "idx2 = {int(r.index): r for r in font.m_CharacterRects}",
    "res3 = pf.patch_bitmap_font(font, tex, ['á', 'ã'], donor, apply=True)",
    "print(json.dumps({'donor': bool(donor),",
    "  'dryDrift': dry['metricDrift'], 'dryFixed': dry['fixedMetrics'], 'dryAdv': dryAdv,",
    "  'fixed': res['fixedMetrics'], 'injected': res['injected'],",
    "  'adv': float(idx[ord('á')].advance), 'bearingX': float(idx[ord('á')].vert.x),",
    "  'baseAdv': float(idx[ord('a')].advance), 'baseX': float(idx[ord('a')].vert.x),",
    "  'newInjected': res2['injected'], 'newAdv': float(idx2[ord('ã')].advance),",
    "  'newX': float(idx2[ord('ã')].vert.x), 'idempotentFixed': res3['fixedMetrics'],",
    "  'idempotentInjected': res3['injected']}))",
  ].join("\n"));
  if (!o) ok("patch_font métricas de acento (SKIP: sem python)");
  else {
    assert(o.donor === true, "sem fonte doadora no sistema para o teste");
    assert(o.dryDrift.join("") === "á" && o.dryFixed === 0 && Math.abs(o.dryAdv - 21) < 0.01, JSON.stringify(o));
    // 'á' tem métrica CJK e a célula do atlas sintético é vazia: o glifo é
    // redesenhado já com a métrica da letra base (fixedMetrics=0: não há
    // ajuste in-place porque o registro antigo é substituído).
    assert(o.injected === 1 && o.fixed === 0, JSON.stringify(o));
    assert(Math.abs(o.adv - 12) < 0.01 && Math.abs(o.bearingX - 1) < 0.01, JSON.stringify(o));
    assert(Math.abs(o.newAdv - o.baseAdv) < 0.01 && Math.abs(o.newX - o.baseX) < 0.01, JSON.stringify(o));
    assert(o.newInjected === 1 && o.idempotentFixed === 0 && o.idempotentInjected === 0, JSON.stringify(o));
    ok("patch_font métricas de acento (advance/vert.x da letra base, glifo novo já nasce alinhado, idempotente)");
  }
}
// 60. rotulos de cena: extracao (unity-scene-labels) + reinjecao in-place no build
{
  const pm = await import("../src/project-manager.js");
  const plan = await import("../src/extract-plan.js");
  const slug = `test-scene-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const gameDir = path.join(root, "temp", "scene-game");
  const dataDir = path.join(gameDir, "Game_Data");
  fs.rmSync(gameDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const anchor = Buffer.from("UnityEngine.UI.Text");
  const en1 = Buffer.from("Pick up the weapon");
  const en2 = Buffer.from("Jump: space");
  const decoy = Buffer.from("Shangyi");
  const head = Buffer.concat([Buffer.alloc(16, 0), anchor, Buffer.alloc(8, 0)]);
  const off1 = head.length + 4;
  const off2 = off1 + en1.length + 4 + 4 + decoy.length + 4 + 4;
  const scenePath = path.join(dataDir, "level7");
  fs.writeFileSync(scenePath, Buffer.concat([head,
    u32(en1.length), en1, Buffer.alloc(4, 0),
    u32(decoy.length), decoy, Buffer.alloc(4, 0),
    u32(en2.length), en2, Buffer.alloc(4, 0)]));
  const sceneBytes = fs.readFileSync(scenePath);
  const id1 = "0x" + off1.toString(16).padStart(8, "0");
  const id2 = "0x" + off2.toString(16).padStart(8, "0");
  const outJsonl = path.join(root, "temp", "scene-labels-extract.jsonl");
  const srcPy = scenePath.replace(/\\/g, "/");
  const o = runPy([
    "import json, subprocess, sys",
    `r = subprocess.run([sys.executable, 'scripts/unity-scene-labels.py', '--src', r'${srcPy}', '--out', r'${outJsonl.replace(/\\/g, "/")}', '--table', 'level7'], capture_output=True, text=True)`,
    `recs = [json.loads(l) for l in open(r'${outJsonl.replace(/\\/g, "/")}', encoding='utf-8') if l.strip()]`,
    "print(json.dumps({'rc': r.returncode, 'n': len(recs), 'texts': sorted(x['text'] for x in recs),",
    "  'ids': sorted(x['id'] for x in recs), 'kind': sorted({x['kind'] for x in recs}),",
    "  'table': sorted({x['table'] for x in recs}), 'field': sorted({x['field'] for x in recs})}))",
  ].join("\n"));
  if (!o) ok("cenas: rotulos (SKIP: sem python)");
  else {
    assert(o.rc === 0 && o.n === 2, JSON.stringify(o));
    assert(o.texts.join("|") === "Jump: space|Pick up the weapon", JSON.stringify(o.texts));
    assert(o.ids.join(",") === [id1, id2].sort().join(","), JSON.stringify(o.ids));
    assert(o.kind.join() === "scene-label" && o.table.join() === "level7" && o.field.join() === "label", JSON.stringify(o));
    const p = pm.createProject({ name: "Scene Build", slug, engine: "unity", gameDir, sourceLang: "en", activate: false });
    fs.mkdirSync(p.paths.translated, { recursive: true });
    const recs = [
      { table: "level7", id: id1, field: "label", kind: "scene-label", source: "Pick up the weapon", translation: "Pegue a arma" },
      { table: "level7", id: id2, field: "label", kind: "scene-label", source: "Jump: space", translation: "Salto com barra" },
    ];
    fs.writeFileSync(path.join(p.paths.translated, "scene.jsonl"), recs.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
    const planOut = plan.toolPlanExtraction(gameDir, slug);
    assert(planOut.steps.some((s) => String(s.cmd || "").includes("--scene-labels")), JSON.stringify(planOut.steps.map((s) => s.cmd)));
    const res = tools.toolBuildPatch(null, null, "auto", slug, { inject: true });
    const patched = path.join(p.paths.build, "patch", "Game_Data", "level7");
    assert(fs.existsSync(patched), JSON.stringify(res).slice(0, 400));
    const out = fs.readFileSync(patched);
    const expected = "Pegue a arma" + " ".repeat(en1.length - Buffer.byteLength("Pegue a arma"));
    assert(out.length === sceneBytes.length, `${out.length} != ${sceneBytes.length}`);
    assert(out.slice(off1, off1 + en1.length).toString("utf8") === expected, out.slice(off1, off1 + en1.length).toString("utf8"));
    assert(out.slice(off2, off2 + en2.length).toString("utf8") === "Jump: space", "overflow deveria manter o original");
    assert(Array.isArray(res.scenes) && res.scenes.length === 1, JSON.stringify(res.scenes));
    assert(res.scenes[0].applied === 1 && res.scenes[0].overflow === 1 && res.scenes[0].sizePreserved === true, JSON.stringify(res.scenes[0]));
    const manifest = JSON.parse(fs.readFileSync(path.join(p.paths.build, "build_manifest.json"), "utf8"));
    assert(manifest.tables.level7[id1].label.injected === true, JSON.stringify(manifest.tables.level7));
    assert(manifest.tables.level7[id2].label.injected !== true, "overflow nao pode marcar como injetado");
    assert(manifest.counts.injected >= 1 && manifest.injection.scenes.length === 1, JSON.stringify(manifest.counts));
    ok("rotulos de cena (extracao scene-label, build reinjeta com padding, overflow reportado, manifesto/plano)");
  }
}
// 61. dicas de carregamento: extracao no mesmo slot dos rotulos + reinjecao no build
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-tips-${process.pid}`;
  const gameDir = path.join(root, "temp", "tips-game");
  const dataDir = path.join(gameDir, "Game_Data");
  fs.rmSync(gameDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const anchor = Buffer.from("UnityEngine.UI.Text");
  const label = Buffer.from("Open the gate");
  const tip = Buffer.from("提示：仔细调查场景中每一个小线索，会有意想不到的发现或惊喜。", "utf8");
  const head = Buffer.concat([Buffer.alloc(16, 0), anchor, Buffer.alloc(8, 0)]);
  const scenePath = path.join(dataDir, "level8");
  fs.writeFileSync(scenePath, Buffer.concat([head,
    u32(label.length), label, Buffer.alloc(4, 0),
    u32(tip.length), tip, Buffer.alloc(4, 0)]));
  const sceneBytes = fs.readFileSync(scenePath);
  const outJsonl = path.join(root, "temp", "tips-extract.jsonl").replace(/\\/g, "/");
  const outNoTips = path.join(root, "temp", "tips-extract-notips.jsonl").replace(/\\/g, "/");
  const srcPy = scenePath.replace(/\\/g, "/");
  const o = runPy([
    "import json, subprocess, sys",
    "def run(out, extra):",
    "    r = subprocess.run([sys.executable, 'scripts/unity-scene-labels.py', '--src', r'" + srcPy + "', '--out', out, '--table', 'level8'] + extra, capture_output=True, text=True)",
    "    return r.returncode, [json.loads(l) for l in open(out, encoding='utf-8') if l.strip()]",
    `rc1, recs = run(r'${outJsonl}', [])`,
    `rc2, plain = run(r'${outNoTips}', ['--no-tips'])`,
    "tips = [x for x in recs if x['kind'] == 'loading-tip']",
    "labels = [x for x in recs if x['kind'] == 'scene-label']",
    "print(json.dumps({'rc1': rc1, 'rc2': rc2, 'n': len(recs), 'tips': len(tips), 'labels': len(labels),",
    "  'tipId': tips[0]['id'] if tips else '', 'tipText': tips[0]['text'] if tips else '',",
    "  'tipOff': tips[0]['data_off'] if tips else -1, 'nodes': sorted({x['node'] for x in tips}),",
    "  'fields': sorted({x['field'] for x in recs}), 'notips': len(plain), 'plainKinds': sorted({x['kind'] for x in plain})}))",
  ].join("\n"));
  if (!o) ok("dicas de carregamento (SKIP: sem python)");
  else {
    assert(o.rc1 === 0 && o.rc2 === 0, JSON.stringify(o).slice(0, 300));
    assert(o.n === 2 && o.tips === 1 && o.labels === 1, JSON.stringify(o));
    assert(o.tipText.startsWith("提示："), JSON.stringify(o.tipText));
    assert(o.nodes.join() === "tip" && o.fields.join() === "label", JSON.stringify(o));
    assert(o.tipOff === parseInt(o.tipId, 16), `${o.tipOff} != ${o.tipId}`);
    assert(o.notips === 1 && o.plainKinds.join() === "scene-label", "--no-tips deveria devolver so o rotulo");
    const p = pm.createProject({ name: "Tips Build", slug, engine: "unity", gameDir, sourceLang: "zh", activate: false });
    fs.mkdirSync(p.paths.translated, { recursive: true });
    const pt = "Dica: Investigue cada pista do cenário; há descobertas e surpresas.";
    fs.writeFileSync(path.join(p.paths.translated, "loading_tips.jsonl"), JSON.stringify({
      table: "level8", id: o.tipId, node: "tip", field: "label", kind: "loading-tip",
      lang: "zh", source: o.tipText, translation: pt, strlen: tip.length,
    }) + "\n", "utf8");
    assert(Buffer.byteLength(pt) <= tip.length, "fixture: traducao maior que o slot");
    const res = tools.toolBuildPatch(null, null, "auto", slug, { inject: true });
    const patched = path.join(p.paths.build, "patch", "Game_Data", "level8");
    assert(fs.existsSync(patched), JSON.stringify(res).slice(0, 400));
    const out = fs.readFileSync(patched);
    const off = parseInt(o.tipId, 16);
    const expected = pt + " ".repeat(tip.length - Buffer.byteLength(pt));
    assert(out.length === sceneBytes.length, `${out.length} != ${sceneBytes.length}`);
    assert(out.slice(off, off + tip.length).toString("utf8") === expected, JSON.stringify(out.slice(off, off + tip.length).toString("utf8")));
    assert(!out.slice(off, off + tip.length).toString("utf8").includes("提示"), "dica ainda em chines");
    assert(out.slice(0, head.length).equals(sceneBytes.slice(0, head.length)), "cabecalho da cena mudou");
    assert(Array.isArray(res.scenes) && res.scenes.length === 1 && res.scenes[0].applied === 1, JSON.stringify(res.scenes));
    assert(res.scenes[0].sizePreserved === true && res.scenes[0].overflow === 0, JSON.stringify(res.scenes[0]));
    const manifest = JSON.parse(fs.readFileSync(path.join(p.paths.build, "build_manifest.json"), "utf8"));
    assert(manifest.tables.level8[o.tipId].label.injected === true, JSON.stringify(manifest.tables.level8));
    ok("dicas de carregamento (extrai kind=loading-tip, --no-tips isola rotulo, build reinjeta com padding)");
  }
}
// 62. listas de opcoes (Modo Foto) + rotulos UITable encurtados: extracao e build
{
  const o = runPy([
    "import sys, struct, json, importlib.util",
    "sys.path.insert(0, 'scripts')",
    "import photo_option_lists as pol",
    "def s(t):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * ((-len(b)) % 4)",
    "def item(t):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * ((-len(b)) % 4) + b'\\x00' * 12",
    "raw = b'\\x00' * 0x38 + b''.join(item(t) for t in ('默认', '打招呼', '街舞', '民族舞')) + b'\\x00' * 24",
    "lists = pol.find_lists(raw)",
    "recs = pol.list_records(raw, 'PhotoMode', 'x.assets', path_id=77)",
    "first = recs[0]",
    "new, rep = pol.patch_lists(raw, {recs[1]['id']: 'Aceno', recs[2]['id']: 'Danca'}, path_id=77)",
    "again = pol.list_records(new, 'PhotoMode', 'x.assets', path_id=77)",
    "_, over = pol.patch_lists(raw, {recs[0]['id']: 'Texto muito maior do que cabe'}, path_id=77)",
    "_, miss = pol.patch_lists(raw, {'77:0x0000ffff': 'x'}, path_id=77)",
    "row = s('menu/start') + struct.pack('<II', 0, 0) + struct.pack('<I', 2) + s('开始') + s('Start') + b'\\x00' * 24",
    "row += s('menu/quit') + struct.pack('<II', 0, 0) + struct.pack('<I', 2) + s('退出') + s('Quit') + b'\\x00' * 24",
    "langs = struct.pack('<I', 2) + (s('Chinese') + s('zh-CN') + b'\\x00' * 4) + (s('English') + s('en') + b'\\x00' * 4)",
    "table_raw = b'\\x00' * 0x38 + struct.pack('<I', 2) + row + langs",
    "spec = importlib.util.spec_from_file_location('utp', 'scripts/unity-textasset-patch.py')",
    "utp = importlib.util.module_from_spec(spec); spec.loader.exec_module(utp)",
    "vals = [",
    "  {'table': 'PhotoMode', 'id': recs[0]['id'], 'field': 'option', 'kind': 'photo-option', 'translation': 'Padrão'},",
    "  {'table': 'UITable', 'id': 'paizhaomoshi/nvxing', 'field': 'ui_en', 'kind': 'photo-mode-label', 'translation': 'Pose fem.'},",
    "  {'table': 'UITable', 'id': 'menu/start', 'field': 'ui_en', 'kind': 'keyed-row', 'translation': 'Iniciar'},",
    "  {'table': 'item_en', 'id': '7', 'field': 'name', 'translation': 'Espada'},",
    "]",
    "flat, tabular, options = utp.group_values(vals, 'en')",
    "spec2 = importlib.util.spec_from_file_location('ux', 'scripts/unity-extract.py')",
    "ux = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(ux)",
    "class T: name = 'MonoBehaviour'",
    "class Stub:",
    "    type = T(); path_id = 77",
    "    def get_raw_data(self): return raw",
    "    def read(self): return type('D', (), {'m_Name': ''})()",
    "class StubTable:",
    "    type = T(); path_id = 78",
    "    def get_raw_data(self): return table_raw",
    "    def read(self): return type('D', (), {'m_Name': 'UITable'})()",
    "ext = ux.structured_records(Stub(), 'x.assets', 'en')",
    "tbl = ux.structured_records(StubTable(), 'x.assets', 'en')",
    "print(json.dumps({",
    "  'lists': len(lists), 'items': len(lists[0][1]) if lists else 0,",
    "  'n': len(recs), 'id': first['id'], 'table': first['table'], 'field': first['field'],",
    "  'kind': first['kind'], 'slot': first['slot'], 'sizeOk': len(new) == len(raw),",
    "  'after': [r['text'] for r in again], 'applied': len(rep['applied']),",
    "  'over': len(over['overflow']), 'miss': len(miss['missed']),",
    "  'flat': sorted((k, v[0]) for t in flat.values() for k, v in t.items()),",
    "  'tabular': sorted((t, sorted(v)) for t, v in tabular.items()),",
    "  'options': sorted((t, len(v)) for t, v in options.items()),",
    "  'extKind': ext[0]['kind'] if ext else '', 'extTable': ext[0]['table'] if ext else '',",
    "  'extN': len(ext or []), 'tblSkip': len(tbl or []),",
    "  'tblField': tbl[0]['field'] if tbl else ''}))",
  ].join("\n"));
  if (!o) ok("listas de opcoes do Modo Foto (SKIP: sem python)");
  else {
    assert(o.lists === 1 && o.items === 4, JSON.stringify(o));
    assert(o.n === 4 && /^77:0x[0-9a-f]{8}$/.test(o.id), JSON.stringify(o));
    assert(o.table === "PhotoMode" && o.field === "option" && o.kind === "photo-option", JSON.stringify(o));
    // capacidade = align4(4+len)-4: a string do Unity pode tomar o padding de
    // alinhamento sem mover a opcao seguinte (o objeto nao muda de tamanho)
    assert(o.slot === 8, `capacidade do slot (bytes de texto): ${o.slot}`);
    assert(o.sizeOk === true && o.applied === 2, JSON.stringify(o));
    assert(o.after[1] === "Aceno" && o.after[2] === "Danca", JSON.stringify(o.after));
    assert(o.over === 1 && o.miss === 1, "overflow e id ausente precisam ser reportados");
    assert(o.extKind === "photo-option" && o.extTable === "PhotoMode" && o.extN === 4, JSON.stringify(o));
    assert(o.tblSkip === 2 && o.tblField === "ui_en", "objeto que e UITable nao vira lista de opcoes");
    assert(o.tabular.length === 1 && o.tabular[0][0] === "UITable" && o.tabular[0][1].length === 2, JSON.stringify(o.tabular));
    assert(o.options.length === 1 && o.options[0][1] === 1, JSON.stringify(o.options));
    assert(o.flat.length === 1 && o.flat[0][0].join() === "7,name" && o.flat[0][1] === "Espada", JSON.stringify(o.flat));
    ok("listas de opcoes (extrai kind=photo-option por offset, build reinjeta com padding, UITable encurtado vai para a tabela)");
  }
}
// 63. pipeline 2 fases: rascunho -> unload(keep_alive 0) -> polimento por id
{
  const tr = await import("../src/translate.js");
  const guide = await import("../src/translation-guide.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-2phase-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Two Phase", slug, activate: false });
  // Fixture simula o projeto bloodyspell: dados de jogo vivem no language_pack do projeto.
  fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const records = [
    { table: "Dialog", id: "20006", field: "content", source: "无面：这一代到处是陷阱", pivot: "Faceless: This generation is full of traps." },
    { table: "Dialog", id: "20006", field: "content", source: "苏夜锦：<color=#42CE00FF>终于出来了</color>", pivot: "Yejin: <color=#42CE00FF>Finally out</color>" },
    { table: "Dialog", id: "20007", field: "content", source: "小鲤：右摇杆轻轻一推", pivot: "Xiao Li: Push the right stick gently" },
  ];
  const order = [];
  const options = [];
  const generate = async (prompt, model, host, opts = {}) => {
    options.push({ model, opts, prompt });
    if (opts.system === guide.DRAFT_SYSTEM_PROMPT) {
      order.push("draft");
      return "1|rascunho um\n2|rascunho dois\n3|rascunho tres";
    }
    order.push("polish");
    const blocks = prompt.split(/^### \d+$/m).slice(1);
    const lines = blocks.map((block) => {
      if (block.includes("这一带")) return "Finalmente saí desta área cheia de armadilhas.";
      if (block.includes("终于出来了")) return "__PH_0__ Finalmente saí __PH_1__ ";
      if (block.includes("右摇杆")) return "Empurre o analógico direito devagar.";
      return "linha neutra";
    });
    return lines.map((t, i) => `${i + 1}|${t}`).join("\n");
  };
  const r = await tr.toolTranslateTexts([], {
    records, projectSlug: slug, sourceLang: "zh", pivotLang: "en",
    pipelineMode: "2phase", generate,
    unload: async (model) => { order.push(`unload:${model}`); return { ok: true, status: 200 }; },
  });
  assert(r.pipelineMode === "2phase" && r.translated === 3, JSON.stringify(r).slice(0, 400));
  assert(r.pipeline.draftCalls === 1 && r.pipeline.polishCalls === 2 && r.pipeline.windows === 2, JSON.stringify(r.pipeline));
  assert(r.pipeline.unload.ok === true && r.pipeline.unload.model === guide.DRAFT_MODEL, JSON.stringify(r.pipeline.unload));
  assert(order[0] === "draft" && order[1] === `unload:${guide.DRAFT_MODEL}` && order[2] === "polish", JSON.stringify(order));
  const draftCall = options.find((o) => o.opts.system === guide.DRAFT_SYSTEM_PROMPT);
  assert(draftCall.model === guide.DRAFT_MODEL && draftCall.opts.temperature === 0.1, JSON.stringify(draftCall.opts));
  assert(!draftCall.prompt.includes("无面") && !draftCall.prompt.includes("苏夜锦"), "nome do falante vazou para o modelo");
  assert(draftCall.prompt.includes("这一带") && !draftCall.prompt.includes("这一代"), "homófono 这一代 não normalizado");
  assert(draftCall.prompt.includes("__PH_0__终于出来了__PH_1__"), draftCall.prompt.slice(-200));
  const polishCalls = options.filter((o) => o.opts.system === guide.POLISH_SYSTEM_PROMPT);
  assert(polishCalls.every((c) => c.opts.temperature === 0.3 && c.opts.num_ctx === 3072), JSON.stringify(polishCalls.map((c) => [c.model, c.opts])));
  // Janela com tag <color=...> ou termo do glossário vai para o modelo complexo.
  assert(polishCalls.length === 2 && polishCalls.every((c) => c.model === guide.COMPLEX_MODEL), JSON.stringify(polishCalls.map((c) => c.model)));
  assert(r.pipeline.complexRouted === 2, JSON.stringify(r.pipeline));
  const byId = r.records.map((x) => x.translation);
  assert(byId[0] === "Sem Rosto: Finalmente saí desta área cheia de armadilhas.", byId[0]);
  assert(byId[1] === "Yejin: <color=#42CE00FF>Finalmente saí</color>", byId[1]);
  assert(byId[2] === "Xiao Li: Empurre o analógico direito devagar.", byId[2]);
  assert(!byId.some((t) => /__PH_\d+__/.test(t)), JSON.stringify(byId));
  assert(r.pipeline.speakers.extracted === 3 && r.pipeline.cjkResidual === 0, JSON.stringify(r.pipeline));
  ok("translate_texts 2 fases (rascunho -> unload keep_alive 0 -> polimento por id, falante e tags restaurados)");
}
// 64. estrutura: janelas por id, guarda de token único e reparo segment_split do \\n
{
  const tr = await import("../src/translate.js");
  const guide = await import("../src/translation-guide.js");
  const pm = await import("../src/project-manager.js");
  const items = [
    { index: 0, table: "Dialog", id: "1" }, { index: 1, table: "Dialog", id: "1" },
    { index: 2, table: "Dialog", id: "2" }, { index: 3, table: "Dialog", id: "2" },
    { index: 4, table: "Dialog", id: "2" },
  ];
  const windows = guide.planPolishWindows(items, 2);
  assert(windows.length === 3, JSON.stringify(windows.map((w) => w.length)));
  assert(windows.every((w) => new Set(w.map((i) => i.id)).size === 1), "janela misturou ids distintos");
  assert(windows.map((w) => w.length).join() === "2,2,1", JSON.stringify(windows.map((w) => w.length)));
  const only = guide.maskStructure("\\n");
  assert(guide.structureStatus("__PH_0__", only.tokens).ok === false, "só token não pode passar como tradução");
  assert(guide.structureStatus("texto __PH_0__", only.tokens).ok === true);
  assert(guide.restoreStructure("texto", only.tokens).missing[0] === "__PH_0__");
  const slug = `test-structure-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Structure", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const zhLine = (text, fragment) => new RegExp(`\\[ZH\\] ${fragment}(\\r?\\n|$)`).test(text);
  const generate = async (prompt, model, host, opts = {}) => {
    if (opts.system === guide.DRAFT_SYSTEM_PROMPT) return "1|Use o item e continue";
    if (zhLine(prompt, "使用道具")) return "1|Use o item";
    if (zhLine(prompt, "然后继续")) return "1|continue";
    if (prompt.includes("### 1")) return "1|Use o item e continue"; // perde o __PH_0__ (\\n)
    return "1|texto";
  };
  const r = await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog", id: "9", field: "content", source: "无面：使用道具\\n然后继续", pivot: "Faceless: Use the item\\nthen continue" }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "2phase",
    generate, unload: async () => ({ ok: true }),
  });
  assert(r.pipeline.repairs.attempted === 1 && r.pipeline.repairs.segmentSplit === 1, JSON.stringify(r.pipeline.repairs));
  assert(r.records[0].translation === "Sem Rosto: Use o item\\ncontinue", r.records[0].translation);
  ok("estrutura (janela por id, guarda de token único, reparo segment_split do \\n na posição)");
}
// 65. blindagens: glossário base ZH, aliases case-insensitive, bordas de tag e 1ª pessoa
{
  const guide = await import("../src/translation-guide.js");
  // Termos do Bloody Spell agora vivem no language_pack do projeto (nucleo generico).
  const bspack = guide.loadLanguagePack(path.join(root, "projects", "bloodyspell"));
  const zhDefaults = guide.mergeGlossaryDefaults([], "zh", { pack: bspack });
  assert(guide.mergeGlossaryDefaults([], "zh").every((e) => !["无面", "苏夜锦", "嗜血印"].includes(e.source)), "nucleo herdou termos do Bloody Spell");
  assert(zhDefaults.some((e) => e.source === "右摇杆" && e.target === "analógico direito"), JSON.stringify(zhDefaults.map((e) => e.source)));
  assert(zhDefaults.some((e) => e.source === "左摇杆" && e.target === "analógico esquerdo"));
  for (const [src, tgt] of [["无面", "Sem Rosto"], ["苏夜锦", "Yejin"], ["灵虚教", "Seita Lingxu"], ["嗜血印", "Selo Sanguinário"], ["小鲤", "Xiao Li"], ["上河村", "Aldeia Shanghe"]]) {
    assert(zhDefaults.some((e) => e.source === src && e.target === tgt), `${src} => ${tgt} ausente`);
  }
  const own = guide.mergeGlossaryDefaults([{ source: "右摇杆", target: "stick do projeto", translate: true }], "zh");
  assert(own.filter((e) => e.source === "右摇杆").length === 1 && own.find((e) => e.source === "右摇杆").target === "stick do projeto", "glossário do projeto deve vencer");
  assert(guide.mergeGlossaryDefaults([], "en").length === 0, "base ZH não pode entrar em projeto EN");
  const fixed = guide.normalizeAliases("O culto de Lingxu e o selo de sangue", zhDefaults, { ignoreCase: true });
  assert(fixed.text === "O Seita Lingxu e o Selo Sanguinário", fixed.text);
  assert(guide.cleanTagEdges("<color=#42CE00FF>  texto  </color> e <b> negrito </b>") === "<color=#42CE00FF>texto</color> e <b>negrito</b>");
  assert(guide.cleanTagEdges("antes <color=red>ok</color> depois") === "antes <color=red>ok</color> depois", "espaços externos devem ficar");
  const moved = guide.fixHighlightTags(
    "无面：按下<color=#42CE00FF>右摇杆</color>锁定敌人",
    "Sem Rosto: Pressione o analógico direito <color=#42CE00FF>e</color> para travar o inimigo",
    zhDefaults,
  );
  assert(moved.text === "Sem Rosto: Pressione o <color=#42CE00FF>analógico direito</color> para travar o inimigo", moved.text);
  assert(moved.moved.length === 1 && moved.moved[0].to === "analógico direito", JSON.stringify(moved.moved));
  const articleIn = guide.fixHighlightTags(
    "无面：按下<color=#42CE00FF>右摇杆</color>锁定敌人",
    "Sem Rosto: Pressione <color=#42CE00FF>o analógico direito</color> para travar",
    zhDefaults,
  );
  assert(articleIn.text === "Sem Rosto: Pressione o <color=#42CE00FF>analógico direito</color> para travar", articleIn.text);
  const untouched = guide.fixHighlightTags("<color=red>X</color>", "<color=red>X</color> para atacar", zhDefaults);
  assert(untouched.text === "<color=red>X</color> para atacar" && untouched.moved.length === 0);
  assert(guide.normalizeSourceText("这一代有陷阱", "zh", { homophones: bspack.homophones }).text === "这一带有陷阱");
  assert(guide.normalizeSourceText("这一代人", "zh").text === "这一代人", "'esta geração' não é homófono");
  assert(guide.normalizeSourceText("这一代有陷阱", "en").text === "这一代有陷阱", "normalização só vale para ZH");
  assert(/1ª pessoa do singular/.test(guide.POLISH_SYSTEM_PROMPT) && /<color=/.test(guide.POLISH_SYSTEM_PROMPT), "prompt sem regra de pessoa/tag");
  assert(/exclusivamente o termo destacado/.test(guide.POLISH_SYSTEM_PROMPT));
  const repairPrompt = guide.buildRepairPrompt({ maskedBody: "a__PH_0__b", tokens: ["\\n"], bodyEn: "", draftBody: "" });
  assert(repairPrompt.includes("__PH_0__") && repairPrompt.includes("a__PH_0__b"), repairPrompt.slice(0, 200));
  const speaker = guide.canonicalSpeaker("苏夜锦", "Yejin", zhDefaults);
  assert(speaker === "Yejin" && guide.joinSpeakerLine(speaker, "ok") === "Yejin: ok", speaker);
  assert(guide.splitSpeakerLine("无面：文本").body === "文本" && guide.splitSpeakerLine("Use: item").speaker === "Use");
  ok("blindagens (glossário base ZH, aliases, bordas de <color>, homófono, 1ª pessoa no prompt)");
}
// 69. md5 do pacote em streaming (o zip passa de 2 GiB e readFileSync estoura)
{
  const crypto = await import("node:crypto");
  const big = path.join(root, "temp", "md5-big.bin");
  fs.mkdirSync(path.dirname(big), { recursive: true });
  const buf = crypto.randomBytes(9 * 1024 * 1024 + 123);
  fs.writeFileSync(big, buf);
  const expected = crypto.createHash("md5").update(buf).digest("hex");
  assert.strictEqual(tools.md5File(big), expected, "md5 em streaming divergiu do md5 de buffer");
  fs.rmSync(big, { force: true });
  ok("md5 do pacote em streaming (arquivos maiores que o limite de buffer do Node)");
}
// 70. patch de offsets: applier escreve no slot e recusa origem divergente
{
  const { spawnSync } = await import("node:child_process");
  const dir = path.join(root, "temp", "offset-fixture");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "BloodySpell_Data"), { recursive: true });
  const slot = 24;
  const pad = (txt) => {
    const body = Buffer.from(txt, "utf8");
    const head = Buffer.alloc(4);
    head.writeUInt32LE(slot, 0);
    return Buffer.concat([head, body, Buffer.alloc(slot - body.length, 0x20)]);
  };
  const file = path.join(dir, "BloodySpell_Data", "level0");
  fs.writeFileSync(file, Buffer.concat([Buffer.alloc(64, 0), pad("上传"), Buffer.alloc(64, 0)]));
  const manifest = path.join(dir, "patch.jsonl");
  fs.writeFileSync(manifest, JSON.stringify({
    file: "BloodySpell_Data/level0", offset: 68, slot_from_file: true,
    old: Buffer.from("上传").toString("base64"), new: Buffer.from("Enviar").toString("base64"),
  }) + "\n");
  const pyArgs = process.platform === "win32" ? ["-3"] : [];
  const py = process.platform === "win32" ? "py" : "python3";
  const call = () => spawnSync(py, [...pyArgs, path.join(root, "scripts", "unity-offset-patch.py"), "apply",
    "--manifest", manifest, "--game-dir", dir], { encoding: "utf8", cwd: root });
  const r1 = call();
  assert(r1.status === 0, (r1.stdout || "") + (r1.stderr || ""));
  const applied = fs.readFileSync(file);
  const expected = Buffer.concat([Buffer.from("Enviar", "utf8"), Buffer.alloc(slot - 6, 0x20)]);
  assert(applied.subarray(68, 68 + slot).equals(expected), `slot nao recebeu a traducao: ${JSON.stringify(applied.subarray(68, 68 + slot).toString("utf8"))}`);
  fs.writeFileSync(file, Buffer.concat([Buffer.alloc(64, 0), pad("Outro"), Buffer.alloc(64, 0)]));
  const r2 = call();
  const rep = JSON.parse(r2.stdout || "{}");
  assert(r2.status !== 0 && rep.failed === 1, (r2.stdout || "") + (r2.stderr || ""));
  assert(fs.readFileSync(file).subarray(68, 73).toString("utf8") === "Outro", "arquivo alterado com origem divergente");
  fs.rmSync(dir, { recursive: true, force: true });
  ok("patch de offsets (aplica no slot lido do arquivo e recusa origem divergente)");
}
// 71. patch de offsets recusa origem nao pristina (backup de jogo ja patchado)
{
  const { spawnSync } = await import("node:child_process");
  const dir = path.join(root, "temp", "offset-guard");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, "proj", "03_translated", "tables"), { recursive: true });
  fs.mkdirSync(path.join(dir, "proj", "01_extracted"), { recursive: true });
  const recs = [
    ["夜锦：今天天气真好。", "Yejin: O tempo está bom hoje."],
    ["无面：我要杀了你。", "Sem Rosto: Eu vou te matar."],
    ["这是一个真正的测试。", "Este é um teste de verdade."],
  ];
  // origem extraída (sonda) + tabela traduzida (contra-prova)
  fs.writeFileSync(path.join(dir, "proj", "01_extracted", "text.jsonl"),
    recs.map(([source], i) => JSON.stringify({ table: "Dialog", id: String(i), field: "content", source })).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "proj", "03_translated", "tables", "Dialog.xml"),
    "<root>" + recs.map(([, translation]) => `<content>${translation}</content>`).join("") + "</root>");
  fs.writeFileSync(path.join(dir, "proj", "03_translated", "t.jsonl"),
    recs.map(([source, translation], i) => JSON.stringify({ table: "Dialog", id: String(i), field: "content", source, translation })).join("\n") + "\n");
  const pristine = Buffer.from(recs.map((r) => r[0]).join("|"), "utf8");
  const patched = Buffer.from(recs.map((r) => "<content>" + r[1] + "</content>").join("|"), "utf8");
  const origPristine = path.join(dir, "orig_pristine.assets");
  const origPatched = path.join(dir, "orig_patched.assets");
  const built = path.join(dir, "built.assets");
  fs.writeFileSync(origPristine, pristine);
  fs.writeFileSync(origPatched, patched);
  const flip = (buf) => { const c = Buffer.from(buf); c[0] = c[0] === 0x41 ? 0x42 : 0x41; return c; };
  fs.writeFileSync(built, flip(pristine));
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const emit = (orig, out) => spawnSync(py[0], [...py.slice(1), path.join(root, "scripts", "unity-offset-patch.py"), "emit",
    "--project", path.join(dir, "proj"), "--out", out, "--assets-orig", orig,
    "--assets-patched", built, "--rel", "Data"], { encoding: "utf8", cwd: root });
  const okOut = path.join(dir, "ok.jsonl");
  const r1 = emit(origPristine, okOut);
  assert(r1.status === 0 && fs.existsSync(okOut), `pristina deveria gerar: ${(r1.stdout || "") + (r1.stderr || "")}`);
  const refusedOut = path.join(dir, "refused.jsonl");
  fs.writeFileSync(refusedOut, "stale\n");
  fs.writeFileSync(built, flip(patched));
  const r2 = emit(origPatched, refusedOut);
  const body = JSON.parse(r2.stdout || "{}");
  assert(r2.status === 3 && body.reason === "origem-nao-pristina", `esperava recusa: ${(r2.stdout || "") + (r2.stderr || "")}`);
  assert(body.probe.status === "ja-traduzido", JSON.stringify(body.probe));
  assert(/traduzido|traduzid/i.test(body.message) && /Verificar integridade/.test(body.message), body.message);
  assert(!fs.existsSync(refusedOut), "manifesto obsoleto deveria ter sido removido");
  fs.rmSync(dir, { recursive: true, force: true });
  ok("patch de offsets (recusa origem ja traduzida, sem manifesto e com instrucao)");
}
// 72. patch de offsets acha o jogo na Steam e reanexa o padding do .assets
{
  const { spawnSync } = await import("node:child_process");
  const dir = path.join(root, "temp", "offset-steam");
  fs.rmSync(dir, { recursive: true, force: true });
  const common = path.join(dir, "steamapps", "common");
  const gameDir = path.join(common, "MeuJogo");
  fs.mkdirSync(path.join(gameDir, "MeuJogo_Data"), { recursive: true });
  fs.mkdirSync(path.join(common, "OutroJogo", "OutroJogo_Data"), { recursive: true });
  fs.writeFileSync(path.join(common, "OutroJogo", "OutroJogo_Data", "resources.assets"), "x");
  fs.mkdirSync(path.join(dir, "proj", "03_translated"), { recursive: true });
  const origBody = Buffer.concat([Buffer.from("HEAD"), Buffer.alloc(8, 0x20), Buffer.from("FIM")]);
  const patchedBody = Buffer.from(origBody);
  patchedBody.write("PTBR", 4, "utf8");
  const patched = Buffer.concat([patchedBody, Buffer.alloc(4, 0)]);
  const assets = path.join(gameDir, "MeuJogo_Data", "resources.assets");
  fs.writeFileSync(assets, origBody);
  const buildTree = path.join(dir, "build", "MeuJogo_Data");
  fs.mkdirSync(buildTree, { recursive: true });
  fs.writeFileSync(path.join(buildTree, "resources.assets"), patched);
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const script = path.join(root, "scripts", "unity-offset-patch.py");
  const run = (args) => spawnSync(py[0], [...py.slice(1), script, ...args], { encoding: "utf8", cwd: root });
  const manifest = path.join(dir, "patch.jsonl");
  const r1 = run(["emit", "--project", path.join(dir, "proj"), "--out", manifest,
    "--build-dir", path.join(dir, "build"), "--orig-dir", gameDir, "--rel", "MeuJogo_Data"]);
  assert(r1.status === 0 && fs.existsSync(manifest), (r1.stdout || "") + (r1.stderr || ""));
  const listed = run(["apply", "--list-games", "--steam-root", dir, "--game", "MeuJogo"]);
  assert(JSON.parse(listed.stdout || "{}").games?.length === 1, listed.stdout || listed.stderr);
  const r2 = run(["apply", "--manifest", manifest, "--steam-root", dir, "--game", "MeuJogo"]);
  assert(r2.status === 0 && /Jogo localizado automaticamente/.test(r2.stdout || ""), (r2.stdout || "") + (r2.stderr || ""));
  assert(fs.readFileSync(assets).equals(patched), "resultado deveria ser igual ao build (padding reanexado)");
  fs.rmSync(dir, { recursive: true, force: true });
  ok("patch de offsets (localiza o jogo na Steam e reproduz o build com padding)");
}
// 73. tabela de UI do .assets (menu/opções) parseia e reescreve a coluna en
{
  const { spawnSync } = await import("node:child_process");
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const r = spawnSync(py[0], [...py.slice(1), path.join(root, "tests", "l10n_table_check.py")],
    { encoding: "utf8", cwd: root });
  assert(r.status === 0, (r.stdout || "") + (r.stderr || ""));
  ok("tabela de UI do assets (parseia zh/en/ja, troca a coluna en e é idempotente)");
}
// 74. literais UTF-16 do Assembly-CSharp.dll (heap #US) no mesmo tamanho
{
  const { spawnSync } = await import("node:child_process");
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const r = spawnSync(py[0], [...py.slice(1), path.join(root, "scripts", "unity-dll-strings.py"), "selftest"],
    { encoding: "utf8", cwd: root });
  assert(r.status === 0, (r.stdout || "") + (r.stderr || ""));
  ok("literais do Assembly-CSharp.dll (heap #US, padding e traducao longa realocada pelo token)");
}
// 75. patch de offsets: arquivo entregue inteiro (replace_file) confere MD5 e copia
{
  const { spawnSync } = await import("node:child_process");
  const dir = path.join(root, "temp", "offset-fullfile");
  fs.rmSync(dir, { recursive: true, force: true });
  const game = path.join(dir, "jogo", "MeuJogo_Data");
  fs.mkdirSync(game, { recursive: true });
  fs.mkdirSync(path.join(dir, "proj", "03_translated"), { recursive: true });
  const orig = Buffer.concat([Buffer.from("HEAD"), Buffer.alloc(16, 0x20)]);
  const bigger = Buffer.concat([orig, Buffer.from("FONTE-PATCH")]);
  fs.writeFileSync(path.join(game, "resources.assets"), orig);
  const build = path.join(dir, "build", "MeuJogo_Data");
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(build, "resources.assets"), bigger);
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const script = path.join(root, "scripts", "unity-offset-patch.py");
  const run = (args) => spawnSync(py[0], [...py.slice(1), script, ...args], { encoding: "utf8", cwd: root });
  const out = path.join(dir, "patch");
  fs.mkdirSync(path.join(out, "files", "MeuJogo_Data"), { recursive: true });
  const manifest = path.join(out, "patch_offsets.jsonl");
  const r1 = run(["emit", "--project", path.join(dir, "proj"), "--out", manifest,
    "--build-dir", path.join(dir, "build"), "--orig-dir", path.join(dir, "jogo"),
    "--rel", "MeuJogo_Data", "--full-file", "MeuJogo_Data/resources.assets"]);
  assert(r1.status === 0, (r1.stdout || "") + (r1.stderr || ""));
  fs.copyFileSync(path.join(build, "resources.assets"), path.join(out, "files", "MeuJogo_Data", "resources.assets"));
  const r2 = run(["apply", "--manifest", manifest, "--game-dir", path.join(dir, "jogo")]);
  assert(r2.status === 0 && /"files_replaced": 1/.test(r2.stdout || ""), (r2.stdout || "") + (r2.stderr || ""));
  assert(fs.readFileSync(path.join(game, "resources.assets")).equals(bigger), "deveria copiar o arquivo do pacote");
  const r3 = run(["apply", "--manifest", manifest, "--game-dir", path.join(dir, "jogo")]);
  assert(r3.status === 0 && /"unchanged": 1/.test(r3.stdout || ""), r3.stdout || "");
  fs.writeFileSync(path.join(game, "resources.assets"), Buffer.from("outro-build"));
  const r4 = run(["apply", "--manifest", manifest, "--game-dir", path.join(dir, "jogo")]);
  assert(r4.status === 1, "deveria recusar arquivo que nao e o original");
  fs.rmSync(dir, { recursive: true, force: true });
  ok("patch de offsets entrega o .assets inteiro (replace_file) e confere o MD5");
}
// 76. project_journal registra a correção, regenera RESUMO.md e o STATUS não apaga o diário
{
  const pm = await import("../src/project-manager.js");
  const dir = path.join(root, "temp", "journal-game");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const slug = "journal-test-" + Date.now();
  pm.initProject({ gameDir: dir, projectName: slug, sourceLang: "en", tone: "neutro" });
  const r = pm.toolProjectJournal({ projectSlug: slug, area: "ui", problem: "menu em inglês",
    cause: "tabela zh/en/ja no .assets", fix: "mapa ui_table_pt.json aplicado no build",
    files: ["05_review/ui_table_pt.json"], verification: "dump do .assets em jogo" });
  assert(r.ok && r.entries === 1, JSON.stringify(r));
  const md = fs.readFileSync(path.join(root, "projects", slug, "RESUMO.md"), "utf8");
  assert(md.includes("menu em inglês") && md.includes("Mapas e listas") && md.includes("ui_table_pt.json"), md);
  const list = pm.toolProjectJournal({ projectSlug: slug, action: "list" });
  assert(list.total === 1 && list.entries[0].area === "ui", JSON.stringify(list));
  pm.writeProjectStatus(slug);
  const journal = fs.readFileSync(path.join(root, "projects", slug, "logs", "fixes.jsonl"), "utf8");
  assert(journal.trim().split("\n").length === 1, "STATUS.md não pode tocar no diário");
  const status = fs.readFileSync(path.join(root, "projects", slug, "STATUS.md"), "utf8");
  assert(status.includes("RESUMO.md"), "STATUS deveria apontar o resumo");
  let threw = false;
  try { pm.toolProjectJournal({ projectSlug: slug, problem: "sem correção" }); } catch { threw = true; }
  assert(threw, "entrada sem fix deveria falhar");
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("project_journal (correção + RESUMO.md + diário preservado pelo STATUS)");
}
// 77. RESUMO.md lista a correção mais recente primeiro e conta os mapas do projeto
{
  const pm = await import("../src/project-manager.js");
  const dir = path.join(root, "temp", "journal-game2");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const slug = "journal-multi-" + Date.now();
  pm.initProject({ gameDir: dir, projectName: slug, sourceLang: "en" });
  pm.toolProjectJournal({ projectSlug: slug, area: "ui", problem: "primeiro", fix: "um" });
  pm.toolProjectJournal({ projectSlug: slug, area: "fonte", problem: "segundo", fix: "dois" });
  fs.writeFileSync(path.join(root, "projects", slug, "05_review", "ui_table_pt.json"),
    JSON.stringify({ a: "b", c: "d" }), "utf8");
  const r = pm.toolProjectJournal({ projectSlug: slug, action: "summary" });
  const md = fs.readFileSync(r.summaryPath, "utf8");
  assert(md.indexOf("segundo") < md.indexOf("primeiro"), "resumo deve mostrar a mais recente primeiro");
  assert(/ui_table_pt\.json`?\s*\|\s*2/.test(md), md);
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("RESUMO.md (ordem inversa das correções + inventário dos mapas do projeto)");
}
// 78. validate_patch detecta acento com métrica de célula CJK (W_FONT_METRIC_DRIFT)
{
  const { spawnSync } = await import("node:child_process");
  const { codeForIssue } = await import("../src/logger.js");
  assert(codeForIssue("font-metric-drift", "warning") === "W_FONT_METRIC_DRIFT",
    "kind font-metric-drift deveria virar W_FONT_METRIC_DRIFT");
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const r = spawnSync(py[0], [...py.slice(1), path.join(root, "scripts", "unity-validate-build.py"), "--selftest"],
    { encoding: "utf8", cwd: root });
  if (r.status === 127 || /No module named 'UnityPy'/.test((r.stderr || "") + (r.stdout || ""))) {
    ok("fontMetricDrift (SKIP: sem UnityPy)");
  } else {
    assert(r.status === 0, (r.stdout || "") + (r.stderr || ""));
    const o = JSON.parse((r.stdout || "").trim().split("\n").pop());
    assert(o.ok === true, JSON.stringify(o));
    assert(o.driftStatus === "drift" && o.detected.includes("á"), JSON.stringify(o));
    assert(o.cleanStatus === "ok" && o.cleanDrift === 0, JSON.stringify(o));
    assert(JSON.stringify(o.missingReal) === '["2"]', JSON.stringify(o));
    assert(JSON.stringify(o.unverified) === '["sem_leitor"]', JSON.stringify(o));
    assert(JSON.stringify(o.pending) === '["prefab.assets"]', JSON.stringify(o));
    assert(o.slot === true, JSON.stringify(o));
    assert(o.textFallback === true, `fallback por texto (id fóssil): ${JSON.stringify(o)}`);
    ok("fontMetricDrift (acento CJK) + auditoria (faltando real x tabela sem leitor x extraido sem injecao)");
  }
}
// 79. rotulos de cena: o build re-deriva o offset pelo texto (todas as ocorrencias)
{
  const { spawnSync } = await import("node:child_process");
  const dir = path.join(root, "temp", "scene-all-matches");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const bloco = (s) => {
    const t = Buffer.from(s, "utf8");
    const head = Buffer.alloc(4);
    head.writeUInt32LE(t.length, 0);
    return Buffer.concat([head, t, Buffer.alloc(4, 0x20)]);
  };
  const src = Buffer.concat([
    Buffer.alloc(16, 0), bloco("Press P to shoot"), Buffer.alloc(8, 0),
    bloco("Press P to shoot"), bloco("Other label"), Buffer.alloc(16, 0),
    // rotulo ja traduzido num build anterior: a origem nao existe mais na cena
    bloco("Aperte L"), Buffer.alloc(8, 0),
  ]);
  const srcPath = path.join(dir, "level199");
  const outPath = path.join(dir, "level199.out");
  const valuesPath = path.join(dir, "values.json");
  const reportPath = path.join(dir, "report.json");
  fs.writeFileSync(srcPath, src);
  fs.writeFileSync(valuesPath, JSON.stringify([
    { id: "0x0000ffff", source: "Press P to shoot", translation: "Aperte P" },
    { id: "0x0000aaaa", source: "Press L to jump", translation: "Aperte L" },
  ]), "utf8");
  const py = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const r = spawnSync(py[0], [...py.slice(1), path.join(root, "scripts", "unity-scene-labels.py"),
    "--src", srcPath, "--out", outPath, "--table", "level199",
    "--values", valuesPath, "--all-matches", "--report", reportPath],
  { encoding: "utf8", cwd: root });
  assert(r.status === 0, (r.stdout || "") + (r.stderr || ""));
  const rep = JSON.parse(fs.readFileSync(reportPath, "utf8"));
  assert(rep.applied === 2, `deveria aplicar nas 2 ocorrencias: ${JSON.stringify(rep)}`);
  assert(rep.sizePreserved === true, "tamanho da cena deve ser preservado");
  const out = fs.readFileSync(outPath);
  assert(out.length === src.length, "cena nao pode crescer");
  const conta = (buf, s) => { let n = 0, i = 0; for (;;) { i = buf.indexOf(Buffer.from(s, "utf8"), i); if (i < 0) return n; n += 1; i += 1; } };
  assert(conta(out, "Aperte P") === 2 && conta(out, "Press P to shoot") === 0,
    "as duas copias deveriam estar traduzidas (mesmo com id velho no jsonl)");
  assert(conta(out, "Other label") === 1, "outro rotulo nao pode ser tocado");
  // Ja traduzido nao e "nao encontrado": origem ausente + traducao no lugar.
  assert(rep.alreadyTranslated.length === 1, `esperava 1 ja traduzido: ${JSON.stringify(rep.alreadyTranslated)}`);
  assert(rep.alreadyTranslated[0].source === "Press L to jump", JSON.stringify(rep.alreadyTranslated));
  assert(rep.missed.length === 0, `nada deveria faltar: ${JSON.stringify(rep.missed)}`);
  // Offset final de cada rotulo aplicado (o build grava de volta como `id`).
  assert(rep.offsets.length === 2 && rep.offsets.every((o) => Number.isInteger(o.offset)),
    `offsets re-derivados: ${JSON.stringify(rep.offsets)}`);
  fs.rmSync(dir, { recursive: true, force: true });
  ok("rotulos de cena (--all-matches: offset re-derivado, ja traduzido x nao encontrado, offsets devolvidos)");
}
// 80. patch_font: acento com célula CJK em TTF volta ao avanço/bearing da letra base
{
  const o = runPy([
    "import importlib.util, io, json",
    "from fontTools.ttLib import TTFont",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    "donor = pf.pick_donor('')",
    "tt = TTFont(donor)",
    "cmap = tt.getBestCmap(); hmtx = tt['hmtx']",
    "# como no simkai do Bloody Spell: 'á' com 1 em e bearing deslocado, 'í' com 1 em",
    "bw, blsb = hmtx[cmap[ord('a')]]",
    "hmtx[cmap[ord('á')]] = (bw * 2, blsb + 30)",
    "iw, ilsb = hmtx[cmap[ord('i')]]",
    "hmtx[cmap[ord('í')]] = (iw * 2, ilsb + 40)",
    "buf = io.BytesIO(); tt.save(buf); raw = buf.getvalue()",
    "drift = sorted(d['char'] for d in pf.ttf_accent_drift(raw))",
    "fixed_raw, fixed = pf.normalize_ttf_metrics(raw)",
    "after = pf.ttf_accent_drift(fixed_raw)",
    "_, fixed2 = pf.normalize_ttf_metrics(fixed_raw)",
    "tt2 = TTFont(io.BytesIO(fixed_raw), lazy=True)",
    "cm = tt2.getBestCmap(); hm = tt2['hmtx']",
    "adv = {'a': hm[cm[ord('a')]][0], 'á': hm[cm[ord('á')]][0],",
    "       'i': hm[cm[ord('i')]][0], 'í': hm[cm[ord('í')]][0]}",
    "lsb = {'a': hm[cm[ord('a')]][1], 'á': hm[cm[ord('á')]][1]}",
    "codes = pf.ttf_codepoints(fixed_raw) >= pf.ttf_codepoints(raw)",
    "print(json.dumps({'donor': bool(donor), 'drift': drift, 'fixed': sorted(d['char'] for d in fixed),",
    "  'after': len(after), 'again': len(fixed2), 'adv': adv, 'lsb': lsb, 'codes': codes,",
    "  'changed': fixed_raw != raw}))",
  ].join("\n"));
  if (!o) ok("patch_font métricas de acento em TTF (SKIP: sem python)");
  else {
    assert(o.donor === true, "sem fonte doadora no sistema para o teste");
    assert(o.drift.join("") === "áí", JSON.stringify(o));
    assert(o.fixed.join("") === "áí" && o.after === 0, JSON.stringify(o));
    assert(o.adv["á"] === o.adv["a"] && o.adv["í"] === o.adv["i"], JSON.stringify(o.adv));
    assert(o.lsb["á"] === o.lsb["a"], JSON.stringify(o.lsb));
    assert(o.again === 0 && o.codes === true && o.changed === true, JSON.stringify(o));
    ok("patch_font métricas de acento em TTF (acento volta ao avanço/bearing da base, idempotente)");
  }
}
// 81. project_journal: scope (project/global/engine:<x>) gravado e lido, com fallback para entrada antiga
{
  const pm = await import("../src/project-manager.js");
  const dir = path.join(root, "temp", "journal-scope");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const slug = "journal-scope-" + Date.now();
  pm.initProject({ gameDir: dir, projectName: slug, sourceLang: "en" });
  pm.toolProjectJournal({ projectSlug: slug, area: "fonte", problem: "acento CJK", fix: "normaliza hmtx", scope: "engine:unity" });
  pm.toolProjectJournal({ projectSlug: slug, area: "qa", problem: "regra universal", fix: "qa_rule global", escopo: "GLOBAL" });
  pm.toolProjectJournal({ projectSlug: slug, area: "build", problem: "slot do jogo", fix: "encurtar" });
  pm.toolProjectJournal({ projectSlug: slug, area: "build", problem: "escopo invalido", fix: "cai em project", scope: "outro-jogo" });
  const journalPath = path.join(root, "projects", slug, "logs", "fixes.jsonl");
  // entrada da v0.18.x, sem `scope`: precisa ser lida como "project" sem reescrever o diário
  fs.appendFileSync(journalPath, JSON.stringify({ ts: "2026-01-01T00:00:00.000Z", project: slug,
    stage: "manual", area: "legado", problem: "sem campo", cause: "", fix: "antiga",
    files: [], verification: "", next: "" }) + "\n", "utf8");
  const before = fs.readFileSync(journalPath, "utf8");
  const list = pm.toolProjectJournal({ projectSlug: slug, action: "list", limit: 10 });
  const scopes = list.entries.map((e) => e.scope);
  assert(JSON.stringify(scopes) === JSON.stringify(["engine:unity", "global", "project", "project", "project"]),
    JSON.stringify(scopes));
  assert(fs.readFileSync(journalPath, "utf8") === before, "ler o diário não pode reescrevê-lo");
  assert(pm.normalizeJournalScope("engine:Unity") === "engine:unity", "scope engine deve ir para minúsculas");
  assert(pm.normalizeJournalScope("") === "project" && pm.normalizeJournalScope("outro-jogo") === "project",
    "escopo desconhecido deveria cair em project");
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("project_journal scope (engine:unity/global/project, entrada antiga lida como project, diário intacto)");
}
// 82. RESUMO.md: etiqueta de escopo no cabeçalho + seção de descobertas reutilizáveis
{
  const pm = await import("../src/project-manager.js");
  const dir = path.join(root, "temp", "journal-scope2");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const slug = "journal-reuse-" + Date.now();
  pm.initProject({ gameDir: dir, projectName: slug, sourceLang: "en" });
  pm.toolProjectJournal({ projectSlug: slug, area: "fonte", problem: "acento CJK", fix: "normaliza hmtx", scope: "engine:unity" });
  pm.toolProjectJournal({ projectSlug: slug, area: "qa", problem: "regra universal", fix: "qa_rule global", scope: "global" });
  pm.toolProjectJournal({ projectSlug: slug, area: "build", problem: "slot do jogo", fix: "encurtar o rótulo" });
  const r = pm.toolProjectJournal({ projectSlug: slug, action: "summary" });
  const md = fs.readFileSync(r.summaryPath, "utf8");
  assert(md.includes("`engine:unity` · ") && md.includes("`global` · "), md.slice(0, 1200));
  assert(/### \d{4}-\d{2}-\d{2} · `project` · build/.test(md), "cabeçalho sem etiqueta de escopo");
  assert(md.includes("## Descobertas reutilizáveis"), "seção de descobertas reutilizáveis ausente");
  const sec = md.slice(md.indexOf("## Descobertas reutilizáveis"), md.indexOf("## Mapas e listas do projeto"));
  assert(sec.includes("acento CJK") && sec.includes("regra universal"), sec);
  assert(!sec.includes("slot do jogo"), "correção do próprio jogo não pode entrar na seção de reuso");
  assert(sec.includes("ui_table_pt.json") && sec.includes("projects/<slug>/"),
    "seção deveria lembrar que os mapas locais ficam no projeto");
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("RESUMO.md (etiqueta de escopo por correção + seção de descobertas reutilizáveis)");
}
// 83. patch_font --scan: relatório de fonte (drift >= 1,5x, glifo ausente) e
// acento mesclado de doador CJK normalizado depois do merge
{
  const o = runPy([
    "import importlib.util, io, json, os, tempfile",
    "from types import SimpleNamespace as NS",
    "from fontTools.ttLib import TTFont",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    "donor = pf.pick_donor('')",
    "if not donor: print(json.dumps({'donor': False})); raise SystemExit",
    "# alvo: 'ã' apagado do cmap e 'á' com avanço de célula CJK (2x a base)",
    "tt = TTFont(donor); cmap = tt.getBestCmap(); hmtx = tt['hmtx']",
    "for t in tt['cmap'].tables: t.cmap.pop(ord('ã'), None)",
    "bw, blsb = hmtx[cmap[ord('a')]]",
    "hmtx[cmap[ord('á')]] = (bw * 2, blsb + 30)",
    "buf = io.BytesIO(); tt.save(buf); alvo = buf.getvalue()",
    "scan = pf.scan_font(NS(m_FontData=list(alvo), m_Name='alvo'), None, ['á', 'ã', 'a'])",
    "# doador também com 'ã' em célula CJK: o glifo mesclado não pode herdar o avanço",
    "tt2 = TTFont(donor); cm2 = tt2.getBestCmap(); h2 = tt2['hmtx']",
    "aw, alsb = h2[cm2[ord('a')]]",
    "h2[cm2[ord('ã')]] = (aw * 2, alsb + 20)",
    "buf2 = io.BytesIO(); tt2.save(buf2)",
    "tmp = tempfile.NamedTemporaryFile(delete=False, suffix='.ttf'); tmp.write(buf2.getvalue()); tmp.close()",
    "font = NS(m_FontData=list(alvo), m_Name='alvo')",
    "res = pf.patch_ttf_font(font, ['ã'], tmp.name, apply=True, rebuild=True)",
    "os.unlink(tmp.name)",
    "tt3 = TTFont(io.BytesIO(bytes(font.m_FontData)), lazy=True)",
    "cm3 = tt3.getBestCmap(); h3 = tt3['hmtx']",
    "adv = {'a': h3[cm3[ord('a')]][0], 'ã': h3[cm3[ord('ã')]][0] if cm3.get(ord('ã')) else None,",
    "       'á': h3[cm3[ord('á')]][0]}",
    "print(json.dumps({'donor': True, 'scanDrift': ''.join(scan.get('metricDrift') or []),",
    "  'scanMissing': ''.join(scan.get('missing') or []), 'ratio': scan.get('maxRatio'),",
    "  'dataGrew': len(alvo) > 1000, 'injected': res.get('injected'), 'adv': adv,",
    "  'codes': ord('ã') in pf.ttf_codepoints(bytes(font.m_FontData))}))",
  ].join("\n"));
  if (!o) ok("patch_font --scan (SKIP: sem python)");
  else if (o.donor === false) ok("patch_font --scan (SKIP: sem fonte doadora)");
  else {
    assert(o.scanDrift === "á", JSON.stringify(o));
    assert(o.scanMissing === "ã", JSON.stringify(o));
    assert(o.ratio >= 1.9, `razão máxima: ${o.ratio}`);
    assert(o.injected === 1 && o.codes === true, JSON.stringify(o));
    assert(o.adv["ã"] === o.adv["a"] && o.adv["á"] === o.adv["a"],
      `acento mesclado manteve o avanço do doador: ${JSON.stringify(o.adv)}`);
    ok("patch_font --scan (drift >= 1,5x e glifo ausente reportados; acento mesclado volta ao avanço da base)");
  }
}
// 84. textura de UI: override zera m_StreamData (atlas inline) e recusa pasta vazia
{
  const o = runPy([
    "import importlib.util, json",
    "from types import SimpleNamespace as NS",
    "spec = importlib.util.spec_from_file_location('tx', 'scripts/unity-texture-override.py')",
    "tx = importlib.util.module_from_spec(spec); spec.loader.exec_module(tx)",
    "sd = NS(path='archive', offset=10, size=20)",
    "tex = NS(m_StreamData=sd)",
    "first = tx.inline_texture(tex)",
    "second = tx.inline_texture(tex)",
    "rc = tx.main(['--assets', 'nao-existe.assets', '--dir', 'temp/nao-existe-texturas', '--apply'])",
    "print(json.dumps({'first': first, 'second': second, 'path': sd.path,",
    "  'offset': sd.offset, 'size': sd.size, 'rc': rc}))",
  ].join("\n"));
  if (!o) ok("unity-texture-override (SKIP: sem python)");
  else {
    assert(o.first === true && o.second === false, JSON.stringify(o));
    assert(o.path === "" && o.offset === 0 && o.size === 0, JSON.stringify(o));
    assert(o.rc === 1, `pasta ausente deve falhar: ${JSON.stringify(o)}`);
    ok("unity-texture-override (atlas inline idempotente, pasta de texturas obrigatória)");
  }
}
// 85. fonte: doador com célula vazia não pode virar "letra em branco" e glifo
// vazio no alvo é refeito (foi o que deixou "Dem nio"/"Irm o" no menu)
{
  const o = runPy([
    "import importlib.util, io, json, tempfile",
    "from fontTools.ttLib import TTFont",
    "from fontTools.ttLib.tables._g_l_y_f import Glyph",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    "donor = pf.pick_donor('')",
    "if not donor: print(json.dumps({'donor': False})); raise SystemExit",
    "def vazio(raw, ch):",
    "    tt = TTFont(io.BytesIO(raw)); name = tt.getBestCmap().get(ord(ch))",
    "    g = Glyph(); g.numberOfContours = 0; tt['glyf'][name] = g",
    "    b = io.BytesIO(); tt.save(b); return b.getvalue()",
    "real = open(donor, 'rb').read()",
    "# alvo com 'ã' no cmap e célula vazia (o defeito do 迷你简雪君)",
    "alvo = vazio(real, 'ã')",
    "doador_vazio = vazio(real, 'ã')",
    "antes = pf.ttf_char_has_ink(alvo, 'ã')",
    "data, strategy, still, empty, sources = pf.patch_ttf_bytes(",
    "    alvo, ['ã'], [('vazio', doador_vazio), ('bom', real)])",
    "ink = pf.ttf_glyph_ink(TTFont(io.BytesIO(data)), TTFont(io.BytesIO(data)).getBestCmap().get(ord('ã')))",
    "# só doador vazio: não inventa glifo branco nem troca a fonte",
    "data2, strategy2, still2, empty2, _ = pf.patch_ttf_bytes(alvo, ['ã'], [('vazio', doador_vazio)])",
    "font = type('F', (), {})(); font.m_FontData = list(alvo)",
    "res = pf.patch_ttf_font(font, ['ã'], '', apply=True, extra_donors=[('bom', real)])",
    "rep = pf.ttf_char_has_ink(bytes(font.m_FontData), 'ã')",
    "print(json.dumps({'donor': True, 'antes': antes, 'ink': ink, 'sources': sources,",
    "  'strategy': strategy, 'still': strategy2, 'emptyOnly': empty2,",
    "  'dataSame': data2 == alvo, 'repair': rep, 'injected': res.get('injected'),",
    "  'missingBlank': 'ã' in (res.get('missing') or [])}))",
  ].join("\n"));
  if (!o) ok("glifo sem contorno (SKIP: sem python)");
  else if (o.donor === false) ok("glifo sem contorno (SKIP: sem fonte doadora)");
  else {
    assert(o.antes === false, `fixture deveria começar sem contorno: ${JSON.stringify(o)}`);
    assert(o.ink > 0 && o.sources["ã"] === "bom",
      `doador vazio não pode vencer: ${JSON.stringify(o)}`);
    assert(o.still !== "merge-glyphs" && o.emptyOnly.includes("ã") && o.dataSame,
      `só com doador vazio a fonte não muda: ${JSON.stringify(o)}`);
    assert(o.missingBlank === true && o.repair === true && o.injected === 1,
      `glifo vazio no alvo tem de ser refeito: ${JSON.stringify(o)}`);
    ok("glifo sem contorno (doador vazio ignorado, glifo vazio do alvo refeito com desenho)");
  }
}
// limpeza dos projetos de teste
{
  const pmc = await import("../src/project-manager.js");
  for (const e of fs.readdirSync(path.join(root, "projects"), { withFileTypes: true })) {
    if (e.isDirectory() && /^(test-.*|jogo-[ab]|detect|review)-\d+$/.test(e.name)) {
      fs.rmSync(path.join(root, "projects", e.name), { recursive: true, force: true });
    }
  }
  fs.rmSync(path.join(root, "temp", "mem-test.json"), { force: true });
      for (const d of ["gameA", "gameB", "fake-unity-proj", "scene-game", "offset-fullfile", "journal-game", "journal-game2", "scene-all-matches"]) fs.rmSync(path.join(root, "temp", d), { recursive: true, force: true });
  pmc.clearActive();
}
// 86-88. instalador NSIS + créditos contínuos (v0.23.0)
const pm = await import("../src/project-manager.js");
const inst = await import("../src/installer.js");
const logger = await import("../src/logger.js");
const { spawnSync } = await import("node:child_process");
const runInstallerScript = (script, args) => {
  const py = pythonBin();
  assert(py, "python não encontrado para gerar o instalador nos testes");
  return spawnSyncCore(py, [...(py === "py" ? ["-3"] : []), script, ...args], {
    cwd: root, encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
};
const nsisSlug = `test-nsis-${Date.now()}`;
const nsisGame = path.join(root, "temp", "nsis-game");
const nsisApi = path.join(root, "projects", nsisSlug);

function makeNsisFixture() {
  fs.rmSync(nsisGame, { recursive: true, force: true });
  fs.mkdirSync(path.join(nsisGame, "Game_Data"), { recursive: true });
  fs.writeFileSync(path.join(nsisGame, "Game.exe"), "MZ fake");
  fs.writeFileSync(path.join(nsisGame, "Game_Data", "level0"), "level0 original");
  fs.writeFileSync(path.join(nsisGame, "Game_Data", "sharedassets0.assets"), "assets original");
  pm.createProject({ name: "NSIS Test Game", slug: nsisSlug, gameDir: nsisGame, exePath: "Game.exe", activate: false });
  const off = path.join(nsisApi, "06_build", "offset_patch");
  fs.mkdirSync(path.join(off, "files", "Game_Data"), { recursive: true });
  fs.writeFileSync(path.join(off, "patch_offsets.jsonl"), [
    JSON.stringify({ file: "Game_Data/level0", offset: 0, length: 6, orig_md5: "x" }),
    JSON.stringify({ file: "Game_Data/sharedassets0.assets", offset: 0, length: 6, orig_md5: "y" }),
  ].join("\n") + "\n");
  fs.writeFileSync(path.join(off, "aplicar_patch.py"), "print('applier')\n");
  fs.writeFileSync(path.join(off, "files", "Game_Data", "sharedassets0.assets"), "assets PTBR!!");
  // VPatch: o .pat sai de _backup_jogo_original -> patch, nunca do jogo atual.
  const orig = path.join(nsisApi, "06_build", "_backup_jogo_original", "Game_Data");
  const build = path.join(nsisApi, "06_build", "patch", "Game_Data");
  fs.mkdirSync(orig, { recursive: true });
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(orig, "level0"), "level0 original");
  fs.writeFileSync(path.join(orig, "sharedassets0.assets"), "assets original");
  fs.writeFileSync(path.join(build, "level0"), "level0 traduzido!");
  fs.writeFileSync(path.join(build, "sharedassets0.assets"), "assets PTBR!!");
}
makeNsisFixture();

// 86. créditos padrão + registro contínuo deduplicado + credits_extra.json no STATUS
{
  const meta = pm.readProject(nsisSlug);
  assert.strictEqual(meta.credits.translator, "Lucas Daniel (Hibiki Hayato)");
  assert.strictEqual(meta.credits.reviewer, "Lucas Daniel (Hibiki Hayato)");
  assert.strictEqual(pm.registerProjectTool(nsisSlug, { name: "UnityPy" }).added, true);
  assert.strictEqual(pm.registerProjectTool(nsisSlug, { name: "UnityPy", stage: "06_build" }).added, false);
  assert.strictEqual(pm.registerProjectTool(nsisSlug, { name: "RAD Video Tools", author: "RAD Game Tools / Epic Games", role: "Conversão de vídeos" }).added, true);
  const creditos = pm.readCredits(nsisSlug);
  assert.deepStrictEqual(creditos.tools.map((t) => t.name), ["UnityPy", "RAD Video Tools"]);
  assert.strictEqual(creditos.tools[0].author, "K0lb3");
  const extra = path.join(nsisApi, "05_review", "credits_extra.json");
  fs.writeFileSync(extra, JSON.stringify([{ name: "UABEA", author: "nesrak1", role: "Editor de assets" }]));
  assert(pm.readCredits(nsisSlug).tools.some((t) => t.name === "UABEA"), "credits_extra.json deve entrar nos créditos");
  const st = pm.syncProjectStatus(nsisSlug);
  const md = fs.readFileSync(st.statusPath, "utf8");
  assert(md.includes("## Créditos") && md.includes("RAD Video Tools") && md.includes("UABEA"));
  assert(md.includes("créditos**: tradução e revisão por Lucas Daniel (Hibiki Hayato)"));
  ok("créditos: padrão, dedupe de ferramentas e credits_extra.json no STATUS");
}

// 87. .nsi em utf-8-sig, Unicode true, créditos, libraryfolders.vdf e backup dinâmico
{
  const r = runInstallerScript(path.join(root, "scripts", "build-nsis-installer.py"), ["--project-slug", nsisSlug, "--version", "0.0.1", "--dry-run", "--json"]);
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  const rep = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  assert(rep.ok && rep.mode === "offset" && rep.files === 2, JSON.stringify(rep));
  assert(rep.vpatch && rep.vpatch.patches === 2, JSON.stringify(rep.vpatch));
  const payloadDir = path.join(nsisApi, "06_build", "installer", "payload");
  assert(fs.existsSync(path.join(payloadDir, "1.pat")) && fs.existsSync(path.join(payloadDir, "2.pat")),
    "um .pat por arquivo no payload");
  const iniPatches = fs.readFileSync(path.join(payloadDir, "patches.ini"), "latin1");
  assert(iniPatches.includes("count=2") && iniPatches.includes("1=Game_Data\\level0"), iniPatches);
  const raw = fs.readFileSync(rep.nsiPath);
  assert.deepStrictEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "o .nsi precisa de BOM utf-8");
  const nsi = raw.toString("utf8");
  assert(nsi.includes("Unicode true"));
  assert(nsi.includes("libraryfolders.vdf") && nsi.includes("SteamPath"));
  assert(nsi.includes('"path"'));
  // SteamPath vem como "c:/program files (x86)/steam": FileOpen/CopyFiles do
  // NSIS recusam "/" e a sonda de escrita acusava falta de permissão numa
  // pasta gravável. Todo caminho (SteamPath, InstallPath, digitado) é normalizado.
  assert(nsi.includes("Function NormalizarCaminho"), "o .nsi precisa normalizar caminho");
  assert((nsi.match(/Call NormalizarCaminho/g) || []).length >= 3,
    "normalizar SteamPath, InstallPath e caminho digitado à mão");
  const scanSteam = nsi.slice(nsi.indexOf("Function ScanSteam"), nsi.indexOf("Function AutoDetect"));
  assert(scanSteam.indexOf("Call NormalizarCaminho") < scanSteam.indexOf('Push "$0\\steamapps\\common"'),
    "normalizar o SteamPath antes de montar o caminho da biblioteca");
  // Atualizar de uma versão anterior da tradução: o CRC do .pat recusa o arquivo
  // traduzido por outro pacote, então o instalador restaura o original do
  // _Backup_Traducao e reaplica o mesmo .pat uma vez (antes abortava com 2).
  assert(nsi.includes("restaurando o original do backup"),
    "o .nsi precisa restaurar do backup e reaplicar quando o arquivo é de outra versão");
  const retry = nsi.slice(nsi.indexOf("restaurando o original do backup"),
    nsi.indexOf("restaurando o original do backup") + 1400);
  assert(retry.includes("CopyFiles /SILENT") && retry.includes("vpatch::vpatchfile"),
    "restaurar o arquivo do backup e reaplicar o mesmo .pat");
  assert(nsi.includes("Lucas Daniel (Hibiki Hayato)") && nsi.includes("NSIS (Nullsoft"));
  assert(nsi.includes("CreateDirectory \"$INSTDIR\\${BACKUP_DIR}\\Game_Data\""));
  assert(nsi.includes("IfFileExists \"$INSTDIR\\${BACKUP_DIR}\\Game_Data\\level0\""));
  assert(nsi.includes("Desinstalar_Traducao.exe") && nsi.includes('Section "Uninstall"'));
  // O desinstalador tem de copiar do backup QUANDO ele existe: o idioma
  // `IfFileExists ... +2 0` pulava a cópia e depois apagava o backup.
  // A restauração virou `Function un.RestaurarBackup` (reusada no rollback);
  // o bloco do desinstalador começa nela.
  const uninst = nsi.slice(nsi.indexOf("Function un.RestaurarBackup"));
  assert(uninst.includes('CopyFiles /SILENT "$INSTDIR\\${BACKUP_DIR}\\Game_Data\\level0" "$INSTDIR\\Game_Data\\level0"'),
    uninst.slice(0, 400));
  assert(!uninst.includes('IfFileExists "$INSTDIR\\${BACKUP_DIR}'), "restauro não pode pular o CopyFiles");
  assert(uninst.includes("${If} ${Errors}") && uninst.includes("Abort"), "falha no restauro precisa abortar antes de apagar o backup");
  // VPatch: laço por índice, resposta idempotente e abort com versão errada.
  assert(nsi.includes("vpatch::vpatchfile"), "aplicação por VPatch no .nsi");
  assert(nsi.includes('ReadINIStr $1 "$INSTDIR\\${PAYLOAD_DIR}\\patches.ini" patches count'));
  assert(nsi.includes("OK, new version already installed"), "VPatch idempotente precisa ser tratado");
  assert(nsi.includes("Function RestaurarBackup") && nsi.includes("Call RestaurarBackup"),
    "restauração compartilhada entre falha do patch e desinstalador");
  assert(nsi.includes("SetErrorLevel 2"), "falha em modo silencioso precisa sair com código 2");
  assert(!nsi.includes("aplicar_patch.exe") && !nsi.includes("py -3"),
    "VPatch não deve mais depender do applier Python/exe");
  ok(".nsi: BOM utf-8, Unicode true, créditos, Steam/bibliotecas, backup dinâmico e restauro no desinstalador");
}

// 88. compilação real do .exe (MD5 streaming) + gate de release bloqueando com erros abertos
{
  const r = inst.toolBuildNsisInstaller({ projectSlug: nsisSlug, version: "0.0.1" });
  if (!r.ok) {
    // Ambiente sem makensis e sem download: valida só o gate, sem fingir compilação.
    console.log(`SKIP makensis indisponível: ${String(r.error || "").slice(0, 160)}`);
    assert(r.ok === false);
  } else {
    assert(fs.existsSync(r.installerPath), r.installerPath);
    const dados = fs.readFileSync(r.installerPath);
    const md5 = (await import("node:crypto")).createHash("md5").update(dados).digest("hex");
    assert.strictEqual(r.md5, md5, "MD5 do instalador deve bater");
    assert.strictEqual(r.sizeBytes, dados.length);
    assert(r.toolsCount >= 2, "créditos devem incluir as ferramentas do pipeline");
  }
  logger.logEvent(nsisSlug, { stage: "06_build", severity: "error", code: "E_TESTE_GATE_NSIS", message: "erro aberto de teste" });
  const bloqueado = inst.toolBuildNsisInstaller({ projectSlug: nsisSlug });
  assert.strictEqual(bloqueado.blocked, true);
  assert.strictEqual(bloqueado.ok, false);
  assert((bloqueado.openIssues || []).some((e) => e.code === "E_TESTE_GATE_NSIS"));
  const forçado = inst.toolBuildNsisInstaller({ projectSlug: nsisSlug, force: true });
  assert.strictEqual(forçado.blocked, undefined);
  fs.rmSync(nsisGame, { recursive: true, force: true });
  ok("instalador: compilação real, MD5 streaming e gate bloqueando erros abertos");
}

// 89. overflow de build antigo: build sem overflow fecha o E_INJECT_SIZE_MISMATCH
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-overflow-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const gameDir = path.join(root, "temp", "overflow-game");
  const dataDir = path.join(gameDir, "Game_Data");
  fs.rmSync(gameDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const anchor = Buffer.from("UnityEngine.UI.Text");
  const en = Buffer.from("Open the door");
  const head = Buffer.concat([Buffer.alloc(16, 0), anchor, Buffer.alloc(8, 0)]);
  const off = head.length + 4;
  fs.writeFileSync(path.join(dataDir, "level9"), Buffer.concat([head, u32(en.length), en, Buffer.alloc(4, 0)]));
  const p = pm.createProject({ name: "Overflow Build", slug, engine: "unity", gameDir, sourceLang: "en", activate: false });
  fs.mkdirSync(p.paths.translated, { recursive: true });
  const jsonl = path.join(p.paths.translated, "scene.jsonl");
  const rec = (t) => JSON.stringify({ table: "level9", id: "0x" + off.toString(16).padStart(8, "0"),
    field: "label", kind: "scene-label", source: "Open the door", translation: t });
  fs.writeFileSync(jsonl, rec("Abrir a porta imediatamente") + "\n", "utf8");
  const grande = tools.toolBuildPatch(null, null, "auto", slug, { inject: true });
  assert(Array.isArray(grande.scenes) && grande.scenes[0].overflow === 1, JSON.stringify(grande.scenes));
  const abertos = () => logger.openIssues(logger.readEvents(slug)).map((e) => e.code);
  assert(abertos().includes("E_INJECT_SIZE_MISMATCH"), `overflow precisa abrir o erro: ${abertos().join()}`);
  fs.writeFileSync(jsonl, rec("Abrir porta") + "\n", "utf8");
  const ajustado = tools.toolBuildPatch(null, null, "auto", slug, { inject: true });
  assert(ajustado.scenes[0].overflow === 0, JSON.stringify(ajustado.scenes));
  assert(!abertos().includes("E_INJECT_SIZE_MISMATCH"), `build sem overflow precisa fechar o erro: ${abertos().join()}`);
  fs.rmSync(gameDir, { recursive: true, force: true });
  ok("overflow stale: build com overflow abre o erro e build ajustado fecha (auto_fixed)");
}

// 90. créditos: catálogo único (core/credits.json) lido por JS e Python
{
  const catalog = JSON.parse(fs.readFileSync(path.join(root, "core", "credits.json"), "utf8"));
  assert.strictEqual(pm.DEFAULT_CREDIT_AUTHOR, catalog.defaultAuthor);
  assert.deepStrictEqual(pm.KNOWN_TOOLS, catalog.tools);
  assert.deepStrictEqual(pm.STAGE_TOOLS, catalog.stageTools);
  // Nenhuma cópia do autor padrão/entrada NSIS fora do catálogo (o JS e o
  // Python só leem `core/credits.json`).
  const copias = [];
  for (const dir of ["src", "scripts"]) {
    for (const f of fs.readdirSync(path.join(root, dir))) {
      const full = path.join(root, dir, f);
      if (!/\\.(js|py)$/.test(f) || !fs.statSync(full).isFile()) continue;
      const txt = fs.readFileSync(full, "utf8");
      if (txt.includes("Lucas Daniel") || txt.includes("Nullsoft & NSIS")) copias.push(`${dir}/${f}`);
    }
  }
  assert.deepStrictEqual(copias, [], `créditos duplicados fora de core/credits.json: ${copias.join(", ")}`);
  const o = runPy([
    "import json, sys",
    "sys.path.insert(0, 'scripts')",
    "import project_paths as pp",
    "norm = pp.normalize_credits({'tools': [" +
      "{'name': 'NSIS (Nullsoft Scriptable Install System)'}, " +
      "{'name': 'UnityPy', 'stage': '06_build'}, " +
      "{'name': 'UnityPy', 'role': 'x'}]})",
    "print(json.dumps({'defaultAuthor': pp.DEFAULT_CREDIT_AUTHOR, 'known': sorted(pp.KNOWN_TOOLS),",
    "  'stageTools': pp.STAGE_TOOLS, 'nsisAuthor': norm['tools'][0]['author'],",
    "  'dedupe': len(norm['tools']), 'unityStage': norm['tools'][1]['stage'],",
    "  'translator': norm['translator']}))",
  ].join("\n"));
  if (!o) ok("créditos: catálogo único core/credits.json (SKIP: sem python)");
  else {
    assert.strictEqual(o.defaultAuthor, catalog.defaultAuthor);
    assert.deepStrictEqual(o.known, Object.keys(catalog.tools).sort(), JSON.stringify(o.known));
    assert.deepStrictEqual(o.stageTools, catalog.stageTools);
    assert.strictEqual(o.nsisAuthor, catalog.tools["NSIS (Nullsoft Scriptable Install System)"].author);
    assert.strictEqual(o.dedupe, 2, `dedupe por name: ${o.dedupe}`);
    assert.strictEqual(o.unityStage, catalog.tools.UnityPy.stage);
    assert.strictEqual(o.translator, catalog.defaultAuthor);
    ok("créditos: catálogo único (core/credits.json) lido por JS e Python, com dedupe");
  }
}

// 91. ícone do jogo: .ico multi-tamanho montado dos RT_ICON + MUI_ICON no .nsi
{
  const o = runPy([
    "import importlib.util, json, os, struct",
    "spec = importlib.util.spec_from_file_location('bni', 'scripts/build-nsis-installer.py')",
    "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
    "def dib(w, h):",
    "    return struct.pack('<IiiHH', 40, w, h * 2, 1, 32) + b'\\x00' * 16 + b'\\x00' * (w * h * 4)",
    "os.makedirs(os.path.join('temp', 'ico-game'), exist_ok=True)",
    "open(os.path.join('temp', 'ico-game', 'BloodySpell.exe'), 'wb').close()",
    "exe = m.achar_executavel(os.path.join('temp', 'ico-game'), '', 'bloodyspell')",
    "out = os.path.join('temp', 'ico-test.ico')",
    "m._montar_ico([(32, 32, 32, dib(32, 32)), (16, 16, 32, dib(16, 16))], out)",
    "raw = open(out, 'rb').read()",
    "res, typ, cnt = struct.unpack_from('<HHH', raw, 0)",
    "entradas = [struct.unpack_from('<BBBBHHII', raw, 6 + 16 * i) for i in range(cnt)]",
    "print(json.dumps({'res': res, 'typ': typ, 'cnt': cnt, 'size': len(raw), 'exe': exe,",
    "  'entradas': [[e[0], e[1], e[5], e[6], e[7]] for e in entradas],",
    "  'fonte': open('scripts/build-nsis-installer.py', encoding='utf-8').read().count('MUI_ICON')}))",
  ].join("\n"));
  const fonte = fs.readFileSync(path.join(root, "scripts", "build-nsis-installer.py"), "utf8");
  assert(fonte.includes('!define MUI_ICON') && fonte.includes('UninstallIcon'), "o .nsi precisa definir MUI_ICON/UninstallIcon");
  assert(fonte.includes("RT_ICON") && fonte.includes("_montar_ico"), "ícone sai dos RT_ICON, não de Image.open no DIB");
  if (!o) ok("ícone do jogo no instalador (SKIP: sem python)");
  else {
    assert(o.res === 0 && o.typ === 1 && o.cnt === 2, JSON.stringify(o));
    assert(o.exe === "BloodySpell.exe", `exePath vazio precisa achar o .exe da pasta: ${o.exe}`);
    assert(o.entradas[0][0] === 16 && o.entradas[1][0] === 32, JSON.stringify(o.entradas));
    assert(o.entradas[0][2] === 32 && o.entradas[0][4] === 38, `bitCount/offset: ${JSON.stringify(o.entradas[0])}`);
    assert(o.entradas[1][4] === o.entradas[0][4] + o.entradas[0][3], JSON.stringify(o.entradas));
    assert(o.entradas[1][2] === 32, JSON.stringify(o.entradas));
    assert(o.size === o.entradas[1][4] + o.entradas[1][3], JSON.stringify(o));
    assert(o.fonte >= 1, `MUI_ICON no gerador: ${o.fonte}`);
    assert(fonte.includes("MUI_UNICON"), "MUI_UNICON no gerador");
    ok("ícone: .ico multi-tamanho dos RT_ICON e MUI_ICON/UninstallIcon no .nsi");
  }
}

// 92. scanner de largura da tabela de UI: orçamento por coluna, sem falso positivo
{
  const o = runPy([
    "import importlib.util, json",
    "spec = importlib.util.spec_from_file_location('uw', 'scripts/unity-ui-width-scan.py')",
    "uw = importlib.util.module_from_spec(spec); spec.loader.exec_module(uw)",
    "orig = {'a/b': ['键', 'Keys'], 'c/d': ['键', 'Settings'], 'e/f': ['键', 'Grid']}",
    "build = {'a/b': ['键', 'Teclado'], 'c/d': ['键', 'Configurações do jogo'], 'e/f': ['键', 'Grid']}",
    "r = uw.evaluate(orig, build)",
    "r_allow = uw.evaluate(orig, build, allow={'a/b': 7, 'c/d': 22})",
    "r_over = uw.evaluate(orig, build, allow={'a/b': 6})",
    "print(json.dumps({'ok': r['ok'], 'n': r['violations'], 'compared': r['compared'],",
    "  'keys': [v['key'] for v in r['worst']], 'reasons': sorted({v['reason'] for v in r['worst']}),",
    "  'allow_ok': r_allow['ok'], 'allow_n': r_allow['violations'],",
    "  'allow_keys': r_allow['allowed_keys'], 'over_keys': [v['key'] for v in r_over['worst']],",
    "  'cols': uw.visible_width('çãõáé'), 'cjk': uw.visible_width('滤镜强度')}))",
  ].join("\n"));
  if (!o) ok("scanner de largura da tabela de UI (SKIP: sem python)");
  else {
    assert(o.ok === false && o.n === 2 && o.compared === 3, JSON.stringify(o));
    assert(o.keys.includes("a/b") && o.keys.includes("c/d"), JSON.stringify(o.keys));
    assert(!o.keys.includes("e/f"), "valor igual ao original nao pode acusar");
    assert(o.reasons.length === 1 && o.reasons[0] === "largura", JSON.stringify(o.reasons));
    // Slot medido (--allow) vale no lugar do original, mas nao e passe livre.
    assert(o.allow_ok === true && o.allow_n === 0, JSON.stringify(o));
    assert(o.allow_keys.length === 2 && o.over_keys.includes("a/b") && !o.over_keys.includes("e/f"),
      JSON.stringify({ allow: o.allow_keys, over: o.over_keys }));
    assert(o.cols === 5 && o.cjk === 8, JSON.stringify(o));
    ok("scanner de largura da tabela de UI (orçamento por coluna, sem falso positivo)");
  }
}

// 93. patch_font: sem folga recusa, UV do atlas verificado e fonte sempre do pristino
{
  const toolsSrc = fs.readFileSync(path.join(root, "src", "tools.js"), "utf8");
  const pySrc = fs.readFileSync(path.join(root, "scripts", "unity-patch-font.py"), "utf8");
  assert(pySrc.includes("allow_resize: bool = False"), "crescer o atlas nao pode ser o padrao");
  assert(pySrc.includes('"noRoom"'), "relatorio precisa dizer o que nao coube");
  assert(!pySrc.includes("--reset-from") && !pySrc.includes("EndianBinaryReader") && !pySrc.includes("reset_fonts_from_pristine"),
    "reset por objeto (reader/reload) saiu de cena: o build parte de uma copia pristina");
  assert(!toolsSrc.includes("--reset-from resOrig") && !toolsSrc.includes("--reset-from origFile"),
    "o build nao pode depender de reescrever objeto no mesmo SerializedFile");
  const o = runPy([
    "import importlib.util, json",
    "spec = importlib.util.spec_from_file_location('pf', 'scripts/unity-patch-font.py')",
    "pf = importlib.util.module_from_spec(spec); spec.loader.exec_module(pf)",
    // Glifo gravado girado no MESMO sentido da letra base do atlas (90 horario):
    // um marcador no canto superior esquerdo tem de cair no canto superior direito.
    "from PIL import Image, ImageDraw",
    "gly = Image.new('L', (8, 10), 0)",
    "ImageDraw.Draw(gly).rectangle([0, 0, 2, 2], fill=255)",
    "atlas = Image.new('RGBA', (64, 64), (0, 0, 0, 0))",
    "pk = pf.pack_glyphs(atlas, [{'char': 'a', 'image': gly, 'bearing_x': 0.0, 'top': 0.0,",
    "  'width': 8.0, 'height': 10.0, 'advance': 8.0}], rotate=True)",
    "p = pk['placements'][0]",
    "cell = pk['image'].crop((p['x'], p['y'], p['x'] + p['w'], p['y'] + p['h'])).getchannel('A')",
    "cw = list(cell.getdata()) == list(gly.rotate(-90, expand=True).getdata())",
    "print(json.dumps({'rc': pf.selftest(), 'cw': cw, 'swap': (p['w'], p['h']) == (10, 8)}))",
  ].join("\n"));
  if (!o) ok("patch_font: folga/UV/idempotencia (SKIP: sem python)");
  else {
    assert(o.rc === 0, JSON.stringify(o));
    assert(o.cw === true && o.swap === true,
      `glifo injetado precisa girar no sentido da letra base (90 horario): ${JSON.stringify(o)}`);
    ok("patch_font: sem folga recusa, UV verificada, orientacao da celula e fonte sempre do pristino");
  }
}

// 94. build: patch_font roda em copia pristina e o resultado vira a base do .assets
{
  const toolsSrc = fs.readFileSync(path.join(root, "src", "tools.js"), "utf8");
  const iFn = toolsSrc.indexOf("export function toolBuildOffsetPatch");
  assert(iFn > 0, "toolBuildOffsetPatch precisa existir");
  const corpo = toolsSrc.slice(iFn);
  const iSrc = corpo.indexOf('"font_src"');
  const iOut = corpo.indexOf('"font_out"');
  const iRe = corpo.indexOf("reinjecao de texto sobre a base pristina");
  assert(iSrc > 0 && iOut > 0, "o build precisa de font_src (pristino) e font_out (resultado)");
  assert(corpo.includes('"--assets", baseFile') && corpo.includes('"--out-dir", fontOutDir'),
    "o patch_font roda na copia pristina e escreve em font_out");
  assert(iRe > 0 && iRe > iOut && iRe > iSrc,
    "a base pristina+glifos precisa receber o texto traduzido antes do resto");
  assert(corpo.includes('"--src", fontOut'),
    "os TextAssets precisam ser reinjetados a partir da base de fonte");
  assert(!/unity-patch-font\.py"[\s\S]{0,600}resPatched/.test(corpo),
    "patch_font nao pode rodar sobre o .assets do patch tree");
  assert(!/unity-patch-font\.py"[\s\S]{0,600}patchedFile, "--out-dir", path\.dirname\(patchedFile\)[\s\S]{0,80}--reset-from/.test(corpo),
    "fonte extra nao pode ser patcheada no lugar");
  ok("build: patch_font em copia pristina e resultado como base (.assets)");
}

// 95. listas de opcoes: padding NUL do Unity (Dropdown do Modo Foto) e slot de tabela
{
  const o = runPy([
    "import sys, struct, json",
    "sys.path.insert(0, 'scripts')",
    "import photo_option_lists as pol",
    "def item(t):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * ((-len(b)) % 4) + b'\\x00' * 12",
    // Dropdown real: contagem + itens com trailer de 12 bytes e padding NUL
    "raw = b'\\x00' * 0x30 + struct.pack('<I', 3) + b''.join(item(t) for t in ('默认', '街舞1', '民族舞12')) + b'\\x00' * 16",
    "recs = pol.list_records(raw, 'PhotoMode', 'x.assets', path_id=91)",
    "slot = {r['source']: r['slot'] for r in recs}",
    "ids = {r['source']: r['id'] for r in recs}",
    "new, rep = pol.patch_lists(raw, {ids['默认']: 'Padrão', ids['街舞1']: 'Street1'}, path_id=91)",
    "depois = pol.list_records(new, 'PhotoMode', 'x.assets', path_id=91)",
    "campo = new[raw.index('默认'.encode()) - 4:][:4]",
    "_, over = pol.patch_lists(raw, {ids['默认']: 'Padrão demais'}, path_id=91)",
    // slot de tabela (espacos): capacidade continua sendo o proprio ln
    "def row_slot(t):",
    "    return struct.pack('<I', 10) + t.encode() + b' ' * (10 - len(t.encode())) + b'\\x00' * (2 + 12)",
    "tabela = b'\\x00' * 0x30 + row_slot('关闭') + row_slot('开始') + row_slot('退出')",
    "rec_tab = pol.list_records(tabela, 'UITable', 'x.assets', path_id=92, skip_tabular=False)",
    "print(json.dumps({",
    "  'n': len(recs), 'slot': slot, 'sizeOk': len(new) == len(raw), 'applied': len(rep['applied']),",
    "  'depois': [r['source'] for r in depois], 'over': len(over['overflow']),",
    "  'lenPref': struct.unpack('<I', campo)[0], 'tabSlot': rec_tab[0]['slot'] if rec_tab else -1}))",
  ].join("\n"));
  if (!o) ok("listas de opcoes com padding NUL (SKIP: sem python)");
  else {
    assert(o.n === 3, JSON.stringify(o));
    assert(o.slot['默认'] === 8 && o.slot['街舞1'] === 8 && o.slot['民族舞12'] === 12, JSON.stringify(o.slot));
    assert(o.sizeOk === true && o.applied === 2, JSON.stringify(o));
    assert(o.depois[0] === "Padrão" && o.depois[1] === "Street1", JSON.stringify(o.depois));
    assert(o.lenPref === 8, `novo tamanho gravado no campo: ${o.lenPref}`);
    assert(o.over === 1, "texto maior que a capacidade alinhada precisa ser recusado");
    assert(o.tabSlot === 10, `slot de tabela nao pode inflar: ${o.tabSlot}`);
    ok("listas de opcoes: padding NUL do Unity entra (capacidade alinhada, tamanho preservado)");
  }
}

// 96. listas de opcoes: reflow (item cresce, lista fecha no mesmo tamanho)
{
  const o = runPy([
    "import sys, struct, json",
    "sys.path.insert(0, 'scripts')",
    "import photo_option_lists as pol",
    "def item(t):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * ((-len(b)) % 4) + b'\\x00' * 12",
    // Dropdown de cores do Modo Foto: itens de 4 e de 8 bytes de campo
    "nomes = ('None', 'Red', 'Blue', 'Yellow', 'Green', 'Purple', 'Pink', 'Black', 'White')",
    "raw = b'\\x00' * 0x30 + struct.pack('<I', len(nomes)) + b''.join(item(t) for t in nomes) + b'\\x00' * 16",
    "recs = pol.list_records(raw, 'resources', 'x.assets', path_id=117950)",
    "tr = {'None': 'Nada', 'Red': 'Vermelho', 'Blue': 'Azul', 'Yellow': 'Amarelo', 'Green': 'Verde',",
    "      'Purple': 'Roxo', 'Pink': 'Rosa', 'Black': 'Preto', 'White': 'Branco'}",
    "vals = {r['id']: tr[r['source']] for r in recs}",
    "new, rep = pol.patch_lists(raw, vals, path_id=117950)",
    "depois = {r['source']: r['slot'] for r in pol.list_records(new, 'resources', 'x.assets', path_id=117950)}",
    // 'Nenhuma' (7 bytes) nao cabe em 'None' e a lista nao fecha: recusa
    "ruim = dict(vals); ruim[recs[0]['id']] = 'Nenhuma'",
    "_, rec = pol.patch_lists(raw, ruim, path_id=117950)",
    "print(json.dumps({'n': len(recs), 'sizeOk': len(new) == len(raw), 'applied': len(rep['applied']),",
    "  'reloc': len(rep['relocated']), 'depois': depois, 'cauda': new[-16:] == raw[-16:],",
    "  'over': len(rec['overflow']), 'aplicouRuim': len(rec['applied'])}))",
  ].join("\n"));
  if (!o) ok("listas de opcoes com reflow (SKIP: sem python)");
  else {
    assert(o.n === 9, JSON.stringify(o));
    assert(o.sizeOk === true && o.applied === 9, JSON.stringify(o));
    assert(o.reloc === 4, `ids deslocados: ${o.reloc}`);
    assert(o.depois.Vermelho === 8 && o.depois.Nada === 4 && o.depois.Branco === 8
      && o.depois.Roxo === 4 && o.depois.Amarelo === 8, JSON.stringify(o.depois));
    assert(o.cauda === true, "o que vem depois da lista nao pode se mexer");
    assert(o.over >= 1 && o.aplicouRuim === 0, "lista que nao fecha no mesmo tamanho precisa ser recusada");
    ok("listas de opcoes: reflow aceita item maior se a lista fecha no mesmo tamanho");
  }
}

// 97. rotulos de cena: traducao cabe no padding alinhado do slot (sem padding, recusa)
{
  const o = runPy([
    "import importlib.util, json, struct",
    "spec = importlib.util.spec_from_file_location('sl', 'scripts/unity-scene-labels.py')",
    "sl = importlib.util.module_from_spec(spec); spec.loader.exec_module(sl)",
    "def campo(t, pad):",
    "    b = t.encode(); return struct.pack('<I', len(b)) + b + b'\\x00' * pad",
    // legenda do dropdown do Modo Foto: 默认 (6 B) + 2 B de padding do alinhamento
    "raw = b'\\x00' * 16 + campo('默认', 2) + b'\\xff' * 8",
    "buf = bytearray(raw)",
    "off = 16 + 4",
    "res = sl.apply_labels(buf, [{'id': hex(off), 'source': '默认', 'translation': 'Padrão'}])",
    "novo = bytes(buf[16:28])",
    // mesmo texto sem padding NUL depois: os 2 bytes seguintes sao de outro campo
    "raw2 = b'\\x00' * 16 + struct.pack('<I', 6) + '默认'.encode() + b'ab' + b'\\xff' * 8",
    "justo = bytearray(raw2)",
    "res2 = sl.apply_labels(justo, [{'id': hex(off), 'source': '默认', 'translation': 'Padrão'}])",
    "print(json.dumps({",
    "  'aplicado': len(res['applied']), 'over': len(res['overflow']),",
    "  'sizeOk': len(buf) == len(raw), 'campo': novo[:4].hex(), 'texto': novo[4:].decode('utf-8'),",
    "  'cauda': bytes(buf[28:]) == raw[28:],",
    "  'over2': len(res2['overflow']), 'aplicou2': len(res2['applied']),",
    "  'intacto': bytes(justo) == bytes(raw2)}))",
  ].join("\n"));
  if (!o) ok("rotulos de cena: padding alinhado do slot (SKIP: sem python)");
  else {
    assert(o.aplicado === 1 && o.over === 0, JSON.stringify(o));
    assert(o.sizeOk === true, "o slot alinhado nao pode mudar o tamanho da cena");
    assert(o.campo === "07000000", `tamanho novo no u32: ${o.campo}`);
    assert(o.texto === "Padrão ", `texto no slot: ${JSON.stringify(o.texto)}`);
    assert(o.cauda === true, "o campo seguinte nao pode se mexer");
    assert(o.over2 === 1 && o.aplicou2 === 0, "sem padding sobra nao ha espaco: precisa recusar");
    assert(o.intacto === true, "recusa nao pode gravar nada");
    ok("rotulos de cena: traducao maior cabe no padding alinhado (u32 novo, mesmo tamanho)");
  }
}

// 98. propriedades de prefab: grava o campo do typetree e recusa o resto
{
  const o = runPy([
    "import importlib.util, json, struct",
    "spec = importlib.util.spec_from_file_location('pp', 'scripts/unity-prefab-props.py')",
    "pp = importlib.util.module_from_spec(spec); spec.loader.exec_module(pp)",
    "class Obj:",
    "    def __init__(self, y):",
    "        self.y = y; self.raw = self._raw(y)",
    "    @staticmethod",
    "    def _raw(y): return b'\\x00' * 8 + struct.pack('<f', y) + b'\\x00' * 96",
    "    def get_raw_data(self): return self.raw",
    "    def read_typetree(self): return {'m_AnchoredPosition': {'x': 577.0, 'y': self.y}}",
    "    def save_typetree(self, t):",
    "        self.y = t['m_AnchoredPosition']['y']; self.raw = self._raw(self.y)",
    "class SF:",
    "    def __init__(self): self.objects = {113045: Obj(76.0)}",
    "sf = SF()",
    "ok = pp.apply_props(sf, [{'path_id': 113045, 'field': 'm_AnchoredPosition.y', 'value': 56.0}])",
    "campo = pp.apply_props(sf, [{'path_id': 113045, 'field': 'm_NaoExiste.y', 'value': 1.0}])",
    "objeto = pp.apply_props(sf, [{'path_id': 99, 'field': 'm_AnchoredPosition.y', 'value': 1.0}])",
    "print(json.dumps({'aplicado': len(ok['applied']), 'from': ok['applied'][0]['from'],",
    "  'to': ok['applied'][0]['to'], 'sizeOk': ok['applied'][0]['unchangedSize'],",
    "  'campo': len(campo['missed']), 'objeto': len(objeto['missed']),",
    "  'motivo': campo['missed'][0]['reason'], 'y': sf.objects[113045].y}))",
  ].join("\n"));
  if (!o) ok("propriedades de prefab (SKIP: sem python)");
  else {
    assert(o.aplicado === 1, JSON.stringify(o));
    assert(o.from === 76 && o.to === 56 && o.y === 56, JSON.stringify(o));
    assert(o.sizeOk === true, "o objeto nao pode mudar de tamanho");
    assert(o.campo === 1 && o.objeto === 1, JSON.stringify(o));
    assert(/campo nao existe/.test(o.motivo), JSON.stringify(o));
    ok("propriedades de prefab: campo do typetree gravado, campo/objeto inexistente recusado");
  }
}

// 99. roteamento híbrido: hy-mt1.5 (rascunho) -> gemma 12B (literário) | qwen3.5 (UI)
{
  const tr = await import("../src/translate.js");
  const guide = await import("../src/translation-guide.js");
  const pm = await import("../src/project-manager.js");
  assert(guide.DRAFT_MODEL === "ali6parmak/hy-mt1.5:latest", guide.DRAFT_MODEL);
  assert(guide.POLISH_MODEL === "MHKetbi/Unsloth_gemma3-12b-it:q3_K_M", guide.POLISH_MODEL);
  assert(guide.UI_MODEL === guide.TRANSLATE_MODEL && guide.GLOSSARY_MODEL === guide.TRANSLATE_MODEL, `${guide.UI_MODEL}/${guide.GLOSSARY_MODEL}`);
  assert(CONFIG.translatePolishModel === guide.POLISH_MODEL && CONFIG.translateUiModel === guide.UI_MODEL, JSON.stringify(CONFIG.translateUiModel));
  assert(guide.classifyTranslationTask([{ table: "Dialog", id: "1", field: "content", source: "这是一段很长的对白，需要文学化的处理。" }]) === "literary");
  assert(guide.classifyTranslationTask([{ table: "UITable", id: "1", field: "ui_en", source: "Start" }, { table: "MsgTips", id: "2", field: "text", source: "Pause" }]) === "ui");
  assert(guide.classifyTranslationTask([{ table: "controls", id: "3", field: "keys", source: "LB" }]) === "ui");
  // PREFIX_RE alinhado a SPEAKER_NAME_MAX (60): nome de 26 chars é reconhecido como falante.
  assert(guide.splitSpeakerLine("Seriously injured disciple:Why can they pass?").speaker === "Seriously injured disciple", "PREFIX_RE alinhado a SPEAKER_NAME_MAX");
  assert(guide.splitSpeakerLine("x".repeat(61) + ":corpo").speaker === "", "nome acima de 60 chars não é falante");
  assert(guide.pivotSpeakerName("Seriously injured disciple:Why can they pass?") === "Seriously injured disciple");
  assert(guide.pivotSpeakerName("Notice: patch 1.2") === "Notice" && guide.pivotSpeakerName("sem dois pontos") === "");
  const slug = `test-routing-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Routing", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const calls = [];
  const generate = async (prompt, model, host, opts = {}) => {
    calls.push({ model, system: opts.system });
    if (opts.system === guide.DRAFT_SYSTEM_PROMPT) return "1|rascunho";
    return "1|texto polido";
  };
  await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog", id: "1", field: "content", source: "这是很长的一段对白，需要语气。", pivot: "This is a long line." }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "2phase", generate, unload: async () => ({ ok: true }),
    resume: false,
  });
  const dialoguePolish = calls.filter((c) => c.system === guide.POLISH_SYSTEM_PROMPT);
  assert(dialoguePolish.length && dialoguePolish.every((c) => c.model === guide.POLISH_MODEL), JSON.stringify(dialoguePolish));
  // Roteamento do polimento: texto com tag/placeholder ou termo do glossário -> COMPLEX_MODEL.
  assert(guide.COMPLEX_MODEL === "qwen3:8b" && CONFIG.translateComplexModel === guide.COMPLEX_MODEL, `${guide.COMPLEX_MODEL}/${CONFIG.translateComplexModel}`);
  assert(guide.isComplexSource("<color=#fff>oi</color>") && guide.isComplexSource("Linha {0} aqui"), "tag/placeholder = complexo");
  assert(guide.isComplexSource("攻击时有5%概率", [{ source: "攻击", target: "ataque" }]), "termo do glossário = complexo");
  assert(!guide.isComplexSource("Uma linha simples", [{ source: "攻击", target: "ataque" }]), "texto limpo não é complexo");
  calls.length = 0;
  await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog", id: "5", field: "content", source: "快用<color=#42CE00FF>嗜血印</color>吧。" }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "2phase", generate, unload: async () => ({ ok: true }),
    resume: false,
  });
  const complexPolish = calls.filter((c) => c.system === guide.POLISH_SYSTEM_PROMPT);
  assert(complexPolish.length && complexPolish.every((c) => c.model === guide.COMPLEX_MODEL), JSON.stringify(complexPolish));
  calls.length = 0;
  await tr.toolTranslateTexts([], {
    records: [{ table: "UITable", id: "7", field: "ui_en", source: "开始游戏" }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "2phase", generate, unload: async () => ({ ok: true }),
    resume: false,
  });
  assert(calls.some((c) => c.model === guide.DRAFT_MODEL), "Fase 1 precisa ser hy-mt1.5 mesmo em UI");
  const uiPolish = calls.filter((c) => c.system === guide.POLISH_SYSTEM_PROMPT);
  assert(uiPolish.length && uiPolish.every((c) => c.model === guide.UI_MODEL), JSON.stringify(uiPolish));
  // Eco do prompt/CJK residual no polimento não pode ir para o texto final.
  const echoed = await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog", id: "3", field: "content", source: "这一句对白需要重新检查。" }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "2phase", resume: false,
    generate: async (prompt, model, host, opts = {}) => (opts.system === guide.DRAFT_SYSTEM_PROMPT
      ? "1|Ok, então vamos."
      : "1|[ZH] 这一句对白需要重新检查。\n[PIVOT_EN] Esta fala precisa de revisão."),
    unload: async () => ({ ok: true }),
  });
  assert(echoed.records[0].translation === "Ok, então vamos.", JSON.stringify(echoed.records[0]));
  assert(echoed.pipeline.rejected >= 1 && echoed.pipeline.cjkResidual === 0, JSON.stringify(echoed.pipeline));
  // Reparo dirigido por glossário: termo obrigatório ausente entra por instrução.
  const glPath = path.join(root, "temp", `glossary-repair-${Date.now()}.json`);
  fs.writeFileSync(glPath, JSON.stringify({ entries: [{ source: "结界", target: "barreira", aliases: ["enchantment"] }] }), "utf8");
  let repairCalls = 0;
  const repaired = await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog", id: "9", field: "content", source: "快通过结界吧。" }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "2phase", resume: false, glossaryPath: glPath,
    generate: async (prompt, model, host, opts = {}) => {
      if (/TERMOS OBRIGATÓRIOS/.test(prompt)) { repairCalls++; return "Passe pela barreira, rápido."; }
      return "1|Passe pelo selo, rápido.";
    },
    unload: async () => ({ ok: true }),
  });
  assert(repaired.records[0].translation === "Passe pela barreira, rápido.", JSON.stringify(repaired.records[0]));
  assert(repairCalls === 1 && repaired.pipeline.glossaryRepairs.fixed === 1, JSON.stringify(repaired.pipeline));
  fs.unlinkSync(glPath);
  ok("roteamento híbrido (hy-mt1.5 rascunho -> gemma 12B diálogo | qwen3-vl-8b UI curta; eco de prompt rejeitado; termo perdido reparado)");
}
// 100. E_GLOSSARY_MISS: termo obrigatório omitido/trocado bloqueia o QA
{
  const guide = await import("../src/translation-guide.js");
  const textkit = await import("../src/textkit.js");
  const glossary = [
    { source: "结界", target: "barreira", aliases: ["enchantment", "barreira mágica"] },
    { source: "师门", target: "nossa seita", aliases: ["sect"] },
    { source: "小鲤", target: "Xiao Li" },
    { source: "Bloody Spell", target: "Bloody Spell", translate: false },
  ];
  const zh = "这些魔物为什么可以毫发无伤地通过师门结界？";
  const wrong = guide.glossaryMisses({ source: zh, translation: "Como esses monstros atravessam o selo?" }, glossary);
  assert(wrong.length === 2 && wrong.every((i) => i.kind === "glossary-miss" && i.severity === "error"), JSON.stringify(wrong));
  const synonym = guide.glossaryMisses({ source: zh, translation: "Como passam pela encantação da seita?" }, glossary);
  assert(synonym.length === 1 && /结界/.test(synonym[0].detail), JSON.stringify(synonym));
  const good = guide.glossaryMisses({
    source: zh,
    translation: "Por que esses monstros conseguem atravessar a barreira da nossa seita sem um arranhão?",
  }, glossary);
  assert(good.length === 0, JSON.stringify(good));
  const flexed = guide.glossaryMisses({ source: "结界", translation: "as barreiras" }, glossary);
  assert(flexed.length === 0, "flexão de plural do alvo precisa passar");
  const pivotOnly = guide.glossaryMisses({ source: "看到小鲤了吗？", pivot: "Did you see Xiao Li?", translation: "Você viu a Xiao Li?" }, glossary);
  assert(pivotOnly.length === 0, JSON.stringify(pivotOnly));
  // Alias EN de termo CJK não pode exigir o termo a partir do pivô (paráfrase).
  const pivotParaphrase = guide.glossaryMisses({
    source: "想要为师父报仇的话，就跟我来吧！",
    pivot: "If you want to avenge our master, follow me!",
    translation: "Se quer vingar o Mestre, venha comigo!",
  }, glossary);
  assert(pivotParaphrase.length === 0, JSON.stringify(pivotParaphrase));
  // Projeto de origem EN (sem CJK na origem) continua podendo usar o pivô.
  const enOrigin = guide.glossaryMisses({
    source: "The sect barrier protects us.",
    translation: "A barreira protege a gente.",
  }, glossary);
  assert(enOrigin.length === 1 && /师门/.test(enOrigin[0].detail), JSON.stringify(enOrigin));
  const invariant = guide.glossaryMisses({ source: "Bloody Spell", translation: "Bloody Spell", translate: false }, glossary);
  assert(invariant.length === 0, "translate:false não entra na trava");
  const reviewed = textkit.reviewPairs([
    { table: "Dialog_en", id: "12002", field: "content", source: zh, translation: "Como esses monstros atravessam o selo?" },
  ], { glossary });
  assert(reviewed.ok === false && reviewed.issues.some((i) => i.kind === "glossary-miss" && i.severity === "error"), JSON.stringify(reviewed.summary));
  ok("E_GLOSSARY_MISS (termo do glossário omitido/sinônimo reprova; alvo/variante/plural passa)");
}
// 101. memória x tabela: write-back no XML e auditoria de divergência
{
  const tr = await import("../src/translate.js");
  const tables = await import("../src/tables.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-tablesync-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Table Sync", slug, activate: false });
  const tablesDir = path.join(p.paths.translated, "tables");
  fs.mkdirSync(tablesDir, { recursive: true });
  const xml = '<root>\n  <dialog id = "12002">\n    <content>old one</content>\n    <content>old two</content>\n  </dialog>\n</root>\n';
  fs.writeFileSync(path.join(tablesDir, "Dialog_en.xml"), xml, "utf8");
  const r = await tr.toolTranslateTexts([], {
    records: [
      { table: "Dialog_en", id: "12002", field: "content", occurrence: 0, source: "这些魔物…", pivot: "old one" },
      { table: "Dialog_en", id: "12002", field: "content", occurrence: 1, source: "它们好像…", pivot: "old two" },
    ],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "single",
    generate: async (prompt) => (prompt.includes("这些魔物") ? "[1] Estes monstros…\n[2] Eles parecem…" : "[1] Estes monstros…\n[2] Eles parecem…"),
    resume: false,
  });
  assert(r.tableSync && r.tableSync.updated === 2, JSON.stringify(r.tableSync));
  const after = fs.readFileSync(path.join(tablesDir, "Dialog_en.xml"), "utf8");
  assert(after.includes("<content>Estes monstros…</content>") && after.includes("<content>Eles parecem…</content>"), after);
  assert(!after.includes("old one") && !after.includes("old two"));
  const audit = tables.auditTableSync(tablesDir, p.paths.translationMemory || path.join(p.paths.translated, "translation_memory.json"));
  assert(audit.checked === 2 && audit.diverged.length === 0, JSON.stringify(audit));
  // Divergência: memória diz uma coisa, XML (o que o build injeta) diz outra.
  const memFile = path.join(p.paths.translated, "translation_memory.json");
  const mem = JSON.parse(fs.readFileSync(memFile, "utf8"));
  const key = Object.keys(mem.entries).find((k) => mem.entries[k].source === "它们好像…");
  assert(key, "memória sem a segunda linha");
  mem.entries[key].translation = "Eles parecem muito familiares…";
  fs.writeFileSync(memFile, JSON.stringify(mem, null, 1), "utf8");
  const drifted = tables.auditTableSync(tablesDir, memFile);
  assert(drifted.diverged.length === 1 && drifted.diverged[0].id === "12002", JSON.stringify(drifted));
  ok("memória x tabela (write-back grava no XML injetado; divergência é detectada)")
}
// 102. retradução seletiva: par ZH+EN por (id, field, ocorrência) e forceRetranslate
{
  const tr = await import("../src/translate.js");
  const tables = await import("../src/tables.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-parallel-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Parallel", slug, activate: false });
  const extractedTables = path.join(p.paths.extracted, "tables");
  const translatedTables = path.join(p.paths.translated, "tables");
  fs.mkdirSync(extractedTables, { recursive: true });
  fs.mkdirSync(translatedTables, { recursive: true });
  fs.writeFileSync(path.join(extractedTables, "Dialog.xml"), '<root>\n  <dialog id = "12002">\n    <content>这些魔物为什么可以毫发无伤地通过师门结界？</content>\n    <content>它们好像对师门的地形也了如指掌...</content>\n  </dialog>\n</root>\n', "utf8");
  fs.writeFileSync(path.join(extractedTables, "Dialog_en.xml"), '<root>\n  <dialog id = "12002">\n    <content>Why can these monsters pass through the enchantment?</content>\n    <content>They seem familiar with the terrain...</content>\n  </dialog>\n</root>\n', "utf8");
  fs.writeFileSync(path.join(extractedTables, "item.xml"), '<root>\n  <item id = "1" title="血精" description="旧"/>\n</root>\n', "utf8");
  fs.writeFileSync(path.join(extractedTables, "item_en.xml"), '<root>\n  <item id = "1" title="Blood Essence" description="Old"/>\n</root>\n', "utf8");
  fs.writeFileSync(path.join(translatedTables, "Dialog_en.xml"), '<root>\n  <dialog id = "12002">\n    <content>Como esses monstros atravessam o selo?</content>\n    <content>Eles parecem conhecer o terreno...</content>\n  </dialog>\n</root>\n', "utf8");
  const itemBefore = '<root>\n  <item id = "1" title="Essência de Sangue" description="Antigo"/>\n</root>\n';
  fs.writeFileSync(path.join(translatedTables, "item_en.xml"), itemBefore, "utf8");
  const loaded = tables.loadParallelTableRecords(extractedTables, { tableFilter: ["Dialog"] });
  assert(loaded.records.length === 2 && loaded.tables[0].primary === "Dialog" && loaded.tables[0].table === "Dialog_en", JSON.stringify(loaded.tables));
  assert(/毫发无伤/.test(loaded.records[0].source) && loaded.records[0].pivot.startsWith("Why can these monsters"), JSON.stringify(loaded.records[0]));
  assert(loaded.records[0].occurrence === 0 && loaded.records[1].occurrence === 1, JSON.stringify(loaded.records.map((r) => r.occurrence)));
  const guide = await import("../src/translation-guide.js");
  const prompts = [];
  const r = await tr.toolTranslateTexts([], {
    projectSlug: slug, sourceLang: "zh", pivotLang: "en", pairTables: true,
    tableFilter: "Dialog", pipelineMode: "2phase", resume: false,
    generate: async (prompt, model, host, opts = {}) => {
      prompts.push(prompt);
      if (opts.system === guide.DRAFT_SYSTEM_PROMPT) return "1|Por que esses monstros passam pela barreira?\n2|Eles conhecem o terreno da seita.";
      return "1|Por que esses monstros conseguem atravessar a barreira da nossa seita sem um arranhão?\n2|Eles parecem conhecer bem o terreno da nossa seita...";
    },
    unload: async () => ({ ok: true }),
  });
  assert(r.translated === 2 && r.forceRetranslate === false, JSON.stringify(r).slice(0, 300));
  assert(r.pairing && r.pairing[0].primary === "Dialog" && r.pairing[0].table === "Dialog_en", JSON.stringify(r.pairing));
  assert(prompts.some((pr) => pr.includes("毫发无伤")), "a origem ZH precisa chegar ao prompt");
  assert(r.records.every((rec) => rec.table === "Dialog_en"), JSON.stringify(r.records.map((x) => x.table)));
  const dialog = fs.readFileSync(path.join(translatedTables, "Dialog_en.xml"), "utf8");
  assert(dialog.includes("barreira da nossa seita sem um arranhão") && !dialog.includes("atravessam o selo"), dialog);
  assert(fs.readFileSync(path.join(translatedTables, "item_en.xml"), "utf8") === itemBefore, "tabela fora do filtro não pode mudar");
  // Segunda passada com força: ignora memória/resume e chama o modelo de novo.
  let calls = 0;
  const forced = await tr.toolTranslateTexts([], {
    projectSlug: slug, sourceLang: "zh", pivotLang: "en", pairTables: true, tableFilter: "Dialog",
    forceRetranslate: true, pipelineMode: "single", resume: false,
    generate: async () => { calls++; return "1|Por que estes monstros atravessam a barreira da nossa seita ilesos?\n2|Eles conhecem o terreno da nossa seita..."; },
  });
  assert(calls === 1 && forced.translated === 2 && forced.forceRetranslate === true, JSON.stringify(forced).slice(0, 300));
  assert(forced.records[0].translation.includes("ilesos"), JSON.stringify(forced.records[0]));
  ok("retradução seletiva (par ZH+EN, tableFilter, forceRetranslate ignora memória, sem tocar outras tabelas)");
}

// 103. HUD de progresso: progress.json atômico, %, itens/min e ETA durante o lote
{
  const tr = await import("../src/translate.js");
  const tracker = await import("../src/progress-tracker.js");
  const pm = await import("../src/project-manager.js");
  // Fórmulas puras (mesma conta que a janela faz).
  assert.strictEqual(tracker.percentOf(145, 1200), 12.1);
  assert.strictEqual(tracker.percentOf(9, 0), 0);
  assert.strictEqual(tracker.percentOf(2000, 100), 100);
  assert.strictEqual(tracker.ratePerMinute(38, 59.375), 38.4);
  const eta = tracker.etaSecondsFor(145, 1200, 230);
  assert(eta > 1500 && eta < 1800, `ETA fora da faixa: ${eta}`);
  assert.strictEqual(tracker.etaSecondsFor(1200, 1200, 300), 0);
  // A suíte precisa conseguir desligar a janela (sem isso o teste abriria Tk).
  assert.strictEqual(tracker.hudDisabled(), true, "AUTOLOCALIZE_NO_HUD=1 deve desligar o HUD");
  assert.deepStrictEqual(tracker.ensureHud("").started, false);

  const slug = `test-progress-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Progress", slug, activate: false });
  const progressFile = path.join(p.paths.logs, "progress.json");
  const during = [];
  const r = await tr.toolTranslateTexts([], {
    records: [
      { table: "Dialog_en", id: "1", field: "content", source: "重伤弟子：这些魔物为什么可以毫发无伤地通过师门结界？" },
      { table: "Dialog_en", id: "2", field: "content", source: "它们好像对师门的地形也了如指掌..." },
    ],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "single", resume: false,
    generate: async () => {
      // Durante o lote o arquivo já existe, é JSON íntegro e não deixa `.tmp`.
      const mid = tracker.readProgress(progressFile);
      if (mid) during.push(mid);
      assert(!fs.existsSync(`${progressFile}.tmp`), "escrita atômica não pode deixar .tmp");
      return "[1] Discípulo: Por que estes monstros atravessam a barreira?\n[2] Eles conhecem o terreno da seita...";
    },
  });
  assert(during.length >= 1, "progress.json precisa existir durante a tradução");
  const mid = during[0];
  assert(mid.active === true && mid.status === "running", JSON.stringify(mid));
  assert(mid.taskType === "text_batch" && mid.total === 2, JSON.stringify(mid));
  assert(mid.title.includes("Dialog_en") && mid.stage.length > 0, JSON.stringify(mid));
  assert(mid.projectSlug === slug, JSON.stringify(mid));
  assert(/Z$/.test(mid.startedAt) && /Z$/.test(mid.updatedAt), JSON.stringify(mid));
  const final = tracker.readProgress(progressFile);
  assert(final.status === "completed" && final.active === false, JSON.stringify(final));
  assert(final.percent === 100 && final.current === 2 && final.total === 2, JSON.stringify(final));
  assert(final.etaSeconds === 0, JSON.stringify(final));
  assert(final.itemsPerMin >= 0 && final.previewSource.includes("师门"), JSON.stringify(final));
  assert(final.previewTarget.includes("seita") || final.previewTarget.includes("barreira"), JSON.stringify(final));
  assert(!fs.existsSync(`${progressFile}.tmp`), "sem .tmp depois do lote");
  assert(!fs.existsSync(`${progressFile}.hud.pid`), "AUTOLOCALIZE_NO_HUD=1 não pode disparar a janela");
  assert(r.progress && r.progress.status === "completed" && r.progress.percent === 100, JSON.stringify(r.progress));
  assert(r.progress.hud === "disabled", JSON.stringify(r.progress));
  ok("HUD: progress.json atômico (%, itens/min, ETA, prévia) sem abrir janela no teste");
}
// 104. HUD nativo: sintaxe, selftest headless e --dry-run (sem Tk)
{
  const { spawnSync } = await import("node:child_process");
  const hud = path.join(root, "scripts", "progress_hud.py");
  assert(fs.existsSync(hud), "scripts/progress_hud.py ausente");
  const py = [path.join(root, "tools", "env", "Scripts", "python.exe"),
    path.join(root, "tools", "env", "bin", "python")].find((c) => fs.existsSync(c))
    || (process.platform === "win32" ? "python" : "python3");
  const env = { ...process.env, AUTOLOCALIZE_NO_HUD: "1", PYTHONIOENCODING: "utf-8" };
  const dir = path.join(root, "temp", "test-hud");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "progress.json");
  const state = {
    active: false, taskType: "text_batch", projectSlug: "hud-test", title: "Tradução de Textos",
    stage: "Concluído", activeModel: "qwen3-vl-8b-gpu", current: 145, total: 1200, percent: 12.1,
    itemsPerMin: 38.4, etaSeconds: 1648, previewSource: "重伤弟子：…", previewTarget: "Discípulo…",
    previewImagePath: "", warnings: 0, errors: 0,
    startedAt: "2026-12-03T21:00:00.000Z", updatedAt: "2026-12-03T21:03:45.000Z", status: "completed",
  };
  fs.writeFileSync(file, JSON.stringify(state), "utf8");
  const selftest = spawnSync(py, [hud, "--progress-file", file, "--selftest"], { encoding: "utf8", env });
  assert.strictEqual(selftest.status, 0, `${selftest.stderr || selftest.stdout}`);
  const st = JSON.parse((selftest.stdout || "").trim().split("\n").pop());
  assert(st.ok === true && st.checks >= 7, JSON.stringify(st));
  const dry = spawnSync(py, [hud, "--progress-file", file, "--dry-run"], { encoding: "utf8", env });
  assert.strictEqual(dry.status, 0, `${dry.stderr || dry.stdout}`);
  const summary = JSON.parse((dry.stdout || "").trim().split("\n").pop());
  assert(summary.ok === true && summary.status === "completed" && summary.percent === 12.1, JSON.stringify(summary));
  assert(summary.previewTarget.includes("Discípulo"), JSON.stringify(summary));
  // Sem --dry-run/--selftest, a env desliga a janela e o processo só sai.
  const headless = spawnSync(py, [hud, "--progress-file", file], { encoding: "utf8", env });
  assert.strictEqual(headless.status, 0, `${headless.stderr || headless.stdout}`);
  assert(/disabled/.test(headless.stdout || ""), headless.stdout);
  ok("HUD nativo: selftest/dry-run headless e AUTOLOCALIZE_NO_HUD impede a janela");
}

// 105. Dialog de UMA linha: teto de 102 colunas (com prefixo do falante), registro
// formal e condensação automática com maxChars no prompt de polimento
{
  const guide = await import("../src/translation-guide.js");
  const textkit = await import("../src/textkit.js");
  const tr = await import("../src/translate.js");
  const pm = await import("../src/project-manager.js");
  const slots = [{
    table: "Dialog", field: "content", maxColumns: 102, maxLineColumns: 102,
    singleLine: true, severity: "error",
  }];
  const rules = [{
    id: "BS_D01", checkType: "informal-register", pattern: "(?<![\\p{L}])(tá|pra|pro|tô|né|cê)(?![\\p{L}])",
    severity: "error", when: { table: "Dialog", field: "content" },
  }, {
    id: "BS_D02", checkType: "calque", pattern: "Não é má", severity: "error",
    when: { table: "Dialog", field: "content" },
  }];
  const short = "Sem Rosto: Nada mal, sua consciência de combate está despertando.";
  const long = `Sem Rosto: ${"palavra ".repeat(16)}fim.`;
  assert(guide.visibleWidthRaw(short) <= 102, guide.visibleWidthRaw(short));
  const okPair = textkit.reviewPairs([{ table: "Dialog_en", id: "1", field: "content", source: "…", translation: short }],
    { sourceLang: "zh", qaSlots: slots, qaRules: rules });
  assert(okPair.ok === true, JSON.stringify(okPair.summary));
  const overPair = textkit.reviewPairs([{ table: "Dialog_en", id: "2", field: "content", source: "…", translation: long }],
    { sourceLang: "zh", qaSlots: slots, qaRules: rules });
  const over = overPair.issues.find((i) => i.kind === "length-blowup");
  assert(over && over.severity === "error", JSON.stringify(overPair.issues));
  assert(/uma linha/i.test(over.detail), over.detail);
  // 102 exatos passam; 103 não (o prefixo do falante conta).
  const body100 = "a".repeat(102 - "Sem Rosto: ".length);
  const edgeOk = textkit.reviewPairs([{ table: "Dialog_en", id: "3", field: "content", source: "…", translation: `Sem Rosto: ${body100}` }],
    { sourceLang: "zh", qaSlots: slots });
  assert(!edgeOk.issues.some((i) => i.kind === "length-blowup"), JSON.stringify(edgeOk.issues));
  const edgeOver = textkit.reviewPairs([{ table: "Dialog_en", id: "4", field: "content", source: "…", translation: `Sem Rosto: ${body100}a` }],
    { sourceLang: "zh", qaSlots: slots });
  assert(edgeOver.issues.some((i) => i.kind === "length-blowup"), JSON.stringify(edgeOver.issues));
  // Coloquialismo/calque: regra de projeto bloqueia (severity error) no Dialog.
  const slang = textkit.reviewPairs([{ table: "Dialog_en", id: "5", field: "content", source: "…", translation: "Sem Rosto: Não é má, a consciência tá despertando." }],
    { sourceLang: "zh", qaSlots: slots, qaRules: rules });
  assert(slang.ok === false && slang.summary.errors >= 2, JSON.stringify(slang.summary));

  // Condensação: prompt com maxChars + uma chamada de reparo quando estoura.
  const slug = `test-dialogbudget-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  const p = pm.createProject({ name: "Dialog Budget", slug, activate: false });
  fs.mkdirSync(p.paths.review, { recursive: true });
  fs.writeFileSync(path.join(p.paths.review, "qa_limits.json"), JSON.stringify({ slots }), "utf8");
  const prompts = [];
  const longBody = "Este é o reino ilusório de Youhuan, eu sou Sem Rosto, seu ancestral, e eu criei este lugar sozinho com minhas próprias mãos e também o protejo há muito tempo.";
  const r = await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog_en", id: "11001", field: "content", source: "Sem Rosto：这是幻境，我创造了这里。", pivot: "This is the illusion." }],
    projectSlug: slug, sourceLang: "zh", pivotLang: "en", pipelineMode: "2phase", resume: false,
    generate: async (prompt, model, host, opts = {}) => {
      prompts.push(prompt);
      if (opts.system === guide.DRAFT_SYSTEM_PROMPT) return `1|${longBody}`;
      if (prompt.includes("[LIMITE] corpo da fala")) return `1|${longBody}`;
      if (prompt.includes("[ATUAL]")) return "Eu criei este reino ilusório de Youhuan e o protejo.";
      return `1|${longBody}`;
    },
    unload: async () => ({ ok: true }),
  });
  const limitPrompt = prompts.find((pr) => pr.includes("[LIMITE] corpo da fala"));
  assert(limitPrompt, "o polimento precisa receber o maxChars da linha");
  const maxChars = Number((limitPrompt.match(/no máximo (\d+) caracteres/) || [])[1]);
  assert(maxChars > 0 && maxChars <= 102, `maxChars inválido: ${maxChars}`);
  assert(prompts.some((pr) => pr.includes("[ATUAL]")), "fala que estoura precisa de condensação");
  assert(r.pipeline.dialogOverBudget === 1 && r.pipeline.dialogCondensed === 1, JSON.stringify(r.pipeline));
  const finalText = r.records[0].translation;
  assert(guide.visibleWidthRaw(finalText) <= 102, `${guide.visibleWidthRaw(finalText)} :: ${finalText}`);
  assert(/ilusório de Youhuan/.test(finalText) && !/próprias mãos/.test(finalText), finalText);

  // Orçamento é do CORPO: corpo do tamanho exato do teto (102 − prefixo) não
  // dispara condensação, mesmo com a linha desenhada em 102 colunas.
  const fitsPrompts = [];
  const fitsBody = "c".repeat(maxChars);
  const fits = await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog_en", id: "11003", field: "content", source: "Sem Rosto：别动。", pivot: "Don't move." }],
    projectSlug: slug, sourceLang: "zh", pivotLang: "en", pipelineMode: "2phase", resume: false,
    generate: async (prompt) => {
      if (prompt.includes("[ATUAL]")) fitsPrompts.push(prompt);
      return `1|${fitsBody}`;
    },
    unload: async () => ({ ok: true }),
  });
  assert(fitsPrompts.length === 0, "corpo dentro do orçamento não pode condensar");
  assert(fits.pipeline.dialogOverBudget === 0 && fits.pipeline.dialogCondensed === 0, JSON.stringify(fits.pipeline));
  assert(fits.records[0].translation.includes(fitsBody), fits.records[0].translation);

  // Encurtamento determinístico (o gemma erra o alvo por poucos caracteres).
  const shrinkSrc = "Nossa seita sofreu um desastre assim, como eu poderia ir embora? Se tentasse sozinho, seria morte certa.";
  const shrunk = guide.shrinkToBudget(shrinkSrc, 60);
  assert(shrunk && guide.visibleWidth(shrunk) <= 60 && /[?…]$/.test(shrunk), String(shrunk));
  const tagged = "Pressione <color=#42CE00FF>X e A</color> agora mesmo para se soltar, e corra sem olhar para trás.";
  const taggedShrunk = guide.shrinkToBudget(tagged, 30);
  assert(taggedShrunk === null || guide.visibleWidth(taggedShrunk) <= 30, String(taggedShrunk));
  if (taggedShrunk) assert(/<color=#42CE00FF>X e A<\/color>/.test(taggedShrunk), taggedShrunk);
  ok("Dialog de 1 linha: teto de 102 colunas (prefixo conta), coloquialismo e condensação com maxChars");
}

// 106. HUD sem lote vivo: pid morto/progresso parado fecham a janela e erro no
// fim do lote (QA, escrita das tabelas) termina em `status: error`
{
  const { spawnSync } = await import("node:child_process");
  const { pathToFileURL } = await import("node:url");
  const hud = path.join(root, "scripts", "progress_hud.py");
  const py = [path.join(root, "tools", "env", "Scripts", "python.exe"),
    path.join(root, "tools", "env", "bin", "python")].find((c) => fs.existsSync(c))
    || (process.platform === "win32" ? "python" : "python3");
  const env = { ...process.env, AUTOLOCALIZE_NO_HUD: "1", PYTHONIOENCODING: "utf-8" };
  const dir = path.join(root, "temp", "test-hud-stall");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "progress.json");
  const oldStamp = new Date(Date.now() - 3600 * 1000).toISOString();
  const base = {
    active: true, taskType: "text_batch", projectSlug: "hud-stall", title: "Tradução de Textos",
    stage: "Fase 2 — Polimento", activeModel: "gemma", current: 10, total: 20, percent: 50,
    warnings: 0, errors: 0, startedAt: oldStamp, status: "running",
  };
  const dryRun = (args) => {
    const r = spawnSync(py, [hud, "--progress-file", file, "--dry-run", ...args], { encoding: "utf8", env });
    assert.strictEqual(r.status, 0, `${r.stderr || r.stdout}`);
    return JSON.parse((r.stdout || "").trim().split("\n").pop());
  };
  // Processo que escrevia o lote morreu: health `dead` e o arquivo não é tocado
  // pelo --dry-run (quem grava `error` é a janela, testado em mark_failed abaixo).
  fs.writeFileSync(file, JSON.stringify({ ...base, pid: 999999, updatedAt: oldStamp }), "utf8");
  assert(dryRun(["--stall-seconds", "60"]).health.state === "dead", "pid morto devia dar health dead");
  assert(JSON.parse(fs.readFileSync(file, "utf8")).status === "running", "--dry-run não pode reescrever o arquivo");
  // Progresso parado com processo vivo (modelo travado): health `stalled`.
  fs.writeFileSync(file, JSON.stringify({ ...base, pid: process.pid, updatedAt: oldStamp }), "utf8");
  assert(dryRun(["--stall-seconds", "60"]).health.state === "stalled", "updatedAt velho devia dar stalled");
  // Lote vivo e recente: nada de fechar.
  fs.writeFileSync(file, JSON.stringify({ ...base, pid: process.pid, updatedAt: new Date().toISOString() }), "utf8");
  assert(dryRun([]).health.state === "running", "lote vivo devia dar health running");
  // A janela grava `error` quando o pid morreu (mark_failed, sem Tk).
  const marker = path.join(dir, "mark_failed.py");
  fs.writeFileSync(marker, [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(path.join(root, "scripts"))})`,
    "import progress_hud as hud",
    `print(json.dumps({"changed": hud.mark_failed(${JSON.stringify(file)}, "processo 999999 encerrou")}))`,
    `print(json.dumps({k: json.load(open(${JSON.stringify(file)}, encoding="utf-8"))[k] for k in ("status", "active", "stage")}))`,
  ].join("\n"), "utf8");
  const marked = spawnSync(py, [marker], { encoding: "utf8", env });
  assert.strictEqual(marked.status, 0, `${marked.stderr || marked.stdout}`);
  assert(/"changed": true/.test(marked.stdout || ""), marked.stdout);
  assert(/"status": "error"/.test(marked.stdout || ""), marked.stdout);
  // Processo do lote morre no meio: o guarda de saída deixa `error` no arquivo.
  const exitFile = path.join(dir, "exit-progress.json");
  const trackerUrl = pathToFileURL(path.join(root, "src", "progress-tracker.js")).href;
  const crashCode = [
    `import { createProgressTracker } from ${JSON.stringify(trackerUrl)};`,
    `const t = createProgressTracker({ progressFile: ${JSON.stringify(exitFile)}, taskType: "text_batch", total: 5 });`,
    `t.setStage({ stage: "Fase 2" });`,
    "process.exit(7);",
  ].join("\n");
  const crash = spawnSync(process.execPath, ["--input-type=module", "-e", crashCode], { encoding: "utf8", env });
  assert.strictEqual(crash.status, 7, `${crash.stderr || crash.stdout}`);
  const crashed = JSON.parse(fs.readFileSync(exitFile, "utf8"));
  assert(crashed.status === "error" && crashed.active === false, JSON.stringify(crashed));
  assert(/encerrou sem concluir/.test(String(crashed.stage)), JSON.stringify(crashed));
  // Erro depois do pipeline (escrita das tabelas) também termina em `error`.
  const slug2 = `test-hud-tail-${process.pid}`;
  const pm2 = await import("../src/project-manager.js");
  const proj2 = pm2.createProject({ name: "HUD Tail", slug: slug2, activate: false });
  const tablesDir = path.join(proj2.paths.translated, "tables");
  fs.mkdirSync(tablesDir, { recursive: true });
  fs.mkdirSync(path.join(tablesDir, "Dialog_en.xml"), { recursive: true }); // readFileSync → EISDIR no sync
  const tr2 = await import("../src/translate.js");
  let threw = "";
  try {
    await tr2.toolTranslateTexts([], {
      records: [{ table: "Dialog_en", id: "1", field: "content", source: "你好。", pivot: "Hello." }],
      projectSlug: slug2, sourceLang: "zh", pivotLang: "en", pipelineMode: "single", resume: false,
      generate: async () => "1|Olá.",
      unload: async () => ({ ok: true }),
    });
  } catch (e) {
    threw = String(e?.message || e);
  }
  assert(threw.length > 0, "a escrita da tabela devia falhar (diretório no lugar do XML)");
  const tail = JSON.parse(fs.readFileSync(path.join(proj2.paths.logs, "progress.json"), "utf8"));
  assert(tail.status === "error" && tail.active === false, JSON.stringify(tail));
  assert(/^Erro:/.test(String(tail.stage)), JSON.stringify(tail));
  fs.rmSync(proj2.dir, { recursive: true, force: true });
  ok("HUD sem lote vivo: pid morto/progresso parado fecham e erro no fim do lote grava status error");
}

// 107. Falas de cena dos level*: slot u32+utf-8+NUL (cabe, overflow recusado,
// idempotente no build repetido, extracao acha o slot).
{
  const py = pythonBin();
  assert(py, "python necessario para o selftest de falas de cena");
  const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
    path.join(root, "scripts", "unity-scene-dialogs.py"), "--selftest"], { encoding: "utf8", cwd: root });
  assert.strictEqual(r.status, 0, (r.stderr || r.stdout || "").slice(0, 600));
  const out = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(out.ok === true && out.checks >= 5, JSON.stringify(out));
  ok("falas de cena (level*): slot u32+utf8+NUL cabe, overflow recusado e build idempotente");
}

// 108. translate_video: agrupamento temporal do OCR, `.ass` com acentos e
// quebra de linha, tarja opaca (band) padrão sem GPU, validação de parâmetro e
// registro da 30ª tool.
{
  const py = pythonBin();
  assert(py, "python necessario para o selftest de video");
  const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
    path.join(root, "scripts", "video", "video_pipeline.py"), "--self-test"],
  { encoding: "utf8", cwd: root });
  assert.strictEqual(r.status, 0, (r.stderr || r.stdout || "").slice(0, 600));
  const st = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(st.ok === true && st.checks >= 12 && st.blocks === 2 && st.engine === "band", JSON.stringify(st));

  const vid = await import("../src/video.js");
  const opcoes = vid.validateVideoOptions({ videoPath: "intro.mp4" });
  assert.strictEqual(opcoes.roiBottomRatio, 0.35, JSON.stringify(opcoes));
  assert.strictEqual(opcoes.subvideoLength, 30, JSON.stringify(opcoes));
  assert.strictEqual(opcoes.inpaintEngine, "band", JSON.stringify(opcoes));
  assert.strictEqual(vid.validateVideoOptions({ videoPath: "a.mp4", inpaintEngine: "lama" }).inpaintEngine, "lama");
  assert.strictEqual(vid.validateVideoOptions({ videoPath: "a.mp4", inpaintEngine: "propainter" }).inpaintEngine, "propainter");
  assert.strictEqual(vid.validateVideoOptions({ videoPath: "a.mp4", videoMode: "propainter" }).inpaintEngine, "propainter");
  assert.strictEqual(vid.validateVideoOptions({ videoPath: "a.mp4", videoMode: "band" }).inpaintEngine, "band");
  assert.throws(() => vid.validateVideoOptions({ videoPath: "a.mp4", inpaintEngine: "x" }), /inpaintEngine/);
  assert.throws(() => vid.validateVideoOptions({ videoPath: "a.mp4", videoMode: "x" }), /inpaintEngine/);
  assert.throws(() => vid.validateVideoOptions({ videoPath: "" }), /videoPath/);
  assert.throws(() => vid.validateVideoOptions({ videoPath: "a.exe" }), /extensão não suportada/);
  // `.unt` é o vídeo do jogo (ASF/WMV); a saída PT-BR sai em `.mp4`.
  const unt = vid.validateVideoOptions({ videoPath: "TrgA_01.unt" });
  assert(unt.videoPath.endsWith("TrgA_01.unt"), JSON.stringify(unt));
  assert(vid.validateVideoOptions({ videoPath: "a.wmv" }) && vid.validateVideoOptions({ videoPath: "a.asf" }));
  const pyVideo = fs.readFileSync(path.join(root, "scripts", "video", "video_pipeline.py"), "utf8");
  assert(/\.unt/.test(pyVideo) && /SAIDA_MP4/.test(pyVideo), "pipeline sem suporte a .unt/SAIDA_MP4");
  assert(/fps_mode/.test(pyVideo), "pipeline sem -fps_mode (ffmpeg 9 removeu -vsync)");
  assert(/enable_mkldnn/.test(pyVideo), "pipeline sem enable_mkldnn=False");
  assert(/merge_split_blocks/.test(pyVideo), "pipeline sem merge_split_blocks (pisca do mesmo texto)");
  // fade-in/fade-out: OCR a cada frame, limiar baixo, pad maior e máscara propagada
  assert(/SEGMENT_PAD = 9/.test(pyVideo), "pipeline sem SEGMENT_PAD de 9 frames");
  assert(/OCR_MIN_CONF = 0\.35/.test(pyVideo) && /text_rec_score_thresh/.test(pyVideo),
    "pipeline sem limiar de OCR 0.35 (fade-in nao detectado)");
  assert(/objeto_union/.test(pyVideo) && /mask_propagated/.test(pyVideo),
    "pipeline sem uniao/propagacao da mascara no segmento");
  assert(/sync_cues/.test(pyVideo), "pipeline sem sync_cues (.ass fora da janela mascarada)");
  // tarja opaca (band) é o motor padrão, roda sem CUDA e cobre a bbox original
  assert(/DEFAULT_INPAINT_ENGINE = "band"/.test(pyVideo), "pipeline sem band como motor padrão");
  assert(/BAND_FILL = \(10, 10, 12\)/.test(pyVideo), "pipeline sem cor opaca #0A0A0C da tarja");
  assert(/BAND_RADIUS = 12/.test(pyVideo) && /BAND_BORDER_ALPHA = 0\.10/.test(pyVideo),
    "pipeline sem canto arredondado/filete 10% da tarja");
  assert(/def band_clean_text\(/.test(pyVideo) && /def band_layout\(/.test(pyVideo)
    && /def band_cues\(/.test(pyVideo) && /def render_band_frames\(/.test(pyVideo),
    "pipeline sem funções da tarja (layout/texto/cues/render)");
  assert(/def needs_cuda\(/.test(pyVideo) && /if not needs_cuda\(inpaint_engine\)/.test(pyVideo),
    "band não pode depender de cuda_info (trava só para lama/propainter)");
  assert(/def detect_source_bbox\(/.test(pyVideo), "band sem bbox do texto original no --reuse-ass");
  assert(/def detect_source_run\(/.test(pyVideo) && /matchTemplate/.test(pyVideo),
    "band sem alinhamento aos runs reais da legenda original");
  assert(/def band_cues\([^)]*pad=0\)/.test(pyVideo),
    "band_cues nao pode depender de BAND_PAD nas pontas (tempos vem do run real)");
  assert(/ocr_step=1/.test(pyVideo) && /default=1\)/.test(pyVideo),
    "pipeline sem OCR a cada frame (step 1)");
  // inpainting só nos segmentos com legenda, em ROI recortada, e nunca em CPU
  assert(/expand_segments/.test(pyVideo) && /prepare_segments/.test(pyVideo), "pipeline sem segmentos por fala");
  assert(/roi_box/.test(pyVideo) && /resize_ratio/.test(pyVideo), "pipeline sem ROI crop/resize_ratio");
  assert(/prefill_segment/.test(pyVideo), "pipeline sem pre-fill (fantasma da legenda no ProPainter)");
  assert(/lama_all/.test(pyVideo) && /big-lama\.pt/.test(pyVideo), "pipeline sem LaMa TorchScript");
  assert(fs.existsSync(path.join(root, "scripts", "video", "lama_inpaint.py")), "lama_inpaint.py ausente");
  assert(/torch\.cuda\.is_available/.test(pyVideo) && /cuda_info/.test(pyVideo), "pipeline sem trava de CUDA");
  assert(/--neighbor_length", str\(int\(neighbor\)\)/.test(pyVideo), "pipeline sem neighbor_length");
  assert.throws(() => vid.validateVideoOptions({ videoPath: "a.mp4", roiBottomRatio: 1.5 }), /roiBottomRatio/);
  assert.throws(() => vid.validateVideoOptions({ videoPath: "a.mp4", subvideoLength: 4 }), /subvideoLength/);

  const fonte = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  const registradas = (fonte.match(/server\.tool\(/g) || []).length;
  assert.strictEqual(registradas, 31, `esperava 31 tools, achei ${registradas}`);
  assert(/server\.tool\("translate_video"/.test(fonte), "translate_video nao registrada");
  assert(/inpaintEngine: z\.enum\(\["band", "lama", "propainter"\]\)/.test(fonte),
    "schema de translate_video sem band/lama/propainter");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.version, "0.40.0", pkg.version);
  assert(/block_start/.test(pyVideo) && /block_end/.test(pyVideo),
    "band_cues sem corte no fim real do bloco (fade antecipado sobre texto antigo)");
  assert(/def validate_band_coverage\(/.test(pyVideo)
    && /validate_band_coverage\(cues\)/.test(pyVideo),
    "band sem regra fundamental: tarja tem de cobrir a bbox original antes do render");
  assert(/originalCovered/.test(pyVideo), "inpaint_report sem originalCovered (zero resquício)");
  ok("translate_video: tarja opaca (band) padrão sem GPU, OCR agrupado, .ass com acentos/quebra e 30 tools registradas");
}

// 109. translate_video (band): nenhum texto original fora da tarja nos frames
// de transição/fade — detector PaddleOCR + geometria (regra zero resquício),
// travado no pipeline antes do render e verificável em work-dir real.
{
  const py = pythonBin();
  assert(py, "python necessario para o selftest de zero residuo do video");
  const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
    path.join(root, "scripts", "video", "check_band_residual.py"), "--self-test"],
  { encoding: "utf8", cwd: root });
  assert.strictEqual(r.status, 0, (r.stderr || r.stdout || "").slice(0, 800));
  const st = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(st.ok === true && st.checks >= 5 && st.hits === 2, JSON.stringify(st));
  assert(Array.isArray(st.run) && st.run[0] === 1 && st.run[1] === 3, JSON.stringify(st));
  assert(st.cachedCalls === 0 && st.cacheHits >= 1, JSON.stringify(st));
  const pyVideo = fs.readFileSync(path.join(root, "scripts", "video", "video_pipeline.py"), "utf8");
  assert(/def transition_fade_frames\(/.test(pyVideo) && /def find_band_residuals\(/.test(pyVideo)
    && /def box_outside_bands\(/.test(pyVideo),
    "pipeline sem verificador de texto original fora da tarja");
  assert(/find_band_residuals\(frames_dir, frames, cues/.test(pyVideo)
    && /residualHits/.test(pyVideo) && /residualChecked/.test(pyVideo),
    "band nao chama o verificador de zero residuo antes do render");
  assert(fs.existsSync(path.join(root, "scripts", "video", "check_band_residual.py")),
    "check_band_residual.py ausente");
  assert(/def detect_source_run\(/.test(pyVideo) && /timing/.test(pyVideo),
    "pipeline sem alinhamento da tarja aos runs reais da legenda original");
  assert(/band_detect_cache/.test(pyVideo) && /detectionCacheHits/.test(pyVideo)
    && /secondsResidual/.test(pyVideo) && /cache=det_cache/.test(pyVideo),
    "pipeline sem cache das deteccoes ou medicao de tempo da verificacao");
  // v0.33.6: OCR paralelo por processos + checkpoint por frame, filtro de caixa
  // do OCR, refinamento da bbox/tempos do OCR pelo run real e idioma do tradutor.
  assert(/AUTOLOCALIZE_OCR_WORKERS/.test(pyVideo) && /ocr_detect_cache/.test(pyVideo)
    && /def _ocr_bbox_ok\(/.test(pyVideo) && /ocr_source_runs/.test(pyVideo)
    && /secondsOcr/.test(pyVideo) && /secondsTranslation/.test(pyVideo),
    "pipeline sem OCR paralelo/cache, filtro de caixa, ocr_source_runs ou tempos de OCR/traducao");
  assert(/def source_lang_of\(/.test(pyVideo) && /--source-lang", idioma/.test(pyVideo),
    "traducao do video sem conversao do idioma do OCR (ch -> zh): legenda automatica ficaria no original");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.version, "0.40.0", pkg.version);
  ok("translate_video: zero resquício da legenda original fora da tarja nos frames de transição/fade");
}

// 110. visual_qa_capture (31ª tool): validação das opções, registro das 31
// tools, trava de launchGame: false e self-test offline das 7 regras de
// detecção (tela preta, CJK residual, glifo ausente, vazamento EN, corte na
// borda, vão em acento e contraste baixo).
{
  const vq = await import("../src/visual-qa.js");
  const d = vq.validateVisualQaOptions({});
  assert(d.mode === "folder" && d.launchGame === false && d.maxFrames === 10
    && d.intervalSec === 2.0 && d.fallbackVision === false && d.dryRun === false, JSON.stringify(d));
  assert.deepStrictEqual(vq.validateVisualQaOptions({ mode: "window" }).keys, []);
  assert.throws(() => vq.validateVisualQaOptions({ mode: "background" }), /launchGame/);
  assert.throws(() => vq.validateVisualQaOptions({ mode: "background", launchGame: false }), /launchGame/);
  const { isWindows11 } = await import("../src/config.js");
  if (isWindows11()) {
    assert.throws(() => vq.validateVisualQaOptions({ mode: "background", launchGame: true }), /rdp/,
      "Windows 11 deve recusar background com launchGame sem forceBackground");
  }
  const bg = vq.validateVisualQaOptions({ mode: "background", launchGame: true, forceBackground: true, maxFrames: 3,
    intervalSec: 0.5, keys: ["Enter", "Esc"], fallbackVision: true });
  assert(bg.launchGame === true && bg.forceBackground === true && bg.keys.length === 2 && bg.maxFrames === 3
    && bg.intervalSec === 0.5 && bg.fallbackVision === true, JSON.stringify(bg));
  assert.throws(() => vq.validateVisualQaOptions({ mode: "fullscreen" }), /mode/);
  const rdp = vq.validateVisualQaOptions({ mode: "rdp" });
  assert(rdp.mode === "rdp" && rdp.rdpPort === 47731 && rdp.launchGame === false, JSON.stringify(rdp));
  assert.strictEqual(vq.validateVisualQaOptions({ mode: "rdp", rdpPort: 50000 }).rdpPort, 50000);
  assert.throws(() => vq.validateVisualQaOptions({ mode: "rdp", rdpPort: 0 }), /rdpPort/);
  assert.throws(() => vq.validateVisualQaOptions({ mode: "rdp", rdpPort: 70000 }), /rdpPort/);
  assert.throws(() => vq.validateVisualQaOptions({ maxFrames: 0 }), /maxFrames/);
  assert.throws(() => vq.validateVisualQaOptions({ intervalSec: -1 }), /intervalSec/);
  assert.throws(() => vq.validateVisualQaOptions({ keys: [1] }), /keys/);
  const dry = vq.toolVisualQaCapture({ projectSlug: "bloodyspell", dryRun: true, mode: "window" });
  assert(dry.ok === true && dry.dryRun === true && dry.mode === "window", JSON.stringify(dry));
  const fonte = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  const registradas = (fonte.match(/server\.tool\(/g) || []).length;
  assert.strictEqual(registradas, 31, `esperava 31 tools, achei ${registradas}`);
  assert(/server\.tool\("visual_qa_capture"/.test(fonte), "visual_qa_capture nao registrada");
  assert(/launchGame: z\.boolean\(\)\.optional\(\)/.test(fonte), "schema de visual_qa_capture sem launchGame");
  assert(/rdpPort: z\.number\(\)\.int\(\)\.min\(1\)\.max\(65535\)\.optional\(\)/.test(fonte), "schema de visual_qa_capture sem rdpPort");
  const pyQa = fs.readFileSync(path.join(root, "scripts", "qa", "visual_qa_capture.py"), "utf8");
  for (const marcador of ["E_VISUAL_BLACK_SCREEN", "E_VISUAL_CJK_RESIDUAL", "E_VISUAL_MISSING_GLYPH",
    "W_VISUAL_EN_LEAK", "W_VISUAL_EDGE_CLIP", "W_VISUAL_GLYPH_GAP", "W_VISUAL_LOW_CONTRAST",
    "CreateDesktopW", "PrintWindow", "PW_RENDERFULLCONTENT", "PostMessageW", "WM_KEYDOWN",
    "WM_KEYUP", "enable_mkldnn", "finally:", "session_request", "run_rdp", "window_screen"]) {
    assert(pyQa.includes(marcador), `visual_qa_capture.py sem ${marcador}`);
  }
  const py = pythonBin();
  assert(py, "python necessario para o selftest do visual_qa_capture");
  const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
    path.join(root, "scripts", "qa", "visual_qa_capture.py"), "--selftest"], { encoding: "utf8", cwd: root });
  assert.strictEqual(r.status, 0, (r.stderr || r.stdout || "").slice(0, 800));
  const st = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(st.ok === true && st.checks >= 10, JSON.stringify(st));
  // trava de segurança: background sem --launch-game é recusado pelo script
  const r2 = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
    path.join(root, "scripts", "qa", "visual_qa_capture.py"), "--mode", "background"],
  { encoding: "utf8", cwd: root });
  assert.strictEqual(r2.status, 2, `esperava exit 2 sem --launch-game, veio ${r2.status}`);
  const out = JSON.parse((r2.stdout || "").trim().split("\n").pop());
  assert(out.ok === false && /launch-game/.test(out.error), JSON.stringify(out));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.version, "0.40.0", pkg.version);
  ok("visual_qa_capture: 31ª tool registrada, validação/segurança e self-test offline das 7 regras");
}

// 111. HUD nos fluxos Python: `progress_tracker.py` abre `progress_hud.py`
// (ensure_hud), limpa lock órfão e registra falha de spawn em `.hud.log`.
{
  const { spawnSync } = await import("node:child_process");
  const tracker = path.join(root, "scripts", "progress_tracker.py");
  const src = fs.readFileSync(tracker, "utf8");
  for (const marker of ["def ensure_hud", "HUD_SCRIPT", "ensure_hud(self.path)", "DETACHED_PROCESS", ".hud.log"]) {
    assert(src.includes(marker), `progress_tracker.py sem ${marker}`);
  }
  const py = [path.join(root, "tools", "env", "Scripts", "python.exe"),
    path.join(root, "tools", "env", "bin", "python")].find((c) => fs.existsSync(c))
    || (process.platform === "win32" ? "python" : "python3");
  const env = { ...process.env, AUTOLOCALIZE_NO_HUD: "1", PYTHONIOENCODING: "utf-8" };
  const st = spawnSync(py, [tracker, "--selftest"], { encoding: "utf8", env });
  assert.strictEqual(st.status, 0, `${st.stderr || st.stdout}`);
  const doc = JSON.parse((st.stdout || "").trim().split("\n").pop());
  assert(doc.ok === true && doc.checks >= 13, JSON.stringify(doc));
  // Spawn que falha (sem pythonw): não derruba o lote, grava o motivo no .hud.log
  // e não deixa lock. Nenhuma janela abre neste teste.
  const dir = path.join(root, "temp", "test-hud-py");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "progress.json");
  const marker = path.join(dir, "hud_spawn.py");
  fs.writeFileSync(marker, [
    "import json, os, sys",
    `sys.path.insert(0, ${JSON.stringify(path.join(root, "scripts"))})`,
    "import progress_tracker as pt",
    "os.environ.pop('AUTOLOCALIZE_NO_HUD', None)",
    "os.environ.pop('npm_lifecycle_event', None)",
    "def boom(cmd):",
    "    raise OSError('pythonw ausente')",
    `r = pt.ensure_hud(${JSON.stringify(file)}, spawn=boom)`,
    `log = open(${JSON.stringify(file + ".hud.log")}, encoding='utf-8').read() if os.path.exists(${JSON.stringify(file + ".hud.log")}) else ''`,
    `print(json.dumps({'r': r, 'log': log, 'lock': os.path.exists(${JSON.stringify(file + ".hud.pid")})}))`,
  ].join("\n"), "utf8");
  const r = spawnSync(py, [marker], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  assert.strictEqual(r.status, 0, `${r.stderr || r.stdout}`);
  const out = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(out.r && out.r.started === false && out.r.reason === "pythonw ausente", JSON.stringify(out));
  assert(/spawn falhou: pythonw ausente/.test(out.log || ""), JSON.stringify(out));
  assert(out.lock === false, JSON.stringify(out));
  ok("HUD nos fluxos Python: progress_tracker dispara progress_hud.py, limpa lock órfão e grava erro de spawn");
}

// 112. HUD Pausar/Continuar (controle pause/resume), continuar_traducao.bat
// automático por projeto (createProject/Progress) e launcher continue_batch.py.
{
  const { spawn, spawnSync } = await import("node:child_process");
  const trackerMod = await import("../src/progress-tracker.js");
  const pm = await import("../src/project-manager.js");
  const py = [path.join(root, "tools", "env", "Scripts", "python.exe"),
    path.join(root, "tools", "env", "bin", "python")].find((c) => fs.existsSync(c))
    || (process.platform === "win32" ? "python" : "python3");
  const env = { ...process.env, AUTOLOCALIZE_NO_HUD: "1", PYTHONIOENCODING: "utf-8" };
  const hudSrc = fs.readFileSync(path.join(root, "scripts", "progress_hud.py"), "utf8");
  for (const marker of ["_toggle_pause", "Pausar", "Continuar", "control.json", '"paused"', "canPause"]) {
    assert(hudSrc.includes(marker), `progress_hud.py sem ${marker}`);
  }
  const trackSrc = fs.readFileSync(path.join(root, "scripts", "progress_tracker.py"), "utf8");
  for (const marker of ["_wait_if_paused", "canPause", "ensure_continue_bat", "control.json"]) {
    assert(trackSrc.includes(marker), `progress_tracker.py sem ${marker}`);
  }
  const dir = path.join(root, "temp", "test-continue");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const dummy = path.join(dir, "progress.json");
  fs.writeFileSync(dummy, JSON.stringify({ status: "running", pid: process.pid, updatedAt: new Date().toISOString() }), "utf8");
  const pyChecks = [
    [path.join(root, "scripts", "progress_tracker.py"), "--selftest", 20],
    [path.join(root, "scripts", "continue_batch.py"), "--selftest", 7],
    [path.join(root, "scripts", "progress_hud.py"), "--progress-file", dummy, "--selftest", 15],
  ];
  for (const [script, ...args] of pyChecks) {
    const thr = args.pop();
    const r = spawnSync(py, [script, ...args], { encoding: "utf8", env });
    assert.strictEqual(r.status, 0, `${path.basename(script)}: ${r.stderr || r.stdout}`);
    const doc = JSON.parse((r.stdout || "").trim().split("\n").pop());
    assert(doc.ok === true && doc.checks >= thr, `${path.basename(script)}: ${JSON.stringify(doc)}`);
  }
  // pausa/continua no tracker JS: processo filho lê o status durante a pausa e
  // grava `resume` depois; o tick atual só termina quando a pausa acaba.
  const pfile = path.join(dir, "tracker-progress.json");
  const cfile = `${pfile}.control.json`;
  const capture = path.join(dir, "capture.txt");
  const helper = [
    'const fs = require("fs");',
    `setTimeout(() => { try { const d = JSON.parse(fs.readFileSync(${JSON.stringify(pfile)}, "utf8")); fs.appendFileSync(${JSON.stringify(capture)}, d.status + "\\n"); } catch (e) {} }, 250);`,
    `setTimeout(() => { try { fs.writeFileSync(${JSON.stringify(cfile)}, JSON.stringify({ action: "resume" })); } catch (e) {} }, 750);`,
  ].join("\n");
  const tr = trackerMod.createProgressTracker({ progressFile: pfile, taskType: "text_batch", title: "Pausa", total: 2 });
  fs.writeFileSync(cfile, JSON.stringify({ action: "pause" }), "utf8");
  const child = spawn(process.execPath, ["-e", helper], { stdio: "ignore" });
  tr.tick({ current: 1 });
  const st = trackerMod.readProgress(pfile);
  assert(st.status === "running" && st.current === 1 && st.canPause === true, JSON.stringify(st));
  assert(!fs.existsSync(cfile), "controle de pausa deve sumir ao retomar");
  await new Promise((res) => child.on("exit", res));
  const seen = fs.existsSync(capture) ? fs.readFileSync(capture, "utf8") : "";
  assert(seen.includes("paused"), `lote nao ficou pausado durante o controle: ${seen}`);
  assert.strictEqual(trackerMod.progressHealth({ status: "paused", pid: process.pid, updatedAt: new Date().toISOString() }).state, "paused");
  assert.strictEqual(trackerMod.progressHealth({ status: "paused", pid: 999999, updatedAt: new Date().toISOString() }).state, "dead");
  tr.finish();
  // Lock de HUD com PID reciclado (processo vivo que não é Python) é órfão.
  assert.strictEqual(trackerMod.pidIsPython(process.pid), false, "node não é python");
  assert.strictEqual(trackerMod.pidIsPython(999999), false);
  const sleeper = spawn(py, ["-c", "import time; time.sleep(30)"], { stdio: "ignore" });
  await new Promise((res) => setTimeout(res, 300));
  assert.strictEqual(trackerMod.pidIsPython(sleeper.pid), true, "python filho deveria parecer HUD");
  try { sleeper.kill(); } catch { /* já morreu */ }
  // .bat criado automaticamente no projeto + launcher executa o continue.json.
  const slug = `test-continue-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "Continuar", slug, activate: false });
  if (fs.existsSync(path.join(root, "projects", "bloodyspell", "language_pack.json"))) fs.copyFileSync(path.join(root, "projects", "bloodyspell", "language_pack.json"), path.join(root, "projects", slug, "language_pack.json"));
  const projDir = path.join(root, "projects", slug);
  const bat = path.join(projDir, "continuar_traducao.bat");
  assert(fs.existsSync(bat), "createProject deve criar continuar_traducao.bat");
  const batTxt = fs.readFileSync(bat, "utf8");
  assert(batTxt.includes("continue_batch.py") && batTxt.includes(slug) && batTxt.includes("%~dp0"), batTxt);
  fs.writeFileSync(path.join(projDir, "continue.json"), JSON.stringify({
    title: "Teste", command: ["{python}", "-c", "print('ok-lote')"],
  }), "utf8");
  const run = spawnSync(py, [path.join(root, "scripts", "continue_batch.py"), slug], { encoding: "utf8", env });
  assert.strictEqual(run.status, 0, `${run.stderr || run.stdout}`);
  assert(/ok-lote/.test(run.stdout || ""), run.stdout);
  const pf2 = path.join(projDir, "logs", "progress.json");
  fs.writeFileSync(pf2, JSON.stringify({ status: "running", pid: process.pid }), "utf8");
  const run2 = spawnSync(py, [path.join(root, "scripts", "continue_batch.py"), slug, "--dry"], { encoding: "utf8", env });
  assert.strictEqual(run2.status, 0, `${run2.stderr || run2.stdout}`);
  assert(/ja esta ativo/.test(run2.stdout || ""), run2.stdout);
  fs.rmSync(projDir, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("HUD Pausar/Continuar: controle pause/resume, health paused, continuar_traducao.bat automático e launcher");
}

// 113. Auditoria F1/F2: CJK/kana, skipQa, placeholders sem colisão, glossário sem encadeamento
{
  const guide = await import("../src/translation-guide.js");
  assert(guide.hasResidualCjk("Olá テスト。"), "kana/pontuação CJK deve ser residual");
  assert(guide.hasResidualCjk("ok 「x」"), "pontuação CJK deve ser residual");
  assert(!guide.hasResidualCjk("Olá “mundo” — normal"), "aspas curvas não são CJK");
  const lit = guide.checkLiteralness("中文原文", "Olá テスト", { field: "content" });
  assert(lit.some((i) => i.kind === "cjk-residual"), JSON.stringify(lit));
  const st = textkit.checkStructural([{ table: "T", id: "1", field: "content", source: "中文原文", translation: "Olá テスト" }]);
  assert(st.issues.some((i) => i.kind === "cjk-residual"), JSON.stringify(st.issues));
  const hidden = textkit.checkStructural([
    { table: "T", id: "1", field: "description", source: "a", translation: "Uma descrição longa e igual", skipQa: true },
    { table: "T", id: "2", field: "description", source: "b", translation: "Uma descrição longa e igual", skipQa: true },
  ]);
  assert(!hidden.issues.some((i) => i.kind === "duplicate-description"), "skipQa deve valer em duplicate-description");
  const raw = "valor \u00010\u0001 e {nome} e 10 20";
  const prot = textkit.protectPlaceholders(raw);
  assert.strictEqual(textkit.restorePlaceholders(prot.protected, prot.tokens), raw);
  const numeric = textkit.protectPlaceholders("tem 10 e 20 itens");
  assert.strictEqual(numeric.tokens.length, 0);
  assert.strictEqual(textkit.restorePlaceholders(numeric.protected, numeric.tokens), "tem 10 e 20 itens");
  const gf = path.join(root, "temp", `glossary-chain-${process.pid}.json`);
  fs.writeFileSync(gf, JSON.stringify({ entries: [{ source: "alfa", target: "beta" }, { source: "beta", target: "gama" }] }), "utf8");
  assert.strictEqual(textkit.applyGlossary("alfa", gf, {}).text, "beta");
  fs.rmSync(gf, { force: true });
  ok("auditoria F1/F2: CJK/kana, skipQa, placeholders sem colisão e glossário sem encadeamento");
}

// 114. Auditoria F3: parseTableXml robusto, dedup e tableNameParts
{
  const tables = await import("../src/tables.js");
  const xml = `<root><item name='Espada' id='7'/><item id="1" Content="Oi"><content>a &gt; b</content><content><![CDATA[Olá & <b>]]></content><desc><color=red>Oi</color> mundo</desc><extra note="X>Y" id="2"/></item></root>`;
  const nodes = tables.parseTableXml(xml);
  const nameNode = nodes.find((n) => n.field === "name" && n.text === "Espada");
  assert(nameNode && nameNode.id === "7", JSON.stringify(nodes));
  const cd = nodes.find((n) => n.text === "Olá & <b>");
  assert(cd && xml.slice(cd.start, cd.end) === "Olá & <b>", "CDATA preserva offsets");
  const note = nodes.find((n) => n.field === "note");
  assert(note && note.text === "X>Y" && note.id === "2", "atributo com > e id depois");
  const desc = nodes.find((n) => n.field === "desc");
  assert(desc && desc.text.includes("<color=red>Oi</color> mundo"), "rich-text inline preservado");
  assert.strictEqual(tables.tableNameParts("item_ui").base, "item_ui");
  assert.strictEqual(tables.tableNameParts("skill_hp").lang, "");
  assert.deepStrictEqual(tables.tableNameParts("Dialog_EN"), { base: "Dialog", lang: "en" });
  const upd = tables.applyTableUpdates(`<r><item id="1"><content>velho</content></item></r>`, [
    { id: "1", field: "Content", translation: "novo" },
    { id: "1", field: "content", translation: "novo" },
  ]);
  assert.strictEqual(upd.updated, 1);
  assert(upd.xml.includes(">novo<"));
  assert.strictEqual(upd.applied[0].field, "content");
  ok("auditoria F3: parseTableXml (id case-insensitive, aspas simples, CDATA, rich-text, > em atributo), dedup e tableNameParts");
}

// 115. Auditoria F2: validate_patch recursivo, glossário com parênteses, tags, occurrence
{
  const pm = await import("../src/project-manager.js");
  const slug = `test-valf2-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  pm.createProject({ name: "ValF2", slug, activate: false });
  const ctx = pm.projectContext(slug);
  fs.mkdirSync(path.join(ctx.dirs.translated, "tables"), { recursive: true });
  fs.writeFileSync(path.join(ctx.dirs.glossary), JSON.stringify({ entries: [{ source: "Dragon (blue)", target: "Dragão (azul)" }] }), "utf8");
  fs.writeFileSync(path.join(ctx.dirs.translated, "tables", "T.xml"), `<r><item id="1"><content>Dragon (blue) <br/></content><name><icon x="1"/>Ok</name></item></r>`, "utf8");
  fs.writeFileSync(path.join(ctx.dirs.translated, "translation_memory.json"), JSON.stringify({ entries: { a: { source: "中文", translation: "中文" } } }), "utf8");
  const r = textkit.toolValidatePatch(ctx.dirs.translated, { projectSlug: slug, auditBuild: false, checkGlossary: true });
  assert(!r.issues.some((i) => i.kind === "cjk-residual"), "artefato interno não pode gerar cjk-residual");
  assert(r.issues.some((i) => i.kind === "glossary-divergence" && i.file === "tables/T.xml"), JSON.stringify(r.issues));
  assert(!r.issues.some((i) => i.kind === "tag-mismatch"), "br/item não podem gerar falso tag-mismatch");
  assert.strictEqual(r.growthChecked, false);
  const sup = textkit.suppressQaIssues([{ table: "T", id: "1", field: "content", occurrence: 1, kind: "cjk-residual" }],
    [{ table: "T", id: "1", field: "content", occurrence: 0 }], [{ id: "Q1", suppress: true, checkType: "cjk-residual" }]);
  assert.strictEqual(sup.issues.length, 1, "occurrence diferente não suprime");
  const sup2 = textkit.suppressQaIssues([{ table: "T", id: "1", field: "content", occurrence: 1, kind: "cjk-residual" }],
    [{ table: "T", id: "1", field: "content", occurrence: 1 }], [{ id: "Q1", suppress: true, checkType: "cjk-residual" }]);
  assert.strictEqual(sup2.issues.length, 0);
  const rp = textkit.reviewPairs([
    { table: "T", id: "1", field: "description", source: "alpha one", translation: "Uma descrição longa idêntica para teste" },
    { table: "T", id: "2", field: "description", source: "beta two", translation: "Uma descrição longa idêntica para teste" },
  ], { glossary: [], qaRules: [{ id: "Q2", suppress: true, checkType: "duplicate-description" }] });
  assert.strictEqual(rp.structural.length, 0, "estrutural suprimido some do resultado");
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  ok("auditoria F2: validate_patch recursivo em tables/*.xml, glossário com parênteses, tags e occurrence na supressão");
}

// 116. Auditoria F2/F3: sync bloqueia CJK/placeholder, arquivo ausente, auditTableSync e tableCjkResidual
{
  const tables = await import("../src/tables.js");
  const dir = path.join(root, "temp", `tables-sync-${process.pid}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "Dialog_en.xml"), `<r><content id="1">Old</content></r>`, "utf8");
  const rep = tables.syncTranslationsToTables(dir, [
    { table: "Dialog_en", id: "1", field: "content", translation: "Olá" },
    { table: "Dialog_en", id: "1", field: "content", translation: "Olá テスト" },
    { table: "Dialog_en", id: "1", field: "content", source: "{nome} oi", translation: "Sem chave" },
    { table: "Falta", id: "1", field: "content", translation: "X" },
  ]);
  assert(rep.blocked >= 2, JSON.stringify(rep));
  assert(fs.readFileSync(path.join(dir, "Dialog_en.xml"), "utf8").includes("Olá"));
  assert(rep.files.some((f) => f.missingFile === true && f.table === "Falta"));
  assert(rep.missed.some((m) => m.missingFile === true));
  const memory = path.join(dir, "translation_memory.json");
  fs.writeFileSync(memory, JSON.stringify({ entries: {
    a: { table: "Dialog_en.xml", id: "1", field: "content", source: "Old", translation: "Outro" },
    b: { table: "Dialog_en.xml", id: "1", field: "extra", source: "Src", translation: "X" },
  } }), "utf8");
  const au = tables.auditTableSync(dir, memory);
  assert(au.diverged.length >= 1, JSON.stringify(au));
  fs.writeFileSync(path.join(dir, "Dialog_en.xml"), `<r><content id="1">Olá</content><content id="1">Olá</content></r>`, "utf8");
  fs.writeFileSync(path.join(dir, "Kana.xml"), `<r><content id="1">Olá テスト。 「x」</content></r>`, "utf8");
  const res = tables.tableCjkResidual(dir);
  assert(res.some((n) => n.table === "Kana"), JSON.stringify(res));
  fs.writeFileSync(memory, JSON.stringify({ entries: { a: { table: "Dialog_en", id: "1", field: "content", source: "Old", translation: "Olá" } } }), "utf8");
  const au2 = tables.auditTableSync(dir, memory);
  assert(au2.missingNodes.length >= 1, JSON.stringify(au2));
  fs.rmSync(dir, { recursive: true, force: true });
  ok("auditoria F2/F3: sync bloqueia CJK/placeholder, arquivo ausente, auditTableSync e tableCjkResidual");
}

// 117. Auditoria F4: taxa em lote retomado, pausa assíncrona, .bat gerenciado
{
  const trackerMod = await import("../src/progress-tracker.js");
  const dir = fs.mkdtempSync(path.join(root, "temp", "trk-"));
  const pfile = path.join(dir, "progress.json");
  const tr = trackerMod.createProgressTracker({ progressFile: pfile, taskType: "text_batch", total: 10, current: 5 });
  tr.tick({ current: 6 });
  let st = trackerMod.readProgress(pfile);
  assert.strictEqual(st.startCurrent, 5);
  assert.strictEqual(st.percent, 60);
  assert(st.itemsPerMin > 0, JSON.stringify(st));
  fs.writeFileSync(`${pfile}.control.json`, JSON.stringify({ action: "pause" }), "utf8");
  const pending = tr.tickAsync({ current: 7 });
  await new Promise((r) => setTimeout(r, 500));
  st = trackerMod.readProgress(pfile);
  assert.strictEqual(st.status, "paused", "tickAsync deve pausar sem travar o loop");
  assert.strictEqual(st.current, 7);
  let loopAlive = false;
  await new Promise((r) => setTimeout(() => { loopAlive = true; r(); }, 100));
  assert(loopAlive, "event loop continua livre durante pausa");
  fs.writeFileSync(`${pfile}.control.json`, JSON.stringify({ action: "resume" }), "utf8");
  await pending;
  st = trackerMod.readProgress(pfile);
  assert.strictEqual(st.status, "running");
  tr.finish();
  const slug = `test-bat-${process.pid}`;
  const pdir = path.join(root, "projects", slug);
  fs.rmSync(pdir, { recursive: true, force: true });
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, trackerMod.CONTINUE_BAT_NAME), "echo custom\r\n", "utf8");
  trackerMod.ensureContinueBat(slug);
  assert(fs.readFileSync(path.join(pdir, trackerMod.CONTINUE_BAT_NAME), "utf8").includes("custom"));
  fs.writeFileSync(path.join(pdir, trackerMod.CONTINUE_BAT_NAME), "rem AutoLocalize-MCP: gerado antigo\r\ncontinuar_traducao\r\n", "utf8");
  trackerMod.ensureContinueBat(slug);
  const batTxt = fs.readFileSync(path.join(pdir, trackerMod.CONTINUE_BAT_NAME), "utf8");
  assert(batTxt.includes("continue_batch.py") && batTxt.includes(`"${slug}"`), batTxt);
  fs.rmSync(pdir, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("auditoria F4: taxa em lote retomado (startCurrent), pausa assíncrona sem travar o loop, .bat gerenciado");
}

// 118. Auditoria F5: continue_batch selftest, slug inválido e continue.json corrompido
{
  const pyExe = fs.existsSync(path.join(root, "tools", "env", "Scripts", "python.exe"))
    ? path.join(root, "tools", "env", "Scripts", "python.exe") : "python";
  const script = path.join(root, "scripts", "continue_batch.py");
  const sel = spawnSyncCore(pyExe, [script, "--selftest"], { encoding: "utf8", cwd: root });
  assert.strictEqual(sel.status, 0, sel.stderr || sel.stdout);
  const sj = JSON.parse((sel.stdout || "").trim().split("\n").pop());
  assert(sj.ok && sj.checks >= 16, JSON.stringify(sj));
  const badSlug = spawnSyncCore(pyExe, [script, "..", "--dry"], { encoding: "utf8", cwd: root });
  assert.strictEqual(badSlug.status, 2, `slug inválido deve sair 2: ${badSlug.stdout}`);
  const slug = `test-cb-${process.pid}`;
  const pdir = path.join(root, "projects", slug);
  fs.rmSync(pdir, { recursive: true, force: true });
  fs.mkdirSync(pdir, { recursive: true });
  fs.writeFileSync(path.join(pdir, "continue.json"), "{bad", "utf8");
  const badCfg = spawnSyncCore(pyExe, [script, slug, "--dry"], { encoding: "utf8", cwd: root });
  assert.strictEqual(badCfg.status, 2, badCfg.stdout);
  fs.rmSync(pdir, { recursive: true, force: true });
  ok("auditoria F5: continue_batch selftest (lock, pid, slug), slug inválido e continue.json inválido");
}

// 119. Auditoria F6: unity-validate-build selftest, manifesto corrompido e vazio
{
  const pyExe = fs.existsSync(path.join(root, "tools", "env", "Scripts", "python.exe"))
    ? path.join(root, "tools", "env", "Scripts", "python.exe") : "python";
  const script = path.join(root, "scripts", "unity-validate-build.py");
  const st = spawnSyncCore(pyExe, [script, "--selftest"], { encoding: "utf8", cwd: root });
  assert.strictEqual(st.status, 0, st.stderr || st.stdout);
  const sel = JSON.parse((st.stdout || "").trim().split("\n").pop());
  assert(sel.ok && sel.cmapFmt4 && sel.shortText, JSON.stringify(sel));
  const tmp = fs.mkdtempSync(path.join(root, "temp", "uvb-"));
  const bad = path.join(tmp, "bad.json");
  fs.writeFileSync(bad, "{bad", "utf8");
  const r1 = spawnSyncCore(pyExe, [script, "--build", tmp, "--manifest", bad], { encoding: "utf8", cwd: root });
  assert.strictEqual(r1.status, 2, `manifesto corrompido deve falhar: ${r1.status} ${r1.stderr}`);
  const empty = path.join(tmp, "empty.json");
  fs.writeFileSync(empty, JSON.stringify({ tables: {} }), "utf8");
  const r2 = spawnSyncCore(pyExe, [script, "--build", tmp, "--manifest", empty], { encoding: "utf8", cwd: root });
  assert(r2.status === 1 || /expected vazio/.test(r2.stdout || ""), `manifesto vazio deve falhar: ${r2.status} ${r2.stdout}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  ok("auditoria F6: unity-validate-build selftest (fmt4/slot curto), manifesto corrompido e vazio falham");
}

// 120. Auditoria F4: HUD mantém fallback de texto sem miniatura e trata estado missing
{
  const pyExe = fs.existsSync(path.join(root, "tools", "env", "Scripts", "python.exe"))
    ? path.join(root, "tools", "env", "Scripts", "python.exe") : "python";
  const code = [
    "import sys, os, json",
    "sys.path.insert(0, os.path.join(os.getcwd(), 'scripts'))",
    "import progress_hud as h",
    "class W:",
    "    def __init__(self): self.opts={}; self.packed=False",
    "    def configure(self, **k): self.opts.update(k)",
    "    def pack(self, **k): self.packed=True",
    "    def pack_forget(self): self.packed=False",
    "hud = object.__new__(h.ProgressHud)",
    "hud.thumb_label=W(); hud.orig_caption=W(); hud.orig_label=W(); hud.tgt_caption=W(); hud.tgt_label=W(); hud.preview_caption=W()",
    "hud._thumb_key=None; hud._thumb_ref=None",
    "hud._load_thumb=lambda p: False",
    "hud._render_preview({'previewImagePath': sys.argv[1], 'previewSource':'Origem', 'previewTarget':'Destino'})",
    "fallback = hud.orig_label.opts.get('text')=='Origem' and not hud.thumb_label.packed",
    "print(json.dumps({'fallback': fallback, 'missing': h.health(None)['state']=='missing'}))",
  ].join("\n");
  const r = spawnSyncCore(pyExe, ["-c", code, path.join(root, "scripts", "progress_hud.py")], { encoding: "utf8", cwd: root });
  assert.strictEqual(r.status, 0, r.stderr || r.stdout);
  const out = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert(out.fallback && out.missing, JSON.stringify(out));
  ok("auditoria F4: HUD mantém fallback de texto sem miniatura e health missing");
}

// 121. Auditoria F7: schemas das tools expõem parâmetros e config documentada
{
  const idx = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  assert(idx.includes("reuseAss: z.string().optional()"));
  assert(idx.includes("scan: z.boolean().optional()") && idx.includes("rebuildAccents: z.boolean().optional()") && idx.includes("allowResize: z.boolean().optional()"));
  assert(idx.includes("apply_glossary\", TOOL_DESCRIPTIONS.apply_glossary, { text: z.string(), field: z.string().optional(), table: z.string().optional(), projectSlug: z.string().optional() }"));
  assert(idx.includes('task: z.enum(["ui", "literary"]).optional()'));
  assert(idx.includes("occurrence: z.number().optional()"));
  assert(idx.includes("syncManifest: a.syncManifest === true"));
  assert(idx.includes("Projetos isolados (4 tools)"));
  const desc = (fs.readFileSync(path.join(root, "package.json"), "utf8").split("\n").find((l) => l.includes('"description"')) || "");
  assert(!desc.includes("pristino (--reset-from)"), "menção morta a --reset-from no package.json");
  const llm = JSON.parse(fs.readFileSync(path.join(root, "config", "llm.json"), "utf8"));
  assert(typeof llm._note === "string" && llm._note.includes("translateDraftModel"));
  ok("auditoria F7: schemas expõem reuseAss/scan/rebuildAccents/allowResize/projectSlug/task/occurrence/syncManifest e config documentada");
}

// 122. Correção v0.40.0: think: false por padrão + retry sem a chave think em HTTP 400
{
  const tr = await import("../src/translate.js");
  assert.strictEqual(typeof tr.ollamaGenerate, "function", "ollamaGenerate deve ser exportado para teste");
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (calls.length === 1) return { ok: false, status: 400, text: async () => "unknown field think" };
    return { ok: true, status: 200, json: async () => ({ response: "Olá" }) };
  };
  try {
    const out = await tr.ollamaGenerate("Oi", "modelo-teste", "http://127.0.0.1:1");
    assert.strictEqual(out, "Olá");
    assert.deepStrictEqual(calls.map((c) => c.think), [false, undefined], JSON.stringify(calls));
    assert(!("think" in calls[1]), "retry não pode reenviar a chave think");
    calls.length = 0;
    globalThis.fetch = async (url, init) => {
      calls.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({ response: "ok" }) };
    };
    await tr.ollamaGenerate("Oi", "modelo-teste", "http://127.0.0.1:1", { think: true });
    assert.strictEqual(calls[0].think, true, "think explícito true ainda é respeitado");
  } finally {
    globalThis.fetch = realFetch;
  }
  ok("correção v0.40.0: think: false por padrão e retry sem a chave think em HTTP 400");
}

// 123. Correção v0.40.0: language_pack.json carregado e aviso explícito quando ausente
{
  const guide = await import("../src/translation-guide.js");
  const dir = fs.mkdtempSync(path.join(root, "temp", "langpack-"));
  const withPack = path.join(dir, "com-pack");
  fs.mkdirSync(withPack, { recursive: true });
  fs.writeFileSync(path.join(withPack, "language_pack.json"), JSON.stringify({
    speakers: { "无面": "Sem Rosto" },
    defaultGlossary: [{ source: "嗜血印", target: "Selo Sanguinário", domain: "item" }],
    homophones: [{ pattern: "这一代(?![人代])", flags: "g", to: "这一带", reason: "teste" }],
  }), "utf8");
  const loaded = guide.loadLanguagePack(withPack);
  assert.strictEqual(loaded.speakers["无面"], "Sem Rosto");
  assert(loaded.defaultGlossary.some((e) => e.source === "嗜血印" && e.target === "Selo Sanguinário"), JSON.stringify(loaded));
  assert.strictEqual(guide.normalizeSourceText("这一代有陷阱", "zh", loaded).text, "这一带有陷阱");
  const emptyDir = path.join(dir, "sem-pack");
  fs.mkdirSync(emptyDir, { recursive: true });
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let missing;
  try {
    missing = guide.loadLanguagePack(emptyDir);
  } finally {
    console.warn = realWarn;
  }
  assert.deepStrictEqual(missing, { speakers: {}, defaultGlossary: [], homophones: [] });
  assert(warnings.some((w) => w.includes("language_pack.json")), JSON.stringify(warnings));
  for (const slug of ["bloodyspell", "gujian-1", "xuan-yuan-sword-gate-of-firmament-ptbr"]) {
    const pack = guide.loadLanguagePack(path.join(root, "projects", slug));
    assert(Object.keys(pack.speakers).length > 0 && pack.defaultGlossary.length > 0 && pack.homophones.length > 0, `${slug}: ${JSON.stringify(pack)}`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  ok("correção v0.40.0: language_pack.json carregado e aviso explícito quando ausente");
}

// 124. Correção v0.40.0: selectGlossaryTerms detecta termo CJK ausente do pivô EN
{
  const guide = await import("../src/translation-guide.js");
  const entries = [
    { source: "嗜血印", target: "Selo Sanguinário", mandatory: true },
    { source: "无面", target: "Sem Rosto" },
    { source: "Sword", target: "Espada" },
  ];
  const picked = guide.selectGlossaryTerms(entries, "嗜血印的力量", "The power of the Bloody Seal");
  assert(picked.some((e) => e.source === "嗜血印"), JSON.stringify(picked));
  assert.strictEqual(picked.filter((e) => e.source === "嗜血印").length, 1, "termo não pode duplicar");
  assert(!picked.some((e) => e.source === "无面"), "termo ausente da origem não entra");
  assert(!picked.some((e) => e.source === "Sword"), "termo EN ausente do pivô não entra");
  const pivotOnly = guide.selectGlossaryTerms(entries, "无面", "Sword of the faceless");
  assert(pivotOnly.some((e) => e.source === "Sword") && pivotOnly.some((e) => e.source === "无面"), JSON.stringify(pivotOnly));
  ok("correção v0.40.0: selectGlossaryTerms detecta termo CJK mesmo sem o termo no pivô EN");
}

// 125. Correção v0.40.0: translate:false com CJK não bloqueia checkStructural/sync/memória
{
  const trMod = await import("../src/translate.js");
  const tables = await import("../src/tables.js");
  const lit = textkit.checkStructural([
    { table: "T", id: "1", field: "content", source: "LB", translation: "LB 中文", translate: false },
    { table: "T", id: "2", field: "content", source: "Sword", translation: "Espada 剑" },
  ]);
  assert.strictEqual(lit.issues.filter((i) => i.kind === "cjk-residual").length, 1, JSON.stringify(lit.issues));
  assert(lit.issues.find((i) => i.kind === "cjk-residual").id === "2");
  const rp = textkit.reviewPairs([
    { table: "T", id: "1", field: "content", source: "LB", translation: "LB 中文" },
  ], { glossary: [{ source: "LB", target: "LB", translate: false }], glossaryMap: new Map([["lb", { source: "LB", target: "LB", translate: false }]]) });
  assert(!rp.issues.some((i) => i.kind === "cjk-residual"), JSON.stringify(rp.issues));
  const dir = fs.mkdtempSync(path.join(root, "temp", "translate-false-"));
  const xmlFile = path.join(dir, "Dialog_en.xml");
  fs.writeFileSync(xmlFile, `<r><item id="1"><content>Old1</content></item><item id="2"><content>Old2</content></item></r>`, "utf8");
  const rep = tables.syncTranslationsToTables(dir, [
    { table: "Dialog_en", id: "1", field: "content", source: "Old1", translation: "LB 中文", translate: false },
    { table: "Dialog_en", id: "2", field: "content", source: "Old2", translation: "Espada 剑" },
  ]);
  assert.strictEqual(rep.updated, 1, JSON.stringify(rep));
  assert.strictEqual(rep.blocked, 1, JSON.stringify(rep));
  const xml = fs.readFileSync(xmlFile, "utf8");
  assert(xml.includes("<content>LB 中文</content>"));
  assert(xml.includes("<content>Old2</content>"));
  const memFile = path.join(dir, "translation_memory.json");
  const mem = trMod.rememberApproved(memFile, [
    { source: "LB", translation: "LB 中文", translate: false },
    { source: "Sword", translation: "Espada 剑" },
  ]);
  assert.strictEqual(mem.added, 1, JSON.stringify(mem));
  fs.rmSync(dir, { recursive: true, force: true });
  ok("correção v0.40.0: translate:false com CJK não bloqueia checkStructural/sync/memória");
}

// 126. Correção v0.40.0: translate:false com CJK atravessa o pipeline 2 fases sem sair
// vazio e não conta em cjkResidual (exceção também no passe único).
{
  const tr = await import("../src/translate.js");
  const pm = await import("../src/project-manager.js");
  const slug = `test-tf-pipeline-${process.pid}`;
  const dir = path.join(root, "projects", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  const proj = pm.createProject({ name: "TF Pipeline", slug, activate: false });
  const generate = async (prompt) => (String(prompt).includes("按键LB-TF") ? "1|按键LB-TF" : "1|Espada");
  const r = await tr.toolTranslateTexts([], {
    records: [
      { table: "Dialog", id: "1", field: "content", source: "按键LB-TF", pivot: "", translate: false },
      { table: "Dialog", id: "2", field: "content", source: "长剑", pivot: "Sword" },
    ],
    projectSlug: slug, sourceLang: "zh", pivotLang: "en", pipelineMode: "2phase",
    generate, unload: async () => ({ ok: true }), resume: false, writeTables: false,
  });
  assert(r.translated === 2 && r.pipelineMode === "2phase", JSON.stringify(r).slice(0, 400));
  assert(r.records[0].translation === "按键LB-TF", JSON.stringify(r.records));
  assert(r.records[1].translation === "Espada", JSON.stringify(r.records));
  assert(r.pipeline.rejectedOut === 0 && r.pipeline.structureFailed === 0, JSON.stringify(r.pipeline));
  assert(r.pipeline.cjkResidual === 0, JSON.stringify(r.pipeline));
  assert(!(r.qa || []).some((f) => (f.issues || []).some((i) => i.kind === "cjk-residual")), JSON.stringify(r.qa));
  const mem = JSON.parse(fs.readFileSync(path.join(proj.paths.translated, "translation_memory.json"), "utf8"));
  const entries = Object.values(mem.entries || mem);
  assert(entries.some((e) => e.translation === "按键LB-TF"), JSON.stringify(entries.slice(0, 3)));
  const single = await tr.toolTranslateTexts([], {
    records: [{ table: "Dialog", id: "3", field: "content", source: "按键LB-TF", pivot: "", translate: false }],
    projectSlug: slug, sourceLang: "zh", pipelineMode: "single",
    generate: async () => "1|按键LB-TF", unload: async () => ({ ok: true }),
    resume: false, writeTables: false, forceRetranslate: true,
  });
  assert(single.records[0].translation === "按键LB-TF", JSON.stringify(single.records));
  assert(single.pipeline.cjkResidual === 0 && single.pipeline.structureFailed === 0, JSON.stringify(single.pipeline));
  fs.rmSync(dir, { recursive: true, force: true });
  ok("correção v0.40.0: translate:false com CJK atravessa o pipeline 2 fases sem sair vazio e não conta em cjkResidual");
}

// 127. v0.40.0: AGENTS.md enxuto (teto de linhas) e regras críticas presentes
{
  const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
  const linhas = agents.split(/\r?\n/).length;
  assert(linhas <= 250, `AGENTS.md com ${linhas} linhas (teto 250)`);
  for (const termo of ["mode: \"rdp\"", "setup_qa_session.py down", "progress_tracker.py",
    "project_journal", "PROJECTS_ROOT", "playbooks/", "--verify-only", "continuar_traducao.bat"]) {
    assert(agents.includes(termo), `AGENTS.md sem termo crítico: ${termo}`);
  }
  assert(/Tabela de Gatilhos/.test(agents) && /PRÉ-VOO/.test(agents), "AGENTS.md sem tabela/pré-voo");
  ok("AGENTS.md enxuto (<=250 linhas, Tabela de Gatilhos, PRÉ-VOO e termos críticos)");
}

// 128. v0.40.0: 7 playbooks presentes e regra de roteamento no AGENTS.md
{
  const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
  assert(agents.includes("Antes de rodar o primeiro comando, leia o playbook aplicável em `playbooks/` por inteiro."),
    "AGENTS.md sem regra de roteamento");
  const playbooks = ["traducao_lote", "traducao_texturas", "traducao_videos", "qa_visual_jogo",
    "build_e_release", "novo_jogo_e_extracao", "correcao_bug"];
  for (const nome of playbooks) {
    const f = path.join(root, "playbooks", `${nome}.md`);
    assert(fs.existsSync(f), `playbook ausente: ${nome}.md`);
    const txt = fs.readFileSync(f, "utf8");
    assert(txt.trim().split(/\r?\n/).length <= 160 && txt.length > 400, `playbook curto/vazio: ${nome}.md`);
  }
  ok("7 playbooks em playbooks/ e regra de roteamento no AGENTS.md");
}

// 129. v0.40.0: toda tool registrada tem descrição (src/tool-catalog.js) e citação
// no AGENTS.md ou em playbooks/*.md; contagem continua 31 tools.
{
  const fonte = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  const registradas = [...fonte.matchAll(/server\.tool\(\s*["']([a-z_]+)["']/g)].map((m) => m[1]);
  assert.strictEqual(registradas.length, 31, `esperava 31 tools, achei ${registradas.length}`);
  const { TOOL_DESCRIPTIONS } = await import("../src/tool-catalog.js");
  assert.deepStrictEqual(Object.keys(TOOL_DESCRIPTIONS).sort(), [...registradas].sort(),
    "catálogo diverge das tools registradas em src/index.js");
  const docs = [fs.readFileSync(path.join(root, "AGENTS.md"), "utf8")];
  const pbDir = path.join(root, "playbooks");
  for (const f of fs.readdirSync(pbDir)) if (f.endsWith(".md")) docs.push(fs.readFileSync(path.join(pbDir, f), "utf8"));
  const text = docs.join("\n");
  for (const nome of registradas) {
    const d = String(TOOL_DESCRIPTIONS[nome] || "");
    assert(d.length >= 60 && /Quando usar/i.test(d) && /Armadilha/i.test(d),
      `descrição fraca em tool-catalog.js para ${nome}`);
    assert(fonte.includes(`TOOL_DESCRIPTIONS.${nome}`), `server.tool(${nome}) sem descrição`);
    assert(text.includes(nome), `tool ${nome} sem citação no AGENTS.md/playbooks`);
  }
  assert(/instructions:\s*SERVER_INSTRUCTIONS/.test(fonte) && /PROJECTS_ROOT/.test(fonte)
    && /mode=\\"rdp\\"/.test(fonte), "servidor sem instructions/raiz/trava rdp");
  ok("descrição obrigatória e citação de todas as 31 tools (AGENTS/playbooks + instructions)");
}

// 130. v0.40.0: PROJECTS_ROOT único (JS/Python), slug seguro e init_batch
{
  const cfgMod = await import("../src/config.js");
  const pm = await import("../src/project-manager.js");
  assert(path.isAbsolute(cfgMod.PROJECTS_ROOT), cfgMod.PROJECTS_ROOT);
  assert.strictEqual(pm.PROJECTS_DIR, cfgMod.PROJECTS_ROOT, "PROJECTS_DIR deve ser PROJECTS_ROOT");
  assert.strictEqual(cfgMod.CONFIG.projectsDir, cfgMod.PROJECTS_ROOT, "CONFIG.projectsDir deve ser PROJECTS_ROOT");
  for (const ruim of ["../escape", "a/b", "a\\b", "C:x", ".."]) {
    assert.throws(() => pm.createProject({ name: "x", slug: ruim, activate: false }), /slug inválido/, ruim);
    assert.throws(() => pm.initProject({ gameDir: root, slug: ruim, activate: false }), /slug inválido/, ruim);
  }
  const py = pythonBin();
  assert(py, "python necessario para PROJECTS_ROOT Python");
  const tmpRoot = fs.mkdtempSync(path.join(root, "temp", "projects-root-"));
  fs.mkdirSync(path.join(tmpRoot, "demo", "logs"), { recursive: true });
  try {
    const code = [
      "import json,os,sys",
      "sys.path.insert(0, os.path.join(sys.argv[1], 'scripts'))",
      "import project_paths as pp, progress_tracker as pt",
      "print(json.dumps({'dir': pp.PROJECTS_DIR, 'safe_ok': pp.safe_project_dir('demo') != '',",
      "  'safe_bad': pp.safe_project_dir('../x') == '' and pp.safe_project_dir('a/b') == '',",
      "  'progress': pt.progress_path('demo'), 'pt_root': pt.PROJECTS_ROOT}))",
    ].join("\n");
    const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []), "-c", code, root],
      { encoding: "utf8", cwd: root, env: { ...process.env, AUTOLOCALIZE_PROJECTS: tmpRoot } });
    assert.strictEqual(r.status, 0, (r.stderr || r.stdout || "").slice(0, 600));
    const out = JSON.parse((r.stdout || "").trim().split("\n").pop());
    assert(path.resolve(out.dir) === path.resolve(tmpRoot), JSON.stringify(out));
    assert(out.safe_ok === true && out.safe_bad === true, JSON.stringify(out));
    assert(path.resolve(out.progress).startsWith(path.resolve(tmpRoot)) && out.pt_root === out.dir, JSON.stringify(out));
    // init_batch grava continue.json + .bat na raiz
    const code2 = "import os,sys,json;sys.path.insert(0, os.path.join(sys.argv[1], 'scripts'));"
      + "import progress_tracker as pt;"
      + "p=pt.init_batch('demo','lote',['{python}','-X','utf8','x.py']);"
      + "print(json.dumps({'path':p,'exists':os.path.exists(p),'bat':os.path.exists(pt.continue_bat_path('demo'))}))";
    const r2 = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []), "-c", code2, root],
      { encoding: "utf8", cwd: root, env: { ...process.env, AUTOLOCALIZE_PROJECTS: tmpRoot } });
    assert.strictEqual(r2.status, 0, (r2.stderr || r2.stdout || "").slice(0, 600));
    const out2 = JSON.parse((r2.stdout || "").trim().split("\n").pop());
    assert(out2.exists === true && out2.bat === true && path.resolve(out2.path).startsWith(path.resolve(tmpRoot)),
      JSON.stringify(out2));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
  ok("PROJECTS_ROOT único (JS/Python), slug seguro no init_project e init_batch grava continue.json");
}

// 131. v0.40.0: trava Windows 11 do QA visual (background -> rdp), forceBackground
// e cleanupReminder no modo rdp.
{
  const vq = await import("../src/visual-qa.js");
  const { isWindows11 } = await import("../src/config.js");
  assert(/setup_qa_session\.py down/.test(vq.RDP_CLEANUP_REMINDER), vq.RDP_CLEANUP_REMINDER);
  const dry = vq.toolVisualQaCapture({ projectSlug: "bloodyspell", dryRun: true, mode: "rdp" });
  assert(dry.ok === true && dry.mode === "rdp" && /setup_qa_session\.py down/.test(dry.cleanupReminder || ""),
    JSON.stringify(dry));
  if (isWindows11()) {
    assert.throws(() => vq.validateVisualQaOptions({ mode: "background", launchGame: true }), /rdp/);
  }
  const forca = vq.validateVisualQaOptions({ mode: "background", launchGame: true, forceBackground: true });
  assert(forca.forceBackground === true, JSON.stringify(forca));
  const pyQa = fs.readFileSync(path.join(root, "scripts", "qa", "visual_qa_capture.py"), "utf8");
  assert(/--force-background/.test(pyQa) && /def is_windows11\(/.test(pyQa)
    && /cleanupReminder/.test(pyQa), "visual_qa_capture.py sem trava/limpeza do Windows 11");
  const py = pythonBin();
  assert(py, "python necessario para o selftest do visual_qa_capture");
  const r = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
    path.join(root, "scripts", "qa", "visual_qa_capture.py"), "--selftest"], { encoding: "utf8", cwd: root });
  assert.strictEqual(r.status, 0, (r.stderr || r.stdout || "").slice(0, 600));
  if (isWindows11()) {
    const r2 = spawnSyncCore(py, [...(py === "py" ? ["-3"] : []),
      path.join(root, "scripts", "qa", "visual_qa_capture.py"), "--mode", "background", "--launch-game"],
    { encoding: "utf8", cwd: root });
    assert.strictEqual(r2.status, 2, `esperava exit 2 (Windows 11 sem --force-background), veio ${r2.status}`);
    const o = JSON.parse((r2.stdout || "").trim().split("\n").pop());
    assert(o.ok === false && /rdp|background/i.test(o.error), JSON.stringify(o));
  }
  ok("QA visual: trava Windows 11 (background exige forceBackground; rdp traz cleanupReminder)");
}

// 132. v0.40.0: nextReminder nas tools críticas e vramNotes no translate_video
{
  const vid = await import("../src/video.js");
  const band = vid.validateVideoOptions({ videoPath: "a.mp4" });
  assert(Array.isArray(band.vramNotes) && band.vramNotes.some((n) => /band/.test(n) && /GPU/.test(n)),
    JSON.stringify(band.vramNotes));
  const lama = vid.validateVideoOptions({ videoPath: "a.mp4", inpaintEngine: "lama", subvideoLength: 120 });
  assert(lama.vramNotes.some((n) => /CUDA/.test(n) && /8 GB/.test(n)), JSON.stringify(lama.vramNotes));
  assert(lama.vramNotes.some((n) => /48/.test(n)), JSON.stringify(lama.vramNotes));
  for (const rel of ["src/translate.js", "src/textures.js", "src/tools.js", "src/textkit.js",
    "src/installer.js", "src/video.js", "src/project-manager.js", "src/visual-qa.js"]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert(/nextReminder|cleanupReminder/.test(src), `${rel} sem nextReminder/cleanupReminder`);
  }
  const pm = await import("../src/project-manager.js");
  const slug = `test-reminder-${process.pid}`;
  const dir = path.join(root, "projects", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  pm.createProject({ name: "Reminder", slug, activate: false });
  const j = pm.toolProjectJournal({ projectSlug: slug, action: "list" });
  assert(j.ok === true && typeof j.nextReminder === "string" && j.nextReminder.length > 10, JSON.stringify(j));
  fs.rmSync(dir, { recursive: true, force: true });
  ok("nextReminder nas tools críticas e vramNotes (8 GB) no translate_video");
}

// 133. P0: detect_engine Windows, extraction_coverage sem teto, zip seguro, extract_archive e smoke
{
  const engines = await import("../src/engines.js");
  const extractPlan = await import("../src/extract-plan.js");
  const toolsMod = await import("../src/tools.js");
  const pm = await import("../src/project-manager.js");
  const { parsePlayerLog } = await import("../src/smoke.js");

  // detect_engine: RPG Maker no Windows (www\data\system.json) e .assets falso positivo
  const rpgDir = path.join(root, "temp", "fake-rpg");
  fs.rmSync(rpgDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(rpgDir, "www", "data"), { recursive: true });
  fs.writeFileSync(path.join(rpgDir, "www", "data", "system.json"), "{}");
  const rp = engines.toolDetectEngine(rpgDir);
  assert(rp.engine === "rpgmaker" && !rp.project, JSON.stringify(rp).slice(0, 300));
  const assetsDir = path.join(root, "temp", "fake-assets-bak");
  fs.rmSync(assetsDir, { recursive: true, force: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(path.join(assetsDir, "notas.assets.bak"), "x");
  const fa = engines.toolDetectEngine(assetsDir);
  assert(fa.engine === "unknown" && fa.project === null && typeof fa.note === "string", JSON.stringify(fa).slice(0, 300));

  // extraction_coverage: orphansTotal real (>100) e caminho relativo casando
  const covDir = path.join(root, "temp", "fake-cov");
  fs.rmSync(covDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(covDir, "sub"), { recursive: true });
  fs.writeFileSync(path.join(covDir, "sub", "a.txt"), "x");
  for (let i = 0; i < 105; i++) fs.writeFileSync(path.join(covDir, `f${i}.txt`), "x");
  const covSlug = `test-p0-cov-${process.pid}`;
  const covProjDir = path.join(root, "projects", covSlug);
  fs.rmSync(covProjDir, { recursive: true, force: true });
  pm.createProject({ name: "P0 Cov", slug: covSlug, activate: false });
  const covAll = extractPlan.toolExtractionCoverage(covDir, [], covSlug);
  assert(covAll.ok === false && covAll.orphansTotal === 106 && covAll.orphans.length === 50 && covAll.orphansTruncated === true,
    JSON.stringify({ ok: covAll.ok, total: covAll.orphansTotal, shown: covAll.orphans.length }).slice(0, 200));
  const relJsonl = path.join(root, "temp", "cov-rel.jsonl");
  fs.writeFileSync(relJsonl, JSON.stringify({ file: "sub/a.txt", lang: "en", text: "A" }) + "\n");
  const covRel = extractPlan.toolExtractionCoverage(covDir, [relJsonl], covSlug);
  assert(covRel.orphansTotal === 105 && !covRel.orphans.map((f) => path.basename(f)).includes("a.txt"),
    JSON.stringify({ total: covRel.orphansTotal, orphans: covRel.orphans.slice(0, 3) }).slice(0, 300));
  fs.rmSync(covProjDir, { recursive: true, force: true });

  // ZIP: extração stored funciona; path traversal é recusado antes de gravar
  const storeZip = (entries) => {
    const parts = [], central = [];
    let offset = 0;
    for (const { name, data } of entries) {
      const nb = Buffer.from(name, "utf8");
      const body = Buffer.from(data || "", "utf8");
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
      lh.writeUInt32LE(0, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(body.length, 22);
      lh.writeUInt16LE(nb.length, 26);
      parts.push(lh, nb, body);
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
      ch.writeUInt32LE(0, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(body.length, 24);
      ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(offset, 42);
      central.push(ch, nb);
      offset += lh.length + nb.length + body.length;
    }
    const cd = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...parts, cd, end]);
  };
  const zipOk = path.join(root, "temp", "p0-ok.zip");
  const zipOut = path.join(root, "temp", "p0-ok-out");
  fs.rmSync(zipOut, { recursive: true, force: true });
  fs.writeFileSync(zipOk, storeZip([{ name: "dir/ok.txt", data: "olá" }]));
  const zr = toolsMod.extractZipSafe(zipOk, zipOut);
  assert(zr.files === 1 && fs.readFileSync(path.join(zipOut, "dir", "ok.txt"), "utf8") === "olá", JSON.stringify(zr));
  const zipEvil = path.join(root, "temp", "p0-evil.zip");
  fs.writeFileSync(zipEvil, storeZip([{ name: "../p0-evil.txt", data: "x" }]));
  assert.throws(() => toolsMod.extractZipSafe(zipEvil, zipOut), /path traversal|fora da pasta/i);
  assert(!fs.existsSync(path.join(root, "temp", "p0-evil.txt")), "zip slip gravou fora do destino");

  // extract_archive: .pck sem extrator não registra ferramenta no projeto
  const zipSlug = `test-p0-zip-${process.pid}`;
  const zipDirProj = path.join(root, "projects", zipSlug);
  fs.rmSync(zipDirProj, { recursive: true, force: true });
  pm.createProject({ name: "P0 Zip", slug: zipSlug, engine: "godot", activate: false });
  const pck = path.join(root, "temp", "fake.pck");
  fs.writeFileSync(pck, "GDPC");
  assert.throws(() => toolsMod.toolExtractArchive(pck, path.join(root, "temp", "pck-out"), zipSlug), /sem extrator autom[aá]tico/i);
  assert(!/GodotPckTool/.test(fs.readFileSync(path.join(zipDirProj, "project.json"), "utf8")), "registrou ferramenta sem extrair");
  fs.rmSync(zipDirProj, { recursive: true, force: true });

  // smoke: log vazio não pode aprovar
  const empty = parsePlayerLog("");
  assert(empty.ok === false && empty.logEmpty === true && empty.issues.some((i) => i.kind === "missing-log"), JSON.stringify(empty).slice(0, 300));
  ok("P0: detect_engine Windows, coverage sem teto, zip sem traversal, extract_archive e smoke sem falso positivo");
}

// 134. P0: apply_patches (id duplicado, falso já aplicado, JSONL inválido), review sem efeito colateral e textura pré-validada
{
  const pm = await import("../src/project-manager.js");
  const patcher = await import("../src/patcher.js");
  const tr = await import("../src/translate.js");
  const tex = await import("../src/textures.js");
  const engineName = `p0-engine-${process.pid}`;
  const slug = `test-p0-patch-${process.pid}`;
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  fs.rmSync(path.join(root, "engines", engineName), { recursive: true, force: true });
  const p = pm.createProject({ name: "P0 Patch", slug, engine: engineName, activate: false });
  fs.mkdirSync(path.join(root, "engines", engineName), { recursive: true });
  fs.writeFileSync(path.join(root, "engines", engineName, "patches.engine.jsonl"),
    JSON.stringify({ id: "P001", scope: "engine", match: { regex: "NaoExisteP0", flags: "g" }, replace: "NadaAqui", expected_hits: 0, reason: "id igual em outra camada" }) + "\n");
  fs.writeFileSync(path.join(p.paths.translated, "dialog.jsonl"), [
    { table: "Dialog_en", id: "1", field: "text", translation: "Sem Rosto falou." },
    { table: "Dialog_en", id: "2", field: "text", translation: "O do era curto." },
  ].map((r) => JSON.stringify(r)).join("\n") + "\n");
  // replace curto ("do") não prova idempotência; linha inválida é reportada; id P001 repete entre engine e projeto
  fs.writeFileSync(p.paths.patches, JSON.stringify({
    id: "P001", scope: "project", match: { table: "Dialog_en", regex: "\\bFulano\\b", flags: "g" },
    replace: "do", expected_hits: 1, reason: "regra obsoleta com replace curto",
  }) + "\n{linha invalida}\n");
  const r1 = patcher.applyPatches(slug);
  assert(r1.stale.includes("P001"), JSON.stringify({ stale: r1.stale, invalid: r1.invalidRules }));
  assert(r1.invalidRules.length === 1 && r1.invalidRules[0].line === 2, JSON.stringify(r1.invalidRules));
  assert(r1.duplicateIds.some((d) => d.id === "P001" && d.layers.includes("engine") && d.layers.includes("project")), JSON.stringify(r1.duplicateIds));
  // review_translation não grava patches por padrão; autoPatches:true grava
  const file = path.join(p.paths.translated, "dialog.jsonl");
  fs.writeFileSync(file, JSON.stringify({ table: "Dialog_en", id: "3", field: "text", translation: "O Faceless sumiu." }) + "\n");
  const before = fs.readFileSync(file, "utf8");
  const rev = await tr.toolReviewTranslation(
    [{ source: "Faceless", translation: "O Faceless sumiu.", table: "Dialog_en", id: "3", field: "text" }],
    { projectSlug: slug },
  );
  assert(rev.patches && rev.patches.dryRun === true && rev.patches.applied === 0, JSON.stringify(rev.patches).slice(0, 300));
  assert(fs.readFileSync(file, "utf8") === before, "review_translation gravou patches sem autoPatches");
  const rev2 = await tr.toolReviewTranslation(
    [{ source: "Faceless", translation: "O Faceless sumiu.", table: "Dialog_en", id: "3", field: "text" }],
    { projectSlug: slug, autoPatches: true },
  );
  assert(rev2.patches && rev2.patches.dryRun === false && rev2.patches.mode === "apply", JSON.stringify(rev2.patches).slice(0, 300));
  // textura: build pré-valida manifesto/scripts/workflow antes do OCR (absorve texture_glossary_validate)
  const texSrc = fs.readFileSync(path.join(root, "src", "textures.js"), "utf8");
  assert(/const validation = toolTextureGlossaryValidate\(manifestPath/.test(texSrc), "toolTextureGlossaryBuild sem pré-validação");
  await assert.rejects(() => tex.toolTextureGlossaryBuild(path.join(root, "temp", "p0-sem-manifesto.json"), { projectSlug: slug }),
    /Manifesto não encontrado|nao encontrado/i);
  fs.rmSync(path.join(root, "engines", engineName), { recursive: true, force: true });
  fs.rmSync(path.join(root, "projects", slug), { recursive: true, force: true });
  ok("P0: apply_patches (id duplicado/JSONL inválido/idempotência), review sem gravar patch e textura pré-validada");
}

// 135. dryRun + pré-voo nas tools de escrita e executor em worker (servidor não bloqueia)
{
  const pm = await import("../src/project-manager.js");
  const promote = await import("../src/promote.js");
  const toolsMod = await import("../src/tools.js");
  const inst = await import("../src/installer.js");
  const tex = await import("../src/textures.js");
  const { runToolInWorker } = await import("../src/worker-run.js");
  const slug = `test-dryrun-${process.pid}`;
  const dir = path.join(root, "projects", slug);
  fs.rmSync(dir, { recursive: true, force: true });
  const p = pm.createProject({ name: "DryRun", slug, engine: "unity", activate: false });
  const glBefore = fs.readFileSync(p.paths.glossary, "utf8");

  // promote_fix: dryRun mostra plano/pré-voo sem gravar; regex inválida falha antes
  const pr = promote.toolPromoteFix({
    projectSlug: slug, fixType: "glossary_alias", targetScope: "project",
    rule: { source: "DryTerm", target: "DryTermo" }, dryRun: true,
  });
  assert(pr.ok && pr.dryRun === true && pr.preflight?.tool === "promote_fix" && pr.preflight.checks.length >= 3, JSON.stringify(pr).slice(0, 300));
  assert(fs.readFileSync(p.paths.glossary, "utf8") === glBefore, "promote_fix dryRun gravou glossário");
  assert.throws(() => promote.toolPromoteFix({
    projectSlug: slug, fixType: "normalizer_patch", targetScope: "project",
    rule: { match: { regex: "([a-z" } }, dryRun: true,
  }), /regex inválida/i);

  // resolve_review: dryRun conta itens sem limpar a fila; sem filtro é apontado no pré-voo
  const needsFile = path.join(dir, "05_review", "needs_review.json");
  fs.writeFileSync(needsFile, JSON.stringify({ updatedAt: "", items: [{ id: "dry1", type: "text", reason: "r", path: "p", original: "o" }] }, null, 1));
  const needsBefore = fs.readFileSync(needsFile, "utf8");
  const rr = toolsMod.toolResolveReview({ projectSlug: slug, all: true, dryRun: true });
  assert(rr.dryRun && rr.removed === 1 && rr.wouldRemoveTotal === 1 && rr.preflight?.tool === "resolve_review", JSON.stringify(rr).slice(0, 300));
  assert(fs.readFileSync(needsFile, "utf8") === needsBefore, "resolve_review dryRun limpou a fila");
  const rrNoFilter = toolsMod.toolResolveReview({ projectSlug: slug, dryRun: true });
  assert(rrNoFilter.preflight.failed.includes("filtro informado"), JSON.stringify(rrNoFilter.preflight));

  // build_translation_patch / build_offset_patch / build_nsis_installer / import_canva_texture: dryRun sem efeitos
  fs.mkdirSync(p.paths.translated, { recursive: true });
  fs.writeFileSync(path.join(p.paths.translated, "a.jsonl"), JSON.stringify({ table: "T", id: "1", field: "f", translation: "Dry valor" }) + "\n");
  const bp = toolsMod.toolBuildPatch(null, null, "zip", slug, { dryRun: true });
  assert(bp.ok && bp.dryRun && bp.preflight?.tool === "build_translation_patch" && bp.planned?.out, JSON.stringify(bp).slice(0, 300));
  assert(!fs.existsSync(path.join(p.paths.build, "build_manifest.json")), "build_translation_patch dryRun gravou build");
  const op = toolsMod.toolBuildOffsetPatch(slug, { dryRun: true });
  assert(op.dryRun && op.preflight?.tool === "build_offset_patch" && Array.isArray(op.preflight.checks), JSON.stringify(op).slice(0, 300));
  assert(!fs.existsSync(path.join(p.paths.build, "offset_patch")), "build_offset_patch dryRun criou pasta");
  const ns = inst.toolBuildNsisInstaller({ projectSlug: slug, version: "1.0", dryRun: true });
  assert(ns.dryRun && ns.preflight?.tool === "build_nsis_installer" && ns.planned?.version === "1.0", JSON.stringify(ns).slice(0, 300));
  const exp = path.join(dir, "01_extracted", "canva_export.png");
  const orig = path.join(dir, "01_extracted", "orig.png");
  fs.writeFileSync(exp, "PNG");
  fs.writeFileSync(orig, "PNG");
  const cv = tex.toolImportCanvaTexture(exp, orig, "liquid", slug, { dryRun: true });
  assert(cv.dryRun && cv.preflight?.tool === "import_canva_texture" && cv.planned?.out.endsWith("_canva.png"), JSON.stringify(cv).slice(0, 300));
  assert(!fs.existsSync(path.join(dir, "04_textures", "pt", "orig_canva.png")), "import_canva_texture dryRun gravou textura");

  // Worker: executa tool fora da thread principal, propaga erro e cobre as tools longas no index
  const fake = path.join(root, "temp", "fake-worker-unity");
  fs.rmSync(fake, { recursive: true, force: true });
  fs.mkdirSync(fake, { recursive: true });
  fs.writeFileSync(path.join(fake, "globalgamemanagers"), "x");
  fs.writeFileSync(path.join(fake, "UnityPlayer.dll"), "x");
  const det = await runToolInWorker("engines.js", "toolDetectEngine", [fake]);
  assert(det.engine === "unity", JSON.stringify(det).slice(0, 200));
  await assert.rejects(() => runToolInWorker("tools.js", "toolExtractArchive", [path.join(root, "temp", "nao-existe-worker.zip")]), /nao encontrado/i);
  const idx = fs.readFileSync(path.join(root, "src", "index.js"), "utf8");
  const workers = [
    ["tools.js", "toolExtractArchive"], ["tools.js", "toolBuildPatch"], ["tools.js", "toolBuildOffsetPatch"],
    ["tools.js", "toolPatchFont"], ["tools.js", "toolAnalyzeHardcodedStrings"],
    ["extract-plan.js", "toolPlanExtraction"], ["extract-plan.js", "toolLocateTextSurfaces"],
    ["extract-plan.js", "toolExtractionCoverage"], ["video.js", "toolTranslateVideo"],
    ["visual-qa.js", "toolVisualQaCapture"], ["installer.js", "toolBuildNsisInstaller"],
    ["textures.js", "toolTranslateTexture"], ["textures.js", "toolTranslateTexturesBatch"],
    ["textures.js", "toolTextureGlossaryBuild"], ["textures.js", "toolImportCanvaTexture"],
    ["textkit.js", "toolValidatePatch"], ["smoke.js", "toolSmokeTestGame"],
  ];
  for (const [mod, fn] of workers) {
    assert(idx.includes(`runToolInWorker("${mod}", "${fn}"`), `index sem worker não bloqueante: ${fn}`);
  }
  for (const schemaKey of ["promote_fix", "resolve_review", "build_translation_patch", "build_offset_patch", "build_nsis_installer", "import_canva_texture"]) {
    const bloco = idx.slice(idx.indexOf(`"${schemaKey}"`), idx.indexOf(`"${schemaKey}"`) + 900);
    assert(bloco.includes("dryRun: z.boolean().optional()"), `schema de ${schemaKey} sem dryRun`);
  }
  fs.rmSync(fake, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  ok("dryRun/pré-voo nas 6 tools de escrita e execução em worker sem bloquear o servidor");
}

// 136. canal Python das texturas em UTF-8 (stdout com chinês não quebra no Windows)
{
  const texSrc = fs.readFileSync(path.join(root, "src", "textures.js"), "utf8");
  assert(!/PYTHONIOSENCODING/.test(texSrc), "typo PYTHONIOSENCODING voltou em src/textures.js");
  assert(/PYTHONIOENCODING:\s*"utf-8"/.test(texSrc), "runPython sem PYTHONIOENCODING=utf-8");
  const r = tex.runPython(["-c", "import sys; print('继续游戏'); sys.stderr.write('ok')"]);
  if (r.error && r.error.code === "ENOENT") {
    console.log("SKIP 136: Python ausente no PATH/venv; só a checagem de fonte foi feita");
  } else {
    assert.strictEqual(r.status, 0, `runPython falhou: ${(r.stderr || "").slice(0, 300)}`);
    assert(r.stdout.includes("继续游戏"), `stdout sem chinês: ${(r.stdout || "").slice(0, 120)}`);
  }
  ok("texturas: Python filho com PYTHONIOENCODING=utf-8 (texto chinês no stdout)");
}

const TOTAL = 136;
assert.strictEqual(pass, TOTAL, `esperava ${TOTAL} testes, rodei ${pass}`);
console.log(`\n${pass}/${TOTAL} testes passaram.`);
