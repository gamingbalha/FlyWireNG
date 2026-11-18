@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Fliegenhirn faehrt
node brain\server.js
if errorlevel 1 pause
