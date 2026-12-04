@echo off
chcp 65001 >nul
title 롱폼 내레이션 스튜디오
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.tools\nodejs;%PATH%"
echo.
curl.exe -s -o nul --max-time 2 http://localhost:5173/
if not errorlevel 1 (
  echo  이미 실행 중입니다. 브라우저만 엽니다.
  start "" http://localhost:5173/
  timeout /t 3 >nul
  exit /b
)
echo  롱폼 내레이션 스튜디오를 시작합니다.
echo  잠시 후 브라우저가 자동으로 열립니다.
echo  끝낼 때는 이 창을 닫으세요.
echo.
if not exist node_modules call npm.cmd install
call npm.cmd run dev -- --open --bypass-lock
echo.
echo  서버가 종료되었습니다. 위에 오류가 보이면 그 내용을 알려 주세요.
pause
