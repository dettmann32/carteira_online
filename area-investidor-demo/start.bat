@echo off
setlocal enabledelayedexpansion

set PORT=3000
set URL=http://localhost:%PORT%/minha-carteira/visao-geral/produto/

echo ==========================================
echo   Area do Investidor B3 - Inicializador
echo ==========================================
echo.




REM --- Verifica node ---
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERRO] Node.js nao encontrado.
    echo [INFO] Instale o Node.js: https://nodejs.org/
    echo [INFO] Depois de instalar, feche esta janela e rode start.bat novamente.
    pause
    exit /b 1
)
echo [OK] Node.js encontrado
node --version
echo.

REM --- Inicia servidor (node_modules versionado, sem npm install) ---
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