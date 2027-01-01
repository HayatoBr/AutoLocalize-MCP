/**
 * Catálogo único de descrições das tools MCP (v0.40.0+).
 *
 * Cada entrada tem: quando usar, parâmetros obrigatórios e a armadilha mais
 * comum. `src/index.js` passa `TOOL_DESCRIPTIONS.<tool>` como descrição do
 * `server.tool(...)`; o teste 129 de `tests/run-all.js` falha se uma tool
 * registrada não tiver descrição aqui ou não for citada no `AGENTS.md` ou em
 * `playbooks/*.md`.
 */
export const TOOL_DESCRIPTIONS = {
  init_project:
    "Quando usar: primeiro contato com o jogo (cria ou atualiza o projeto e o deixa ativo). "
    + "Obrigatórios: gameDir (pasta do jogo). Opcionais: projectName, slug, sourceLang, tone, engine, exePath. "
    + "Armadilha: a única raiz oficial é PROJECTS_ROOT (F:\\AutoLocalize-MCP\\projects\\<slug>); "
    + "nunca crie projeto dentro da pasta do jogo nem passe slug com separador, drive ou '..'. "
    + "Depois leia AGENTS.md, o playbook novo_jogo_e_extracao e o RESUMO.md.",

  select_project:
    "Quando usar: sessão seguinte ou troca de jogo; define o projeto ativo em projects/_active.json. "
    + "Obrigatório: projectSlug. "
    + "Armadilha: projectSlug explícito na chamada ainda vence o ativo; projeto novo nasce em PROJECTS_ROOT, "
    + "nunca em pasta avulsa.",

  list_projects:
    "Quando usar: ver slugs existentes, engine, idiomas, contagens e fila de revisão. Sem parâmetros. "
    + "Armadilha: é só leitura; não substitui select_project nem init_project.",

  project_journal:
    "Quando usar: registrar cada correção (append-only em logs/fixes.jsonl) e regenerar RESUMO.md. "
    + "Obrigatórios: projectSlug (ou projeto ativo) e, para add, problem/cause/fix/verification; "
    + "scope = project | global | engine:<nome>. action = add | list | summary. "
    + "Armadilha: sem essa entrada o porquê da correção se perde entre sessões; leia RESUMO.md antes de decidir "
    + "e não edite fixes.jsonl à mão.",

  extract_archive:
    "Quando usar: abrir .pak/.zip de jogo antes da extração estruturada. "
    + "Obrigatório: archivePath; opcionais: outputDir (padrão 01_extracted/) e projectSlug. "
    + "ZIP é extraído em Node com bloqueio de path traversal; .pak que é ZIP é detectado por magic; "
    + ".pck/.rpa sem extrator retornam erro sem registrar ferramenta. "
    + "Armadilha: .pak exige UnrealPakTool (UNREAL_PAK_TOOL); depois rode locate_text_surfaces/plan_extraction "
    + "em vez de varrer arquivos por conta própria.",

  translate_texture:
    "Quando usar: traduzir 1 textura (.png/.tga/.dds, caminho absoluto) pelo pipeline interno (OCR + LaMa no ComfyUI). "
    + "Obrigatórios: source_image_path e projectSlug (abre o HUD e isola o projeto); styleMode = auto|ui_clean|art_phrase|art_title. "
    + "Armadilha: sem projectSlug não há HUD nem histórico no projeto; inpainting usa big-lama.pt no ComfyUI, "
    + "nunca cv2.inpaint simples; confira clean/ e pt/ antes do rebuild (playbook traducao_texturas).",

  translate_textures_batch:
    "Quando usar: lote de texturas com checkpoint/resume e fila de revisão. "
    + "Obrigatórios: manifestPath e projectSlug (HUD + pasta do projeto). Opcionais: outputDir, limit, styleMode, "
    + "glossaryFirst, applyGlossary, skipExisting. "
    + "Armadilha: lote barrado no gate vai para 05_review/needs_review.json (não insista no rebuild antes de rever); "
    + "sempre confira os PNGs em 04_textures/pt contra o original e o backup em original/.",

  texture_glossary_build:
    "Quando usar: montar glossário de texturas por OCR + proposta do modelo antes do lote. "
    + "Obrigatórios: manifestPath e projectSlug; apply:true funde no glossário do projeto. "
    + "Pré-valida manifesto, scripts internos e workflow LaMa (toolTextureGlossaryValidate) antes do OCR. "
    + "Armadilha: OCR quebra frases — inclua entradas por palavra; o glossário de textura vive em "
    + "02_glossaries/texture_glossary.json do projeto, nunca no núcleo.",

  import_canva_texture:
    "Quando usar: importar textura redesenhada no Canva sobre a textura original. "
    + "Obrigatórios: exportPath e originalTexturePath; opcionais: fit (liquid|stretch), projectSlug e dryRun "
    + "(pré-voo mostra o destino sem gravar). "
    + "Armadilha: confira o acento inteiro e o respiro em volta do ícone antes de rebuild; com projectSlug "
    + "a saída vai para 04_textures/pt/.",

  analyze_hardcoded_strings:
    "Quando usar: procurar texto fora de TextAsset/tabela no .exe ou .dll (UTF-8/UTF-16). "
    + "Obrigatório: exePath; opcionais: minLen, maxResults. "
    + "Armadilha: achar candidato não autoriza reescrita no binário errado — a superfície certa é cena, "
    + ".assets ou heap #US (ver engines/unity/CAPABILITIES.md).",

  build_translation_patch:
    "Quando usar: gerar a árvore 06_build/patch + build_manifest.json + MD5 (TextAsset, UITable, cenas). "
    + "Opcionais: projectSlug, workDir, tablesDir, uiLang, sourceAssets, manifest, outputPath, format e dryRun "
    + "(pré-voo + plano sem gravar). "
    + "Armadilha: NÃO gera instalador NSIS e não valida sozinho — depois rode build_offset_patch e "
    + "validate_patch(syncManifest:false) (playbook build_e_release).",

  build_offset_patch:
    "Quando usar: gerar a entrega leve 06_build/offset_patch (diff byte-exato, applying_patch.py/bat). "
    + "Opcionais: projectSlug, assetsOrig, assetsPatched e dryRun (pré-voo sem escrever offset_patch). "
    + "Armadilha: o applier confere o texto original e recusa instalação já patchada — restaure do "
    + "_backup_jogo_original se o MD5 não casar; depois valide com validate_patch(syncManifest:false) "
    + "e só crie o instalador após confirmação explícita do usuário.",

  translate_video:
    "Quando usar: trocar legenda queimada de .mp4/.webm/.mkv/.bik/.unt por legenda PT-BR. "
    + "Obrigatório: videoPath; recomendado: projectSlug (HUD/continue.json). Opcionais: sourceLang, "
    + "roiBottomRatio (0.35 padrão), subvideoLength (10–200, padrão 30), inpaintEngine/videoMode = "
    + "band (padrão, tarja opaca sem GPU) | lama | propainter, fontSize, reuseAss, dryRun. "
    + "Armadilha: RTX 2060 Super tem 8 GB — LaMa/ProPainter exigem CUDA e subvideoLength baixo/ROI recortada; "
    + "band é o padrão validado e nunca pode deixar resquício da legenda original; confira fade-in/fade-out, "
    + "áudio e transições (playbook traducao_videos).",

  visual_qa_capture:
    "Quando usar: auditoria visual automática de telas do jogo (PNG anotados + visual_qa_report.json). "
    + "Obrigatório: projectSlug (ou projeto ativo). mode = folder (padrão) | window | background | rdp. "
    + "Para jogo: use mode:rdp com launchGame:true e rdpPort 47731 após setup_qa_session.py up, e rode "
    + "setup_qa_session.py down no fim. "
    + "Armadilha: no Windows 11 23H2 mode:background NÃO funciona com jogos (SetCursorPos/SendInput = "
    + "ERROR_ACCESS_DENIED; Direct3D não aparece no PrintWindow) e agora é recusado sem forceBackground:true; "
    + "launchGame:false é o padrão e nunca abre o jogo sozinho (playbook qa_visual_jogo).",

  build_nsis_installer:
    "Quando usar: gate final de release para gerar o .exe NSIS com créditos — só após confirmação explícita "
    + "do usuário de que a tradução está consolidada. Opcionais: projectSlug, mode (auto|patch|offset), "
    + "version, translator, reviewer, extraTools, extractIcon, force e dryRun (pré-voo do gate sem gerar .exe). "
    + "Armadilha: NUNCA chamar durante builds iterativos; bloqueia com erro aberto em logs/errors.jsonl "
    + "(force:true insiste) e é proibido rodar sem confirmação no chat (playbook build_e_release).",

  plan_extraction:
    "Quando usar: montar o plano de extração a partir do textSurfaces/assessment do projeto. "
    + "Obrigatórios: gameDir (e projectSlug recomendado). "
    + "Armadilha: execute TODOS os passos recomendados (unity-extract-all --ui-lang, --scene-labels, "
    + "raw-strings-sweep, extract_archive quando houver container) e trate W_LOCATE_ERRORS antes de extrair.",

  locate_text_surfaces:
    "Quando usar: enumerar TextAsset e tabelas MonoBehaviour, formato, idioma, path_id, bytes e slot ativo. "
    + "Obrigatórios: gameDir; opcionais: projectSlug, uiLang, includeLevels, fast, only. "
    + "Armadilha: grave textSurfaces/uiLang/textureAssessment no project.json e leia logs/events.jsonl; "
    + "não rode OCR de textura quando textureAssessment for skip.",

  resolve_review:
    "Quando usar: limpar da fila 05_review/needs_review.json itens aprovados/corrigidos. "
    + "Opcionais: projectSlug, ids, all, reason, path, type, original e dryRun (mostra o que sairia sem gravar). "
    + "Armadilha: aprovar sem corrigir o motivo real não resolve o QA; itens aprovados vão para "
    + "05_review/resolved.jsonl e não apagam o diário project_journal.",

  extraction_coverage:
    "Quando usar: conferir se 100% das strings foram extraídas (ou listar órfãos). "
    + "Obrigatórios: gameDir; opcionais: jsonlPaths e projectSlug. "
    + "Armadilha: órfão emite E_EXTRACT_TRUNCATED e BLOQUEIA a tradução até raw-strings-sweep resolver; "
    + "não pule a cobertura.",

  apply_patches:
    "Quando usar: aplicar a cascata declarativa global -> engine -> projeto sobre 03_translated (.jsonl e tables/*.xml). "
    + "Opcionais: projectSlug, dryRun. "
    + "Armadilha: é idempotente e roda antes de review_translation/build; regra com expected_hits>0 e 0 "
    + "ocorrências vira W_STALE_PATCH (corrija ou remova); não conte regras por wc -l (use rulesByLayer).",

  patch_font:
    "Quando usar: injetar acentos PT-BR e realinhar métrica nas fontes Unity (só grava em 06_build/, nunca no jogo). "
    + "Opcionais: projectSlug, gameDir, donorFont, fontNames, charset, includeTmp, scan, rebuildAccents, "
    + "allowResize, dryRun. "
    + "Armadilha: o build_offset_patch já roda patch_font a partir do .assets pristino do backup — nunca "
    + "patcheie o arquivo já patchado (dobra o atlas); sem folga o injetor recusa (noRoom) em vez de crescer; "
    + "fonte vazia não conta como glifo presente (playbook correcao_bug).",

  promote_fix:
    "Quando usar: para cada error/warning recorrente, promover a CAUSA a regra permanente. "
    + "Obrigatórios: fixType (glossary_alias | normalizer_patch | qa_rule | engine_adapter) e rule/reason; "
    + "targetScope = global | engine | project; dryRun mostra arquivos/regra sem gravar. "
    + "Armadilha: promova a causa (normalizer/alias/qa_rule/adapter), nunca edite a string isolada; "
    + "rode apply_patches + review_translation de novo depois.",

  detect_engine:
    "Quando usar: identificar a engine (Unity/Unreal/Godot/RPG Maker/Ren'Py/CryEngine/.pak) e registrar no project.json. "
    + "Obrigatórios: gameDir; opcional: projectSlug. "
    + "Armadilha: com projectSlug atualiza/cria o projeto em PROJECTS_ROOT; sem projectSlug só atualiza projeto "
    + "já ligado ao gameDir (não cria pasta de teste em projects/).",

  validate_patch:
    "Quando usar: QA de arquivos e auditoria do artefato depois do build (reextrai .assets/cenas, confere CJK, "
    + "glifos e métrica). Opcionais: projectSlug, workDir, strictAccents, auditBuild, fontDir, uiLang, syncManifest. "
    + "Armadilha: syncManifest é false por padrão (somente leitura); true promove injected:false -> true só com "
    + "texto comprovado no binário e translation só muda com --resync-manifest; fontCoverage partial/missing = "
    + "rodar patch_font antes de qualquer release.",

  apply_glossary:
    "Quando usar: reaplicar termos/aliases do glossário aprovado em textos já traduzidos (idempotente). "
    + "Obrigatório: text; opcionais: field, table, projectSlug. "
    + "Armadilha: é normalização pontual de texto, não substitui build_glossary + revisão do glossary.json; "
    + "termos do jogo vivem no glossário do projeto, nunca no núcleo.",

  build_glossary:
    "Quando usar: gerar candidatos de glossário por campo/domínio (character, item, attribute, equipment, "
    + "controls, ui, dialog) em 02_glossaries/glossary-draft.json. "
    + "Obrigatórios: texts/records (e projectSlug recomendado); opcionais: sourceLang, minCount, limit, apply. "
    + "Armadilha: o glossário aprovado (glossary.json) nasce vazio; marque translate:false em teclas/siglas, "
    + "una aliases e rode clean_map antes — sem revisão os termos variam entre lotes.",

  translate_texts:
    "Quando usar: traduzir registros {table,id,field,source,pivot} em lotes (padrão 2 fases: rascunho hy-mt1.5 -> "
    + "unload VRAM -> polimento roteado: texto com tag/placeholder ou termo do glossário vai para qwen3:8b "
    + "(complexModel); texto limpo segue o task, gemma3-12b no literário e qwen3-vl-8b-gpu na UI). "
    + "Obrigatórios: records/texts e projectSlug "
    + "(abre HUD em projects/<slug>/logs/progress.json e grava 03_translated/tables/*.xml). Opcionais: sourceLang, "
    + "pivotLang, pipelineMode, task (ui|literary), tableFilter, ids, forceRetranslate, pairTables, writeTables, "
    + "draftModel, polishModel, complexModel, windowSize, polishNumCtx, polishTemperature, batchSize, resume. "
    + "Armadilha: sem projectSlug não há HUD/continue.json; não use AUTOLOCALIZE_NO_HUD=1 fora de teste; "
    + "think:false é padrão; revisão é manual (agente) e a memória sozinha não chega ao jogo — vale o XML; "
    + "lotes Python diretos exigem Progress (scripts/progress_tracker.py) + continue.json + continuar_traducao.bat "
    + "(playbook traducao_lote).",

  review_translation:
    "Quando usar: QA com severidade após traduzir/patchear (error bloqueia o build). "
    + "Opcionais: projectSlug, pairs/records, sourceLang, backTranslate, backTranslateSample, resolve, maxGrowth, "
    + "autoPatches (padrão false = cascata em dry-run, não grava 03_translated). "
    + "Armadilha: orçamento de largura vem do qa_limits medido do jogo (singleLine conta o prefixo do falante); "
    + "para cada error promova a causa com promote_fix e rode apply_patches + review_translation de novo.",

  analyze_unknown_format:
    "Quando usar: arquivo/engine em formato desconhecido; reúne evidências locais e sugere receita/parser. "
    + "Obrigatório: filePath. "
    + "Armadilha: formato novo exige engine_adapter/parser próprio (promote_fix), não script paralelo em temp/.",

  clean_map:
    "Quando usar: descartar identificadores técnicos (paths, nomes de cena, variáveis internas) antes do glossário. "
    + "Obrigatório: map. "
    + "Armadilha: não substitui clean_map da extração nem a revisão do glossário; rode antes de build_glossary.",

  smoke_test_game:
    "Quando usar: abrir o jogo rapidamente, ler Player.log e salvar smoke_result.json em 06_build/. "
    + "Obrigatório: exePath; opcionais: company, product, timeoutSec, logDir, logFile, projectSlug. "
    + "Armadilha: nunca abra o jogo nem compile .exe sem pedido; Player.log vazio/ausente NÃO aprova "
    + "(ok:false, logEmpty:true) e para QA visual de telas use visual_qa_capture "
    + "com mode:rdp e setup_qa_session.py (playbook qa_visual_jogo).",
};
