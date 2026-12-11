@echo off
rem Menghapus pendaftaran protokol arcanoe-open:// untuk user ini.
reg delete "HKCU\Software\Classes\arcanoe-open" /f >nul 2>&1
reg delete "HKCU\Software\Classes\ainote-open" /f >nul 2>&1
echo Protokol arcanoe-open:// dihapus.
pause
