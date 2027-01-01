; The window that installs FnQ. Chromium's own setup.exe does the work, and it also removes the browser later: it knows the
; registry, the shortcuts and how to replace a browser that is open. Only for the person who starts it, without the rights
; of an administrator. With /S nothing is asked.
Unicode true
ManifestDPIAware true
SetCompress off
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"

Name "FnQ"
OutFile "${OUTPUT}"
BrandingText "Fast and Cute FnQ ${VERSION}"
Var Code

!define MUI_ICON "${ICON}"
!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${LICENSE}"
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$LOCALAPPDATA\FnQ Browser\Application\FnQ.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Russian"

LangString OldWindows ${LANG_ENGLISH} "FnQ needs Windows 10 or newer, with an x64 processor."
LangString OldWindows ${LANG_RUSSIAN} "Для FnQ нужна Windows 10 или новее и процессор x64."
LangString Newer ${LANG_ENGLISH} "A newer version of FnQ is installed already."
LangString Newer ${LANG_RUSSIAN} "Уже установлена более новая версия FnQ."
LangString Busy ${LANG_ENGLISH} "FnQ is being installed in another window. Please wait until it is done."
LangString Busy ${LANG_RUSSIAN} "FnQ уже устанавливается в другом окне. Дождитесь, пока это закончится."
LangString Failed ${LANG_ENGLISH} "FnQ could not be installed. The reason is in fnq_installer.log in the folder for temporary files. Number:"
LangString Failed ${LANG_RUSSIAN} "Не получилось установить FnQ. Причина — в файле fnq_installer.log в папке временных файлов. Код:"

VIProductVersion "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "FnQ"
VIAddVersionKey /LANG=${LANG_ENGLISH} "CompanyName" "The fnq Authors"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "FnQ Installer"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "The fnq Authors, The Helium Authors, The Chromium Authors. GPL-3.0."

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${IsNativeAMD64}
    MessageBox MB_OK|MB_ICONSTOP "$(OldWindows)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

Section
  ; A folder with a name that nobody can guess. NSIS removes it at the end.
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "/oname=setup.exe" "${SETUP}"
  File "/oname=helium.packed.7z" "${ARCHIVE}"
  nsExec::ExecToLog '"$PLUGINSDIR\setup.exe" --install-archive="$PLUGINSDIR\helium.packed.7z" --do-not-launch-chrome'
  Pop $Code
  SetOutPath "$TEMP"
  ; 0 also stands for an open browser, which takes the new version at its next start. The other numbers are InstallStatus
  ; in chrome/installer/util/util_constants.h.
  ${If} $Code == 0
    Return
  ${EndIf}
  ${Switch} $Code
    ${Case} "4"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(Newer)" /SD IDOK
      ${Break}
    ${Case} "60"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(Busy)" /SD IDOK
      ${Break}
    ${Default}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(Failed) $Code" /SD IDOK
  ${EndSwitch}
  SetErrorLevel 1
  Abort
SectionEnd
