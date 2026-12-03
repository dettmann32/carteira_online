/* ==========================================================================
   Servidor local — Área do Investidor B3
   --------------------------------------------------------------------------
   Serve os arquivos estáticos, as rotas limpas e faz a ponte com a API real
   da B3:

     POST /api/login    recebe { cpf, senha }, autentica no Azure AD B2C
                        em um Chrome headless (inclui o antifraude) e guarda
                        o access_token SOMENTE em memória.
     POST /api/logout   encerra a sessão local.
     GET  /api/sessao   informa se há sessão ativa (sem expor o token).
     GET  /api/carteira resumo/gráficos reais da carteira.
     GET  /api/ativos   posições reais da carteira.

   O token nunca é enviado ao navegador: o browser recebe apenas um cookie
   de sessão HttpOnly. A senha é usada uma única vez, em memória, e nunca é
   gravada em disco ou em log.

   Modo de testes de layout (desligado por padrão):
     B3_FIXTURES=1 node server.js
   Nesse modo as rotas /api/* devolvem fixtures de testes/fixtures para que
   os testes automatizados de interface rodem sem credenciais. O fluxo
   normal (sem a variável) usa exclusivamente a API real da B3.
   ========================================================================== */

'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var os = require('os');
var spawn = require('child_process').spawn;

var RAIZ = __dirname;
var PORTA = Number(process.env.PORT) || 3000;
var MODO_FIXTURE = process.env.B3_FIXTURES === '1';

/* ------------------------------------------------------- Azure AD B2C (B3) */

var B2C = {
  host: 'https://b3investidor.b2clogin.com',
  tenant: 'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com',
  authorize: 'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/authorize',
  token: 'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/token',
  policy: 'B2C_1A_SIGN_IN',
  clientId: '711b0677-3672-4464-b183-76734fb21907',
  redirectUri: 'https://www.investidor.b3.com.br',
  scope: 'openid https://b3Investidor.onmicrosoft.com/802348e6-6f23-4d99-9445-45836861cdf4/Read.All',
  apiGateway: 'https://investidor.b3.com.br/'
};

var UA_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

var COOKIE_SESSAO = 'b3i_sessao';
var TTL_SESSAO_MS = 8 * 60 * 60 * 1000;
var TTL_CACHE_MS = 30 * 1000;

/* ------------------------------------------------------- tipos de arquivo */

var TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8'
};

var ROTAS = {
  '/login': 'login/index.html',
  '/login/': 'login/index.html',
  '/login2': 'login2/index.html',
  '/login2/': 'login2/index.html',
  '/minha-carteira/visao-geral/produto': 'minha-carteira/visao-geral/produto/index.html',
  '/minha-carteira/visao-geral/produto/': 'minha-carteira/visao-geral/produto/index.html',
  '/estatisticas': 'estaticas/index.html',
};

var REDIRECIONAMENTOS = {
  '/': '/login',
  '/login2/index.html': '/login2',
  '/login/index.html': '/login',
  '/minha-carteira': '/minha-carteira/visao-geral/produto',
  '/minha-carteira/': '/minha-carteira/visao-geral/produto',
  '/minha-carteira/visao-geral': '/minha-carteira/visao-geral/produto'
};

/* ------------------------------------------------------------ erros típicos */

function ErroLogin(tipo, mensagem, extra) {
  this.name = 'ErroLogin';
  this.tipo = tipo;
  this.message = mensagem;
  this.extra = extra || null;
}
ErroLogin.prototype = Object.create(Error.prototype);

function ErroApi(tipo, mensagem) {
  this.name = 'ErroApi';
  this.tipo = tipo;
  this.message = mensagem;
  this.status = 0;
}
ErroApi.prototype = Object.create(Error.prototype);

/* --------------------------------------------------------------- utilidades */

function enviarJson(resposta, status, dados, cabecalhosExtras) {
  var corpo = JSON.stringify(dados);
  var cabecalhos = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(corpo),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  };
  if (cabecalhosExtras) {
    Object.keys(cabecalhosExtras).forEach(function (chave) {
      cabecalhos[chave] = cabecalhosExtras[chave];
    });
  }
  resposta.writeHead(status, cabecalhos);
  resposta.end(corpo);
}

function enviarTexto(resposta, status, corpo, tipo) {
  resposta.writeHead(status, {
    'Content-Type': tipo || 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  resposta.end(corpo);
}

function soDigitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D+/g, '');
}

function formatarCPF(valor) {
  var d = soDigitos(valor).slice(0, 11);
  if (d.length !== 11) return d;
  return d.slice(0, 3) + '.' + d.slice(3, 6) + '.' + d.slice(6, 9) + '-' + d.slice(9);
}

