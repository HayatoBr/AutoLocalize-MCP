#!/usr/bin/env python3
"""Gera e compila o instalador NSIS (`.exe`) da tradução PT-BR.

**Gate de release:** este script (e a tool `build_nsis_installer`) não faz parte
do ciclo de tradução. `build_translation_patch`/`build_offset_patch` continuam
sendo a saída de trabalho; o `.exe` só existe quando o usuário confirma que a
tradução está consolidada. Rodar durante builds iterativos é desperdício e
arrisca distribuir um patch incompleto.

O que ele produz:

* `projects/<slug>/06_build/installer/<slug>_PTBR_setup.exe` — instalador no
  padrão Tribo Gamer / GameVicio: página de boas-vindas com os créditos,
  localização automática (Steam com todas as bibliotecas do
  `libraryfolders.vdf`, GOG, Epic) ou manual, `_Backup_Traducao` inteligente e
  `Desinstalar_Traducao.exe` que restaura o backup;
* `06_build/credits.json` espelhado do `project.json`;
* `installer.json` com caminho, MD5 (streaming, blocos de 1 MiB) e tamanho.

Modos:

* `patch`  — copia a árvore `06_build/patch/` inteira sobre o jogo;
* `offset` — gera um `.pat` (VPatch/GenPat) por arquivo a partir de
  `06_build/_backup_jogo_original` → `06_build/patch` e o `.nsi` aplica com
  `vpatch::vpatchfile`, que valida o CRC do arquivo do jogador; instalação de
  outra versão aborta com mensagem clara. Não exige Python no PC do jogador e
  o payload é só o diff (~80 MB no Bloody Spell).

Uso:
    py -3 scripts/build-nsis-installer.py --project-slug bloodyspell
    py -3 scripts/build-nsis-installer.py --project-slug jogo --mode patch --version 1.2
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

try:  # console cp1252 não aceita acento no relatório
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:  # pragma: no cover
    pass

import project_paths  # noqa: E402
import setup_nsis  # noqa: E402


# --------------------------------------------------------------------------- #
# utilidades
# --------------------------------------------------------------------------- #
def md5_stream(path: str, chunk: int = 1024 * 1024) -> str:
    """MD5 em blocos de 1 MiB (instalador pode passar de 2 GiB sem estourar RAM)."""
    h = hashlib.md5()
    with open(path, "rb") as fh:
        while True:
            bloco = fh.read(chunk)
            if not bloco:
                break
            h.update(bloco)
    return h.hexdigest()


def ns(text: str) -> str:
    """Texto seguro para string NSIS entre aspas."""
    return str(text).replace('"', '$\\"').replace("\r", "").replace("\n", " ")


def credits_linhas(credits: dict) -> list[str]:
    linhas = []
    for t in credits.get("tools") or []:
        if not t.get("name"):
            continue
        autor = t.get("author") or "desconhecido"
        papel = t.get("role") or ""
        linhas.append(f"• {t['name']} — {autor}" + (f" ({papel})" if papel else ""))
    return linhas


def arquivos_arvore(source_dir: str) -> list[str]:
    out = []
    for dirpath, _dirs, files in os.walk(source_dir):
        for nome in files:
            rel = os.path.relpath(os.path.join(dirpath, nome), source_dir)
            out.append(rel.replace("/", "\\"))
    return sorted(out)


def arquivos_offset(offset_dir: str) -> list[str]:
    """Arquivos tocados pelo applier: `file` de cada registro + conteúdo de `files/`."""
    alvos: set[str] = set()
    manifesto = os.path.join(offset_dir, "patch_offsets.jsonl")
    if os.path.exists(manifesto):
        with open(manifesto, encoding="utf-8") as fh:
            for linha in fh:
                linha = linha.strip()
                if not linha:
                    continue
                try:
                    reg = json.loads(linha)
                except Exception:
                    continue
                if reg.get("file"):
                    alvos.add(str(reg["file"]).replace("/", "\\"))
    files_dir = os.path.join(offset_dir, "files")
    if os.path.isdir(files_dir):
        alvos.update(arquivos_arvore(files_dir))
    return sorted(alvos)


# --------------------------------------------------------------------------- #
# template NSIS (@@TOKEN@@ em vez de str.format: o script é cheio de `${...}`)
# --------------------------------------------------------------------------- #
NSI_BASE = r'''!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!include "FileFunc.nsh"

Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel admin
ShowInstDetails show
ShowUninstDetails show

Name "@@NOME@@"
OutFile "@@OUTFILE@@"
InstallDir "$PROGRAMFILES32\@@INSTALLDIR@@"
BrandingText "@@MARCA@@"
@@ICON_DEFINE@@

!define APP_EXE "@@APP_EXE@@"
!define GAME_FOLDER "@@GAME_FOLDER@@"
!define PATCH_VERSION "@@VERSAO@@"
!define BACKUP_DIR "_Backup_Traducao"
!define PAYLOAD_DIR "_Traducao_PTBR"
!define BACKUP_MARCA "@@BACKUP_MARCA@@"

!define MUI_WELCOMEPAGE_TITLE "@@TITULO_BOAS_VINDAS@@"
!define MUI_WELCOMEPAGE_TEXT "@@TEXTO_BOAS_VINDAS@@"
!insertmacro MUI_PAGE_WELCOME
Page custom ConfigPage ConfigPageLeave
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "Tradução instalada"
!define MUI_FINISHPAGE_TEXT "@@TEXTO_FINAL@@"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Var Dialog
Var HwndAuto
Var HwndManual
Var HwndDir
Var HwndBrowse
Var GameDir
Var Modo

Function .onInit
  StrCpy $Modo "@@MODO@@"
  StrCpy $GameDir ""
  ; O manifesto do .exe já pede admin (requireAdministrator). Esta sonda cobre
  ; o caso em que ele foi ignorado (UAC desligado, executável extraído por
  ; outro pacote): HKLM só aceita escrita com token elevado. Sem isso a falha
  ; apareceria no meio da cópia, como se o jogo fosse outra versão.
  ClearErrors
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TraducaoPTBR_sonda" "sonda" "1"
  ${If} ${Errors}
    ClearErrors
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_OK "Esta instalação precisa ser executada como administrador.$\r$\n$\r$\nVou pedir a confirmação do Windows agora."
    ${EndIf}
    ExecShell "runas" "$EXEPATH"
    Quit
  ${EndIf}
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TraducaoPTBR_sonda"
FunctionEnd

; Cancelar ou fechar a janela no meio da instalação deixava o payload (74 MB de
; .pat) dentro da pasta do jogo. Ele é só cache do próprio instalador e o
; _Backup_Traducao não é tocado. Nos avisos em que a instalação para, o payload
; já sai no próprio caminho; aqui a limpeza cobre o Cancelar/fechar.
Function .onGUIEnd
  ${If} $GameDir != ""
    RMDir /r "$GameDir\\${PAYLOAD_DIR}"
  ${EndIf}
FunctionEnd

; A pasta do jogo pode existir e mesmo assim não aceitar escrita (biblioteca
; de outro usuário, pasta somente leitura, arquivo travado pelo jogo aberto).
; Sem esta sonda o vpatch falharia no meio do processo e o jogador leria
; "versão não esperada", que não tem nada a ver com o problema real.
Function ChecarEscrita
  ClearErrors
  FileOpen $9 "$INSTDIR\.traducao_escrita.tmp" w
  ${If} $9 == ""
    ClearErrors
    DetailPrint "sem permissão de escrita em $INSTDIR"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "O Windows não permitiu gravar na pasta do jogo:$\r$\n$INSTDIR$\r$\n$\r$\nFeche o jogo (se estiver aberto) e execute o instalador com $\"Executar como administrador$\".$\r$\nNada foi alterado."
    ${EndIf}
    SetErrorLevel 5
    Abort
  ${EndIf}
  FileClose $9
  Delete "$INSTDIR\.traducao_escrita.tmp"
FunctionEnd

; Backup feito sobre arquivos já traduzidos deixa o desinstalador sem os
; originais. Antes de copiar o backup, o .pat é aplicado numa CÓPIA (em
; $TEMP; o jogo não é tocado) dos menores arquivos do pacote: o vpatch
; responde "OK, new version already installed" quando aquele arquivo já está
; traduzido. Basta UMA sonda responder isso para a pasta ter tradução (uma
; instalação interrompida no meio também é pega aqui). $TEMP e não
; $PLUGINSDIR: o gerenciador de plugins não existe quando o instalador roda em
; modo silencioso (/S), e a sonda era ignorada — o backup saía contaminado.
Function DetectarJaTraduzido
  StrCpy $R3 0
  StrCpy $R4 0
  StrCpy $R5 0
  CreateDirectory "$TEMP\TraducaoPTBR_sonda"
@@SONDAS@@
  RMDir /r "$TEMP\TraducaoPTBR_sonda"
  ${If} $R5 > 0
  ${AndIf} $R4 > 0
    StrCpy $R3 1
  ${EndIf}
FunctionEnd

Function ConfigPage
  !insertmacro MUI_HEADER_TEXT "Localizar o jogo" "O instalador procura a instalação ou usa a pasta que você escolher."
  nsDialogs::Create 1018
  Pop $Dialog
  ${If} $Dialog == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 20u "Escolha como localizar a instalação de @@NOME_JOGO@@:"
  Pop $0

  ${NSD_CreateRadioButton} 0 22u 100% 12u "Procurar automaticamente (Steam, GOG e Epic)"
  Pop $HwndAuto
  ${NSD_CreateRadioButton} 0 38u 100% 12u "Selecionar manualmente o executável do jogo"
  Pop $HwndManual

  ${NSD_CreateDirRequest} 0 58u 78% 14u ""
  Pop $HwndDir
  ${NSD_CreateBrowseButton} 80% 58u 20% 14u "Procurar..."
  Pop $HwndBrowse
  ${NSD_OnClick} $HwndBrowse OnBrowse

  ${NSD_CreateLabel} 0 78u 100% 24u "Os arquivos originais vão para $\"$INSTDIR\${BACKUP_DIR}$\", que o desinstalador restaura."
  Pop $0

  StrCpy $R9 "$GameDir"
  ${If} $R9 != ""
    ${NSD_SetText} $HwndDir "$R9"
    ${NSD_SetState} $HwndManual ${BST_CHECKED}
  ${Else}
    ${NSD_SetState} $HwndAuto ${BST_CHECKED}
  ${EndIf}

  nsDialogs::Show
FunctionEnd

Function OnBrowse
  nsDialogs::SelectFileDialog "open" "$DESKTOP\${APP_EXE}" "Executável do jogo (*.exe)|*.exe|Todos os arquivos (*.*)|*.*"
  Pop $0
  ${If} $0 != ""
    ${GetParent} "$0" $1
    ${NSD_SetText} $HwndDir "$1"
    ${NSD_SetState} $HwndManual ${BST_CHECKED}
  ${EndIf}
FunctionEnd

; Valida uma pasta candidata (entrada na pilha). Guarda em $GameDir se achar o .exe.
Function CheckCandidate
  Exch $0
  ${If} $GameDir == ""
    ${If} ${FileExists} "$0\${APP_EXE}"
      StrCpy $GameDir "$0"
    ${ElseIf} ${FileExists} "$0\${GAME_FOLDER}\${APP_EXE}"
      StrCpy $GameDir "$0\${GAME_FOLDER}"
    ${EndIf}
  ${EndIf}
  Exch $0
FunctionEnd

; Extrai o caminho de uma linha `"path"  "D:\\SteamLibrary"` do libraryfolders.vdf.
Function ExtractVdfPath
  Exch $0
  Push $1
  Push $2
  Push $3
  Push $4
  StrCpy $R2 ""
  StrLen $3 $0
  StrCpy $4 0
  procura:
    IntCmp $4 $3 fim
    StrCpy $1 $0 6 $4
    StrCmp $1 '"path"' achou
    IntOp $4 $4 + 1
    Goto procura
  achou:
    IntOp $4 $4 + 6
  pula:
    StrCpy $1 $0 1 $4
    StrCmp $1 '"' valor
    IntCmp $4 $3 fim
    IntOp $4 $4 + 1
    Goto pula
  valor:
    IntOp $4 $4 + 1
    StrCpy $2 ""
  monta:
    StrCpy $1 $0 1 $4
    StrCmp $1 '"' fim
    StrCmp $1 "" fim
    StrCpy $2 "$2$1"
    IntOp $4 $4 + 1
    Goto monta
  fim:
    StrCpy $R2 "$2"
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; Percorre todas as bibliotecas Steam listadas em um libraryfolders.vdf.
Function ScanVdf
  Exch $0
  Push $1
  Push $2
  FileOpen $2 "$0" r
  ${If} $2 != ""
    le:
      FileRead $2 $1
      IfErrors fecha
      Push $1
      Call ExtractVdfPath
      ${If} $R2 != ""
        Push "$R2\steamapps\common"
        Call CheckCandidate
      ${EndIf}
      Goto le
    fecha:
    FileClose $2
  ${EndIf}
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

; O Steam grava SteamPath com barra normal e minúsculas
; ("c:/program files (x86)/steam"). O Windows aceita esse caminho, mas as
; funções de arquivo do NSIS (FileOpen, CopyFiles, Delete, RMDir) tratam "/"
; como nome inválido e falham: a sonda de escrita acusava "sem permissão de
; escrita" numa pasta gravável e o vdf das bibliotecas nem era lido. Converte
; "/" em "\" antes de qualquer uso do caminho.
Function NormalizarCaminho
  Exch $0
  Push $1
  Push $2
  Push $3
  StrCpy $2 ""
  StrCpy $1 0
  nc_laco:
    StrCpy $3 "$0" 1 $1
    StrCmp $3 "" nc_fim
    StrCmp $3 "/" nc_barra
    StrCpy $2 "$2$3"
    Goto nc_prox
  nc_barra:
    StrCpy $2 "$2\"
  nc_prox:
    IntOp $1 $1 + 1
    Goto nc_laco
  nc_fim:
    StrCpy $0 "$2"
  Pop $3
  Pop $2
  Pop $1
  Exch $0
FunctionEnd

Function ScanSteam
  ReadRegStr $0 HKCU "Software\Valve\Steam" "SteamPath"
  ${If} $0 != ""
    Push $0
    Call NormalizarCaminho
    Pop $0
    Push "$0\steamapps\common"
    Call CheckCandidate
    Push "$0\steamapps\libraryfolders.vdf"
    Call ScanVdf
    Push "$0\config\libraryfolders.vdf"
    Call ScanVdf
  ${EndIf}
  ReadRegStr $1 HKLM "SOFTWARE\WOW6432Node\Valve\Steam" "InstallPath"
  ${If} $1 != ""
    Push $1
    Call NormalizarCaminho
    Pop $1
    Push "$1\steamapps\common"
    Call CheckCandidate
    Push "$1\steamapps\libraryfolders.vdf"
    Call ScanVdf
    Push "$1\config\libraryfolders.vdf"
    Call ScanVdf
  ${EndIf}
@@PADROES@@
FunctionEnd

Function AutoDetect
  StrCpy $GameDir ""
  Call ScanSteam
FunctionEnd

Function ConfigPageLeave
  ${NSD_GetState} $HwndAuto $0
  ${If} $0 == ${BST_CHECKED}
    Call AutoDetect
  ${Else}
    ${NSD_GetText} $HwndDir $GameDir
  ${EndIf}
  ; Caminho digitado/colado à mão também pode vir com barra normal.
  Push $GameDir
  Call NormalizarCaminho
  Pop $GameDir
  ${If} $GameDir == ""
    MessageBox MB_ICONEXCLAMATION|MB_OK "Não encontrei a instalação de @@NOME_JOGO@@.$\r$\nSelecione a pasta do jogo manualmente."
    Abort
  ${EndIf}
  ${IfNot} ${FileExists} "$GameDir\${APP_EXE}"
    MessageBox MB_ICONEXCLAMATION|MB_OK "O executável $\"$GameDir\${APP_EXE}$\" não existe.$\r$\nEscolha a pasta certa do jogo."
    Abort
  ${EndIf}
  StrCpy $INSTDIR "$GameDir"
FunctionEnd

Section "Instalação" SecInstall
  Call ChecarEscrita
  SetOutPath "$INSTDIR"
  DetailPrint "Instalando a tradução PT-BR v${PATCH_VERSION} em $INSTDIR"

@@EXTRACAO@@

  Call DetectarJaTraduzido
  ${If} $R3 == 1
    ${IfNot} ${FileExists} "$INSTDIR\${BACKUP_DIR}\${BACKUP_MARCA}"
      ; Sem backup anterior, copiar agora guardaria os arquivos JÁ traduzidos
      ; e o desinstalador não teria como voltar ao original: para aqui.
      RMDir /r "$INSTDIR\${PAYLOAD_DIR}"
      DetailPrint "os arquivos do jogo já estão traduzidos; nada foi alterado"
      ${IfNot} ${Silent}
        MessageBox MB_ICONEXCLAMATION|MB_OK "Os arquivos deste jogo já estão traduzidos.$\r$\n$\r$\nSe eu continuar agora, o ${BACKUP_DIR} guardaria arquivos já traduzidos e o desinstalador não conseguiria voltar ao original.$\r$\n$\r$\nNo Steam, clique com o botão direito no jogo → Propriedades → Arquivos instalados → $\"Verificar integridade dos arquivos$\" e rode este instalador de novo. Nada foi alterado."
      ${EndIf}
      SetErrorLevel 6
      ; Quit e não Abort: o Abort cai na página "Instalação Abortada", com
      ; "Cancelar" para clicar de novo. Aqui não há nada para decidir.
      Quit
    ${EndIf}
    ; Backup de uma instalação anterior já guarda os originais e não é
    ; sobrescrito: seguir só reaplica os patches (o vpatch responde
    ; "already installed" nos arquivos traduzidos). Mesmo assim o jogador
    ; precisa saber que o jogo já estava traduzido.
    DetailPrint "os arquivos do jogo já estão traduzidos; o backup existente será preservado"
    ${IfNot} ${Silent}
      MessageBox MB_ICONEXCLAMATION|MB_YESNO "Os arquivos deste jogo já estão traduzidos.$\r$\n$\r$\nO ${BACKUP_DIR} desta pasta já guarda os originais e não será mexido: continuar só reaplica a tradução por cima e o desinstalador continua voltando ao original.$\r$\n$\r$\nContinuar mesmo assim?" IDYES seguir_com_backup
      RMDir /r "$INSTDIR\${PAYLOAD_DIR}"
      DetailPrint "instalação cancelada pelo jogador; nada foi alterado"
      SetErrorLevel 6
      Quit
      seguir_com_backup:
    ${EndIf}
  ${EndIf}

@@BACKUP@@

@@INSTALACAO@@

  WriteUninstaller "$INSTDIR\Desinstalar_Traducao.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\@@REGKEY@@" "DisplayName" "Tradução PT-BR — @@NOME_JOGO@@"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\@@REGKEY@@" "UninstallString" "$\"$INSTDIR\Desinstalar_Traducao.exe$\""
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\@@REGKEY@@" "DisplayVersion" "${PATCH_VERSION}"
SectionEnd

Function RestaurarBackup
  ClearErrors
@@RESTAURACAO@@
FunctionEnd

; No desinstalador o NSIS exige função com prefixo un.: duplicamos o bloco.
Function un.RestaurarBackup
  ClearErrors
@@RESTAURACAO_UN@@
FunctionEnd

Section "Uninstall"
  DetailPrint "Restaurando os arquivos originais..."
  Call un.RestaurarBackup
  ; Se alguma restauração falhar, o backup NÃO pode ser apagado: sem isso o
  ; jogador perde os originais e fica com a tradução pela metade.
  ${If} ${Errors}
    MessageBox MB_ICONSTOP|MB_OK "Não foi possível restaurar todos os arquivos. O backup foi mantido em $INSTDIR\${BACKUP_DIR} — copie os arquivos de volta manualmente."
    Abort
  ${EndIf}
  RMDir /r "$INSTDIR\${PAYLOAD_DIR}"
  RMDir /r "$INSTDIR\${BACKUP_DIR}"
  Delete "$INSTDIR\Desinstalar_Traducao.exe"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\@@REGKEY@@"
SectionEnd
'''


def bloco_backup(files: list[str]) -> str:
    linhas = []
    for rel in files:
        pasta = os.path.dirname(rel)
        destino_dir = "$INSTDIR\\${BACKUP_DIR}" + (f"\\{pasta}" if pasta else "")
        linhas.append(f'  CreateDirectory "{destino_dir}"')
        linhas.append(f'  IfFileExists "$INSTDIR\\${{BACKUP_DIR}}\\{rel}" +2 0')
        linhas.append(f'    CopyFiles /SILENT "$INSTDIR\\{rel}" "$INSTDIR\\${{BACKUP_DIR}}\\{rel}"')
    return "\n".join(linhas) if linhas else "  ; nenhum arquivo afetado"


def bloco_restauracao(files: list[str]) -> str:
    # `IfFileExists ... +2 0` pulava o CopyFiles exatamente quando o backup
    # existia, então o desinstalador apagava o backup sem restaurar nada. O
    # LogicLib deixa explícito: restaura só quando o arquivo do backup existe.
    linhas = []
    for rel in files:
        linhas.append(f'  ${{If}} ${{FileExists}} "$INSTDIR\\${{BACKUP_DIR}}\\{rel}"')
        linhas.append(f'    CopyFiles /SILENT "$INSTDIR\\${{BACKUP_DIR}}\\{rel}" "$INSTDIR\\{rel}"')
        linhas.append('  ${EndIf}')
    return "\n".join(linhas) if linhas else "  ; backup vazio"


def bloco_instalacao(modo: str, source_dir: str) -> str:
    if modo == "patch":
        return (
            f'  File /r "{source_dir}\\*"\n'
            '  DetailPrint "arquivos da tradução copiados"'
        )
    return r'''  CreateDirectory "$INSTDIR\${PAYLOAD_DIR}\tmp"
  ; VPatch: um .pat por arquivo, aplicado por CRC. Instalação de outra versão
  ; não casa e o loop aborta ANTES de deixar a tradução pela metade.
  ReadINIStr $1 "$INSTDIR\${PAYLOAD_DIR}\patches.ini" patches count
  ${If} $1 == ""
    DetailPrint "índice de patches ausente"
    MessageBox MB_ICONSTOP|MB_OK "O pacote está incompleto (patches.ini ausente). Reinstale a tradução."
    Abort
  ${EndIf}
  DetailPrint "Aplicando a tradução em $1 arquivo(s)..."
  StrCpy $5 0   ; aplicados
  StrCpy $6 0   ; já traduzidos
  StrCpy $7 0   ; falhou
  StrCpy $8 ""  ; arquivo da falha
  StrCpy $R8 0  ; restaurados do backup (versao anterior)
  ${For} $0 1 $1
    ReadINIStr $2 "$INSTDIR\${PAYLOAD_DIR}\patches.ini" patches $0
    ${If} $2 == ""
      ${Break}
    ${EndIf}
    StrCpy $3 "$INSTDIR\${PAYLOAD_DIR}\tmp\$0.out"
    Delete "$3"
    ClearErrors
    vpatch::vpatchfile "$INSTDIR\${PAYLOAD_DIR}\$0.pat" "$INSTDIR\$2" "$3"
    Pop $4
    ${If} $4 == "OK"
      Delete "$INSTDIR\$2"
      Rename "$3" "$INSTDIR\$2"
      ${If} ${Errors}
        StrCpy $7 1
        StrCpy $8 "$2"
        ${Break}
      ${EndIf}
      IntOp $5 $5 + 1
    ${ElseIf} $4 == "OK, new version already installed"
      IntOp $6 $6 + 1
    ${Else}
      ; Atualizacao de uma versao ANTERIOR da traducao: o arquivo nao e o
      ; original (o CRC do .pat recusa) nem o texto deste pacote. Com o
      ; _Backup_Traducao de uma instalacao anterior, que guarda os ORIGINAIS,
      ; restaura o arquivo do backup e reaplica o mesmo .pat uma unica vez.
      ; Sem backup o comportamento continua o de antes: restaura tudo e aborta.
      ${If} ${FileExists} "$INSTDIR\${BACKUP_DIR}\$2"
        DetailPrint "versao anterior em $2: restaurando o original do backup"
        CopyFiles /SILENT "$INSTDIR\${BACKUP_DIR}\$2" "$INSTDIR\$2"
        Delete "$3"
        ClearErrors
        vpatch::vpatchfile "$INSTDIR\${PAYLOAD_DIR}\$0.pat" "$INSTDIR\$2" "$3"
        Pop $4
        ${If} $4 == "OK"
          Delete "$INSTDIR\$2"
          Rename "$3" "$INSTDIR\$2"
          ${If} ${Errors}
            StrCpy $7 1
            StrCpy $8 "$2"
            ${Break}
          ${EndIf}
          IntOp $5 $5 + 1
          IntOp $R8 $R8 + 1
        ${EndIf}
      ${EndIf}
      ${If} $4 != "OK"
        DetailPrint "patch recusado em $2: $4"
        StrCpy $7 1
        StrCpy $8 "$2"
        ${Break}
      ${EndIf}
    ${EndIf}
  ${Next}
  ${If} $7 == 1
    Call RestaurarBackup
    ${IfNot} ${Errors}
      RMDir /r "$INSTDIR\${BACKUP_DIR}"
    ${EndIf}
    RMDir /r "$INSTDIR\${PAYLOAD_DIR}"
    DetailPrint "tradução cancelada em $8"
    ${IfNot} ${Silent}
      MessageBox MB_ICONSTOP|MB_OK "A tradução não pôde ser aplicada (arquivo: $8).$\r$\nMotivo informado pelo aplicador: $4$\r$\n$\r$\nNada foi alterado: os arquivos originais foram restaurados.$\r$\nSe o jogo estava aberto, feche-o e tente de novo; se o motivo for permissão, execute como administrador.$\r$\nSe o jogo foi atualizado, use $\"Verificar integridade dos arquivos$\" no Steam e instale de novo."
    ${EndIf}
    SetErrorLevel 2
    Abort
  ${EndIf}
  DetailPrint "tradução aplicada: $5 arquivo(s); $6 já estavam traduzidos; $R8 restaurados do backup e reaplicados"
  SetOutPath "$INSTDIR"
  RMDir /r "$INSTDIR\${PAYLOAD_DIR}"
  DetailPrint "patch aplicado"'''


def bloco_extracao(modo: str, source_dir: str) -> str:
    """Payload extraído ANTES do backup: a sonda de 'já traduzido' usa os .pat."""
    if modo == "patch":
        return "  ; modo patch: a própria seção copia os arquivos da tradução"
    return (
        '  SetOutPath "$INSTDIR\\${PAYLOAD_DIR}"\n'
        '  File /r "@@PAYLOAD@@\\*"\n'
        '  SetOutPath "$INSTDIR"'
    )


def bloco_sondas(sondas: list[dict]) -> str:
    """Aplica cada .pat numa cópia do arquivo do jogador e lê a resposta do vpatch.

    `OK, new version already installed` = aquele arquivo já está traduzido.
    Copia para $PLUGINSDIR: o arquivo do jogo nunca é aberto para escrita aqui.
    """
    if not sondas:
        return "  ; sem sondas: só o modo offset tem .pat para testar"
    linhas = []
    for i, sonda in enumerate(sondas, 1):
        rel = sonda["rel"]
        linhas += [
            f'  Delete "$TEMP\\TraducaoPTBR_sonda\\{i}.out"',
            f'  Delete "$TEMP\\TraducaoPTBR_sonda\\{i}.bin"',
            f'  CopyFiles /SILENT "$INSTDIR\\{rel}" "$TEMP\\TraducaoPTBR_sonda\\{i}.bin"',
            f'  ${{If}} ${{FileExists}} "$TEMP\\TraducaoPTBR_sonda\\{i}.bin"',
            f'    vpatch::vpatchfile "$INSTDIR\\${{PAYLOAD_DIR}}\\{sonda["idx"]}.pat" "$TEMP\\TraducaoPTBR_sonda\\{i}.bin" "$TEMP\\TraducaoPTBR_sonda\\{i}.out"',
            '    Pop $0',
            '    IntOp $R5 $R5 + 1',
            '    ${If} $0 == "OK, new version already installed"',
            '      IntOp $R4 $R4 + 1',
            '    ${EndIf}',
            '  ${EndIf}',
        ]
    return "\n".join(linhas)


def montar_nsi(ctx: dict) -> str:
    padroes = "\n".join(f'  Push "{ns(p)}"\n  Call CheckCandidate' for p in ctx["padroes"]) or "  ; sem caminhos padrão"

    texto = [f"Tradução PT-BR v{ctx['versao']} para {ctx['nome_jogo']}", ""]
    texto.append(f"Tradução e Revisão: {ctx['credits']['translator']}")
    if ctx["credits"]["reviewer"] and ctx["credits"]["reviewer"] != ctx["credits"]["translator"]:
        texto.append(f"Revisão: {ctx['credits']['reviewer']}")
    linhas_cred = credits_linhas(ctx["credits"])
    if linhas_cred:
        texto += ["", "Ferramentas utilizadas:"] + linhas_cred
    texto += ["", "Os arquivos originais ficam em _Backup_Traducao e o desinstalador os restaura."]
    # Créditos só na tela de boas-vindas: a tela final e o rodapé (BrandingText)
    # repetiam o autor em todas as páginas do instalador.
    texto_final = "\n".join([
        "A tradução foi instalada com sucesso.",
        "",
        "Para voltar ao original, rode Desinstalar_Traducao.exe na pasta do jogo.",
    ])

    instalacao = bloco_instalacao(ctx["modo"], ctx["source_dir"])
    nsi = (
        NSI_BASE
        .replace("@@NOME@@", ns(ctx["nome_jogo"] + " — Tradução PT-BR"))
        .replace("@@NOME_JOGO@@", ns(ctx["nome_jogo"]))
        .replace("@@OUTFILE@@", ctx["outfile"])
        .replace("@@INSTALLDIR@@", ns(ctx["game_folder"] or ctx["slug"]))
        .replace("@@MARCA@@", ns(f"Tradução PT-BR v{ctx['versao']}"))
        .replace("@@ICON_DEFINE@@", (
            f'!define ICON_FILE "{ctx["icon"]}"\n'
            f'Icon "${{ICON_FILE}}"\n'
            f'UninstallIcon "${{ICON_FILE}}"\n'
            f'!define MUI_ICON "${{ICON_FILE}}"\n'
            f'!define MUI_UNICON "${{ICON_FILE}}"'
        ) if ctx.get("icon") else "")
        .replace("@@APP_EXE@@", ns(ctx["app_exe"]))
        .replace("@@GAME_FOLDER@@", ns(ctx["game_folder"]))
        .replace("@@VERSAO@@", ns(ctx["versao"]))
        .replace("@@TITULO_BOAS_VINDAS@@", ns(f"Tradução PT-BR — {ctx['nome_jogo']}"))
        .replace("@@TEXTO_BOAS_VINDAS@@", "$\\r$\\n".join(texto).replace('"', '$\\"'))
        .replace("@@TEXTO_FINAL@@", texto_final.replace("\n", "$\\r$\\n").replace('"', '$\\"'))
        .replace("@@MODO@@", ctx["modo"])
        .replace("@@PADROES@@", padroes)
        .replace("@@EXTRACAO@@", bloco_extracao(ctx["modo"], ctx["source_dir"]))
        .replace("@@SONDAS@@", bloco_sondas(ctx.get("sondas") or []))
        .replace("@@BACKUP_MARCA@@", ns(ctx.get("backup_marca") or ""))
        .replace("@@BACKUP@@", bloco_backup(ctx["files"]))
        .replace("@@INSTALACAO@@", instalacao)
        .replace("@@RESTAURACAO@@", bloco_restauracao(ctx["files"]))
        .replace("@@RESTAURACAO_UN@@", bloco_restauracao(ctx["files"]))
        .replace("@@REGKEY@@", f"TraducaoPTBR_{ctx['slug']}")
        .replace("@@PAYLOAD@@", ctx.get("payload_dir", ctx["source_dir"]))
    )
    return nsi


def _icones_do_pe(exe_path: str) -> list:
    """Lê os `RT_ICON` do .exe (pefile) como (largura, altura, bpp, blob).

    O blob de um RT_ICON é um DIB cru (BITMAPINFOHEADER + pixels + máscara),
    não um .bmp/.png: por isso `Image.open` direto falhava e o `.nsi` saía sem
    ícone mesmo com pefile/Pillow instalados. Aqui o DIB só é medido — os
    blobs vão inteiros para o .ico, que é exatamente o formato deles.
    """
    try:
        import pefile  # type: ignore
    except Exception:
        return []
    try:
        pe = pefile.PE(exe_path, fast_load=True)
        pe.parse_data_directories(directories=[pefile.DIRECTORY_ENTRY["IMAGE_DIRECTORY_ENTRY_RESOURCE"]])
        raiz = pe.DIRECTORY_ENTRY_RESOURCE
        imagens, vistos = [], set()
        for entrada in raiz.entries:
            if entrada.id != 3:  # RT_ICON (RT_GROUP_ICON é 14)
                continue
            for nome in entrada.directory.entries:
                for idioma in nome.directory.entries:
                    blob = pe.get_data(idioma.data.struct.OffsetToData, idioma.data.struct.Size)
                    if len(blob) < 16:
                        continue
                    _tam, largura, altura2, _planos, bpp = struct.unpack_from("<IiiHH", blob, 0)
                    altura = abs(altura2) // 2  # o DIB guarda a máscara como 2ª metade
                    if not (0 < largura <= 256 and 0 < altura <= 256):
                        continue
                    chave = (largura, altura, bpp)
                    if chave in vistos:
                        continue
                    vistos.add(chave)
                    imagens.append((largura, altura, bpp, blob))
        return imagens
    except Exception:
        return []


def _montar_ico(imagens: list, destino: str) -> str:
    """Escreve um .ico multi-tamanho com os blobs RT_ICON originais."""
    imagens = sorted(imagens, key=lambda i: (i[0], i[1]))
    cabecalho = struct.pack("<HHH", 0, 1, len(imagens))
    entradas, blobs = [], []
    offset = 6 + 16 * len(imagens)
    for largura, altura, bpp, blob in imagens:
        entradas.append(struct.pack(
            "<BBBBHHII",
            0 if largura >= 256 else largura,
            0 if altura >= 256 else altura,
            0, 0, 1, bpp, len(blob), offset,
        ))
        blobs.append(blob)
        offset += len(blob)
    with open(destino, "wb") as fh:
        fh.write(cabecalho + b"".join(entradas) + b"".join(blobs))
    return destino


def _icone_powershell(exe_path: str, out_ico: str) -> str:
    """Fallback sem pefile: .NET extrai o ícone associado (32×32) e salva .ico."""
    exe = exe_path.replace("'", "''")
    ico = os.path.abspath(out_ico).replace("'", "''")
    ps = (
        "Add-Type -AssemblyName System.Drawing; "
        f"$i=[System.Drawing.Icon]::ExtractAssociatedIcon('{exe}'); "
        f"$fs=[System.IO.File]::Create('{ico}'); $i.Save($fs); $fs.Close()"
    )
    try:
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                       capture_output=True, timeout=60)
    except Exception:
        return ""
    return out_ico if os.path.exists(out_ico) and os.path.getsize(out_ico) > 0 else ""


def achar_executavel(game_dir: str, exe_rel: str, slug: str) -> str:
    """Rel do executável do jogo: `exePath` do projeto ou o .exe da raiz.

    Projeto sem `exePath` (caso do Bloody Spell) deixava `APP_EXE` no palpite
    `=slug=.exe` e o ícone sem origem; aqui o executável é encontrado pelo nome
    do slug/pasta ou, havendo um único .exe na raiz, por ele.
    """
    if exe_rel and os.path.exists(os.path.join(game_dir or "", exe_rel)):
        return exe_rel
    if not game_dir or not os.path.isdir(game_dir):
        return exe_rel
    candidatos = sorted(n for n in os.listdir(game_dir) if n.lower().endswith(".exe"))
    if not candidatos:
        return exe_rel
    alvo = {slug.lower(), os.path.basename(game_dir.rstrip("\\/")).lower()}
    for nome in candidatos:
        if os.path.splitext(nome)[0].lower() in alvo:
            return nome
    return candidatos[0] if len(candidatos) == 1 else exe_rel


def icone_do_jogo(exe_path: str, out_ico: str) -> str:
    """Extrai o .ico do executável do jogo (multi-tamanho quando dá).

    1) `RT_ICON` via pefile (16→256 px, blobs originais);
    2) fallback .NET/PowerShell (32 px) quando o pefile não está instalado.
    """
    if not exe_path or not os.path.exists(exe_path):
        return ""
    imagens = _icones_do_pe(exe_path)
    if imagens:
        try:
            _montar_ico(imagens, out_ico)
            if os.path.exists(out_ico) and os.path.getsize(out_ico) > 0:
                return out_ico
        except Exception:
            pass
    return _icone_powershell(exe_path, out_ico)


def achar_genpat() -> str:
    """`GenPat.exe` que vem junto do NSIS (`Bin/`), usado para gerar os .pat."""
    nsis = setup_nsis.ensure_nsis(install=False)
    if nsis.get("ok"):
        candidato = os.path.join(os.path.dirname(str(nsis.get("path") or "")), "GenPat.exe")
        if os.path.exists(candidato):
            return candidato
    for raiz in (os.path.join(ROOT, "tools", "nsis"),):
        for dirpath, _dirs, files in os.walk(raiz):
            for nome in files:
                if nome.lower() == "genpat.exe":
                    return os.path.join(dirpath, nome)
    return ""


def preparar_patches_vpatch(base: str, files: list[str], destino: str) -> dict:
    """Gera um `.pat` por arquivo alterado: original → tradução.

    O original vem de `06_build/_backup_jogo_original` (pristino), nunca do jogo
    já traduzido. O `.pat` carrega o CRC do arquivo de origem, então
    `vpatch::vpatchfile` recusa instalação de outra versão sem código nosso.

    Saída: `destino/<n>.pat` + `destino/patches.ini` (`[patches] count=N` e
    `n=rel`), lidos pelo NSIS com `ReadINIStr`.
    """
    origem = os.path.join(base, "06_build", "_backup_jogo_original")
    traduzido = os.path.join(base, "06_build", "patch")
    if not os.path.isdir(origem):
        raise RuntimeError("06_build/_backup_jogo_original ausente: sem os originais não há .pat")
    genpat = achar_genpat()
    if not genpat:
        raise RuntimeError("GenPat.exe não encontrado (vem com o NSIS 3.x em Bin/)")
    if os.path.isdir(destino):
        shutil.rmtree(destino)
    os.makedirs(destino, exist_ok=True)
    linhas: list[str] = []
    total = 0
    for i, rel in enumerate(sorted(files), 1):
        src = os.path.join(origem, rel)
        dst = os.path.join(traduzido, rel)
        for caminho in (src, dst):
            if not os.path.exists(caminho):
                raise RuntimeError(f"arquivo ausente para o .pat: {caminho}")
        pat = os.path.join(destino, f"{i}.pat")
        proc = subprocess.run([genpat, src, dst, pat], capture_output=True, text=True,
                              encoding="utf-8", errors="replace")
        if proc.returncode != 0 or not os.path.exists(pat) or os.path.getsize(pat) == 0:
            detalhe = ((proc.stdout or "") + (proc.stderr or "")).strip()[-300:]
            raise RuntimeError(f"GenPat falhou em {rel}: {detalhe}")
        total += os.path.getsize(pat)
        linhas.append(f"{i}={rel}")
    # ReadINIStr lê ANSI: os caminhos do pacote são ASCII (BloodySpell_Data/...).
    ini = "\r\n".join(["[patches]", f"count={len(linhas)}", *linhas]) + "\r\n"
    with open(os.path.join(destino, "patches.ini"), "w", encoding="ascii", newline="") as fh:
        fh.write(ini)
    return {"patches": len(linhas), "bytes": total, "dir": destino, "genpat": genpat}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Gera e compila o instalador NSIS (.exe) da tradução PT-BR.")
    ap.add_argument("--project-slug", required=True)
    ap.add_argument("--mode", choices=["patch", "offset", "auto"], default="auto")
    ap.add_argument("--source-dir", default="")
    ap.add_argument("--output-dir", default="")
    ap.add_argument("--version", default="1.0")
    ap.add_argument("--translator", default="")
    ap.add_argument("--reviewer", default="")
    ap.add_argument("--extra-tools", default="", help="JSON [{name, author, role}] mesclado aos créditos")
    ap.add_argument("--no-icon", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="gera o .nsi sem compilar")
    ap.add_argument("--json", action="store_true", help="saída JSON (padrão; aceito por compatibilidade)")
    args = ap.parse_args(argv)

    slug = project_paths.resolve(args.project_slug)
    if not slug:
        print(json.dumps({"ok": False, "error": f"projeto não encontrado: {args.project_slug}"}, ensure_ascii=False))
        return 2
    paths = project_paths.project_paths(slug)
    base = paths["baseDir"]
    meta = project_paths.load_project(slug)
    game_dir = str(meta.get("gameDir") or "")
    exe_rel = achar_executavel(game_dir, str(meta.get("exePath") or ""), slug)
    app_exe = os.path.basename(exe_rel) if exe_rel else ""
    game_folder = os.path.basename(game_dir.rstrip("\\/")) if game_dir else ""

    offset_dir = os.path.join(base, "06_build", "offset_patch")
    patch_dir = os.path.join(base, "06_build", "patch")
    modo = args.mode
    if modo == "auto":
        modo = "offset" if os.path.exists(os.path.join(offset_dir, "patch_offsets.jsonl")) else "patch"
    if args.source_dir:
        source_dir = os.path.abspath(args.source_dir)
        modo = "patch"
    else:
        source_dir = patch_dir if modo == "patch" else offset_dir
    if not os.path.isdir(source_dir):
        print(json.dumps({"ok": False, "mode": modo, "error": f"pasta de origem inexistente: {source_dir}"},
                         ensure_ascii=False))
        return 2

    credits = project_paths.read_credits(slug)
    # O instalador usa o NSIS: a ferramenta entra nos créditos na primeira vez.
    # Nome, autor e papel vêm de core/credits.json (via project_paths), nunca
    # de uma cópia neste script.
    nsis_tool = "NSIS (Nullsoft Scriptable Install System)"
    if not any(t.get("name") == nsis_tool for t in credits["tools"]):
        credits["tools"].append(project_paths.tool_entry(nsis_tool))
    if args.translator:
        credits["translator"] = args.translator
    if args.reviewer:
        credits["reviewer"] = args.reviewer
    if args.extra_tools:
        try:
            extras = json.loads(args.extra_tools)
        except Exception:
            print(json.dumps({"ok": False, "error": "--extra-tools não é JSON válido"}, ensure_ascii=False))
            return 2
        conhecidos = {t.get("name") for t in credits["tools"]}
        for item in extras if isinstance(extras, list) else []:
            if isinstance(item, dict) and item.get("name") and item["name"] not in conhecidos:
                credits["tools"].append(item)
                conhecidos.add(item["name"])

    vpatch: dict = {}
    if modo == "offset":
        files = arquivos_offset(source_dir)
        payload_dir = os.path.join(base, "06_build", "installer", "payload")
        try:
            vpatch = preparar_patches_vpatch(base, files, payload_dir)
        except Exception as exc:
            print(json.dumps({"ok": False, "mode": modo, "error": str(exc)}, ensure_ascii=False))
            return 2
    else:
        files = arquivos_arvore(source_dir)
        payload_dir = ""
    if not files:
        print(json.dumps({"ok": False, "mode": modo, "error": "nenhum arquivo do patch encontrado na origem"},
                         ensure_ascii=False))
        return 2

    project_paths.write_credits(slug, credits)

    out_dir = os.path.abspath(args.output_dir or os.path.join(base, "06_build", "installer"))
    os.makedirs(out_dir, exist_ok=True)
    nome_jogo = str(meta.get("name") or slug)
    out_exe = os.path.join(out_dir, f"{slug}_PTBR_setup.exe")
    nsi_path = os.path.join(out_dir, f"{slug}_PTBR_setup.nsi")

    padroes = [
        r"C:\Program Files (x86)\Steam\steamapps\common",
        r"C:\Program Files\Steam\steamapps\common",
        r"C:\GOG Games",
        r"C:\Program Files\Epic Games",
    ]

    # Sondas de "já traduzido": os menores arquivos do pacote (aplicar .pat
    # neles leva segundos, diferente dos .assets de centenas de MB).
    sondas: list[dict] = []
    if modo == "offset":
        try:
            menores = sorted(files, key=lambda r: os.path.getsize(os.path.join(patch_dir, r)))[:3]
            sondas = [{"rel": r, "idx": files.index(r) + 1} for r in menores]
        except OSError:
            sondas = []

    ctx = {
        "slug": slug, "nome_jogo": nome_jogo, "modo": modo, "versao": args.version,
        "app_exe": app_exe or f"{slug}.exe", "game_folder": game_folder,
        "credits": credits, "files": files, "source_dir": source_dir,
        "payload_dir": payload_dir, "outfile": out_exe, "padroes": padroes,
        "icon": "", "sondas": sondas, "backup_marca": files[0] if files else "",
    }
    if not args.no_icon:
        ctx["icon"] = icone_do_jogo(os.path.join(game_dir, exe_rel) if exe_rel else "",
                                    os.path.join(out_dir, "game.ico"))

    nsi = montar_nsi(ctx)
    with open(nsi_path, "w", encoding="utf-8-sig", newline="\r\n") as fh:
        fh.write(nsi)
    with open(paths["credits"], "w", encoding="utf-8") as fh:
        json.dump(credits, fh, ensure_ascii=False, indent=1)

    report = {
        "ok": False, "mode": modo, "installerPath": out_exe, "nsiPath": nsi_path,
        "md5": "", "sizeBytes": 0, "credits": credits, "files": len(files),
        "icon": ctx["icon"], "vpatch": vpatch,
        "builtAt": datetime.now(timezone.utc).isoformat(),
    }

    if args.dry_run:
        report.update({"ok": True, "dryRun": True})
        print(json.dumps(report, ensure_ascii=False))
        return 0

    nsis = setup_nsis.ensure_nsis(install=True)
    if not nsis.get("ok"):
        report["error"] = "makensis não encontrado e a instalação automática falhou"
        report["nsisLog"] = nsis.get("log")
        print(json.dumps(report, ensure_ascii=False))
        return 3

    proc = subprocess.run([nsis["path"], "/V2", nsi_path], capture_output=True, text=True,
                          encoding="utf-8", errors="replace")
    if proc.returncode != 0 or not os.path.exists(out_exe):
        report["error"] = ((proc.stdout or "") + (proc.stderr or "")).strip()[-2000:]
        report["nsisPath"] = nsis["path"]
        print(json.dumps(report, ensure_ascii=False))
        return 4

    report.update({
        "ok": True,
        "md5": md5_stream(out_exe),
        "sizeBytes": os.path.getsize(out_exe),
        "nsisVersion": nsis.get("version", ""),
    })
    with open(os.path.join(out_dir, "installer.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
