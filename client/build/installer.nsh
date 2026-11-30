!include "getProcessInfo.nsh"
Var pid

!define TERRACE_PROCESS_NOT_FOUND 603
!define TERRACE_UPDATE_EXIT_GRACE_MS 2000

; The signed updater starts the installer during quit. Other Terrace processes must exit on their own.
!macro terraceRequireAppExit
  ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${if} $R0 == 0
    Sleep ${TERRACE_UPDATE_EXIT_GRACE_MS}
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
  ${endif}
  ${if} $R0 != ${TERRACE_PROCESS_NOT_FOUND}
    SetErrorLevel 1
    Quit
  ${endif}
!macroend

; The elevated inner installer skips the install section's process check.
!macro customInit
  ${if} ${isUpdated}
  ${andIf} ${UAC_IsInnerInstance}
    !insertmacro terraceRequireAppExit
  ${endif}
!macroend

!macro customCheckAppRunning
  ${if} ${isUpdated}
    !insertmacro terraceRequireAppExit
  ${else}
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  ${endif}
!macroend

!macro customInstall
  CopyFiles /SILENT "$EXEPATH" "$INSTDIR\update-seed.bin"
!macroend

; Uninstall removes the sign-in entry (electron/desktop.ts LOGIN_ITEM_NAME). An upgrade's uninstall keeps it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Terrace"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Terrace"
  ${endIf}
!macroend
