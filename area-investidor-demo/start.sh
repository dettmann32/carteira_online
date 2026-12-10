#!/bin/bash
# start.sh - Inicializador da Área do Investidor B3 para Linux/macOS
# Uso: ./start.sh

set -euo pipefail


PROJECT_DIR="./carteira_online"
PORT=3555
URL="http://localhost:$PORT/minha-carteira/visao-geral/produto/"

# Cores para output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_ok() { echo -e "${GREEN}[OK]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[AVISO]${NC} $*"; }
log_error() { echo -e "${RED}[ERRO]${NC} $*"; }

# Verifica se comando existe
command_exists() { command -v "$1" >/dev/null 2>&1; }

# Detecta gerenciador de pacotes
detect_package_manager() {
    if command_exists apt-get; then echo "apt"; return; fi
    if command_exists dnf; then echo "dnf"; return; fi
    if command_exists yum; then echo "yum"; return; fi
    if command_exists pacman; then echo "pacman"; return; fi
    if command_exists zypper; then echo "zypper"; return; fi
    if command_exists brew; then echo "brew"; return; fi
    echo ""
}


# Instala Node.js via nvm (recomendado) ou gerenciador de pacotes
install_node() {
    log_info "Instalando Node.js..."
    
    # Tenta usar nvm se disponível
    if [ -s "$HOME/.nvm/nvm.sh" ]; then
        source "$HOME/.nvm/nvm.sh"
        nvm install --lts
        nvm use --lts
        log_ok "Node.js instalado via nvm"
        return
    fi
    
    # Tenta instalar nvm
    log_info "Instalando nvm..."
    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
    export NVM_DIR="$HOME/.nvm"
    [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
    nvm install --lts
    nvm use --lts
    log_ok "Node.js instalado via nvm"
}


# Verifica/instala Node.js
if ! command_exists node; then
    log_warn "Node.js não encontrado"
    install_node
else
    NODE_VERSION=$(node --version | sed 's/v//')
    MAJOR_VERSION=$(echo $NODE_VERSION | cut -d. -f1)
    if [ "$MAJOR_VERSION" -lt 22 ]; then
        log_warn "Node.js versão $NODE_VERSION (precisa >= 22)"
        install_node
    else
        log_ok "Node.js encontrado: v$NODE_VERSION"
    fi
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

log_info "Instalando dependências npm..."
npm --prefix "$SCRIPT_DIR" install

log_info "Iniciando servidor na porta $PORT..."
npm --prefix "$SCRIPT_DIR" start &
SERVER_PID=$!


# Aguarda servidor subir
log_info "Aguardando servidor iniciar..."
for i in {1..30}; do
    if curl -s "http://localhost:$PORT" >/dev/null 2>&1; then
        log_ok "Servidor respondendo"
        break
    fi
    sleep 1
done

# Abre navegador
log_info "Abrindo navegador em $URL"
if command_exists xdg-open; then
    xdg-open "$URL" >/dev/null 2>&1 &
elif command_exists open; then
    open "$URL" >/dev/null 2>&1 &
elif command_exists gnome-open; then
    gnome-open "$URL" >/dev/null 2>&1 &
else
    log_warn "Não foi possível abrir o navegador automaticamente. Acesse manualmente: $URL"
fi

log_ok "Pronto! A aplicação está rodando em $URL"
log_info "Pressione Ctrl+C para parar o servidor"

# Mantém script rodando e captura Ctrl+C
trap "kill $SERVER_PID 2>/dev/null; log_info 'Servidor parado'; exit 0" INT TERM
wait $SERVER_PID