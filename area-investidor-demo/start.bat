@echo off
REM start.bat - Inicializador da Área do Investidor B3 para Windows
REM Uso: duplo clique ou start.bat

set REPO_URL=https://github.com/dettmann32/carteira_online.git
set PROJECT_DIR=%USERPROFILE%\carteira_online
set PORT=3000
set URL=http://localhost:%PORT%\minha-carteira\visao-geral\produto\

echo ==========================================
echo   Área do Investidor B3 - Inicializador
echo ==========================================
echo.

REM Função para log
:log_info
echo [INFO] %*
goto :eof

:log_ok
echo [OK] %*
goto :eof

:log_warn
echo [AVISO] %*
goto :eof

:log_error
echo [ERRO] %*
goto :eof

REM Verifica se comando existe
:command_exists
where %1 >nul 2>nul
exit /b %errorlevel%

REM Verifica/instala git
call :command_exists git
if %errorlevel% neq 0 (
    call :log_warn git nao encontrado. Instalando via winget...
    winget install --id Git.Git -e --source winget --accept-source-agreements --accept-package-agreements
    if %errorlevel% neq 0 (
        call :log_error Falha ao instalar git. Instale manualmente: https://git-scm.com/download/win
        pause
        exit /b 1
    )
    call :log_ok git instalado
    REM Recarrega PATH
    set PATH=%PATH%;%PROGRAMFILES%\Git\bin;%PROGRAMFILES%\Git\cmd
) else (
    call :log_ok git encontrado
    git --version
)

REM Verifica/instala Node.js
call :command_exists node
if %errorlevel% neq 0 (
    call :log_warn Node.js nao encontrado. Instalando via winget...
    winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-source-agreements --accept-package-agreements
    if %errorlevel% neq 0 (
        call :log_error Falha ao instalar Node.js. Instale manualmente: https://nodejs.org/
        pause
        exit /b 1
    )
    call :log_ok Node.js instalado
    REM Recarrega PATH
    set PATH=%PATH%;%APPDATA%\npm;%PROGRAMFILES%\nodejs
    refreshenv
) else (
    call :log_ok Node.js encontrado
    node --version
)

REM Verifica versão do Node (precisa >= 22)
for /f "tokens=2 delims=v." %%a in ('node --version') do set NODE_MAJOR=%%a
if %NODE_MAJOR% LSS 22 (
    call :log_warn Node.js versão antiga (precisa >= 22). Atualizando...
    winget upgrade --id OpenJS.NodeJS.LTS -e --source winget --accept-source-agreements --accept-package-agreements
)

REM Clone ou pull do repositório
if exist "%PROJECT_DIR%\.git" (
    call :log_info Atualizando repositório existente...
    cd /d "%PROJECT_DIR%"
    git pull origin main 2>nul || git pull origin master
) else (
    call :log_info Clonando repositório...
    git clone "%REPO_URL%" "%PROJECT_DIR%"
    cd /d "%PROJECT_DIR%"
)

REM Instala dependências npm
call :log_info Instalando dependências npm...
npm install
if %errorlevel% neq 0 (
    call :log_error Falha no npm install
    pause
    exit /b 1
)

REM Inicia o servidor
call :log_info Iniciando servidor na porta %PORT%...
start "B3 Server" cmd /c "npm start"

REM Aguarda servidor subir
call :log_info Aguardando servidor iniciar...
set COUNT=0
:wait_loop
timeout /t 1 /nobreak >nul
curl -s -o nul -w "%{http_code}" http://localhost:%PORT% 2>nul | findstr /r "^2[0-9][0-9]$" >nul
if %errorlevel% equ 0 (
    call :log_ok Servidor respondendo
    goto :server_ready
)
set /a COUNT+=1
if %COUNT% LSS 30 goto :wait_loop
call :log_warn Timeout aguardando servidor. Tentando abrir mesmo assim...

:server_ready
REM Abre navegador
call :log_info Abrindo navegador em %URL%
start "" "%URL%"

call :log_ok Pronto! A aplicação está rodando em %URL%
call :log_info Feche esta janela para parar o servidor (ou Ctrl+C no terminal do servidor)

REM Mantém janela aberta
pause