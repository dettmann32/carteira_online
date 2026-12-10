'use strict';

const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ErroApi } = require('../errors');

const TEMPO_LIMITE_CURL_MS = 25000;

/**
 * Executa o curl recebendo a requisição pela entrada padrão (`--config -`).
 * O token fica apenas no pipe: não aparece na lista de processos nem em
 * arquivos temporários.
 */
function executarCurl(argumentos, entrada) {
  return new Promise((resolve, reject) => {
    const filho = spawn('curl', argumentos, { stdio: ['pipe', 'pipe', 'pipe'] });
    let saida = '';
    let erro = '';
    let encerrado = false;

    const limite = setTimeout(() => {
      encerrado = true;
      filho.kill('SIGKILL');
      reject(new Error('curl excedeu o tempo limite'));
    }, TEMPO_LIMITE_CURL_MS);

    filho.stdout.setEncoding('utf8');
    filho.stderr.setEncoding('utf8');
    filho.stdout.on('data', (trecho) => {
      saida += trecho;
    });
    filho.stderr.on('data', (trecho) => {
      erro += trecho;
    });
    filho.on('error', (falha) => {
      if (encerrado) return;
      encerrado = true;
      clearTimeout(limite);
      reject(falha);
    });
    filho.on('close', (codigo) => {
      if (encerrado) return;
      encerrado = true;
      clearTimeout(limite);
      if (codigo === 0) resolve(saida);
      else reject(new Error(erro.trim() || 'curl saiu com código ' + codigo));
    });

    filho.stdin.on('error', () => {});
    filho.stdin.end(entrada);
  });
}

function escaparConfig(valor) {
  return String(valor).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** Monta o arquivo de configuração do curl (lido da entrada padrão). */
function configuracaoCurl(url, token, config) {
  const linhas = [
    'url = "' + escaparConfig(url) + '"',
    'user-agent = "' + escaparConfig(config.uaChrome) + '"',
    'header = "Authorization: Bearer ' + escaparConfig(token) + '"',
    'header = "Accept: application/json, text/plain, */*"',
    'header = "Accept-Language: pt-BR,pt;q=0.9,en;q=0.8"',
    'header = "Origin: https://www.investidor.b3.com.br"',
    'header = "Referer: https://www.investidor.b3.com.br/"'
  ];

  return linhas.join('\n') + '\n';
}

/**
 * Requisição via curl. Devolve `{ status, texto }` para qualquer resposta
 * HTTP; lança apenas quando o curl não conseguiu falar com o servidor.
 */
async function buscarComCurl(url, token, config) {
  const saida = await executarCurl(
    ['-sS', '--compressed', '--config', '-', '--write-out', '\n%{http_code}'],
    configuracaoCurl(url, token, config)
  );

  const corte = saida.lastIndexOf('\n');
  const status = Number(saida.slice(corte + 1).trim());
  const texto = corte >= 0 ? saida.slice(0, corte) : '';

  if (!Number.isFinite(status)) {
    throw new Error('curl não informou o código HTTP');
  }

  return { status, texto };
}

function criarClienteB3({
  config,
  fetchImpl = globalThis.fetch,
  curlImpl = buscarComCurl,
  usarCurl = fetchImpl === globalThis.fetch
}) {
  async function viaFetch(url, token) {
    let resposta;
    try {
      resposta = await fetchImpl(url, {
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

    return { status: resposta.status, ok: resposta.ok, texto: await resposta.text() };
  }

  async function apiB3(caminho, token) {
    const url = new URL(caminho, config.b2c.apiGateway);
    url.searchParams.set('cache-guid', crypto.randomUUID());

    let resposta = null;
    if (usarCurl) {
      try {
        resposta = await curlImpl(url.toString(), token, config);
      } catch {
        /* curl indisponível: tenta o fetch do Node abaixo */
      }
    }

    if (!resposta) {
      resposta = await viaFetch(url.toString(), token);
    }

    const { status, texto } = resposta;

    if (status < 200 || status >= 300) {
      const falha = new ErroApi(
        'b3',
        'A API da B3 respondeu HTTP ' +
          status +
          ' em ' +
          caminho.split('?')[0] +
          '.'
      );
      falha.status = status;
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
