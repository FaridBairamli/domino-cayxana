@echo off
title Domino Cayxana — Local HTTPS Server
cd /d "%~dp0"
echo Starting Domino Cayxana HTTPS Server...
node server/index.js
pause
