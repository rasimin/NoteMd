' Peluncur tanpa jendela konsol untuk open-helper.js (protokol arcanoe-open://).
' Argumen: <path node.exe> <url arcanoe-open://...>. Didaftarkan oleh register-protocol.bat.
If WScript.Arguments.Count < 2 Then WScript.Quit
Dim fso, helper, url
Set fso = CreateObject("Scripting.FileSystemObject")
helper = fso.BuildPath(fso.GetParentFolderName(WScript.ScriptFullName), "open-helper.js")
url = Replace(WScript.Arguments(1), """", "")
CreateObject("WScript.Shell").Run """" & WScript.Arguments(0) & """ """ & helper & """ """ & url & """", 0, False