function base64url(buffer) {
  return Buffer.from(buffer)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Converte números no formato brasileiro ("R$ 1.234,56", "47,68%", "-3,2")
 * e também números/strings já normalizados ("1234.56").
 */
function numeroBR(valor) {
  if (typeof valor === 'number') return isFinite(valor) ? valor : 0;
  if (valor == null) return 0;

  var limpo = String(valor).replace(/[^\d,.-]/g, '');
  if (!limpo) return 0;

  var negativo = limpo.indexOf('-') !== -1;
  limpo = limpo.replace(/-/g, '');

  if (limpo.indexOf(',') !== -1) {
    limpo = limpo.replace(/\./g, '').replace(',', '.');
  }

  var numero = Number(limpo);
  if (!isFinite(numero)) return 0;
  return negativo ? -numero : numero;
}

function lerCookies(requisicao) {
  var bruto = requisicao.headers.cookie || '';
  var cookies = {};
  bruto.split(';').forEach(function (parte) {
    var indice = parte.indexOf('=');
    if (indice < 0) return;
    var chave = parte.slice(0, indice).trim();
    var valor = parte.slice(indice + 1).trim();
    if (!chave) return;
    try {
      cookies[chave] = decodeURIComponent(valor);
    } catch (erro) {
      cookies[chave] = valor;
    }
  });
  return cookies;
}

function lerCorpoJson(requisicao) {
  return new Promise(function (resolver, rejeitar) {
    var partes = [];
    var total = 0;

    requisicao.on('data', function (pedaco) {
      total += pedaco.length;
      if (total > 16 * 1024) {
        rejeitar(new Error('Corpo da requisição muito grande.'));
        requisicao.destroy();
        return;
      }
      partes.push(pedaco);
    });

    requisicao.on('end', function () {
      if (!partes.length) {
        resolver({});
        return;
      }
      try {
        resolver(JSON.parse(Buffer.concat(partes).toString('utf8')));
      } catch (erro) {
        rejeitar(new Error('JSON inválido.'));
      }
    });

    requisicao.on('error', rejeitar);
  });
}

/**
 * Extrai um objeto JSON de um HTML a partir de um marcador, equilibrando
 * chaves e respeitando strings (o HTML do B2C é grande e cheio de `};`).
 */
function extrairObjeto(html, marcador) {
  var inicio = html.indexOf(marcador);
  if (inicio < 0) return null;

  var abre = html.indexOf('{', inicio + marcador.length);
  if (abre < 0) return null;

  var profundidade = 0;
  var dentroDeString = false;
  var escapado = false;

  for (var i = abre; i < html.length; i++) {
    var caractere = html[i];

    if (dentroDeString) {
      if (escapado) escapado = false;
      else if (caractere === '\\') escapado = true;
      else if (caractere === '"') dentroDeString = false;
      continue;
    }

    if (caractere === '"') {
      dentroDeString = true;
    } else if (caractere === '{') {
      profundidade++;
    } else if (caractere === '}') {
      profundidade--;
      if (profundidade === 0) {
        try {
          return JSON.parse(html.slice(abre, i + 1));
        } catch (erro) {
          return null;
        }
      }
    }
  }

  return null;
}

function dadosDoIdToken(idToken) {
  try {
    var parte = String(idToken).split('.')[1];
    if (!parte) return {};
    var json = Buffer.from(
      parte.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8');
    return JSON.parse(json);
  } catch (erro) {
    return {};
  }
}

function nomeDoInvestidor(claims) {
  if (!claims) return 'Investidor';
  if (claims.name) return String(claims.name);
  var partes = [claims.given_name, claims.family_name].filter(Boolean);
  if (partes.length) return partes.join(' ');
  return 'Investidor';
}

/* ------------------------------------------------------- cliente HTTP + jar */

function criarJar() {
  var cookies = new Map();
  return {
    guardar: function (resposta) {
      var lista =
        typeof resposta.headers.getSetCookie === 'function'
          ? resposta.headers.getSetCookie()
          : [];
      if (!lista || !lista.length) {
        var simples = resposta.headers.get('set-cookie');
        if (simples) lista = [simples];
      }
      lista.forEach(function (bruto) {
        var par = String(bruto).split(';')[0];
        var indice = par.indexOf('=');
        if (indice > 0) {
          cookies.set(par.slice(0, indice).trim(), par.slice(indice + 1).trim());
        }
      });
    },
    cabecalho: function () {
      return Array.from(cookies.entries())
        .map(function (par) {
          return par[0] + '=' + par[1];
        })
        .join('; ');
    },
    vazio: function () {
      return cookies.size === 0;
    }
  };
}

async function requisitar(url, opcoes, jar) {
  var cabecalhos = Object.assign(
    {
      'User-Agent': UA_CHROME,
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8'
    },
    opcoes.headers || {}
  );

  if (jar && !jar.vazio() && !cabecalhos.Cookie) {
    cabecalhos.Cookie = jar.cabecalho();
  }

  var resposta = await fetch(
    url,
    Object.assign({}, opcoes, { headers: cabecalhos, redirect: 'manual' })
  );

  if (jar) jar.guardar(resposta);
  return resposta;
}

/* ==========================================================================
   Login real da B3 (Azure AD B2C + Transmit Security)
   --------------------------------------------------------------------------
   O B2C da B3 protege o login com um passo antifraude (Transmit Security).
   Esse passo exige um `session_token` gerado pelo SDK JavaScript DENTRO da
   página de login. Sem ele o B2C responde AADB2C90075 no passo
   REST-ClientTriggerAction, mesmo com a senha correta.

   Por isso o CPF/senha são preenchidos e o SelfAsserted é enviado dentro de
   um Chrome headless (o mesmo navegador que gerou o session_token). O `code`
   devolvido pela B3 é capturado antes do redirecionamento ao site oficial e
   trocado pelo token no servidor. A senha só existe em memória, nunca em
   disco ou em log.
   ========================================================================== */

var CAMINHOS_CHROME = [
  process.env.CHROME_PATH,
  process.env.CHROME_BIN,
  '/usr/bin/google-chrome-stable',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
];

function localizarChrome() {
  for (var i = 0; i < CAMINHOS_CHROME.length; i++) {
    var caminho = CAMINHOS_CHROME[i];
    if (caminho && fs.existsSync(caminho)) return caminho;
  }
  return null;
}

function atraso(ms) {
  return new Promise(function (resolver) {
    setTimeout(resolver, ms);
  });
}

async function esperarArquivo(caminho, limiteMs) {
  var inicio = Date.now();
  while (Date.now() - inicio < limiteMs) {
    try {
      var conteudo = fs.readFileSync(caminho, 'utf8');
      if (conteudo) return conteudo;
    } catch (erro) {
      /* o arquivo ainda não foi criado */
    }
    await atraso(100);
  }
  return null;
}

/* Cliente mínimo do Chrome DevTools Protocol (CDP) via WebSocket. */
function conectarCdp(url) {
  return new Promise(function (resolver, rejeitar) {
    var ws;
    try {
      ws = new WebSocket(url);
    } catch (erro) {
      rejeitar(new Error('Não foi possível abrir o canal com o Chrome.'));
      return;
    }

    var sequencia = 0;
    var pendentes = new Map();
    var ouvintes = [];
    var aberto = false;

    var api = {
      enviar: function (metodo, parametros) {
        return new Promise(function (res, rej) {
          if (!aberto) {
            rej(new Error('O canal com o Chrome não está aberto.'));
            return;
          }
          var id = ++sequencia;
          pendentes.set(id, { resolver: res, rejeitar: rej });
          ws.send(JSON.stringify({ id: id, method: metodo, params: parametros || {} }));
        });
      },
      aoReceber: function (funcao) {
        ouvintes.push(funcao);
      },
      fechar: function () {
        aberto = false;
        try {
          ws.close();
        } catch (erro) {
          /* ignora */
        }
      }
    };

    ws.addEventListener('open', function () {
      aberto = true;
      resolver(api);
    });

    ws.addEventListener('error', function () {
      if (!aberto) rejeitar(new Error('Falha na conexão com o Chrome.'));
    });

    ws.addEventListener('close', function () {
      aberto = false;
      pendentes.forEach(function (pendente) {
        pendente.rejeitar(new Error('O Chrome encerrou a conexão.'));
      });
      pendentes.clear();
    });

    ws.addEventListener('message', function (evento) {
      var mensagem;
      try {
        mensagem = JSON.parse(evento.data);
      } catch (erro) {
        return;
      }

      if (mensagem.id && pendentes.has(mensagem.id)) {
        var pendente = pendentes.get(mensagem.id);
        pendentes.delete(mensagem.id);
        if (mensagem.error) pendente.rejeitar(new Error(JSON.stringify(mensagem.error)));
        else pendente.resolver(mensagem.result);
        return;
      }

      if (mensagem.method) {
        ouvintes.forEach(function (funcao) {
          try {
            funcao(mensagem);
          } catch (erro) {
            /* um ouvinte com problema não derruba o login */
          }
        });
      }
    });
  });
}

async function avaliarNoChrome(cdp, expressao, aguardarPromessa) {
  var resultado = await cdp.enviar('Runtime.evaluate', {
    expression: expressao,
    returnByValue: true,
    awaitPromise: !!aguardarPromessa,
    userGesture: true
  });

  if (resultado && resultado.exceptionDetails) {
    var detalhe = resultado.exceptionDetails;
    var descricao =
      (detalhe.exception && (detalhe.exception.description || detalhe.exception.value)) ||
      detalhe.text ||
      'erro na página de login';
    var erro = new Error(String(descricao));
    erro.daPagina = true;
    throw erro;
  }

  return resultado && resultado.result ? resultado.result.value : undefined;
}

/* O B2C responde em `code id_token`; dependendo da política o `code` vem na
   query OU no fragmento (#), então os dois são lidos. */
function parametrosDeDestino(url) {
  var destino = new URL(url);
  var consulta = destino.search.replace(/^\?/, '');
  var fragmento = destino.hash.replace(/^#/, '');
  return new URLSearchParams([consulta, fragmento].filter(Boolean).join('&'));
}

function respostaTemCodigo(url) {
  return /[#?&](code|error|error_description)=/.test(url);
}

function mensagemMfa() {
  return (
    'Sua conta exige uma verificação adicional (MFA/código). ' +
    'Conclua essa etapa no site oficial da B3 e tente novamente.'
  );
}

/* Executa o login no Chrome e devolve o `code` emitido pelo B2C. */
async function autenticarNoChrome(cpf, senha, verifier) {
  var navegador = localizarChrome();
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

  var challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  var state = base64url(crypto.randomBytes(24));
  var nonce = base64url(crypto.randomBytes(24));

  var parametros = new URLSearchParams({
    p: B2C.policy,
    client_id: B2C.clientId,
    response_type: 'code id_token',
    redirect_uri: B2C.redirectUri,
    response_mode: 'query',
    scope: B2C.scope,
    prompt: 'login',
    state: state,
    nonce: nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    generationTime: new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'),
    doc_hint: cpf
  });

  var urlAutorizacao = B2C.authorize + '?' + parametros.toString();

  var perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'b3-login-'));
  var processo = spawn(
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

  processo.on('error', function () {
    /* o timeout de DevToolsActivePort trata a falha de inicialização */
  });

  var cdp = null;
  var destinoFinal = null;
  var statusConfirmacao = null;
  var faseFinal = false;

  try {
    var conteudoPorta = await esperarArquivo(path.join(perfil, 'DevToolsActivePort'), 25000);
    if (!conteudoPorta) {
      throw new ErroLogin('ambiente', 'O Chrome não iniciou a tempo para o login da B3.');
    }

    var porta = Number(String(conteudoPorta).split('\n')[0]);
    if (!porta) {
      throw new ErroLogin('ambiente', 'O Chrome não informou a porta de depuração.');
    }

    var alvos = await (
      await fetch('http://127.0.0.1:' + porta + '/json/list')
    ).json();
    var pagina =
      (alvos || []).filter(function (alvo) {
        return alvo.type === 'page';
      })[0] || (alvos || [])[0];

    if (!pagina || !pagina.webSocketDebuggerUrl) {
      throw new ErroLogin('ambiente', 'O Chrome não abriu a página de login.');
    }

    cdp = await conectarCdp(pagina.webSocketDebuggerUrl);

    /* O app oficial pode apagar o `code` da URL via JS. Por isso a resposta
       final é substituída por uma página vazia: o endereço (com query ou
       fragmento) continua em location.href para o servidor ler. */
    cdp.aoReceber(function (mensagem) {
      if (mensagem.method !== 'Fetch.requestPaused') return;
      var pedido = mensagem.params || {};
      var url = (pedido.request && pedido.request.url) || '';
      if (!/^https:\/\/www\.investidor\.b3\.com\.br(?:\/|$|\?)/i.test(url)) {
        cdp.enviar('Fetch.continueRequest', { requestId: pedido.requestId }).catch(function () {});
        return;
      }

      /* Antes do `confirmed`, a página de login pode prefetchar o app: abortar
         essa navegação mantém o navegador na tela do B2C. */
      if (!faseFinal) {
        cdp
          .enviar('Fetch.failRequest', {
            requestId: pedido.requestId,
            errorReason: 'Aborted'
          })
          .catch(function () {});
        return;
      }

      var html = Buffer.from(
        '<!DOCTYPE html><html><head><meta charset="utf-8"><title>B3</title></head>' +
          '<body></body></html>',
        'utf8'
      ).toString('base64');
      cdp
        .enviar('Fetch.fulfillRequest', {
          requestId: pedido.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: html
        })
        .catch(function () {});
    });

    /* Observa o redirect final com code/error, sem bloquear o fluxo do navegador. */
    cdp.aoReceber(function (mensagem) {
      if (mensagem.method !== 'Network.responseReceived') return;
      var respostaRede = mensagem.params || {};
      var resposta = respostaRede.response || {};
      var tipo = respostaRede.type;
      var url = String(resposta.url || '');
      if (tipo !== 'Document') return;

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
        { urlPattern: 'https://www.investidor.b3.com.br*', requestStage: 'Request' }
      ]
    });
    await cdp.enviar('Network.setUserAgentOverride', {
      userAgent: UA_CHROME,
      acceptLanguage: 'pt-BR,pt;q=0.9,en;q=0.8',
      platform: 'Win32'
    });

    await cdp.enviar('Page.navigate', { url: urlAutorizacao });

    /* Espera a tela de login e o SDK antifraude ficarem prontos. */
    var limiteTela = Date.now() + 45000;
    var telaPronta = false;

    while (Date.now() < limiteTela) {
      try {
        telaPronta =
          (await avaliarNoChrome(
            cdp,
            "typeof window.SETTINGS === 'object' && !!window.SETTINGS && " +
              "!!window.SETTINGS.transId && " +
              "typeof window.obterSessionTokenDrs === 'function'"
          )) === true;
      } catch (erro) {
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

    /* O session_token e o SelfAsserted precisam sair do MESMO navegador. */
    var script =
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
      '  var base = "' + B2C.host + '" + s.hosts.tenant;' +
      '  var url = base + "/SelfAsserted?tx=" + encodeURIComponent(s.transId) +' +
      '    "&p=" + encodeURIComponent(s.hosts.policy);' +
      '  var corpo = new URLSearchParams();' +
      '  corpo.set("request_type", "RESPONSE");' +
      '  corpo.set("signInName", ' + JSON.stringify(cpf) + ');' +
      '  corpo.set("password", ' + JSON.stringify(senha) + ');' +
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

    var resultado;
    try {
      resultado = await avaliarNoChrome(cdp, script, true);
    } catch (erro) {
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

    var json = resultado.json;
    var codigoB2C = (json && json.errorCode) || null;
    var mensagemB2C = String((json && json.message) || '');

    if (json && json.status != null && Number(json.status) >= 400) {
      if (
        codigoB2C === 'AADB2C90054' ||
        /senha incorret|invalid username or password/i.test(mensagemB2C)
      ) {
        throw new ErroLogin('credenciais', 'CPF/CNPJ ou senha incorretos', {
          codigoB2C: codigoB2C
        });
      }

      if (/AADB2C90075|REST-ClientTriggerAction|REST-GetTransmit/i.test(mensagemB2C)) {
        throw new ErroLogin(
          'antifraude',
          'A B3 recusou a verificação antifraude. Atualize a página, aguarde alguns ' +
            'instantes e tente novamente.',
          { codigoB2C: codigoB2C }
        );
      }

      if (/verifica|c[oó]digo|otp|sms|telefone|mfa/i.test(mensagemB2C)) {
        throw new ErroLogin('mfa', mensagemMfa());
      }

      throw new ErroLogin('b2c', mensagemB2C || 'A B3 recusou a autenticação.', {
        codigoB2C: codigoB2C
      });
    }

    if (Number(resultado.http) >= 400) {
      throw new ErroLogin('b2c', 'A B3 rejeitou a autenticação (HTTP ' + resultado.http + ').');
    }

    if (json && Number(json.status) === 200 && json.result === 'false') {
      throw new ErroLogin('credenciais', 'CPF/CNPJ ou senha incorretos.');
    }

    /* 3) confirma o login; a B3 responde com um redirect contendo o code. */
    var dadosTela = await avaliarNoChrome(
      cdp,
      '({ tx: window.SETTINGS.transId, csrf: window.SETTINGS.csrf, ' +
        'tenant: window.SETTINGS.hosts.tenant, policy: window.SETTINGS.hosts.policy })'
    );

    var tenantBase = B2C.host + dadosTela.tenant;
    var policy = dadosTela.policy || B2C.policy;
    var csrfConfirmacao = resultado.csrf || dadosTela.csrf;

    var urlConfirmado =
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

    var limiteDestino = Date.now() + 60000;
    while (!destinoFinal && Date.now() < limiteDestino) {
      /* Se o B2C usar response_mode=fragment, o code só aparece em location.href
         (os eventos de rede não incluem o fragmento). */
      try {
        var href = await avaliarNoChrome(cdp, 'location.href');
        if (typeof href === 'string' && respostaTemCodigo(href)) destinoFinal = href;
      } catch (erro) {
        /* navegação em andamento */
      }
      await atraso(150);
    }

    if (!destinoFinal) {
      var textoPagina = '';
      try {
        textoPagina = String(
          await avaliarNoChrome(
            cdp,
            'document.body ? document.body.innerText.slice(0, 2000) : ""'
          )
        );
      } catch (erro) {
        textoPagina = '';
      }

      if (/verifica|c[oó]digo|otp|sms|telefone/i.test(textoPagina)) {
        throw new ErroLogin('mfa', mensagemMfa());
      }

      var detalheStatus = statusConfirmacao
        ? ' (confirmed HTTP ' + statusConfirmacao + ')'
        : '';
      throw new ErroLogin(
        'b2c',
        'A B3 não concluiu a autenticação' + detalheStatus + '.'
      );
    }

    var parametrosUrl = parametrosDeDestino(destinoFinal);
    var code = parametrosUrl.get('code');
    var erroB2C =
      parametrosUrl.get('error_description') || parametrosUrl.get('error');

    if (!code) {
      var mensagemErro = '';
      if (erroB2C) {
        try {
          mensagemErro = decodeURIComponent(erroB2C);
        } catch (erro) {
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

    return { code: code, policy: policy };
  } catch (erro) {
    if (erro instanceof ErroLogin) throw erro;
    console.error('[login]', erro && erro.message ? erro.message : erro);
    throw new ErroLogin(
      'b2c',
      'Não foi possível concluir o login da B3. Feche outras janelas do Chrome e tente novamente.'
    );
  } finally {
    if (cdp) cdp.fechar();
    try {
      processo.kill('SIGKILL');
    } catch (erro) {
      /* ignora */
    }
    setTimeout(function () {
      try {
        fs.rmSync(perfil, { recursive: true, force: true });
      } catch (erro) {
        /* o Chrome pode ainda estar liberando os arquivos */
      }
    }, 1000).unref();
  }
}

async function autenticarB3(cpf, senha) {
  var verifier = base64url(crypto.randomBytes(96));
  var login = await autenticarNoChrome(cpf, senha, verifier);

  /* 4) troca o code pelo access_token (o token fica só no servidor) */
  var resposta;
  try {
    resposta = await fetch(B2C.token + '?p=' + encodeURIComponent(login.policy), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA_CHROME,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8'
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: B2C.clientId,
        scope: B2C.scope,
        code: login.code,
        redirect_uri: B2C.redirectUri,
        code_verifier: verifier
      }).toString(),
      signal: AbortSignal.timeout(30000)
    });
  } catch (erro) {
    throw new ErroLogin('rede', 'A conexão foi interrompida ao obter o token da B3.');
  }

  var token = null;
  try {
    token = await resposta.json();
  } catch (erro) {
    token = null;
  }

  if (!resposta.ok || !token || !token.access_token) {
    var detalhe =
      (token && (token.error_description || token.error)) || 'HTTP ' + resposta.status;
    throw new ErroLogin('b2c', 'Não foi possível obter o token de acesso da B3 (' + detalhe + ').');
  }

  return {
    accessToken: token.access_token,
    idToken: token.id_token || '',
    expiresIn: Number(token.expires_in) || 3600
  };
}

/* ==========================================================================
   Sessões locais (token apenas em memória)
   ========================================================================== */

var sessoes = new Map();

function criarSessao(accessToken, investidor, expiraEm) {
  var id = crypto.randomBytes(32).toString('base64url');
  sessoes.set(id, {
    id: id,
    token: accessToken,
    investidor: investidor,
    expiraEm: expiraEm,
    cache: null
  });
  return id;
}

function obterSessao(requisicao) {
  var cookies = lerCookies(requisicao);
  var id = cookies[COOKIE_SESSAO];
  if (!id) return null;

  var sessao = sessoes.get(id);
  if (!sessao) return null;

  if (Date.now() >= sessao.expiraEm) {
    sessoes.delete(id);
    return null;
  }

  return sessao;
}

function cookieSessao(id, maxAgeSegundos) {
  return (
    COOKIE_SESSAO +
    '=' +
    id +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
    Math.max(0, Math.floor(maxAgeSegundos))
  );
}

setInterval(function () {
  var agora = Date.now();
  sessoes.forEach(function (sessao, id) {
    if (agora >= sessao.expiraEm) sessoes.delete(id);
  });
}, 10 * 60 * 1000).unref();

/* ------------------------------------------------------- limite de tentativas */

var tentativas = new Map();
var LIMITE_TENTATIVAS = 8;
var JANELA_TENTATIVAS_MS = 10 * 60 * 1000;

function ipDaRequisicao(requisicao) {
  var encaminhado = requisicao.headers['x-forwarded-for'];
  if (encaminhado) return String(encaminhado).split(',')[0].trim();
  return requisicao.socket.remoteAddress || 'desconhecido';
}

function podeTentar(requisicao) {
  var ip = ipDaRequisicao(requisicao);
  var agora = Date.now();
  var registro = tentativas.get(ip);

  if (!registro || agora >= registro.reiniciaEm) {
    tentativas.set(ip, { contagem: 1, reiniciaEm: agora + JANELA_TENTATIVAS_MS });
    return true;
  }

  registro.contagem++;
  if (registro.contagem > LIMITE_TENTATIVAS) return false;
  return true;
}

function limparTentativas(requisicao) {
  tentativas.delete(ipDaRequisicao(requisicao));
}

/* ==========================================================================
   API real da B3
   ========================================================================== */

async function apiB3(caminho, token) {
  var url = new URL(caminho, B2C.apiGateway);
  url.searchParams.set('cache-guid', crypto.randomUUID());

  var resposta;
  try {
    resposta = await fetch(url.toString(), {
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        'User-Agent': UA_CHROME,
        Origin: 'https://www.investidor.b3.com.br',
        Referer: 'https://www.investidor.b3.com.br/'
      }
    });
  } catch (erro) {
    throw new ErroApi('rede', 'Não foi possível conectar à API da B3.');
  }

  var texto = await resposta.text();

  if (!resposta.ok) {
    var falha = new ErroApi(
      'b3',
      'A API da B3 respondeu HTTP ' + resposta.status + ' em ' + caminho.split('?')[0] + '.'
    );
    falha.status = resposta.status;
    falha.corpo = texto.slice(0, 400);
    throw falha;
  }

  try {
    return JSON.parse(texto);
  } catch (erro) {
    throw new ErroApi('b3', 'A API da B3 devolveu uma resposta inválida.');
  }
}

function desembrulhar(resultado) {
  if (!resultado || resultado.status !== 'fulfilled') return null;
  var corpo = resultado.value;
  if (corpo && Object.prototype.hasOwnProperty.call(corpo, 'data')) return corpo.data;
  return corpo;
}

function valorDoItem(item) {
  var candidatos = [
    item.valorTotal,
    item.valor,
    item.valorTotalProduto,
    item.valorTotalFormatado,
    item.valorFormatado
  ];

  var i;
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'number' && isFinite(candidatos[i])) return candidatos[i];
  }
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'string' && candidatos[i].trim()) {
      var numero = numeroBR(candidatos[i]);
      if (numero) return numero;
    }
  }
  return 0;
}

