; Swarm per-user install folder (spec 114 WP-NSIS-1, decision L20).
; electron-builder derives the oneClick per-user folder from package.json "name"
; (@opencode-aidesktop). initMultiUser (multiUser.nsh:21-56) runs after preInit and
; takes HKCU\${INSTALL_REGISTRY_KEY}\InstallLocation when present, so preInit seeds
; that value once. An earlier install location and /D= still win.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    !ifndef INSTALL_MODE_PER_ALL_USERS
      Push $0
      Push $1
      Push $2
      SetRegView 64
      ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${If} $0 == ""
        ; same root as setInstallModePerUser: UserProgramFiles, else $LOCALAPPDATA\Programs
        StrCpy $0 "$LOCALAPPDATA\Programs"
        StrCpy $2 0
        System::Call 'SHELL32::SHGetKnownFolderPath(g "${FOLDERID_UserProgramFiles}", i ${KF_FLAG_CREATE}, p 0, *p .r2)i.r1'
        ${If} $1 == 0
          System::Call 'KERNEL32::lstrcpynW(w .r0, p r2, i ${NSIS_MAX_STRLEN})p'
        ${EndIf}
        ${If} $2 != 0
          System::Call 'OLE32::CoTaskMemFree(p r2)'
        ${EndIf}
        WriteRegExpandStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$0\Swarm"
      ${EndIf}
      Pop $2
      Pop $1
      Pop $0
    !endif
  !endif
!macroend

; ---------------------------------------------------------------------------------------------------------------
; 1.3.5 W-UPG: a new installer replaces an earlier Swarm in place (owner field report 2026-11-19: the old install
; was not removed, "Swarm is still running"). electron-builder 26.15.2 hooks used, all from templates/nsis:
;   customCheckAppRunning  include/allowOnlyOneInstallerInstance.nsh:37 (installer section and un.onInit)
;   customUnInstallCheck   include/installUtil.nsh:113 (result of the old uninstaller, replaces the Quit at :128-133)
;   customUnInstall        uninstaller.nsh:37 (before the uninstaller removes files)
; Two causes are handled:
;   1. Swarm processes still running: stop only processes whose executable lies inside $INSTDIR
;      (nsis/swarm-stop-processes.ps1), window close first, then by pid; never by image name.
;   2. resources\knowledge-library holds paths of up to 226 characters, so below
;      C:\Users\<user>\AppData\Local\Programs\Swarm\ they pass MAX_PATH (259). The stock uninstaller moves every file
;      with NSIS Rename (MoveFileW, no \\?\ prefix), which fails there, restores and aborts (uninstaller.nsh:171-180),
;      and the installer then reports "cannot be closed". That folder is read-only app content, so it is removed
;      first with a long-path-safe `rd \\?\...`. User data lives in %APPDATA%\id.co.gsp.swarm.desktop, never here.
; ---------------------------------------------------------------------------------------------------------------
!define SWARM_STOP_PS1 "swarm-stop-processes.ps1"
!define SWARM_MSG_RUNNING "Swarm masih berjalan (termasuk proses latar belakang).$\nKlik OK untuk menutupnya.$\n$\nSwarm is still running (including background processes).$\nClick OK to close it."
!define SWARM_MSG_NOT_CLOSED "Swarm tidak dapat ditutup otomatis. Tutup Swarm (dan jendela terminal yang menjalankan swarm), lalu klik Retry.$\n$\nSwarm could not be closed automatically. Close Swarm (and any terminal running swarm), then click Retry."
!define SWARM_MSG_OLD_UNINSTALL_FAILED "Penghapus versi Swarm lama gagal. Klik OK untuk mengganti berkas aplikasi lama secara langsung (data, pengaturan dan proyek Anda tetap aman).$\n$\nThe uninstaller of the earlier Swarm failed. Click OK to replace the old program files directly (your data, settings and projects are kept)."
!define SWARM_MSG_FILES_LOCKED "Beberapa berkas Swarm lama masih dipakai program lain. Tutup program tersebut, lalu klik Retry.$\n$\nSome files of the earlier Swarm are still in use by another program. Close it, then click Retry."

