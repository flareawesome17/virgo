; Windows installer hooks (bundle > windows > nsis > installerHooks).
;
; Before a new version is copied in, the old version's web folder goes.
; Its server writes every page it renders into web\.next\server\app, and
; files the installer never put there survive an update: the new server then
; served an album as the old version had saved it, with the old version's
; scripts (also left behind, a few hundred per release), so the album opened
; without anything added since, such as the photo viewer's Edit button.
;
; Nothing of the person's lives here: their settings, the Photo editor's
; catalog and thumbnails are under %LOCALAPPDATA%\ph.virgo.desktop.
!macro NSIS_HOOK_PREINSTALL
  RMDir /r "$INSTDIR\web"
!macroend
