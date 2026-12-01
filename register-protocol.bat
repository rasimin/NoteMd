@echo off
rem Mendaftarkan protokol ainote-open:// untuk user ini (HKCU, tanpa admin).
rem Dipakai tombol "Open folder location" di lampiran: Explorer dibuka di desktop user,
rem bukan di sesi service. Jalankan ulang jika folder APP atau node.exe dipindah.
setlocal
set "APPDIR=%~dp0"
set "NODE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"
if not defined NODE (
  echo node.exe tidak ditemukan di PATH. Instal Node.js lalu jalankan ulang.
  pause
  exit /b 1
)
set "KEY=HKCU\Software\Classes\ainote-open"
reg add "%KEY%" /ve /d "URL:AI Note Open Folder" /f >nul || goto gagal
reg add "%KEY%" /v "URL Protocol" /d "" /f >nul || goto gagal
reg add "%KEY%\shell\open\command" /ve /d "\"%SystemRoot%\System32\wscript.exe\" \"%APPDIR%open-helper.vbs\" \"%NODE%\" \"%%1\"" /f >nul || goto gagal
echo Protokol ainote-open:// terdaftar.
echo   Helper : %APPDIR%open-helper.js
echo   Node   : %NODE%
echo Muat ulang AI Note di browser (Ctrl+F5), lalu klik "Open folder location".
echo Saat pertama kali browser akan meminta izin: centang "selalu izinkan".
pause
exit /b 0
:gagal
echo Gagal menulis registry.
pause
exit /b 1
