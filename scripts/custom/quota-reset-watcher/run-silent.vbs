Option Explicit

Dim fso, scriptDir, psScript, cmd, shell
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = fso.BuildPath(scriptDir, "check-quota-resets.ps1")

cmd = "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """"

Set shell = CreateObject("WScript.Shell")
shell.Run cmd, 0, False