function quantidadeDoItem(item) {
  var candidatos = [
    item.quantidade,
    item.quantidadeTotal,
    item.quantidadeDisponivel,
    item.quantidadeCustodia,
    item.quantidadeAtivo,
    item.quantidadeCotas,
    item.quantidadeCota,
    item.quantidadeFormatada,
    item.qtde,
    item.qtd
  ];

  var i;
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'number' && isFinite(candidatos[i])) return candidatos[i];
  }
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'string' && candidatos[i].trim()) {
      var numero = numeroBR(candidatos[i]);
      if (numero) return numero;
    }
  }
  return 0;
}

function custoDoItem(item) {
  var candidatos = [
    item.valorCusto,
    item.valorAplicado,
    item.valorInvestido,
    item.custoTotal,
    item.valorTotalCusto,
    item.valorCustoFormatado,
    item.valorAplicadoFormatado
  ];

  var i;
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'number' && isFinite(candidatos[i])) return candidatos[i];
  }
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'string' && candidatos[i].trim()) {
      var numero = numeroBR(candidatos[i]);
      if (numero) return numero;
    }
  }
  return 0;
}

/* Preço médio pago por cota/ação. A B3 costuma devolver `precoMedio`; quando
   não devolve, calculamos a partir do custo total dividido pela quantidade. */
