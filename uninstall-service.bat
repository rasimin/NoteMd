@echo off
title Uninstall ArcaNoe Windows Service
setlocal EnableDelayedExpansion
cd /d "%~dp0"

:: Cek hak akses Administrator
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo ========================================================
    echo   ARCANOE - UNINSTALL WINDOWS SERVICE
    echo ========================================================
    echo [INFO] Memerlukan hak akses Administrator untuk mencopot Service.
    echo Membuka dialog UAC Windows...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath cmd.exe -ArgumentList '/k \"\"%~f0\"\"' -Verb RunAs"
    exit /b
)

echo ========================================================
echo   ARCANOE - UNINSTALL WINDOWS SERVICE
echo ========================================================
echo.

:: Hentikan service jika sedang berjalan
echo [INFO] Menghentikan service "ArcaNoe" jika sedang aktif...
net stop ArcaNoe >nul 2>&1

:: Jalankan script pencopotan service
echo [INFO] Menghapus pendaftaran service "ArcaNoe"...
node "service-uninstall.js"

:: Hapus via sc jika masih tersisa
sc delete ArcaNoe >nul 2>&1

echo.
echo ========================================================
echo   SELESAI!
echo ========================================================
echo Service "ArcaNoe" telah berhasil dicopot dari Windows.
echo.
pause

