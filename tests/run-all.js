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
let pass = 0;
const ok = (name) => { pass++; console.log(`PASS ${name}`); };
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
// 14. modelo de tradução é qwen3.5:9b (texto); visão só no fallback de leitura
{
  const guide = await import("../src/translation-guide.js");
  assert(guide.TRANSLATE_MODEL === "qwen3.5:9b", `modelo errado: ${guide.TRANSLATE_MODEL}`);
  assert(CONFIG.translateModel === "qwen3.5:9b", `config fora: ${CONFIG.translateModel}`);
  assert(guide.VISION_MODEL === "qwen3-vl:8b");
  ok("modelo de texto qwen3.5:9b (config + guia)");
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
  ok("validate_patch (glossary-divergence)");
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
  assert(rv.ok === false && fs.existsSync(path.join(p.paths.translated, "qa_report.json")), JSON.stringify(rv).slice(0, 300));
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
// limpeza dos projetos de teste
{
  const pmc = await import("../src/project-manager.js");
  for (const e of fs.readdirSync(path.join(root, "projects"), { withFileTypes: true })) {
    if (e.isDirectory() && /^(test-.*|jogo-[ab]|detect|review)-\d+$/.test(e.name)) {
      fs.rmSync(path.join(root, "projects", e.name), { recursive: true, force: true });
    }
  }
  fs.rmSync(path.join(root, "temp", "mem-test.json"), { force: true });
  for (const d of ["gameA", "gameB", "fake-unity-proj"]) fs.rmSync(path.join(root, "temp", d), { recursive: true, force: true });
  pmc.clearActive();
}
const TOTAL = 41;
assert.strictEqual(pass, TOTAL, `esperava ${TOTAL} testes, rodei ${pass}`);
console.log(`\n${pass}/${TOTAL} testes passaram.`);
