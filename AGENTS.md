# Regras de Execução Autônoma — AutoLocalize-MCP (v0.11.5+)

O usuário não realizará revisão manual de glossário nem edição de strings; ele fará apenas os testes finais dentro do jogo. Execute todo o pipeline abaixo do início ao fim **sem pausas**, usando as tools do MCP `AutoLocalize-MCP`:

## 1. Inicialização e Diagnóstico
1. Chame `init_project(gameDir, projectName, sourceLang, tone)` para criar a estrutura isolada em `projects/<slug>/` e definir o projeto ativo.
2. Chame `detect_engine(gameDir, projectSlug)` para identificar a engine e registrar o executável em `project.json`.
3. Não modifique `README.md`, `STATUS.md` ou `ROADMAP.md` da raiz do repositório (eles documentam apenas alterações no código do MCP).

## 2. Extração Sem Perda e Limpeza (Texto)
4. Rode `plan_extraction(gameDir, projectSlug)` e execute todos os passos recomendados (`unity-extract-all.py`, `raw-strings-sweep.py` ou `extract_archive`), salvando em `01_extracted/`.
5. Rode `extraction_coverage(gameDir, jsonlFiles, projectSlug)` para confirmar a cobertura.
6. Rode `clean_map` nos arquivos extraídos para descartar identificadores técnicos e variáveis internas antes de gerar o glossário.

## 3. Descoberta e Filtragem de Texturas (se houver)
7. Verifique se existem texturas (`.png`, `.dds`, `.tga`) com texto de interface, menus ou tutoriais no jogo.
8. **Filtro de Eficiência:** Monte o manifesto priorizando texturas de UI, botões, abas, placas e tutoriais (dimensões até 2048px). Ignore texturas 4K de mapa-múndi ou efeitos puros de partículas/chama onde o texto é apenas brilho aditivo sobre fundo preto (para evitar gargalo de tempo e falsos positivos).
9. Rode `texture_glossary_build(manifestPath, apply: true, projectSlug)` para extrair os textos via OCR e criar o rascunho inicial.

## 4. Curadoria Autônoma do Glossário (Sem Pausa)
10. Rode `build_glossary(texts, sourceLang, projectSlug)` para gerar `02_glossaries/glossary-draft.json`.
11. **Aprovação Automática pelo Agente:** Leia `02_glossaries/glossary-draft.json` e `02_glossaries/texture_glossary.json`. Faça a curadoria editorial completa:
    - Remova lixo técnico e variáveis;
    - Mantenha nomes próprios consistentes (`translate: false` quando adequado);
    - Garanta termos curtos para caber nos botões de UI;
    - **Importante para OCR:** Adicione também entradas por palavra individual para termos de textura compostos (pois o OCR costuma dividir frases de UI em blocos separados) e grave o resultado final aprovado em `02_glossaries/glossary.json`.

## 5. Tradução em Lote (Texto + Texturas)
12. Rode `translate_texts` em lotes usando `projectSlug` (aproveitando `glossary.json` e `translation_memory.json` no tom definido para o jogo).
13. Se houver manifesto de texturas filtrado, rode `translate_textures_batch(manifestPath, projectSlug)` para executar o inpainting via ComfyUI (Crop+Stitch + LaMa) e renderizar o PT-BR em `04_textures/pt/`.

## 6. QA e Autocorreção
14. Rode `review_translation` e `validate_patch(projectSlug)`.
15. Se `05_review/needs_review.json` registrar falhas de texto (`calque`, `pt-pt`, `glossary-divergence`, acentos ou placeholders quebrados), leia esses itens, corrija as traduções problemáticas, atualize os arquivos em `03_translated/` e rode `validate_patch(projectSlug)` novamente antes de empacotar.

## 7. Build Final, Injeção de Assets e Entrega para Teste
16. Empacote os textos com `build_translation_patch(projectSlug)` gerando a saída em `06_build/`.
17. **Verificação de Texturas no Mod:** Se houver texturas aprovadas em `04_textures/pt/`, verifique se o patch gerado em `06_build/` já as incluiu. Caso `build_translation_patch` tenha empacotado apenas os textos, execute a reinjeção das texturas modificadas nos arquivos/bundles correspondentes da engine (usando o ambiente `tools/env` com UnityPy ou ferramenta equivalente da engine) dentro de `06_build/`, preservando a estrutura exata de pastas do jogo.
18. Crie um arquivo `LEIA-ME_PTBR.txt` dentro de `06_build/` com instruções claras de instalação e backup para o usuário.
19. Se o executável estiver acessível e seguro para teste rápido, rode `smoke_test_game` para verificar se o jogo inicia sem erros nos logs.
20. Apresente o relatório final lendo `projects/<slug>/STATUS.md`, informando o caminho exato do pacote pronto em `06_build/` e listando eventuais texturas que ficaram em `05_review/needs_review.json` para observação visual durante o jogo.