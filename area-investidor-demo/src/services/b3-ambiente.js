'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ErroLogin } = require('../errors');
const { URL_AMBIENTE_B3 } = require('../config');

const executarArquivo = promisify(execFile);

function texto(valor) {
  return typeof valor === 'string' ? valor.trim() : '';
}

/**
 * Monta a configuração efetiva do B2C a partir do `environment.json` da B3.
 * Campos vindos da B3 têm prioridade; o restante cai nos padrões do projeto.
 * O `client_id` e o `scope` nunca têm valor fixo: vêm do ambiente (ou de
 * `B3_CLIENT_ID`/`B3_B2C_SCOPE`). Sem eles a configuração é considerada
 * incompleta, em vez de usar um UUID que pode estar desatualizado.
 */
function montarConfiguracaoB2C({ ambiente, padroes = {}, clientId = '' }) {
  const dados = ambiente && typeof ambiente === 'object' ? ambiente : {};

  const configuracao = {
    clientId:
      texto(clientId) || texto(dados.b2cClientId) || texto(padroes.clientId),
    loginEndpoint: texto(dados.b2cLoginEndpoint) || texto(padroes.loginEndpoint),
    tokenEndpoint: texto(dados.b2cTokenEndpoint) || texto(padroes.tokenEndpoint),
    policy: texto(dados.b2cPolicySignIn) || texto(padroes.policy),
    redirectUri: texto(padroes.redirectUri),
    scope: texto(dados.b2cScope) || texto(padroes.scope)
  };

  if (
    !configuracao.clientId ||
    !configuracao.loginEndpoint ||
    !configuracao.tokenEndpoint ||
    !configuracao.policy ||
    !configuracao.redirectUri ||
    !configuracao.scope
  ) {
    return null;
  }

  try {
    configuracao.host = new URL(configuracao.loginEndpoint).origin;
  } catch {
    return null;
  }

  return configuracao;
}

function criarDescobridorAmbienteB2C({
  config,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  logger = console,
  executarImpl = executarArquivo,
  usarCurl = fetchImpl === globalThis.fetch
} = {}) {
  const url = config.urlAmbienteB3 || URL_AMBIENTE_B3;
  const ttlMs = Number(config.ttlAmbienteB3Ms) || 60 * 60 * 1000;

  let cache = null;
  let pendente = null;

  function configuracaoForcada() {
    if (!texto(config.b2cClientId)) return null;

    return montarConfiguracaoB2C({
      ambiente: null,
      padroes: config.b2c,
      clientId: config.b2cClientId
    });
  }

  function configuracaoPadrao() {
    return montarConfiguracaoB2C({
      ambiente: null,
      padroes: config.b2c,
      clientId: config.b2cClientId
    });
  }

  async function buscarComFetch() {
    const resposta = await fetchImpl(url, {
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        'User-Agent': config.uaChrome
      },
      signal: AbortSignal.timeout(15000)
    });

    if (!resposta || !resposta.ok) {
      const erro = new Error('HTTP ' + (resposta ? resposta.status : '?'));
      erro.status = resposta ? resposta.status : 0;
      throw erro;
    }

    return resposta.json();
  }

  /*
   * O Cloudflare da B3 bloqueia o TLS do fetch do Node (HTTP 403), mas libera
   * o curl com o mesmo user-agent. O curl entra só como fallback; quem define
   * B3_CLIENT_ID não precisa de nenhum dos dois.
   */
  async function buscarComCurl() {
    const { stdout } = await executarImpl(
      'curl',
      [
        '-fsS',
        '--compressed',
        '--max-time',
        '20',
        '-A',
        config.uaChrome,
        '-H',
        'Accept: application/json, text/plain, */*',
        '-H',
        'Accept-Language: pt-BR,pt;q=0.9,en;q=0.8',
        url
      ],
      { timeout: 25000, maxBuffer: 2 * 1024 * 1024 }
    );

    return JSON.parse(stdout);
  }

  async function buscarDaB3() {
    let dados = null;
    let erroFetch = null;

    try {
      dados = await buscarComFetch();
    } catch (erro) {
      erroFetch = erro;
    }

    if (!dados && usarCurl) {
      try {
        dados = await buscarComCurl();
        erroFetch = null;
      } catch (erro) {
        if (!erroFetch) erroFetch = erro;
      }
    }

    if (!dados) {
      const padrao = configuracaoPadrao();
      if (padrao) {
        if (erroFetch) {
          logger.warn(
            '[ambiente] Falha ao descobrir environment.json da B3; usando configuração padrão.',
            erroFetch && erroFetch.message ? erroFetch.message : erroFetch
          );
        }
        return padrao;
      }

      if (erroFetch) {
        logger.error(
          '[ambiente]',
          erroFetch && erroFetch.message ? erroFetch.message : erroFetch
        );
      }

      throw new ErroLogin(
        'ambiente',
        'Não foi possível obter a configuração de login da B3. ' +
          'Verifique a conexão ou defina B3_CLIENT_ID manualmente.'
      );
    }

    const configuracao = montarConfiguracaoB2C({
      ambiente: dados,
      padroes: config.b2c,
      clientId: config.b2cClientId
    });

    if (configuracao) return configuracao;

    const padrao = configuracaoPadrao();
    if (padrao) {
      logger.warn('[ambiente] environment.json da B3 veio incompleto; usando configuração padrão.');
      return padrao;
    }

    throw new ErroLogin(
      'ambiente',
      'A configuração de login da B3 veio incompleta. Tente novamente em instantes.'
    );

    return configuracao;
  }

  async function obter() {
    const forcada = configuracaoForcada();
    if (forcada) return forcada;

    if (cache && now() < cache.expiraEm) return cache.valor;
    if (pendente) return pendente;

    pendente = (async () => {
      try {
        const valor = await buscarDaB3();
        cache = { valor, expiraEm: now() + ttlMs };
        return valor;
      } finally {
        pendente = null;
      }
    })();

    return pendente;
  }

  function limparCache() {
    cache = null;
  }

  return { obter, limparCache };
}

module.exports = {
  criarDescobridorAmbienteB2C,
  montarConfiguracaoB2C
};
