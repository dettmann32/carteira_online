'use strict';

function lerCookies(cabecalho) {
  const bruto = typeof cabecalho === 'string' ? cabecalho : '';
  const cookies = {};

  bruto.split(';').forEach((parte) => {
    const indice = parte.indexOf('=');
    if (indice < 0) return;

    const chave = parte.slice(0, indice).trim();
    const valor = parte.slice(indice + 1).trim();
    if (!chave) return;

    try {
      cookies[chave] = decodeURIComponent(valor);
    } catch {
      cookies[chave] = valor;
    }
  });

  return cookies;
}

function cookieSessao(nome, id, maxAgeSegundos) {
  return (
    nome +
    '=' +
    id +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    Math.max(0, Math.floor(maxAgeSegundos))
  );
}

function aplicarCabecalhosSeguros(resposta) {
  resposta.set('Cache-Control', 'no-store');
  resposta.set('X-Content-Type-Options', 'nosniff');
}

function enviarJson(resposta, status, dados, cabecalhosExtras) {
  aplicarCabecalhosSeguros(resposta);
  if (cabecalhosExtras) resposta.set(cabecalhosExtras);
  resposta.status(status).json(dados);
}

function enviarTexto(resposta, status, corpo, tipo = 'text/plain; charset=utf-8') {
  resposta.status(status);
  resposta.type(tipo);
  aplicarCabecalhosSeguros(resposta);
  resposta.send(corpo);
}

function metodoNaoPermitido(resposta, permitidos) {
  resposta.status(405).set('Allow', permitidos).end();
}

function asyncHandler(funcao) {
  return function handler(requisicao, resposta, proximo) {
    Promise.resolve(funcao(requisicao, resposta, proximo)).catch(proximo);
  };
}

module.exports = {
  lerCookies,
  cookieSessao,
  aplicarCabecalhosSeguros,
  enviarJson,
  enviarTexto,
  metodoNaoPermitido,
  asyncHandler
};
