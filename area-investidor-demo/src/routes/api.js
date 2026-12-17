'use strict';

const express = require('express');
const { ErroApi, ErroLogin, ErroRequisicao } = require('../errors');
const { criarClienteB3 } = require('../services/b3-client');
const {
  lerCookies,
  cookieSessao,
  enviarJson,
  metodoNaoPermitido,
  asyncHandler
} = require('../lib/http');
const { soDigitos, formatarCPF } = require('../lib/numeros');
const { dadosDoIdToken, nomeDoInvestidor } = require('../lib/jwt');

function statusDoErroLogin(erro) {
  switch (erro.tipo) {
    case 'credenciais':
      return 401;
    case 'mfa':
      return 409;
    case 'antifraude':
      return 403;
    case 'ambiente':
      return 503;
    default:
      return 502;
  }
}

function criarRotasApi({
  config,
  sessions,
  limitador,
  ambiente,
  autenticacao,
  carteira,
  mercado
}) {
  const router = express.Router();
  const jsonParser = express.json({
    limit: config.limiteCorpo,
    strict: false,
    type: () => true
  });

  function idDaSessao(requisicao) {
    const cookies = lerCookies(requisicao.headers.cookie);
    return cookies[config.cookieSessao];
  }

  function obterSessao(requisicao) {
    return sessions.obter(idDaSessao(requisicao));
  }

  function responderErroMercado(resposta, erro) {
    if (erro instanceof ErroRequisicao) {
      enviarJson(resposta, erro.status, {
        erro: erro.codigo,
        mensagem: erro.message
      });
      return;
    }

    if (erro instanceof ErroApi) {
      enviarJson(resposta, 502, {
        erro: erro.tipo || 'mercado',
        mensagem: erro.message || 'Falha ao consultar o mercado.'
      });
      return;
    }

    throw erro;
  }

  async function tratarLogin(requisicao, resposta) {
    const corpo =
      requisicao.body && typeof requisicao.body === 'object' ? requisicao.body : {};

    const cpf = soDigitos(corpo.cpf);
    const senha = typeof corpo.senha === 'string' ? corpo.senha : '';

    if (cpf.length !== 11) {
      enviarJson(resposta, 400, {
        erro: 'cpf',
        mensagem: 'Informe um CPF com 11 dígitos.'
      });
      return;
    }

    if (!senha) {
      enviarJson(resposta, 400, {
        erro: 'senha',
        mensagem: 'Informe a sua senha.'
      });
      return;
    }

    if (config.modoFixture) {
      const investidor = {
        nome: 'Investidor Teste',
        documento: formatarCPF(cpf),
        cpf
      };
      const id = sessions.criar('token-de-teste', investidor);

      enviarJson(
        resposta,
        200,
        { ok: true, modoTeste: true, investidor },
        {
          'Set-Cookie': cookieSessao(
            config.cookieSessao,
            id,
            config.ttlSessaoMs / 1000
          )
        }
      );
      return;
    }

    try {
      const resultado = await autenticacao.autenticarB3(cpf, senha);
      const claims = dadosDoIdToken(resultado.idToken);
      const investidor = {
        nome: nomeDoInvestidor(claims),
        documento: formatarCPF(cpf),
        cpf
      };

      const expiraEm = Math.min(
        Date.now() + config.ttlSessaoMs,
        Date.now() + (resultado.expiresIn - 30) * 1000
      );

      const id = sessions.criar(resultado.accessToken, investidor, expiraEm);
      limitador.limpar(requisicao);

      enviarJson(
        resposta,
        200,
        { ok: true, investidor },
        {
          'Set-Cookie': cookieSessao(
            config.cookieSessao,
            id,
            (expiraEm - Date.now()) / 1000
          )
        }
      );
    } catch (erro) {
      if (erro instanceof ErroLogin) {
        enviarJson(resposta, statusDoErroLogin(erro), {
          erro: erro.tipo,
          mensagem: erro.message,
          detalhe: erro.extra
        });
        return;
      }
      throw erro;
    }
  }

  function tratarLogout(requisicao, resposta) {
    sessions.remover(idDaSessao(requisicao));

    enviarJson(
      resposta,
      200,
      { ok: true },
      {
        'Set-Cookie': cookieSessao(config.cookieSessao, '', 0)
      }
    );
  }

  function tratarSessao(requisicao, resposta) {
    const sessao = obterSessao(requisicao);

    if (!sessao) {
      enviarJson(resposta, 200, {
        autenticado: false,
        modoTeste: config.modoFixture
      });
      return;
    }

    enviarJson(resposta, 200, {
      autenticado: true,
      investidor: sessao.investidor,
      modoTeste: config.modoFixture
    });
  }

  async function tratarDados(requisicao, resposta, tipo) {
    const sessao = obterSessao(requisicao);

    if (!sessao) {
      enviarJson(resposta, 401, {
        erro: 'nao_autenticado',
        mensagem: 'Sessão expirada ou inexistente. Entre novamente com CPF e senha.'
      });
      return;
    }

    try {
      const forcar = requisicao.query && (requisicao.query.forcar === '1' || requisicao.query.forcar === 'true');
      const dados = await carteira.obterDados(sessao, { forcar });
      enviarJson(resposta, 200, tipo === 'ativos' ? dados.ativos : dados.carteira);
    } catch (erro) {
      if (!(erro instanceof ErroApi)) throw erro;

      if (erro.status === 401 || erro.status === 403) {
        sessions.remover(sessao.id);
        enviarJson(resposta, 401, {
          erro: 'nao_autenticado',
          mensagem: 'O acesso à API da B3 expirou. Entre novamente.'
        });
        return;
      }

      enviarJson(resposta, 502, {
        erro: erro.tipo,
        mensagem: erro.message
      });
    }
  }

  router.post(
    '/login',
    limitador.middleware,
    jsonParser,
    asyncHandler(tratarLogin)
  );
  router.all('/login', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'POST')
  );

  /*
   * Parâmetros públicos do login da B3. A primeira tela usa esta rota para
   * montar o redirecionamento com o `client_id` atual do ambiente da B3, em
   * vez de carregar um valor fixo no JavaScript.
   */
  router.get(
    '/configuracao-login',
    asyncHandler(async (requisicao, resposta) => {
      try {
        const b2c = await ambiente.obter();
        enviarJson(resposta, 200, {
          p: b2c.policy,
          client_id: b2c.clientId,
          response_type: 'code id_token',
          redirect_uri: b2c.redirectUri,
          response_mode: 'query',
          scope: b2c.scope,
          prompt: 'login'
        });
      } catch (erro) {
        if (erro instanceof ErroLogin) {
          enviarJson(resposta, statusDoErroLogin(erro), {
            erro: erro.tipo,
            mensagem: erro.message
          });
          return;
        }
        throw erro;
      }
    })
  );
  router.all('/configuracao-login', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'GET, HEAD')
  );

  router.post('/logout', tratarLogout);
  router.all('/logout', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'POST')
  );

  router.get('/sessao', tratarSessao);
  router.all('/sessao', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'GET, HEAD')
  );

  for (const caminho of ['/carteira', '/carteira/']) {
    router.get(
      caminho,
      asyncHandler((requisicao, resposta) =>
        tratarDados(requisicao, resposta, 'carteira')
      )
    );
    router.all(caminho, (requisicao, resposta) =>
      metodoNaoPermitido(resposta, 'GET, HEAD')
    );
  }

  for (const caminho of ['/ativos', '/ativos/']) {
    router.get(
      caminho,
      asyncHandler((requisicao, resposta) =>
        tratarDados(requisicao, resposta, 'ativos')
      )
    );
    router.all(caminho, (requisicao, resposta) =>
      metodoNaoPermitido(resposta, 'GET, HEAD')
    );
  }

  /*
   * Proventos da B3 — espelha endpoints do grupo
   * negocio-eventosprovisionados (resumo mensal e extrato por ativo).
   * Exigem sessão autenticada; o token da sessão é repassado à API da B3.
   */
  const CAMINHO_RESUMO_B3 =
    '/negocio-eventosprovisionados/api/extrato-eventos-provisionados/v1/proventos/investidor/resumo';
  const CAMINHO_EXTRATO_B3 =
    '/negocio-eventosprovisionados/api/extrato-eventos-provisionados/v1/proventos/investidor';

  function mesAnoDaRequisicao(requisicao) {
    const mes = Number.parseInt(requisicao.query.mes, 10) || 12;
    const ano = Number.parseInt(requisicao.query.ano, 10) || 2026;
    if (!Number.isFinite(mes) || mes < 1 || mes > 12 || !Number.isFinite(ano) || ano < 1900) {
      throw new ErroRequisicao('parametros_invalidos', 'Informe mes (1-12) e ano validos.');
    }
    return { mes, ano };
  }

  async function consultarProventos(requisicao, resposta, caminhoB3) {
    const sessao = obterSessao(requisicao);

    if (!sessao) {
      enviarJson(resposta, 401, {
        erro: 'nao_autenticado',
        mensagem: 'Sessão expirada ou inexistente. Entre novamente com CPF e senha.'
      });
      return;
    }

    try {
      const { mes, ano } = mesAnoDaRequisicao(requisicao);
      const parametros = new URLSearchParams({ agrupamento: '1', mes: String(mes), ano: String(ano) });
      const cliente = criarClienteB3({ config });
      const dados = await cliente.apiB3(caminhoB3 + '?' + parametros.toString(), sessao.token);
      enviarJson(resposta, 200, dados);
    } catch (erro) {
      responderErroMercado(resposta, erro);
    }
  }

  for (const caminho of ['/proventos/resumo', '/proventos/resumo/']) {
    router.get(
      caminho,
      asyncHandler((requisicao, resposta) =>
        consultarProventos(requisicao, resposta, CAMINHO_RESUMO_B3)
      )
    );
    router.all(caminho, (requisicao, resposta) =>
      metodoNaoPermitido(resposta, 'GET, HEAD')
    );
  }

  for (const caminho of ['/proventos/extrato', '/proventos/extrato/']) {
    router.get(
      caminho,
      asyncHandler((requisicao, resposta) =>
        consultarProventos(requisicao, resposta, CAMINHO_EXTRATO_B3)
      )
    );
    router.all(caminho, (requisicao, resposta) =>
      metodoNaoPermitido(resposta, 'GET, HEAD')
    );
  }

  router.get(
    '/mercado/yahoo',
    asyncHandler(async (requisicao, resposta) => {
      try {
        const forcar = requisicao.query && (requisicao.query.forcar === '1' || requisicao.query.forcar === 'true');
        const dados = await mercado.buscarYahoo({
          ticker: requisicao.query.ticker || '',
          range: requisicao.query.range || '5y',
          interval: requisicao.query.interval || '1d',
          forcar
        });
        enviarJson(resposta, 200, dados);
      } catch (erro) {
        responderErroMercado(resposta, erro);
      }
    })
  );
  router.all('/mercado/yahoo', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'GET, HEAD')
  );

  router.get(
    '/mercado/cdi',
    asyncHandler(async (requisicao, resposta) => {
      try {
        const forcar = requisicao.query && (requisicao.query.forcar === '1' || requisicao.query.forcar === 'true');
        const dados = await mercado.buscarCdi({
          dataInicial: requisicao.query.dataInicial || '',
          dataFinal: requisicao.query.dataFinal || '',
          forcar
        });
        enviarJson(resposta, 200, dados);
      } catch (erro) {
        responderErroMercado(resposta, erro);
      }
    })
  );
  router.all('/mercado/cdi', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'GET, HEAD')
  );

  router.get(
    '/mercado/ifix',
    asyncHandler(async (requisicao, resposta) => {
      try {
        const forcar = requisicao.query && (requisicao.query.forcar === '1' || requisicao.query.forcar === 'true');
        const dados = await mercado.buscarIfix({ anos: requisicao.query.anos, forcar });
        enviarJson(resposta, 200, dados);
      } catch (erro) {
        responderErroMercado(resposta, erro);
      }
    })
  );
  router.all('/mercado/ifix', (requisicao, resposta) =>
    metodoNaoPermitido(resposta, 'GET, HEAD')
  );

  router.use((requisicao, resposta) =>
    enviarJson(resposta, 404, {
      erro: 'rota',
      mensagem: 'Rota de API inexistente.'
    })
  );

  return router;
}

module.exports = { criarRotasApi, statusDoErroLogin };
