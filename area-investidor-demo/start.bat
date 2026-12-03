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
    echo [AVISO] git nao encontrado. Instalando via winget...
    winget install --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements
    if !errorlevel! neq 0 (
        echo [ERRO] Falha ao instalar git. Instale manualmente: https://git-scm.com/download/win
        pause
        exit /b 1
    )
    set "PATH=%PATH%;%PROGRAMFILES%\Git\bin;%PROGRAMFILES%\Git\cmd"
)
echo [OK] git encontrado
git --version
echo.

REM --- Verifica node ---
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [AVISO] Node.js nao encontrado. Instalando via winget...
    winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-source-agreements --accept-package-agreements
    if !errorlevel! neq 0 (
        echo [ERRO] Falha ao instalar Node.js. Instale manualmente: https://nodejs.org/
        pause
        exit /b 1
    )
    set "PATH=%PATH%;%PROGRAMFILES%\nodejs;%APPDATA%\npm"
)
echo [OK] Node.js encontrado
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