!macro NSIS_HOOK_POSTINSTALL
  ; Folder background right-click ("Open RTL Terminal here")
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\RTLTerminal" "" "Open RTL Terminal here"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\RTLTerminal" "Icon" '"$INSTDIR\rtl-terminal.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\RTLTerminal\command" "" '"$INSTDIR\rtl-terminal.exe" --cwd "%V"'

  ; Folder item right-click
  WriteRegStr HKCU "Software\Classes\Directory\shell\RTLTerminal" "" "Open RTL Terminal here"
  WriteRegStr HKCU "Software\Classes\Directory\shell\RTLTerminal" "Icon" '"$INSTDIR\rtl-terminal.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\RTLTerminal\command" "" '"$INSTDIR\rtl-terminal.exe" --cwd "%V"'

  ; Drive root right-click
  WriteRegStr HKCU "Software\Classes\Drive\shell\RTLTerminal" "" "Open RTL Terminal here"
  WriteRegStr HKCU "Software\Classes\Drive\shell\RTLTerminal" "Icon" '"$INSTDIR\rtl-terminal.exe",0'
  WriteRegStr HKCU "Software\Classes\Drive\shell\RTLTerminal\command" "" '"$INSTDIR\rtl-terminal.exe" --cwd "%V"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\RTLTerminal"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\RTLTerminal"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\RTLTerminal"
!macroend