function precoMedioDoItem(item) {
  var candidatos = [
    item.precoMedio,
    item.precoMedioAquisicao,
    item.precoMedioCompra,
    item.precoMedioFormatado,
    item.custoMedio,
    item.valorCustoMedio,
    item.valorCustoMedioFormatado,
    item.precoCompra
  ];

  var i;
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'number' && isFinite(candidatos[i])) return candidatos[i];
  }
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'string' && candidatos[i].trim()) {
      var numero = numeroBR(candidatos[i]);
      if (numero) return numero;
    }
  }

  var custo = custoDoItem(item);
  var quantidade = quantidadeDoItem(item);
  if (custo > 0 && quantidade > 0) return custo / quantidade;
  return 0;
}

/* Preço atual por cota/ação. Sem cotação explícita, usa o valor da posição
   dividido pela quantidade (que é o preço unitário atual). */
function precoAtualDoItem(item) {
  var candidatos = [
    item.precoAtual,
    item.cotacaoAtual,
    item.precoAtualizado,
    item.precoMercado,
    item.precoUnitario,
    item.cotacao,
    item.cotacaoFormatada,
    item.precoFormatado,
    item.preco
  ];

  var i;
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'number' && isFinite(candidatos[i])) return candidatos[i];
  }
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'string' && candidatos[i].trim()) {
      var numero = numeroBR(candidatos[i]);
      if (numero) return numero;
    }
  }

  var valor = valorDoItem(item);
  var quantidade = quantidadeDoItem(item);
  if (valor > 0 && quantidade > 0) return valor / quantidade;
  return 0;
}

function percentualDoItem(item) {
  var candidatos = [
    item.porcentagemCarteira,
    item.porcentagem,
    item.porcentualProduto,
    item.porcentagemCarteiraFormatado,
    item.porcentagemFormatada,
    item.porcentualProdutoTratado
  ];

  var i;
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'number' && isFinite(candidatos[i])) return candidatos[i];
  }
  for (i = 0; i < candidatos.length; i++) {
    if (typeof candidatos[i] === 'string' && candidatos[i].trim()) {
      return numeroBR(candidatos[i]);
    }
  }
  return 0;
}

/* --------------------------------------------------- classificação de ativos
   A API da B3 nem sempre devolve setor/segmento. Quando não devolve, usamos
   o código do ativo como apoio (apenas metadados de classificação; os valores
   continuam vindo exclusivamente da API). */

var SETORES_ACOES = {
  PETR3: 'Petróleo e Gás', PETR4: 'Petróleo e Gás', PRIO3: 'Petróleo e Gás',
  RRRP3: 'Petróleo e Gás', RECV3: 'Petróleo e Gás',
  VALE3: 'Mineração', CMIN3: 'Mineração',
  ITUB3: 'Bancos', ITUB4: 'Bancos', BBDC3: 'Bancos', BBDC4: 'Bancos',
  BBAS3: 'Bancos', SANB11: 'Bancos', BPAC11: 'Bancos', ABCB4: 'Bancos',
  BPAN4: 'Bancos', BRSR6: 'Bancos', BRSR3: 'Bancos', BMGB4: 'Bancos',
  WEGE3: 'Bens Industriais', EMBR3: 'Bens Industriais', RAPT4: 'Bens Industriais',
  ABEV3: 'Consumo', MGLU3: 'Consumo', LREN3: 'Consumo', PCAR3: 'Consumo',
  CRFB3: 'Consumo', AMER3: 'Consumo',
  HAPV3: 'Saúde', RDOR3: 'Saúde', FLRY3: 'Saúde', QUAL3: 'Saúde', DASA3: 'Saúde',
  ELET3: 'Energia Elétrica', ELET6: 'Energia Elétrica', CMIG4: 'Energia Elétrica',
  CPLE6: 'Energia Elétrica', EGIE3: 'Energia Elétrica', ENGI11: 'Energia Elétrica',
  TAEE11: 'Energia Elétrica', TRPL4: 'Energia Elétrica', ISAE4: 'Energia Elétrica',
  SBSP3: 'Saneamento', SAPR11: 'Saneamento', CSMG3: 'Saneamento',
  VIVT3: 'Telecomunicações', TIMS3: 'Telecomunicações', OIBR3: 'Telecomunicações',
  SUZB3: 'Papel e Celulose', KLBN11: 'Papel e Celulose',
  RAIL3: 'Transporte e Logística', CCRO3: 'Transporte e Logística',
  ECOR3: 'Transporte e Logística', GOLL4: 'Transporte e Logística',
  AZUL4: 'Transporte e Logística',
  B3SA3: 'Serviços Financeiros', CIEL3: 'Serviços Financeiros',
  BBSE3: 'Seguros', CXSE3: 'Seguros', IRBR3: 'Seguros',
  COGN3: 'Educação', YDUQ3: 'Educação', ANIM3: 'Educação',
  CYRE3: 'Imobiliário', EVEN3: 'Imobiliário', MRVE3: 'Imobiliário',
  DIRR3: 'Imobiliário', TEND3: 'Imobiliário',
  SLCE3: 'Agro', AGRO3: 'Agro', BRFS3: 'Agro', JBSS3: 'Agro',
  TOTS3: 'Tecnologia', LWSA3: 'Tecnologia'
};

var SEGMENTOS_FII = {
  HGLG11: 'Logística', XPLG11: 'Logística', BTLG11: 'Logística',
  GGRC11: 'Logística', VILG11: 'Logística', LVBI11: 'Logística',
  TRBL11: 'Logística', BRCO11: 'Logística',
  MXRF11: 'Papel', KNCR11: 'Papel', KNIP11: 'Papel', VRTA11: 'Papel',
  CPTS11: 'Papel', RECR11: 'Papel', IRDM11: 'Papel', DEVA11: 'Papel',
  VISC11: 'Shoppings', XPML11: 'Shoppings', MALL11: 'Shoppings',
  HSML11: 'Shoppings',
  KNRI11: 'Híbrido', ALZR11: 'Híbrido', HGRU11: 'Híbrido',
  RCRB11: 'Escritórios', BRCR11: 'Escritórios',
  VGHF11: 'Fundo de Fundos', BCFF11: 'Fundo de Fundos',
  KNCA11: 'Fiagro', RURA11: 'Fiagro', FGAA11: 'Fiagro'
};

var ETFS_CONHECIDOS = {
  BOVA11: true, IVVB11: true, SMAL11: true, XINA11: true, NASD11: true,
  GOLD11: true, DOLA11: true, SPXI11: true, BRAX11: true, FIND11: true
};

/* ETFs de cripto e criptoativos negociados diretamente. A classificação
   "Cripto" vem antes de "ETFs" para mostrar a exposição real a cripto. */
var CRIPTO_CONHECIDAS = {
  HASH11: true, QBTC11: true, ETHH11: true, BITH11: true, ETHE11: true,
  SOLH11: true, XRP11: true, ADA11: true, DOGE11: true,
  BTC: true, ETH: true, SOL: true, USDT: true, USDC: true, BNB: true,
  XRP: true, ADA: true, DOGE: true
};

