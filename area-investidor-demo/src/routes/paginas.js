'use strict';

const path = require('node:path');
const express = require('express');
const { enviarTexto, metodoNaoPermitido } = require('../lib/http');

const PAGINA_404 =
  '<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8">' +
  '<title>404 — Área do Investidor B3</title>' +
  '<body style="font-family:sans-serif;padding:48px;color:#1b2a3d">' +
  '<h1 style="color:#0033a0">Página não encontrada</h1>' +
  '<p>O caminho solicitado não existe neste projeto.</p>' +
  '<p><a href="/login" style="color:#0f5bd7">Voltar ao login</a></p>' +
  '</body></html>';

function criarRotasPaginas({ config }) {
  const router = express.Router();

  function enviarPagina(resposta, absoluto) {
    resposta.set('Cache-Control', 'no-store');
    resposta.set('X-Content-Type-Options', 'nosniff');
    resposta.sendFile(absoluto, (erro) => {
      if (!erro) return;
      if (resposta.headersSent) {
        resposta.destroy();
        return;
      }
      enviarTexto(resposta, 404, PAGINA_404, 'text/html; charset=utf-8');
    });
  }

  router.use((requisicao, resposta, proximo) => {
    if (requisicao.method !== 'GET' && requisicao.method !== 'HEAD') {
      metodoNaoPermitido(resposta, 'GET, HEAD');
      return;
    }
    proximo();
  });

  router.get('/favicon.ico', (requisicao, resposta) => {
    resposta.status(204).end();
  });

  for (const [caminho, destino] of Object.entries(config.redirecionamentos)) {
    router.get(caminho, (requisicao, resposta) => {
      resposta.redirect(302, destino);
    });
  }

  for (const [caminho, relativo] of Object.entries(config.rotas)) {
    const absoluto = path.join(config.raiz, relativo);
    router.get(caminho, (requisicao, resposta) => {
      enviarPagina(resposta, absoluto);
    });
  }

  for (const diretorio of config.diretoriosEstaticos) {
    router.use(
      '/' + diretorio,
      express.static(path.join(config.raiz, diretorio), {
        dotfiles: 'ignore',
        fallthrough: true,
        redirect: true,
        setHeaders(resposta) {
          resposta.set('Cache-Control', 'no-store');
          resposta.set('X-Content-Type-Options', 'nosniff');
        }
      })
    );
  }

  router.use((requisicao, resposta) => {
    enviarTexto(resposta, 404, PAGINA_404, 'text/html; charset=utf-8');
  });

  return router;
}

module.exports = { criarRotasPaginas, PAGINA_404 };
