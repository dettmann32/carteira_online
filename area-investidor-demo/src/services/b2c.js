'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ErroLogin } = require('../errors');
const {
  atraso,
  localizarChrome,
  esperarArquivo,
  conectarCdp,
  avaliarNoChrome,
  parametrosDeDestino,
  respostaTemCodigo,
  mensagemMfa
} = require('./chrome');
const { criarDescobridorAmbienteB2C } = require('./b3-ambiente');

function base64url(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function criarServicoAutenticacao({
  config,
  ambiente,
  fetchImpl = globalThis.fetch,
  logger = console,
  spawnImpl = spawn,
  fsImpl = fs,
  osImpl = os,
  chrome = {
    localizarChrome,
    esperarArquivo,
    conectarCdp,
    avaliarNoChrome
  }
} = {}) {
  const UA_CHROME = config.uaChrome;
  const descobridor =
    ambiente || criarDescobridorAmbienteB2C({ config, fetchImpl, logger });

  /* Executa o login no Chrome e devolve o `code` emitido pelo B2C. */
  async function autenticarNoChrome(cpf, senha, verifier, b2c) {
    const navegador = chrome.localizarChrome(config);
    if (!navegador) {
      throw new ErroLogin(
        'ambiente',
        'O login da B3 exige o Google Chrome (ou Chromium) instalado nesta máquina. ' +
          'Instale o Chrome ou defina a variável CHROME_PATH.'
      );
    }

    if (typeof WebSocket !== 'function') {
      throw new ErroLogin(
        'ambiente',
        'Esta versão do Node.js não tem WebSocket nativo. Use Node.js 22 ou superior.'
      );
    }

    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64url(crypto.randomBytes(24));
    const nonce = base64url(crypto.randomBytes(24));

    const parametros = new URLSearchParams({
      p: b2c.policy,
      client_id: b2c.clientId,
      response_type: 'code id_token',
      redirect_uri: b2c.redirectUri,
      response_mode: 'query',
      scope: b2c.scope,
      prompt: 'login',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      generationTime: new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'),
      doc_hint: cpf
    });

    const urlAutorizacao = b2c.loginEndpoint + '?' + parametros.toString();

    const perfil = fsImpl.mkdtempSync(path.join(osImpl.tmpdir(), 'b3-login-'));
    const processo = spawnImpl(
      navegador,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-blink-features=AutomationControlled',
        '--remote-debugging-port=0',
        '--remote-allow-origins=*',
        '--user-data-dir=' + perfil,
        '--window-size=1360,1000',
        'about:blank'
      ],
      { stdio: 'ignore' }
    );

    processo.on('error', () => {
      // O timeout de DevToolsActivePort trata a falha de inicialização.
    });

    let cdp = null;
    let destinoFinal = null;
    let statusConfirmacao = null;
    let faseFinal = false;

    try {
      const conteudoPorta = await chrome.esperarArquivo(
        path.join(perfil, 'DevToolsActivePort'),
        25000
      );
      if (!conteudoPorta) {
        throw new ErroLogin('ambiente', 'O Chrome não iniciou a tempo para o login da B3.');
      }

      const porta = Number(String(conteudoPorta).split('\n')[0]);
      if (!porta) {
        throw new ErroLogin('ambiente', 'O Chrome não informou a porta de depuração.');
      }

      const alvos = await (
        await fetchImpl('http://127.0.0.1:' + porta + '/json/list')
      ).json();
      const pagina =
        (alvos || []).find((alvo) => alvo.type === 'page') || (alvos || [])[0];

      if (!pagina || !pagina.webSocketDebuggerUrl) {
        throw new ErroLogin('ambiente', 'O Chrome não abriu a página de login.');
      }

      cdp = await chrome.conectarCdp(pagina.webSocketDebuggerUrl);

      /* O app oficial pode apagar o `code` da URL via JS. A resposta final é
         substituída por uma página vazia para manter o endereço em location.href. */
      cdp.aoReceber((mensagem) => {
        if (mensagem.method !== 'Fetch.requestPaused') return;

        const pedido = mensagem.params || {};
        const url = (pedido.request && pedido.request.url) || '';
        if (!/^https:\/\/www\.investidor\.b3\.com\.br(?:\/|$|\?)/i.test(url)) {
          cdp
            .enviar('Fetch.continueRequest', { requestId: pedido.requestId })
            .catch(() => {});
          return;
        }

        // Antes do confirmed, a página pode prefetchar o app: abortar mantém
        // o navegador na tela do B2C.
        if (!faseFinal) {
          cdp
            .enviar('Fetch.failRequest', {
              requestId: pedido.requestId,
              errorReason: 'Aborted'
            })
            .catch(() => {});
          return;
        }

        const html = Buffer.from(
          '<!DOCTYPE html><html><head><meta charset="utf-8"><title>B3</title></head>' +
            '<body></body></html>',
          'utf8'
        ).toString('base64');

        cdp
          .enviar('Fetch.fulfillRequest', {
            requestId: pedido.requestId,
            responseCode: 200,
            responseHeaders: [
              { name: 'Content-Type', value: 'text/html; charset=utf-8' }
            ],
            body: html
          })
          .catch(() => {});
      });

      // Observa o redirect final com code/error sem bloquear o navegador.
      cdp.aoReceber((mensagem) => {
        if (mensagem.method !== 'Network.responseReceived') return;

        const respostaRede = mensagem.params || {};
        const resposta = respostaRede.response || {};
        const url = String(resposta.url || '');
        if (respostaRede.type !== 'Document') return;

        if (/\/api\/CombinedSigninAndSignup\/confirmed/.test(url)) {
          statusConfirmacao = resposta.status || null;
        }

        if (!/^https:\/\/www\.investidor\.b3\.com\.br(?:\/|$|\?)/i.test(url)) return;
        if (!respostaTemCodigo(url)) return;
        if (!destinoFinal) destinoFinal = url;
      });

      await cdp.enviar('Page.enable');
      await cdp.enviar('Runtime.enable');
      await cdp.enviar('Network.enable');
      await cdp.enviar('Fetch.enable', {
        patterns: [
          {
            urlPattern: 'https://www.investidor.b3.com.br*',
            requestStage: 'Request'
          }
        ]
      });
      await cdp.enviar('Network.setUserAgentOverride', {
        userAgent: UA_CHROME,
        acceptLanguage: 'pt-BR,pt;q=0.9,en;q=0.8',
        platform: 'Win32'
      });

      await cdp.enviar('Page.navigate', { url: urlAutorizacao });

      // Espera a tela de login e o SDK antifraude ficarem prontos.
      const limiteTela = Date.now() + 45000;
      let telaPronta = false;

      while (Date.now() < limiteTela) {
        try {
          telaPronta =
            (await chrome.avaliarNoChrome(
              cdp,
              "typeof window.SETTINGS === 'object' && !!window.SETTINGS && " +
                '!!window.SETTINGS.transId && ' +
                "typeof window.obterSessionTokenDrs === 'function'"
            )) === true;
        } catch {
          telaPronta = false;
        }
        if (telaPronta) break;
        await atraso(250);
      }

      if (!telaPronta) {
        throw new ErroLogin(
          'b2c',
          'A tela de login da B3 não carregou completamente. Tente novamente em instantes.'
        );
      }

      // O session_token e o SelfAsserted precisam sair do MESMO navegador.
      const script =
        '(async function () {' +
        '  var s = window.SETTINGS;' +
        '  var token = "";' +
        '  for (var i = 0; i < 3; i++) {' +
        '    try { token = (await window.obterSessionTokenDrs()) || ""; } catch (e) { token = ""; }' +
        '    if (token && token.indexOf("disabled_sdk_") !== 0) break;' +
        '    await new Promise(function (r) { setTimeout(r, 800); });' +
        '  }' +
        '  if (!token || token.indexOf("disabled_sdk_") === 0) {' +
        '    return { etapa: "antifraude" };' +
        '  }' +
        '  var base = "' +
        b2c.host +
        '" + s.hosts.tenant;' +
        '  var url = base + "/SelfAsserted?tx=" + encodeURIComponent(s.transId) +' +
        '    "&p=" + encodeURIComponent(s.hosts.policy);' +
        '  var corpo = new URLSearchParams();' +
        '  corpo.set("request_type", "RESPONSE");' +
        '  corpo.set("signInName", ' +
        JSON.stringify(cpf) +
        ');' +
        '  corpo.set("password", ' +
        JSON.stringify(senha) +
        ');' +
        '  corpo.set("session_token", token);' +
        '  var resposta = await fetch(url, {' +
        '    method: "POST",' +
        '    credentials: "same-origin",' +
        '    headers: {' +
        '      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",' +
        '      "X-CSRF-TOKEN": s.csrf,' +
        '      "X-Requested-With": "XMLHttpRequest",' +
        '      "Accept": "application/json, text/javascript, */*; q=0.01"' +
        '    },' +
        '    body: corpo.toString()' +
        '  });' +
        '  var texto = await resposta.text();' +
        '  var json = null;' +
        '  try { json = JSON.parse(texto); } catch (e) { json = null; }' +
        '  return {' +
        '    etapa: "selfasserted",' +
        '    http: resposta.status,' +
        '    csrf: resposta.headers.get("x-csrf-token") || "",' +
        '    json: json,' +
        '    texto: texto.slice(0, 1500)' +
        '  };' +
        '})()';

      let resultado;
      try {
        resultado = await chrome.avaliarNoChrome(cdp, script, true);
      } catch {
        throw new ErroLogin(
          'b2c',
          'A B3 interrompeu a etapa de autenticação. Tente novamente em instantes.'
        );
      }

      if (!resultado || resultado.etapa === 'antifraude') {
        throw new ErroLogin(
          'antifraude',
          'O componente antifraude da B3 não liberou o login. Atualize a página e tente novamente.'
        );
      }

      const json = resultado.json;
      const codigoB2C = (json && json.errorCode) || null;
      const mensagemB2C = String((json && json.message) || '');

      if (json && json.status != null && Number(json.status) >= 400) {
        if (
          codigoB2C === 'AADB2C90054' ||
          /senha incorret|invalid username or password/i.test(mensagemB2C)
        ) {
          throw new ErroLogin('credenciais', 'CPF/CNPJ ou senha incorretos', {
            codigoB2C
          });
        }

        if (/AADB2C90075|REST-ClientTriggerAction|REST-GetTransmit/i.test(mensagemB2C)) {
          throw new ErroLogin(
            'antifraude',
            'A B3 recusou a verificação antifraude. Atualize a página, aguarde alguns ' +
              'instantes e tente novamente.',
            { codigoB2C }
          );
        }

        if (/verifica|c[oó]digo|otp|sms|telefone|mfa/i.test(mensagemB2C)) {
          throw new ErroLogin('mfa', mensagemMfa());
        }

        throw new ErroLogin('b2c', mensagemB2C || 'A B3 recusou a autenticação.', {
          codigoB2C
        });
      }

      if (Number(resultado.http) >= 400) {
        throw new ErroLogin(
          'b2c',
          'A B3 rejeitou a autenticação (HTTP ' + resultado.http + ').'
        );
      }

      if (json && Number(json.status) === 200 && json.result === 'false') {
        throw new ErroLogin('credenciais', 'CPF/CNPJ ou senha incorretos.');
      }

      // Confirma o login; a B3 responde com um redirect contendo o code.
      const dadosTela = await chrome.avaliarNoChrome(
        cdp,
        '({ tx: window.SETTINGS.transId, csrf: window.SETTINGS.csrf, ' +
          'tenant: window.SETTINGS.hosts.tenant, policy: window.SETTINGS.hosts.policy })'
      );

      const tenantBase = b2c.host + dadosTela.tenant;
      const policy = dadosTela.policy || b2c.policy;
      const csrfConfirmacao = resultado.csrf || dadosTela.csrf;

      const urlConfirmado =
        tenantBase +
        '/api/CombinedSigninAndSignup/confirmed?' +
        new URLSearchParams({
          rememberMe: 'false',
          csrf_token: csrfConfirmacao,
          tx: dadosTela.tx,
          p: policy
        }).toString();

      faseFinal = true;
      await cdp.enviar('Page.navigate', { url: urlConfirmado });

      const limiteDestino = Date.now() + 60000;
      while (!destinoFinal && Date.now() < limiteDestino) {
        // Com response_mode=fragment o code só aparece em location.href.
        try {
          const href = await chrome.avaliarNoChrome(cdp, 'location.href');
          if (typeof href === 'string' && respostaTemCodigo(href)) destinoFinal = href;
        } catch {
          // Navegação em andamento.
        }
        await atraso(150);
      }

      if (!destinoFinal) {
        let textoPagina = '';
        try {
          textoPagina = String(
            await chrome.avaliarNoChrome(
              cdp,
              'document.body ? document.body.innerText.slice(0, 2000) : ""'
            )
          );
        } catch {
          textoPagina = '';
        }

        if (/verifica|c[oó]digo|otp|sms|telefone/i.test(textoPagina)) {
          throw new ErroLogin('mfa', mensagemMfa());
        }

        const detalheStatus = statusConfirmacao
          ? ' (confirmed HTTP ' + statusConfirmacao + ')'
          : '';
        throw new ErroLogin(
          'b2c',
          'A B3 não concluiu a autenticação' + detalheStatus + '.'
        );
      }

      const parametrosUrl = parametrosDeDestino(destinoFinal);
      const code = parametrosUrl.get('code');
      const erroB2C =
        parametrosUrl.get('error_description') || parametrosUrl.get('error');

      if (!code) {
        let mensagemErro = '';
        if (erroB2C) {
          try {
            mensagemErro = decodeURIComponent(erroB2C);
          } catch {
            mensagemErro = erroB2C;
          }
        }

        if (/AADB2C90054/i.test(mensagemErro)) {
          throw new ErroLogin('credenciais', 'CPF/CNPJ ou senha incorretos.');
        }

        if (/AADB2C90075|REST-ClientTriggerAction/i.test(mensagemErro)) {
          throw new ErroLogin(
            'antifraude',
            'A B3 recusou a verificação antifraude. Atualize a página, aguarde alguns ' +
              'instantes e tente novamente.',
            { codigoB2C: 'AADB2C90075' }
          );
        }

        if (/verifica|c[oó]digo|otp|mfa|phonefactor/i.test(mensagemErro)) {
          throw new ErroLogin('mfa', mensagemMfa());
        }

        throw new ErroLogin(
          'b2c',
          mensagemErro || 'A autenticação não retornou o código de acesso.'
        );
      }

      return { code, policy };
    } catch (erro) {
      if (erro instanceof ErroLogin) throw erro;
      logger.error('[login]', erro && erro.message ? erro.message : erro);
      throw new ErroLogin(
        'b2c',
        'Não foi possível concluir o login da B3. Feche outras janelas do Chrome e tente novamente.'
      );
    } finally {
      if (cdp) cdp.fechar();
      try {
        processo.kill('SIGKILL');
      } catch {
        // Ignora.
      }
      setTimeout(() => {
        try {
          fsImpl.rmSync(perfil, { recursive: true, force: true });
        } catch {
          // O Chrome pode ainda estar liberando os arquivos.
        }
      }, 1000).unref();
    }
  }

  async function autenticarB3(cpf, senha) {
    const b2c = await descobridor.obter();
    const verifier = base64url(crypto.randomBytes(96));
    const login = await autenticarNoChrome(cpf, senha, verifier, b2c);

    // Troca o code pelo access_token; o token fica só no servidor.
    let resposta;
    try {
      resposta = await fetchImpl(
        b2c.tokenEndpoint + '?p=' + encodeURIComponent(login.policy),
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': UA_CHROME,
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8'
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: b2c.clientId,
            scope: b2c.scope,
            code: login.code,
            redirect_uri: b2c.redirectUri,
            code_verifier: verifier
          }).toString(),
          signal: AbortSignal.timeout(30000)
        }
      );
    } catch {
      throw new ErroLogin('rede', 'A conexão foi interrompida ao obter o token da B3.');
    }

    let token = null;
    try {
      token = await resposta.json();
    } catch {
      token = null;
    }

    if (!resposta.ok || !token || !token.access_token) {
      const detalhe =
        (token && (token.error_description || token.error)) || 'HTTP ' + resposta.status;
      throw new ErroLogin(
        'b2c',
        'Não foi possível obter o token de acesso da B3 (' + detalhe + ').'
      );
    }

    return {
      accessToken: token.access_token,
      idToken: token.id_token || '',
      expiresIn: Number(token.expires_in) || 3600
    };
  }

  return { autenticarB3 };
}

module.exports = { criarServicoAutenticacao, base64url };
