@echo off
rem Menghapus pendaftaran protokol ainote-open:// untuk user ini.
reg delete "HKCU\Software\Classes\ainote-open" /f >nul 2>&1
echo Protokol ainote-open:// dihapus.
pause
