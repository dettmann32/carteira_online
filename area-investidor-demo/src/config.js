'use strict';

const path = require('node:path');

const RAIZ = path.resolve(__dirname, '..');

/*
 * O `client_id`, os endpoints e o escopo do B2C da B3 não ficam fixos no
 * código: são lidos de `assets/environment.json` no site oficial, que é
 * exatamente o arquivo que a primeira tela da B3 carrega. Os valores abaixo
 * servem apenas como fallback caso o ambiente da B3 não traga algum campo.
 */
const B2C = Object.freeze({
  loginEndpoint:
    'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/authorize',
  tokenEndpoint:
    'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/token',
  policy: 'B2C_1A_SIGN_IN',
  redirectUri: 'https://www.investidor.b3.com.br',
  /*
   * Valores públicos do app da B3 (iguais para todos os usuários). O
   * environment.json oficial pode sobrescrever em runtime; se o Cloudflare
   * bloquear a descoberta (ex.: Render), estes defaults mantêm o login.
   */
  clientId: '711b0677-3672-4464-b183-76734fb21907',
  scope:
    'openid https://b3Investidor.onmicrosoft.com/802348e6-6f23-4d99-9445-45836861cdf4/Read.All',
  apiGateway: 'https://investidor.b3.com.br/'
});

const URL_AMBIENTE_B3 =
  'https://www.investidor.b3.com.br/assets/environment.json';

const UA_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TIPOS = Object.freeze({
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
});

const ROTAS = Object.freeze({
  '/login': 'login/index.html',
  '/login/': 'login/index.html',
  '/login2': 'login2/index.html',
  '/login2/': 'login2/index.html',
  '/minha-carteira/visao-geral/produto': 'minha-carteira/visao-geral/produto/index.html',
  '/minha-carteira/visao-geral/produto/': 'minha-carteira/visao-geral/produto/index.html',
  '/estatisticas': 'estatisticas/index.html',
  '/estatisticas/': 'estatisticas/index.html',
  '/proventos': 'proventos/index.html',
  '/proventos/': 'proventos/index.html',
  '/mapa': 'mapa/index.html',
  '/mapa/': 'mapa/index.html'
});

const REDIRECIONAMENTOS = Object.freeze({
  '/': '/login',
  '/index.html': '/login',
  '/login2/index.html': '/login2',
  '/login/index.html': '/login',
  '/minha-carteira': '/minha-carteira/visao-geral/produto',
  '/minha-carteira/': '/minha-carteira/visao-geral/produto',
  '/minha-carteira/visao-geral': '/minha-carteira/visao-geral/produto'
});

const DIRETORIOS_ESTATICOS = Object.freeze([
  'assets',
  'login',
  'login2',
  'minha-carteira',
  'estatisticas',
  'proventos',
  'mapa'
]);

const CAMINHOS_CHROME = Object.freeze([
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
]);

const TICKERS_MERCADO_PERMITIDOS = Object.freeze({
  'BOVA11.SA': true,
  'IVVB11.SA': true,
  '^IFIX': true,
  'GC=F': true,
  'SI=F': true,
  'USDBRL=X': true,
  'BTC-BRL': true,
  'BTC-USD': true
});

function carregarConfig(env = process.env) {
  const b2c = {
    loginEndpoint: env.B3_B2C_LOGIN_ENDPOINT || B2C.loginEndpoint,
    tokenEndpoint: env.B3_B2C_TOKEN_ENDPOINT || B2C.tokenEndpoint,
    policy: env.B3_B2C_POLICY || B2C.policy,
    redirectUri: env.B3_REDIRECT_URI || B2C.redirectUri,
    scope: env.B3_B2C_SCOPE || B2C.scope,
    clientId: env.B3_CLIENT_ID || B2C.clientId,
    apiGateway: B2C.apiGateway
  };

  return {
    raiz: RAIZ,
    porta: Number(env.PORT) || 3555,
    modoFixture: env.B3_FIXTURES === '1',
    b2c,
    b2cClientId: (env.B3_CLIENT_ID || B2C.clientId || '').trim(),
    urlAmbienteB3: env.B3_AMBIENTE_URL || URL_AMBIENTE_B3,
    ttlAmbienteB3Ms: 60 * 60 * 1000,
    uaChrome: UA_CHROME,
    tipos: TIPOS,
    rotas: ROTAS,
    redirecionamentos: REDIRECIONAMENTOS,
    diretoriosEstaticos: DIRETORIOS_ESTATICOS,
    caminhosChrome: CAMINHOS_CHROME,
    tickersMercadoPermitidos: TICKERS_MERCADO_PERMITIDOS,
    cookieSessao: 'b3i_sessao',
    ttlSessaoMs: 8 * 60 * 60 * 1000,
    ttlCacheMs: 30 * 1000,
    ttlCacheArquivoMs: 5 * 60 * 1000,
    diretorioDados: path.join(RAIZ, 'dados'),
    limiteCorpo: '16kb',
    limiteTentativas: 8,
    janelaTentativasMs: 10 * 60 * 1000,
    ttlCacheMercadoMs: 5 * 60 * 1000,
    intervaloLimpezaMs: 60 * 1000,
    maxIfixAnos: 16
  };
}

module.exports = {
  carregarConfig,
  B2C,
  URL_AMBIENTE_B3,
  TIPOS,
  ROTAS,
  REDIRECIONAMENTOS,
  DIRETORIOS_ESTATICOS,
  CAMINHOS_CHROME,
  TICKERS_MERCADO_PERMITIDOS,
  UA_CHROME
};