; Runs swarm-stop-processes.ps1 for $INSTDIR. MODE: check | stop. RESULT: 0 nothing runs, 1 still running,
; 2 or "error" when PowerShell or WMI could not answer. Paths reach the script through the environment, never quoted.
!macro swarmRunStopScript MODE RESULT
  InitPluginsDir
  File "/oname=$PLUGINSDIR\${SWARM_STOP_PS1}" "${PROJECT_DIR}/nsis/${SWARM_STOP_PS1}"
  System::Call 'kernel32::GetCurrentProcessId()i.s'
  Pop ${RESULT}
  System::Call 'kernel32::SetEnvironmentVariable(t "SWARM_NSIS_SELF_PID", t "${RESULT}")i'
  System::Call 'kernel32::SetEnvironmentVariable(t "SWARM_NSIS_INSTDIR", t "$INSTDIR")i'
  nsExec::Exec '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\${SWARM_STOP_PS1}" -Mode ${MODE}'
  Pop ${RESULT}
!macroend

; Fallback when PowerShell cannot answer: detection only, exact image name of the current user, never a kill by name.
; RESULT: 0 when Swarm.exe is found.
!macro swarmFindByName RESULT
  nsExec::Exec `"$SYSDIR\cmd.exe" /D /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop ${RESULT}
!macroend

; rd with the \\?\ prefix for a drive path (deletes below MAX_PATH limits); a UNC or odd path goes without it.
!macro swarmRemoveTree TARGET
  Push $1
  StrCpy $1 "${TARGET}" 1 1
  ${If} $1 == ":"
    StrCpy $1 "\\?\${TARGET}"
  ${Else}
    StrCpy $1 "${TARGET}"
  ${EndIf}
  nsExec::Exec '"$SYSDIR\cmd.exe" /D /C rd /S /Q "$1"'
  Pop $1
  Pop $1
!macroend

; Only inside a folder that holds a Swarm install (Swarm.exe or resources\app.asar).
!macro swarmClearLongPaths
  ${If} ${FileExists} "$INSTDIR\resources\knowledge-library\*.*"
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$INSTDIR\resources\app.asar"
      DetailPrint "Swarm: removing the old resources\knowledge-library (long paths)"
      !insertmacro swarmRemoveTree "$INSTDIR\resources\knowledge-library"
    ${EndIf}
  ${EndIf}
!macroend

!macro customCheckAppRunning
  Push $0
  !insertmacro swarmRunStopScript check $0
  ${If} $0 == 1
    ${IfNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "${SWARM_MSG_RUNNING}" /SD IDOK IDOK swarm_stop_now
      Quit
    ${EndIf}
    swarm_stop_now:
    DetailPrint "Swarm: closing the running Swarm processes"
    !insertmacro swarmRunStopScript stop $0
    ${If} $0 != 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${SWARM_MSG_NOT_CLOSED}" /SD IDCANCEL IDRETRY swarm_stop_now
      Quit
    ${EndIf}
  ${ElseIf} $0 != 0
    DetailPrint "Swarm: PowerShell process check unavailable ($0), checking by name"
    swarm_find_by_name:
    !insertmacro swarmFindByName $0
    ${If} $0 == 0
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${SWARM_MSG_NOT_CLOSED}" /SD IDCANCEL IDRETRY swarm_find_by_name
      Quit
    ${EndIf}
  ${EndIf}
  !ifndef BUILD_UNINSTALLER
    ; Runs right before uninstallOldVersion (installSection.nsh:33 then :52), so the old uninstaller can move every file.
    !insertmacro swarmClearLongPaths
  !endif
  Pop $0
!macroend

; The old uninstaller (1.3.1 / 1.3.4 or any later one) still failed: replace the old program files in place instead
; of the stock Quit. Errors (uninstaller not launchable) keep the stock behaviour: log and continue.
!macro customUnInstallCheck
  ${If} ${Errors}
    DetailPrint `Uninstall was not successful. Not able to launch uninstaller!`
  ${ElseIf} $R0 != 0
    Push $1
    DetailPrint "Swarm: the old uninstaller returned $R0, replacing the old program files in place"
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "${SWARM_MSG_OLD_UNINSTALL_FAILED}" /SD IDOK IDOK swarm_replace_old
    SetErrorLevel 2
    Quit
    swarm_replace_old:
    !insertmacro swarmRunStopScript stop $1
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$INSTDIR\resources\app.asar"
      !insertmacro swarmRemoveTree "$INSTDIR"
    ${EndIf}
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${OrIf} ${FileExists} "$INSTDIR\resources\app.asar"
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${SWARM_MSG_FILES_LOCKED}" /SD IDCANCEL IDRETRY swarm_replace_old
      SetErrorLevel 2
      Quit
    ${EndIf}
    Pop $1
  ${EndIf}
!macroend

; Uninstaller of this and later versions: clear the long-path folder before the stock file removal, which would
; otherwise abort (update) or leave it behind (plain uninstall).
!macro customUnInstall
  !insertmacro swarmClearLongPaths
!macroend
