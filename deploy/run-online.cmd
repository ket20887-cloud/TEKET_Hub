@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0online.ps1"
echo.
echo ===== จบการทำงาน (ถ้ามีข้อความสีแดงด้านบน ถ่ายภาพส่งมาได้) =====
pause
