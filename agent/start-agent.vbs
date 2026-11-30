' Run the AIPA home agent without a console window at logon.
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "D:\code\Thinking\IIA\new\aipa-workbench"
shell.Run """D:\software\NodeJS\node.exe"" ""agent\worker.mjs""", 0, False
