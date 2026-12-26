; Aurora Player 自定义 NSIS 片段（electron-builder nsis.include）
; 目的：卸载时清理安装阶段写入 HKCU\Software\Classes\<扩展名> 的默认 ProgId，避免卸载后残留无效关联。
!include LogicLib.nsh

!macro _AuroraUnregExt EXT PROGID
  ReadRegStr $0 HKCU "Software\Classes\${EXT}" ""
  ${If} $0 == "${PROGID}"
    DeleteRegKey HKCU "Software\Classes\${EXT}"
  ${EndIf}
!macroend

!macro customUnInstall
  !insertmacro _AuroraUnregExt ".mp4" "Aurora.mp4"
  !insertmacro _AuroraUnregExt ".mkv" "Aurora.mkv"
  !insertmacro _AuroraUnregExt ".avi" "Aurora.avi"
  !insertmacro _AuroraUnregExt ".mov" "Aurora.mov"
  !insertmacro _AuroraUnregExt ".wmv" "Aurora.wmv"
  !insertmacro _AuroraUnregExt ".flv" "Aurora.flv"
  !insertmacro _AuroraUnregExt ".webm" "Aurora.webm"
  !insertmacro _AuroraUnregExt ".m4v" "Aurora.m4v"
  !insertmacro _AuroraUnregExt ".ts" "Aurora.ts"
  !insertmacro _AuroraUnregExt ".mpg" "Aurora.mpg"
  !insertmacro _AuroraUnregExt ".mpeg" "Aurora.mpeg"
  !insertmacro _AuroraUnregExt ".mp3" "Aurora.mp3"
  !insertmacro _AuroraUnregExt ".flac" "Aurora.flac"
  !insertmacro _AuroraUnregExt ".m4a" "Aurora.m4a"
  !insertmacro _AuroraUnregExt ".wav" "Aurora.wav"
  !insertmacro _AuroraUnregExt ".ogg" "Aurora.ogg"
  !insertmacro _AuroraUnregExt ".opus" "Aurora.opus"
!macroend
