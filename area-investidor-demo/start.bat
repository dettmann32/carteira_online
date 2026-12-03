@echo off
setlocal enabledelayedexpansion

set PORT=3000
set URL=http://localhost:%PORT%/minha-carteira/visao-geral/produto/

echo ==========================================
echo   Area do Investidor B3 - Inicializador
echo ==========================================
echo.

REM --- Verifica git ---
where git >nul 2>nul
if %errorlevel% neq 0 (
    echo [AVISO] git nao encontrado. Instalando...
    powershell -Command "Invoke-WebRequest -Uri 'https://github.com/git-for-windows/git/releases/download/v2.43.0.windows.1/Git-2.43.0-64-bit.exe' -OutFile '%TEMP%\git-installer.exe' -UseBasicParsing"
    if !errorlevel! neq 0 (
        echo [ERRO] Falha ao baixar git.
        pause
        exit /b 1
    )
    echo [INFO] Instalando git (silencioso)...
    "%TEMP%\git-installer.exe" /VERYSILENT /NORESTART /NOCANCEL /SP- /CLOSEAPPLICATIONS /RESTARTAPPLICATIONS /o:PathOption=CmdTools
    del "%TEMP%\git-installer.exe" >nul 2>nul
    set "PATH=%PATH%;%PROGRAMFILES%\Git\bin;%PROGRAMFILES%\Git\cmd"
    echo [OK] git instalado
) else (
    echo [OK] git encontrado
)
git --version
echo.

REM --- Verifica node ---
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [AVISO] Node.js nao encontrado. Instalando...
    powershell -Command "Invoke-WebRequest -Uri 'https://nodejs.org/dist/v22.11.0/node-v22.11.0-x64.msi' -OutFile '%TEMP%\node-installer.msi' -UseBasicParsing"
    if !errorlevel! neq 0 (
        echo [ERRO] Falha ao baixar Node.js.
        pause
        exit /b 1
    )
    echo [INFO] Instalando Node.js (silencioso)...
    msiexec /i "%TEMP%\node-installer.msi" /quiet /norestart
    del "%TEMP%\node-installer.msi" >nul 2>nul
    set "PATH=%PATH%;%PROGRAMFILES%\nodejs;%APPDATA%\npm"
    echo [OK] Node.js instalado
) else (
    echo [OK] Node.js encontrado
)
node --version
echo.

REM --- Pull do repositorio (master) ---
echo [INFO] Atualizando repositorio...
git pull origin master
if !errorlevel! neq 0 (
    echo [ERRO] Falha no git pull. Verifique se o repositorio esta clonado.
    pause
    exit /b 1
)
echo.

REM --- npm install ---
echo [INFO] Instalando dependencias npm...
call npm install
if !errorlevel! neq 0 (
    echo [ERRO] Falha no npm install
    pause
    exit /b 1
)
echo.

REM --- Inicia servidor ---
echo [INFO] Iniciando servidor na porta %PORT%...
start "B3 Server" cmd /c "npm start"

REM --- Aguarda servidor subir ---
echo [INFO] Aguardando servidor iniciar...
set COUNT=0
:wait_loop
timeout /t 1 /nobreak >nul
curl -s -o nul http://localhost:%PORT% 2>nul
if !errorlevel! equ 0 (
    echo [OK] Servidor respondendo
    goto :server_ready
)
set /a COUNT+=1
if !COUNT! LSS 30 goto :wait_loop
echo [AVISO] Timeout. Tentando abrir mesmo assim...

:server_ready
echo [INFO] Abrindo navegador em %URL%
start "" "%URL%"
echo.
echo [OK] Pronto! A aplicacao esta rodando em %URL%
echo [INFO] Feche a janela do servidor para parar.
echo.
pause