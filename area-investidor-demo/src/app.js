'use strict';

const express = require('express');
const { carregarConfig } = require('./config');
const { criarRotasApi } = require('./routes/api');
const { criarRotasPaginas } = require('./routes/paginas');
const { ArmazenamentoSessoes } = require('./services/sessions');
const { criarLimitadorTentativas } = require('./middleware/rate-limit');
const { criarServicoAutenticacao } = require('./services/b2c');
const { criarDescobridorAmbienteB2C } = require('./services/b3-ambiente');
const { criarServicoCarteira } = require('./services/b3-dados');
const { criarServicoMercado } = require('./services/mercado');
const { enviarJson } = require('./lib/http');

function criarApp(opcoes = {}) {
  const config = opcoes.config || carregarConfig();
  const logger = opcoes.logger || console;

  const sessions =
    opcoes.sessions || new ArmazenamentoSessoes({ ttlMs: config.ttlSessaoMs });

  const limitador =
    opcoes.limitador ||
    criarLimitadorTentativas({
      max: config.limiteTentativas,
      windowMs: config.janelaTentativasMs
    });

  const ambiente =
    opcoes.ambiente ||
    criarDescobridorAmbienteB2C({ config, logger });
  const autenticacao =
    opcoes.autenticacao ||
    criarServicoAutenticacao({ config, logger, ambiente });
  const carteira = opcoes.carteira || criarServicoCarteira({ config });
  const mercado = opcoes.mercado || criarServicoMercado({ config });

  const app = express();
  app.disable('x-powered-by');

  app.locals.config = config;
  app.locals.servicos = {
    sessions,
    limitador,
    ambiente,
    autenticacao,
    carteira,
    mercado
  };

  app.use(
    '/api',
    criarRotasApi({
      config,
      sessions,
      limitador,
      ambiente,
      autenticacao,
      carteira,
      mercado
    })
  );
  app.use(criarRotasPaginas({ config }));

  app.use((erro, requisicao, resposta, proximo) => {
    if (erro && erro.type === 'entity.parse.failed') {
      enviarJson(resposta, 400, {
        erro: 'requisicao',
        mensagem: 'JSON inválido.'
      });
      return;
    }

    if (erro && erro.type === 'entity.too.large') {
      enviarJson(resposta, 400, {
        erro: 'requisicao',
        mensagem: 'Corpo da requisição muito grande.'
      });
      return;
    }

    logger.error('[erro]', erro && erro.message ? erro.message : erro);

    if (resposta.headersSent) {
      resposta.destroy();
      return;
    }

    enviarJson(resposta, 500, {
      erro: 'interno',
      mensagem: 'Erro interno no servidor local.'
    });
  });

  const limpeza = setInterval(() => {
    sessions.limparExpiradas();
    limitador.limparExpiradas();
    if (typeof mercado.limparCacheExpirado === 'function') {
      mercado.limparCacheExpirado();
    }
  }, config.intervaloLimpezaMs);
  limpeza.unref();
  app.locals.limpeza = limpeza;

  return app;
}

module.exports = { criarApp };
