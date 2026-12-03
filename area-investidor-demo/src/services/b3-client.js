'use strict';

const crypto = require('node:crypto');
const { ErroApi } = require('../errors');

function criarClienteB3({ config, fetchImpl = globalThis.fetch }) {
  async function apiB3(caminho, token) {
    const url = new URL(caminho, config.b2c.apiGateway);
    url.searchParams.set('cache-guid', crypto.randomUUID());

    let resposta;
    try {
      resposta = await fetchImpl(url.toString(), {
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
          'User-Agent': config.uaChrome,
          Origin: 'https://www.investidor.b3.com.br',
          Referer: 'https://www.investidor.b3.com.br/'
        }
      });
    } catch {
      throw new ErroApi('rede', 'Não foi possível conectar à API da B3.');
    }

    const texto = await resposta.text();

    if (!resposta.ok) {
      const falha = new ErroApi(
        'b3',
        'A API da B3 respondeu HTTP ' +
          resposta.status +
          ' em ' +
          caminho.split('?')[0] +
          '.'
      );
      falha.status = resposta.status;
      falha.corpo = texto.slice(0, 400);
      throw falha;
    }

    try {
      return JSON.parse(texto);
    } catch {
      throw new ErroApi('b3', 'A API da B3 devolveu uma resposta inválida.');
    }
  }

  return { apiB3 };
}

module.exports = { criarClienteB3 };
