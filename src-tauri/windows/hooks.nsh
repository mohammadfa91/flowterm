!macro NSIS_HOOK_POSTINSTALL
  ; Clean up legacy RTLTerminal Explorer keys on upgrade
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\RTLTerminal"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\RTLTerminal"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\RTLTerminal"

  ; Folder background right-click ("Open FlowTerm here")
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\FlowTerm" "" "Open FlowTerm here"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\FlowTerm" "Icon" '"$INSTDIR\flowterm.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\FlowTerm\command" "" '"$INSTDIR\flowterm.exe" --cwd "%V"'

  ; Folder item right-click
  WriteRegStr HKCU "Software\Classes\Directory\shell\FlowTerm" "" "Open FlowTerm here"
  WriteRegStr HKCU "Software\Classes\Directory\shell\FlowTerm" "Icon" '"$INSTDIR\flowterm.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\FlowTerm\command" "" '"$INSTDIR\flowterm.exe" --cwd "%V"'

  ; Drive root right-click
  WriteRegStr HKCU "Software\Classes\Drive\shell\FlowTerm" "" "Open FlowTerm here"
  WriteRegStr HKCU "Software\Classes\Drive\shell\FlowTerm" "Icon" '"$INSTDIR\flowterm.exe",0'
  WriteRegStr HKCU "Software\Classes\Drive\shell\FlowTerm\command" "" '"$INSTDIR\flowterm.exe" --cwd "%V"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\FlowTerm"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\FlowTerm"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\FlowTerm"
  DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\RTLTerminal"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\RTLTerminal"
  DeleteRegKey HKCU "Software\Classes\Drive\shell\RTLTerminal"
!macroend
