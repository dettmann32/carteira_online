'use strict';

const { enviarJson } = require('../lib/http');

function ipDaRequisicao(requisicao) {
  const encaminhado = requisicao.headers['x-forwarded-for'];
  if (encaminhado) return String(encaminhado).split(',')[0].trim();
  return requisicao.socket.remoteAddress || 'desconhecido';
}

function criarLimitadorTentativas({
  max = 8,
  windowMs = 10 * 60 * 1000,
  now = () => Date.now()
} = {}) {
  const tentativas = new Map();

  function podeTentar(requisicao) {
    const ip = ipDaRequisicao(requisicao);
    const agora = now();
    const registro = tentativas.get(ip);

    if (!registro || agora >= registro.reiniciaEm) {
      tentativas.set(ip, { contagem: 1, reiniciaEm: agora + windowMs });
      return true;
    }

    registro.contagem++;
    return registro.contagem <= max;
  }

  function limpar(requisicao) {
    tentativas.delete(ipDaRequisicao(requisicao));
  }

  function limparExpiradas() {
    const agora = now();
    tentativas.forEach((registro, ip) => {
      if (agora >= registro.reiniciaEm) tentativas.delete(ip);
    });
  }

  function middleware(requisicao, resposta, proximo) {
    if (podeTentar(requisicao)) {
      proximo();
      return;
    }

    enviarJson(resposta, 429, {
      erro: 'limite',
      mensagem: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.'
    });
  }

  return { podeTentar, limpar, limparExpiradas, middleware };
}

module.exports = { criarLimitadorTentativas, ipDaRequisicao };