function textoNormalizado(valor) {
  return String(valor == null ? '' : valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function codigoNormalizado(valor) {
  return String(valor == null ? '' : valor).trim().toUpperCase();
}

function pareceFii(ativo) {
  var codigo = codigoNormalizado(ativo.codigo);
  var classe = textoNormalizado(ativo.classe);
  var nome = textoNormalizado(ativo.nome);
  var dica = textoNormalizado(ativo.tipoInformado || ativo.tipo || ativo.categoria);

  if (SEGMENTOS_FII[codigo]) return true;
  if (/fundo imobiliario|\bfii\b|fiagro/.test(classe + ' ' + nome + ' ' + dica)) return true;
  if (
    /11$/.test(codigo) &&
    /logistic|galp|shopping|papel|recebiveis|hibrid|renda urbana|escritorio|residencial|fundo de fundos|fof|agro/.test(nome)
  ) {
    return true;
  }
  return false;
}

function pareceCripto(ativo) {
  var codigo = codigoNormalizado(ativo.codigo);
  var classe = textoNormalizado(ativo.classe);
  var nome = textoNormalizado(ativo.nome);
  var dica = textoNormalizado(ativo.tipoInformado || ativo.tipo || ativo.categoria);

  if (CRIPTO_CONHECIDAS[codigo]) return true;
  return /cripto|crypto|bitcoin|ethereum|solana|criptoativo|criptomoeda/.test(
    classe + ' ' + nome + ' ' + dica
  );
}

function pareceEtf(ativo) {
  var codigo = codigoNormalizado(ativo.codigo);
  var classe = textoNormalizado(ativo.classe);
  var nome = textoNormalizado(ativo.nome);
  var dica = textoNormalizado(ativo.tipoInformado || ativo.tipo || ativo.categoria);

  if (ETFS_CONHECIDOS[codigo]) return true;
  return /\betf\b|ishares|index|s&p|nasdaq|bova|ivvb|smal|xina|gold|dolar/.test(
    classe + ' ' + nome + ' ' + dica
  );
}

function tipoMacroDoAtivo(ativo) {
  var classe = textoNormalizado(ativo.classe);
  var nome = textoNormalizado(ativo.nome);
  var codigo = codigoNormalizado(ativo.codigo);
  var dica = textoNormalizado(ativo.tipoInformado || ativo.tipo || ativo.categoria);

  if (pareceCripto(ativo)) return 'Cripto';
  if (pareceFii(ativo)) return 'FIIs';
  if (pareceEtf(ativo)) return 'ETFs';
  if (/\bbdr\b/.test(classe + ' ' + nome + ' ' + dica) || /(3[2-9])$/.test(codigo)) {
    return 'BDRs';
  }
  if (/renda fixa/.test(classe) || /tesouro/.test(classe) || /tesouro/.test(nome)) {
    return 'Renda Fixa';
  }
  var pareceTicker = /^[A-Z0-9]{4,10}$/.test(codigo);
  if (
    /renda variavel|acao|acoes/.test(classe) ||
    (pareceTicker && /(3|4|5|6|7|8|9|11)$/.test(codigo))
  ) {
    return 'Ações';
  }
  return 'Outros';
}

function segmentoDoFii(ativo) {
  var informado = String(
    ativo.segmento || ativo.segmentoInformado || ativo.setor || ''
  ).trim();
  var codigo = codigoNormalizado(ativo.codigo);
  var nome = textoNormalizado(ativo.nome);

  if (/renda variavel/i.test(informado)) informado = '';
  if (informado) return informado;
  if (SEGMENTOS_FII[codigo]) return SEGMENTOS_FII[codigo];
  if (/logistic|galp/.test(nome)) return 'Logística';
  if (/shopping|varejo/.test(nome)) return 'Shoppings';
  if (/papel|recebiveis|credito|indices de precos/.test(nome)) return 'Papel';
  if (/escritorio|lajes corporativas/.test(nome)) return 'Escritórios';
  if (/residencial/.test(nome)) return 'Residencial';
  if (/fundo de fundos|\bfof\b/.test(nome)) return 'Fundo de Fundos';
  if (/fiagro|agro/.test(nome)) return 'Fiagro';
  if (/hibrid|renda urbana/.test(nome)) return 'Híbrido';
  return 'Outros FIIs';
}

function setorDoAtivo(ativo) {
  var informado = String(ativo.setor || ativo.setorInformado || '').trim();
  var codigo = codigoNormalizado(ativo.codigo);

  if (informado && !/renda variavel|fundo|etf|fii/i.test(informado)) return informado;
  return SETORES_ACOES[codigo] || '';
}

function especieDoAtivo(ativo) {
  var codigo = codigoNormalizado(ativo.codigo);
  var nome = textoNormalizado(ativo.nome);

  if (/\b(unt|unit)\b/.test(nome) || /11$/.test(codigo)) return 'Units';
  if (/\bon\b/.test(nome) || /3$/.test(codigo)) return 'ON';
  if (/\bpn\b/.test(nome) || /4$/.test(codigo)) return 'PN';
  if (/5$/.test(codigo)) return 'PNA';
  if (/6$/.test(codigo)) return 'PNB';
  if (/7$/.test(codigo)) return 'PNC';
  if (/8$/.test(codigo)) return 'PND';
  return 'Outras';
}

function enriquecerAtivos(ativos) {
  var tiposComPreco = {
    'Ações': true,
    'FIIs': true,
    'ETFs': true,
    'BDRs': true,
    'Cripto': true
  };

  (ativos || []).forEach(function (ativo) {
    var tipo = tipoMacroDoAtivo(ativo);
    ativo.tipoAtivo = tipo;

    if (tipo === 'FIIs') ativo.segmento = segmentoDoFii(ativo);
    if (tipo === 'Ações') {
      ativo.setor = setorDoAtivo(ativo);
      ativo.especie = especieDoAtivo(ativo);
    }

    if (tiposComPreco[tipo]) {
      if (!ativo.quantidade) ativo.quantidade = quantidadeDoItem(ativo);
      if (!ativo.precoAtual) ativo.precoAtual = precoAtualDoItem(ativo);
      if (!ativo.precoMedio) ativo.precoMedio = precoMedioDoItem(ativo);
    } else {
      /* Renda fixa, fundos e previdência não têm preço por cota. */
      ativo.precoAtual = 0;
      ativo.precoMedio = 0;
    }
  });
  return ativos;
}

function normalizarItens(itens) {
  if (!Array.isArray(itens)) return [];

  return itens
    .map(function (item) {
      var id =
        item.id != null
          ? item.id
          : item.codigoProduto != null
          ? item.codigoProduto
          : item.codigo != null
          ? item.codigo
          : '';

      var valor = valorDoItem(item);
      var percentual = percentualDoItem(item);

      /* Agrupamentos do extrato de posição trazem os itens dentro da lista
         `itens`, sem valor/percentual próprios. */
      if (Array.isArray(item.itens)) {
        if (!valor) {
          valor = item.itens.reduce(function (soma, filho) {
            return soma + valorDoItem(filho);
          }, 0);
        }
        if (!percentual) {
          percentual = item.itens.reduce(function (soma, filho) {
            return soma + percentualDoItem(filho);
          }, 0);
        }
      }

      return {
        id: String(id),
        nome: item.nome || item.nomeProduto || item.nomeProdutoExibicao || 'Sem nome',
        valor: valor,
        percentual: percentual,
        quantidade: quantidadeDoItem(item),
        quantidadeAtivos:
          Number(
            item.totalAtivos != null
              ? item.totalAtivos
              : item.totalItens != null
              ? item.totalItens
              : item.quantidadeAtivos != null
              ? item.quantidadeAtivos
              : 0
          ) || 0
      };
    })
    .filter(function (item) {
      return item.valor > 0 || item.percentual > 0;
    });
}

async function mapaLimitado(itens, limite, funcao) {
  var resultados = new Array(itens.length);
  var proximo = 0;

  async function trabalhador() {
    while (proximo < itens.length) {
      var indice = proximo++;
      try {
        resultados[indice] = await funcao(itens[indice], indice);
      } catch (erro) {
        resultados[indice] = [];
      }
    }
  }

  var trabalhadores = [];
  var quantidade = Math.min(limite, itens.length);
  for (var i = 0; i < quantidade; i++) trabalhadores.push(trabalhador());
  await Promise.all(trabalhadores);
  return resultados;
}

/**
 * Busca as posições detalhadas de cada produto. O endpoint devolve os
 * ativos reais com instituição e valor; quando ele falha usamos os próprios
 * produtos como linhas para não esconder o que a API já retornou.
 */
async function carregarAtivosDetalhados(produtos, token) {
  var selecionados = produtos.slice(0, 60);

  var listas = await mapaLimitado(selecionados, 5, async function (produto) {
    var parametros = new URLSearchParams({
      agrupamento: '2',
      codigoProduto: produto.id,
      tamanhoPagina: '10000'
    });

    var resposta = await apiB3(
      '/negocio-posicao/api/extrato-posicao/v1/minha-carteira/ativos?' + parametros.toString(),
      token
    );

    var corpo =
      resposta && Object.prototype.hasOwnProperty.call(resposta, 'data')
        ? resposta.data
        : resposta;
    var itens = (corpo && (corpo.ativos || corpo.itens)) || [];

    return itens.map(function (item) {
      return {
        codigo: String(
          item.id != null ? item.id : item.codigo != null ? item.codigo : ''
        ),
        nome: item.nome || item.nomeProduto || 'Sem nome',
        classe: produto.nome,
        instituicao: item.instituicao || item.nomeInstituicao || '—',
        valor: valorDoItem(item),
        percentual: 0,
        quantidade: quantidadeDoItem(item),
        precoMedio: precoMedioDoItem(item),
        precoAtual: precoAtualDoItem(item),
        tipoInformado:
          item.tipo ||
          item.tipoAtivo ||
          item.descricaoTipoAtivo ||
          item.categoria ||
          item.classeAtivo ||
          '',
        setor:
          item.setor ||
          item.setorAtuacao ||
          item.setorEconomico ||
          item.nomeSetor ||
          '',
        segmento:
          item.segmento ||
          item.segmentoAtivo ||
          item.nomeSegmento ||
          item.descricaoSegmento ||
          item.subclasse ||
          ''
      };
    });
  });

  return listas.reduce(function (todos, lista) {
    return todos.concat(lista);
  }, []);
}

/* Data de referência (D-1) no fuso de São Paulo, no formato YYYY-MM-DD,
   usada pelo endpoint extrato-posicao/v2/posicao. */
function dataReferenciaPosicaoV2() {
  var agora = new Date();
  var sp = new Date(agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  sp.setDate(sp.getDate() - 1);
  var ano = sp.getFullYear();
  var mes = String(sp.getMonth() + 1).padStart(2, '0');
  var dia = String(sp.getDate()).padStart(2, '0');
  return ano + '-' + mes + '-' + dia;
}

/**
 * Busca todas as posições detalhadas no endpoint v2/posicao, que devolve a
 * carteira inteira (com quantidade, preço de fechamento e valor atualizado)
 * agrupada por tipo de produto e paginada. Retorna uma lista plana de ativos
 * prontos para enriquecerAtivos().
 */
async function carregarPosicoesV2(token) {
  var data = dataReferenciaPosicaoV2();
  var pagina = 1;
  var totalPaginas = 1;
  var limitePaginas = 100;
  var ativos = [];

  do {
    var parametros = new URLSearchParams({ data: data, pagina: String(pagina) });
    var resposta = await apiB3(
      '/negocio-posicao/api/extrato-posicao/v2/posicao?' + parametros.toString(),
      token
    );

    var corpo =
      resposta && Object.prototype.hasOwnProperty.call(resposta, 'data')
        ? resposta.data
        : resposta;

    var grupos = (corpo && corpo.itens) || [];

    grupos.forEach(function (grupo) {
      var posicoes = grupo.posicoes || [];
      var descricaoTipo = grupo.descricaoTipoProduto || grupo.tipoProduto || '';

      posicoes.forEach(function (pos) {
        var codigo = String(
          pos.codigoNegociacao != null
            ? pos.codigoNegociacao
            : pos.codigo != null
            ? pos.codigo
            : ''
        ).trim();
        var nome =
          pos.produto ||
          pos.razaoSocial ||
          pos.nome ||
          pos.nomeProduto ||
          codigo ||
          'Sem nome';

        ativos.push({
          codigo: codigo,
          nome: nome,
          classe: descricaoTipo,
          instituicao: pos.instituicao || pos.nomeInstituicao || '—',
          valor: valorDoItem({ valor: pos.valorAtualizado }),
          percentual: 0,
          quantidade: quantidadeDoItem(pos),
          /* O endpoint v2/posicao não informa o preço médio pago; fica 0 e a
             tabela exibe "—" para não inventar custo. */
          precoMedio: 0,
          precoAtual: precoAtualDoItem({ precoAtual: pos.precoFechamento }),
          tipoInformado: [grupo.tipoProduto, grupo.categoriaProduto, pos.tipo]
            .filter(Boolean)
            .join(' '),
          setor: pos.setor || pos.setorAtuacao || '',
          segmento: pos.segmento || pos.nomeSegmento || ''
        });
      });
    });

    totalPaginas = Number(corpo && corpo.totalPaginas) || 1;
    pagina++;
  } while (pagina <= totalPaginas && pagina <= limitePaginas);

  return ativos;
}

/**
 * Preenche o preço médio (custo pago por cota/ação) das posições do v2
 * cruzando pelo código do ativo com o v1/ativos, que devolve o custo. Sem o
 * v1, a coluna "Preço médio" permanece "—" (não inventamos custo).
 */
async function aplicarCustoMedio(ativos, produtos, token) {
  try {
    var detalhadosV1 = await carregarAtivosDetalhados(produtos, token);
    var custoPorCodigo = {};
    detalhadosV1.forEach(function (item) {
      var chave = String(item.codigo || '').trim().toUpperCase();
      var medio = Number(item.precoMedio) || 0;
      if (chave && medio > 0 && !custoPorCodigo[chave]) custoPorCodigo[chave] = medio;
    });
    ativos.forEach(function (ativo) {
      var chave = String(ativo.codigo || '').trim().toUpperCase();
      if (chave && custoPorCodigo[chave]) ativo.precoMedio = custoPorCodigo[chave];
    });
    return ativos;
  } catch (erro) {
    return ativos;
  }
}

async function montarDadosReais(sessao) {
  var token = sessao.token;

  var pedidos = await Promise.allSettled([
    apiB3('/negocio-home/api/home/v1/minha-carteira/resumo', token),
    apiB3('/negocio-home/api/home/v1/minha-carteira/total-acumulado', token),
    apiB3(
      '/negocio-home/api/home/v3/minha-carteira?agrupamento=1&quantidadeItensAgrupamento=100',
      token
    ),
    apiB3(
      '/negocio-home/api/home/v3/minha-carteira?agrupamento=2&quantidadeItensAgrupamento=1000',
      token
    ),
    apiB3(
      '/negocio-home/api/home/v3/minha-carteira?agrupamento=3&quantidadeItensAgrupamento=1000',
      token
    ),
    apiB3(
      '/negocio-posicao/api/extrato-posicao/v1/minha-carteira?agrupamento=1',
      token
    ),
    apiB3(
      '/negocio-posicao/api/extrato-posicao/v1/minha-carteira?agrupamento=2',
      token
    ),
    apiB3(
      '/negocio-posicao/api/extrato-posicao/v1/minha-carteira?agrupamento=3',
      token
    )
  ]);

  function corpoDe(resultado) {
    return desembrulhar(resultado) || {};
  }

  function itensDe(resultado) {
    return normalizarItens(corpoDe(resultado).itens);
  }

  function agrupamentosDe(resultado) {
    return normalizarItens(corpoDe(resultado).agrupamentos);
  }

  function primeiroComDados() {
    for (var i = 0; i < arguments.length; i++) {
      if (arguments[i] && arguments[i].length) return arguments[i];
    }
    return [];
  }

  var resumoBruto = corpoDe(pedidos[0]);
  var totalBruto = corpoDe(pedidos[1]);
  var posicaoClasse = corpoDe(pedidos[5]);
  var posicaoProduto = corpoDe(pedidos[6]);

  /* O próprio app da B3 usa o extrato de posição para as distribuições por
     classe/produto (campos `itens`/`agrupamentos`) e o endpoint v3 para
     instituições. Preferimos a lista plana (`itens`), que traz valor e
     percentual prontos; `agrupamentos` fica como alternativa. */
  var classes = primeiroComDados(
    itensDe(pedidos[5]),
    agrupamentosDe(pedidos[5]),
    itensDe(pedidos[2])
  );
  var produtos = primeiroComDados(
    itensDe(pedidos[6]),
    agrupamentosDe(pedidos[6]),
    itensDe(pedidos[3])
  );
  var instituicoes = primeiroComDados(
    itensDe(pedidos[4]),
    itensDe(pedidos[7]),
    agrupamentosDe(pedidos[7])
  );

  var tudoFalhou =
    !resumoBruto.variacaoPatrimonio &&
    !totalBruto.totalAcumuladoFormatado &&
    !classes.length &&
    !produtos.length;

  if (tudoFalhou) {
    var primeiraFalha = pedidos.filter(function (p) {
      return p.status === 'rejected';
    })[0];
    if (primeiraFalha) throw primeiraFalha.reason;
    throw new ErroApi('vazio', 'A API da B3 não retornou dados para esta carteira.');
  }

  /* Resumo/total podem funcionar enquanto os endpoints de posição falham
     (token sem permissão, por exemplo). Nesse caso não escondemos o erro
     atrás de uma tabela vazia. */
  if (!classes.length && !produtos.length && !instituicoes.length) {
    var falhaPosicao = [pedidos[2], pedidos[3], pedidos[4], pedidos[5], pedidos[6], pedidos[7]]
      .filter(function (p) {
        return p.status === 'rejected';
      })[0];

    if (falhaPosicao) throw falhaPosicao.reason;
  }

  if (!classes.length && produtos.length) classes = produtos.slice();
  if (!classes.length) classes = instituicoes.slice();

  var somaClasses = classes.reduce(function (soma, item) {
    return soma + item.valor;
  }, 0);
  var somaProdutos = produtos.reduce(function (soma, item) {
    return soma + item.valor;
  }, 0);

  var totalAcumulado = numeroBR(
    totalBruto.totalAcumuladoFormatado != null
      ? totalBruto.totalAcumuladoFormatado
      : totalBruto.totalAcumulado != null
      ? totalBruto.totalAcumulado
      : resumoBruto.valorTotal != null
      ? resumoBruto.valorTotal
      : 0
  );

  var valorTotal = totalAcumulado || somaClasses || somaProdutos;

  /* Alguns agrupamentos só trazem percentual. Nesse caso derivamos o valor
     a partir do patrimônio total para os gráficos não ficarem vazios. */
  function completarValores(lista) {
    if (!valorTotal) return;
    lista.forEach(function (item) {
      if (!item.valor && item.percentual > 0) {
        item.valor = (item.percentual / 100) * valorTotal;
      }
    });
  }

  completarValores(classes);
  completarValores(produtos);
  completarValores(instituicoes);

  var variacao = resumoBruto.variacaoPatrimonio || {};
  var insights = resumoBruto.insights || {};

  var quantidadeAtivos = Number(posicaoClasse.totalAtivos);
  if (!isFinite(quantidadeAtivos) || quantidadeAtivos <= 0) {
    quantidadeAtivos = Number(posicaoProduto.totalAtivos);
  }
  if (!isFinite(quantidadeAtivos) || quantidadeAtivos <= 0) {
    quantidadeAtivos = produtos.reduce(function (soma, item) {
      return soma + item.quantidadeAtivos;
    }, 0);
  }

  var ativosDetalhados = [];
  try {
    ativosDetalhados = await carregarPosicoesV2(token);
  } catch (erro) {
    ativosDetalhados = [];
  }

  /* O v2/posicao não traz o preço médio pago. Cruzamos com o v1/ativos (que
     devolve o custo por posição) pelo código do ativo (ex.: BBAS3) para
     preencher a coluna "Preço médio" sem inventar valores. */
  if (ativosDetalhados.length && produtos.length) {
    await aplicarCustoMedio(ativosDetalhados, produtos, token);
  }

  if (!ativosDetalhados.length && produtos.length) {
    ativosDetalhados = await carregarAtivosDetalhados(produtos, token);
  }

  if (!ativosDetalhados.length && produtos.length) {
    ativosDetalhados = produtos.map(function (produto) {
      return {
        codigo: produto.id,
        nome: produto.nome,
        classe: produto.nome,
        instituicao: '—',
        valor: produto.valor,
        percentual: 0
      };
    });
  }

  ativosDetalhados.forEach(function (ativo) {
    ativo.percentual = valorTotal > 0 ? (ativo.valor / valorTotal) * 100 : 0;
  });

  enriquecerAtivos(ativosDetalhados);

  if (!quantidadeAtivos) {
    quantidadeAtivos = ativosDetalhados.length || produtos.length || classes.length;
  }

  var dataAtualizacao =
    totalBruto.dataAtualizacao ||
    resumoBruto.dataAtualizacao ||
    posicaoClasse.dataAtualizacao ||
    posicaoProduto.dataAtualizacao ||
    new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

  var carteira = {
    investidor: sessao.investidor,
    resumo: {
      valorTotal: valorTotal,
      valorVariacao: numeroBR(variacao.valorFormatado != null ? variacao.valorFormatado : variacao.valor),
      porcentagemVariacao: numeroBR(
        variacao.porcentagemFormatada != null
          ? variacao.porcentagemFormatada
          : variacao.porcentagem
      ),
      variacaoPositiva:
        variacao.positivo != null
          ? !!variacao.positivo
          : numeroBR(variacao.valorFormatado != null ? variacao.valorFormatado : variacao.valor) >= 0,
      quantidadeDias: variacao.quantidadeDias != null ? String(variacao.quantidadeDias) : null,
      valorProventos: numeroBR(
        insights.valorFormatado != null ? insights.valorFormatado : insights.valor
      ),
      quantidadeAtivos: quantidadeAtivos,
      quantidadeProdutos: produtos.length,
      dataAtualizacao: dataAtualizacao
    },
    distribuicao: {
      classe: classes,
      produto: produtos,
      instituicao: instituicoes
    },
    produtos: produtos,
    origem: 'b3',
    atualizadoEm: new Date().toISOString()
  };

  var ativos = {
    dataAtualizacao: dataAtualizacao,
    total: valorTotal,
    origem: 'b3',
    ativos: ativosDetalhados
  };

  return { carteira: carteira, ativos: ativos };
}

/* ------------------------------------------------------- modo de testes UI */

function lerFixture(nome) {
  var caminho = path.join(RAIZ, 'testes', 'fixtures', nome);
  return JSON.parse(fs.readFileSync(caminho, 'utf8'));
}

function montarDadosFixture() {
  var carteira = lerFixture('carteira.json');
  var ativos = lerFixture('ativos.json');
  enriquecerAtivos(ativos.ativos || []);
  return { carteira: carteira, ativos: ativos };
}

async function obterDados(sessao) {
  if (sessao.cache && sessao.cache.expiraEm > Date.now()) {
    return sessao.cache.dados;
  }

  /* Evita duas buscas completas quando /api/carteira e /api/ativos chegam
     em paralelo na primeira carga da página. */
  if (sessao.pendente) return sessao.pendente;

  sessao.pendente = (async function () {
    var dados = MODO_FIXTURE ? montarDadosFixture() : await montarDadosReais(sessao);

    sessao.cache = {
      dados: dados,
      expiraEm: Date.now() + TTL_CACHE_MS
    };

    return dados;
  })();

  try {
    return await sessao.pendente;
  } finally {
    sessao.pendente = null;
  }
}

/* ==========================================================================
   Rotas /api
   ========================================================================== */

async function tratarLogin(requisicao, resposta) {
  if (!podeTentar(requisicao)) {
    enviarJson(resposta, 429, {
      erro: 'limite',
      mensagem: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.'
    });
    return;
  }

  var corpo;
  try {
    corpo = await lerCorpoJson(requisicao);
  } catch (erro) {
    enviarJson(resposta, 400, { erro: 'requisicao', mensagem: erro.message });
    return;
  }

  var cpf = soDigitos(corpo.cpf);
  var senha = typeof corpo.senha === 'string' ? corpo.senha : '';

  if (cpf.length !== 11) {
    enviarJson(resposta, 400, { erro: 'cpf', mensagem: 'Informe um CPF com 11 dígitos.' });
    return;
  }

  if (!senha) {
    enviarJson(resposta, 400, { erro: 'senha', mensagem: 'Informe a sua senha.' });
    return;
  }

  if (MODO_FIXTURE) {
    var idFake = criarSessao('token-de-teste', {
      nome: 'Investidor Teste',
      documento: formatarCPF(cpf),
      cpf: cpf
    }, Date.now() + TTL_SESSAO_MS);
    enviarJson(
      resposta,
      200,
      {
        ok: true,
        modoTeste: true,
        investidor: { nome: 'Investidor Teste', documento: formatarCPF(cpf), cpf: cpf }
      },
      { 'Set-Cookie': cookieSessao(idFake, TTL_SESSAO_MS / 1000) }
    );
    return;
  }

  try {
    var autenticacao = await autenticarB3(cpf, senha);
    var claims = dadosDoIdToken(autenticacao.idToken);
    var investidor = {
      nome: nomeDoInvestidor(claims),
      documento: formatarCPF(cpf),
      cpf: cpf
    };

    var expiraEm = Math.min(
      Date.now() + TTL_SESSAO_MS,
      Date.now() + (autenticacao.expiresIn - 30) * 1000
    );

    var id = criarSessao(autenticacao.accessToken, investidor, expiraEm);
    limparTentativas(requisicao);

    enviarJson(
      resposta,
      200,
      { ok: true, investidor: investidor },
      { 'Set-Cookie': cookieSessao(id, (expiraEm - Date.now()) / 1000) }
    );
  } catch (erro) {
    if (erro instanceof ErroLogin) {
      var status =
        erro.tipo === 'credenciais'
          ? 401
          : erro.tipo === 'mfa'
            ? 409
            : erro.tipo === 'antifraude'
              ? 403
              : erro.tipo === 'ambiente'
                ? 503
                : 502;
      enviarJson(resposta, status, {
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
  var cookies = lerCookies(requisicao);
  var id = cookies[COOKIE_SESSAO];
  if (id) sessoes.delete(id);

  enviarJson(resposta, 200, { ok: true }, {
    'Set-Cookie': COOKIE_SESSAO + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'
  });
}

function tratarSessao(requisicao, resposta) {
  var sessao = obterSessao(requisicao);

  if (!sessao) {
    enviarJson(resposta, 200, { autenticado: false, modoTeste: MODO_FIXTURE });
    return;
  }

  enviarJson(resposta, 200, {
    autenticado: true,
    investidor: sessao.investidor,
    modoTeste: MODO_FIXTURE
  });
}

async function tratarDados(requisicao, resposta, tipo) {
  var sessao = obterSessao(requisicao);

  if (!sessao) {
    enviarJson(resposta, 401, {
      erro: 'nao_autenticado',
      mensagem: 'Sessão expirada ou inexistente. Entre novamente com CPF e senha.'
    });
    return;
  }

  try {
    var dados = await obterDados(sessao);
    enviarJson(resposta, 200, tipo === 'ativos' ? dados.ativos : dados.carteira);
  } catch (erro) {
    if (erro instanceof ErroApi) {
      if (erro.status === 401 || erro.status === 403) {
        sessoes.delete(sessao.id);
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
      return;
    }
    throw erro;
  }
}


/* ==========================================================================
   Dados públicos de mercado (proxy server-side)
   --------------------------------------------------------------------------
   O navegador consulta apenas /api/mercado/*. O servidor busca os dados
   externos, evitando CORS e aplicando cache curto para reduzir requisições.
   ========================================================================== */

var cacheMercado = new Map();
var TTL_CACHE_MERCADO_MS = 5 * 60 * 1000;

function respostaCacheMercado(chave) {
  var item = cacheMercado.get(chave);
  if (!item) return null;
  if (Date.now() >= item.expiraEm) {
    cacheMercado.delete(chave);
    return null;
  }
  return item.dados;
}

function guardarCacheMercado(chave, dados) {
  cacheMercado.set(chave, {
    dados: dados,
    expiraEm: Date.now() + TTL_CACHE_MERCADO_MS
  });
}

async function buscarJsonExterno(url, chaveCache, nomeFonte) {
  var emCache = respostaCacheMercado(chaveCache);
  if (emCache) return emCache;

  var resposta;
  try {
    resposta = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': UA_CHROME
      },
      signal: AbortSignal.timeout(20000)
    });
  } catch (erro) {
    throw new ErroApi('mercado_rede', 'Não foi possível conectar à fonte de dados (' + nomeFonte + ').');
  }

  if (!resposta.ok) {
    throw new ErroApi('mercado_fonte', nomeFonte + ' respondeu HTTP ' + resposta.status + '.');
  }

  var dados;
  try {
    dados = await resposta.json();
  } catch (erro) {
    throw new ErroApi('mercado_formato', 'A fonte ' + nomeFonte + ' retornou dados inválidos.');
  }

  guardarCacheMercado(chaveCache, dados);
  return dados;
}

var TICKERS_MERCADO_PERMITIDOS = {
  'BOVA11.SA': true,
  'IVVB11.SA': true,
  '^IFIX': true,
  'GC=F': true,
  'SI=F': true,
  'USDBRL=X': true,
  'BTC-BRL': true,
  'BTC-USD': true
};

async function tratarYahooMercado(urlPedido, resposta) {
  var ticker = urlPedido.searchParams.get('ticker') || '';
  var range = urlPedido.searchParams.get('range') || '5y';
  var interval = urlPedido.searchParams.get('interval') || '1d';

  var tickerValido =
    TICKERS_MERCADO_PERMITIDOS[ticker] || /^[A-Z0-9]{4,12}\.SA$/.test(ticker);
  if (!tickerValido) {
    enviarJson(resposta, 400, { erro: 'ticker_invalido', mensagem: 'Ticker não permitido.' });
    return;
  }

  if (!/^(1y|2y|5y|10y|5mo|max)$/.test(range) || interval !== '1d') {
    enviarJson(resposta, 400, { erro: 'parametros_invalidos', mensagem: 'Período ou intervalo inválido.' });
    return;
  }

  var chave = 'yahoo:' + ticker + ':' + range + ':' + interval;
  var destino = 'https://query1.finance.yahoo.com/v8/finance/chart/' +
    encodeURIComponent(ticker) + '?range=' + encodeURIComponent(range) +
    '&interval=' + encodeURIComponent(interval) + '&events=history';

  try {
    var dados = await buscarJsonExterno(destino, chave, 'Yahoo Finance');
    enviarJson(resposta, 200, dados);
  } catch (erro) {
    enviarJson(resposta, 502, {
      erro: erro.tipo || 'mercado',
      mensagem: erro.message || 'Falha ao consultar o mercado.'
    });
  }
}

/* IFIX (Índice de Fundos de Investimento Imobiliários) via API pública da B3
   (estatísticas de índices). A API devolve, por ano, o fechamento de cada dia
   (results[].day + rateValue1..12 = mês). Sem chave, cobre 2010 até hoje. */
function numeroPtBR(valor) {
  if (valor == null) return NaN;
  var texto = String(valor).trim();
  if (!texto) return NaN;
  return Number(texto.replace(/\./g, '').replace(',', '.'));
}

async function buscarFechamentoAnoB3(indice, ano) {
  var payload = Buffer.from(
    JSON.stringify({
      index: indice,
      year: ano,
      semesterInitial: false,
      pageSize: 20,
      language: 'pt-br'
    }),
    'utf8'
  ).toString('base64');

  var destino =
    'https://sistemaswebb3-listados.b3.com.br/indexStatisticsProxy/IndexCall/GetPortfolioDay/' +
    payload;

  return buscarJsonExterno(destino, 'b3:indice:' + indice + ':' + ano, 'B3 (índices)');
}

async function tratarIfixMercado(urlPedido, resposta) {
  var anos = Number(urlPedido.searchParams.get('anos')) || 10;
  if (!isFinite(anos) || anos < 1) anos = 10;
  if (anos > 16) anos = 16;

  var anoFim = new Date().getFullYear();
  var anoIni = anoFim - anos + 1;
  var serie = [];

  for (var ano = anoIni; ano <= anoFim; ano++) {
    try {
      var dados = await buscarFechamentoAnoB3('IFIX', ano);
      var resultados = (dados && dados.results) || [];
      resultados.forEach(function (linha) {
        for (var mes = 1; mes <= 12; mes++) {
          var valor = numeroPtBR(linha['rateValue' + mes]);
          if (isFinite(valor) && valor > 0) {
            serie.push({
              data:
                ano +
                '-' +
                String(mes).padStart(2, '0') +
                '-' +
                String(linha.day).padStart(2, '0'),
              fechamento: valor
            });
          }
        }
      });
    } catch (erro) {
      /* Ano sem dados: segue para o próximo. */
    }
  }

  serie.sort(function (a, b) {
    return a.data < b.data ? -1 : a.data > b.data ? 1 : 0;
  });

  enviarJson(resposta, 200, {
    indice: 'IFIX',
    fonte: 'B3 — estatísticas de índices',
    de: serie.length ? serie[0].data : null,
    ate: serie.length ? serie[serie.length - 1].data : null,
    n: serie.length,
    serie: serie
  });
}

async function tratarCdiMercado(urlPedido, resposta) {
  var inicio = urlPedido.searchParams.get('dataInicial') || '';
  var fim = urlPedido.searchParams.get('dataFinal') || '';

  function dataValida(valor) {
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(valor)) return false;
    var partes = valor.split('/');
    var data = new Date(Number(partes[2]), Number(partes[1]) - 1, Number(partes[0]));
    return data.getFullYear() === Number(partes[2]) &&
      data.getMonth() === Number(partes[1]) - 1 &&
      data.getDate() === Number(partes[0]);
  }

  if (!dataValida(inicio) || !dataValida(fim)) {
    enviarJson(resposta, 400, {
      erro: 'datas_invalidas',
      mensagem: 'Informe dataInicial e dataFinal no formato dd/mm/aaaa.'
    });
    return;
  }

  var chave = 'bcb:cdi:' + inicio + ':' + fim;
  var destino = 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json' +
    '&dataInicial=' + encodeURIComponent(inicio) +
    '&dataFinal=' + encodeURIComponent(fim);

  try {
    var dados = await buscarJsonExterno(destino, chave, 'Banco Central');
    enviarJson(resposta, 200, dados);
  } catch (erro) {
    enviarJson(resposta, 502, {
      erro: erro.tipo || 'mercado',
      mensagem: erro.message || 'Falha ao consultar o CDI.'
    });
  }
}

setInterval(function () {
  var agora = Date.now();
  cacheMercado.forEach(function (item, chave) {
    if (agora >= item.expiraEm) cacheMercado.delete(chave);
  });
}, 60 * 1000).unref();

/* ==========================================================================
   Arquivos estáticos
   ========================================================================== */

function enviarArquivo(resposta, caminho, metodo) {
  fs.stat(caminho, function (erro, info) {
    if (erro || !info.isFile()) {
      enviarTexto(
        resposta,
        404,
        '<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8">' +
          '<title>404 — Área do Investidor B3</title>' +
          '<body style="font-family:sans-serif;padding:48px;color:#1b2a3d">' +
          '<h1 style="color:#0033a0">Página não encontrada</h1>' +
          '<p>O caminho solicitado não existe neste projeto.</p>' +
          '<p><a href="/login" style="color:#0f5bd7">Voltar ao login</a></p>' +
          '</body></html>',
        'text/html; charset=utf-8'
      );
      return;
    }

    var tipo = TIPOS[path.extname(caminho).toLowerCase()] || 'application/octet-stream';
    resposta.writeHead(200, {
      'Content-Type': tipo,
      'Content-Length': info.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });

    if (metodo === 'HEAD') {
      resposta.end();
      return;
    }

    var fluxo = fs.createReadStream(caminho);
    fluxo.on('error', function () {
      resposta.destroy();
    });
    fluxo.pipe(resposta);
  });
}

/* ==========================================================================
   Roteador
   ========================================================================== */

async function rotear(requisicao, resposta) {
  var metodo = requisicao.method || 'GET';

  var caminho;
  try {
    caminho = decodeURIComponent(new URL(requisicao.url, 'http://localhost').pathname);
  } catch (erro) {
    enviarTexto(resposta, 400, 'URL inválida');
    return;
  }

  /* ---------------------------------------------------------------- /api */
  if (caminho.indexOf('/api/') === 0) {
    if (caminho === '/api/login') {
      if (metodo !== 'POST') {
        resposta.writeHead(405, { Allow: 'POST' });
        resposta.end();
        return;
      }
      await tratarLogin(requisicao, resposta);
      return;
    }

    if (caminho === '/api/logout') {
      if (metodo !== 'POST') {
        resposta.writeHead(405, { Allow: 'POST' });
        resposta.end();
        return;
      }
      tratarLogout(requisicao, resposta);
      return;
    }

    if (caminho === '/api/sessao') {
      if (metodo !== 'GET' && metodo !== 'HEAD') {
        resposta.writeHead(405, { Allow: 'GET, HEAD' });
        resposta.end();
        return;
      }
      tratarSessao(requisicao, resposta);
      return;
    }

    if (caminho === '/api/carteira' || caminho === '/api/carteira/') {
      if (metodo !== 'GET' && metodo !== 'HEAD') {
        resposta.writeHead(405, { Allow: 'GET, HEAD' });
        resposta.end();
        return;
      }
      await tratarDados(requisicao, resposta, 'carteira');
      return;
    }

    if (caminho === '/api/ativos' || caminho === '/api/ativos/') {
      if (metodo !== 'GET' && metodo !== 'HEAD') {
        resposta.writeHead(405, { Allow: 'GET, HEAD' });
        resposta.end();
        return;
      }
      await tratarDados(requisicao, resposta, 'ativos');
      return;
    }


    if (caminho === '/api/mercado/yahoo') {
      if (metodo !== 'GET' && metodo !== 'HEAD') {
        resposta.writeHead(405, { Allow: 'GET, HEAD' });
        resposta.end();
        return;
      }
      await tratarYahooMercado(new URL(requisicao.url, 'http://localhost'), resposta);
      return;
    }

    if (caminho === '/api/mercado/cdi') {
      if (metodo !== 'GET' && metodo !== 'HEAD') {
        resposta.writeHead(405, { Allow: 'GET, HEAD' });
        resposta.end();
        return;
      }
      await tratarCdiMercado(new URL(requisicao.url, 'http://localhost'), resposta);
      return;
    }

    if (caminho === '/api/mercado/ifix') {
      if (metodo !== 'GET' && metodo !== 'HEAD') {
        resposta.writeHead(405, { Allow: 'GET, HEAD' });
        resposta.end();
        return;
      }
      await tratarIfixMercado(new URL(requisicao.url, 'http://localhost'), resposta);
      return;
    }

    enviarJson(resposta, 404, { erro: 'rota', mensagem: 'Rota de API inexistente.' });
    return;
  }

  /* ------------------------------------------------------------- estáticos */
  if (metodo !== 'GET' && metodo !== 'HEAD') {
    resposta.writeHead(405, { Allow: 'GET, HEAD' });
    resposta.end('Método não permitido');
    return;
  }

  if (caminho === '/favicon.ico') {
    resposta.writeHead(204);
    resposta.end();
    return;
  }

  if (REDIRECIONAMENTOS[caminho]) {
    resposta.writeHead(302, { Location: REDIRECIONAMENTOS[caminho] });
    resposta.end();
    return;
  }

  var relativo = ROTAS[caminho];

  if (!relativo) {
    var limpo = caminho.replace(/^\/+/, '');

    if (limpo === '') {
      resposta.writeHead(302, { Location: '/login' });
      resposta.end();
      return;
    }

    var destino = path.join(RAIZ, limpo);
    var dentroDaRaiz = destino === RAIZ || destino.indexOf(RAIZ + path.sep) === 0;

    if (!dentroDaRaiz) {
      enviarTexto(resposta, 403, 'Acesso negado');
      return;
    }

    fs.stat(destino, function (erro, info) {
      if (!erro && info.isDirectory()) {
        enviarArquivo(resposta, path.join(destino, 'index.html'), metodo);
        return;
      }
      enviarArquivo(resposta, destino, metodo);
    });
    return;
  }

  enviarArquivo(resposta, path.join(RAIZ, relativo), metodo);
}

/* ==========================================================================
   Início
   ========================================================================== */

var servidor = http.createServer(function (requisicao, resposta) {
  rotear(requisicao, resposta).catch(function (erro) {
    console.error('[erro]', erro && erro.message ? erro.message : erro);

    if (!resposta.headersSent) {
      enviarJson(resposta, 500, {
        erro: 'interno',
        mensagem: 'Erro interno no servidor local.'
      });
    } else {
      resposta.destroy();
    }
  });
});

servidor.listen(PORTA, function () {
  console.log('');
  console.log('  Área do Investidor B3 — servidor local');
  console.log('  --------------------------------------');
  console.log('  Login 1 (CPF):     http://localhost:' + PORTA + '/login');
  console.log('  Login 2 (senha):   http://localhost:' + PORTA + '/login2');
  console.log('  Minha carteira:    http://localhost:' + PORTA + '/minha-carteira/visao-geral/produto');
  console.log('  API (B3 real):     /api/carteira e /api/ativos');
  console.log('');

  if (MODO_FIXTURE) {
    console.log('  ATENÇÃO: B3_FIXTURES=1 — respostas de teste, sem acesso à B3.');
  } else {
    console.log('  Login real via Azure AD B2C. O token fica apenas em memória.');
  }

  console.log('  Pressione Ctrl+C para encerrar.');
  console.log('');
});
