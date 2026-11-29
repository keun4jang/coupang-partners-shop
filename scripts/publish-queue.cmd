@echo off
rem Windows scheduled task entry: publish waiting real videos (renders/real/wait-N.mp4). 2026-11-29
cd /d "%~dp0.."
set "GB=C:\Program Files\Git\bin\bash.exe"
if not exist "%GB%" set "GB=C:\Program Files (x86)\Git\bin\bash.exe"
if not exist "%GB%" set "GB=bash.exe"
if not exist renders\real mkdir renders\real
"%GB%" -c "bash scripts/real-publish-queue.sh >> renders/real/queue-task.log 2>&1"
