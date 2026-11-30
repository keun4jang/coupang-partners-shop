' Runs the publish queue with no window (scheduled task every 20 minutes). 2026-11-30
Set sh = CreateObject("WScript.Shell")
d = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run """" & d & "\publish-queue.cmd""", 0, False
