@echo off
chcp 65001 >nul
title 模拟城市大作战 - 本地启动器
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel%==0 (
  echo 正在通过 Node.js 启动本地服务器...
  node tools\serve.mjs --open --port 8765
  goto :eof
)

where python >nul 2>nul
if %errorlevel%==0 (
  echo 未检测到 Node.js，改用 Python 启动本地服务器...
  start "" cmd /c "timeout /t 1 >nul & start http://127.0.0.1:8765/"
  python -m http.server 8765 --bind 127.0.0.1
  goto :eof
)

echo 未检测到 Node.js 或 Python。
echo 请安装 Node.js（https://nodejs.org/）后重新双击本脚本，
echo 或使用任意本地静态服务器托管本目录后访问 index.html。
pause
