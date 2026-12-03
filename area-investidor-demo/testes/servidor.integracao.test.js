'use strict';

const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const RAIZ = path.resolve(__dirname, '..');

let servidor;
let baseUrl;

function portaDisponivel() {
  return new Promise((resolve, reject) => {
    const socket = net.createServer();
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', () => {
      const { port } = socket.address();
      socket.close(() => resolve(port));
    });
  });
}

function iniciarServidor(porta) {
  const processo = spawn(process.execPath, ['server.js'], {
    cwd: RAIZ,
    env: {
      ...process.env,
      PORT: String(porta),
      B3_FIXTURES: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let saida = '';
  return new Promise((resolve, reject) => {
    const limite = setTimeout(() => {
      processo.kill('SIGKILL');
      reject(new Error('O servidor não iniciou a tempo.\n' + saida));
    }, 15000);

    processo.stdout.on('data', (pedaco) => {
      saida += pedaco.toString();
      if (saida.includes('Pressione Ctrl+C')) {
        clearTimeout(limite);
        resolve(processo);
      }
    });

    processo.stderr.on('data', (pedaco) => {
      saida += pedaco.toString();
    });

    processo.once('exit', (codigo) => {
      clearTimeout(limite);
      reject(new Error('O servidor encerrou durante a inicialização (código ' + codigo + ').\n' + saida));
    });
  });
}

async function requisitar(caminho, opcoes) {
  return fetch(baseUrl + caminho, opcoes);
}

function cookieDe(resposta) {
  const lista = resposta.headers.getSetCookie();
  return lista.map((item) => item.split(';')[0]).join('; ');
}

before(async () => {
  const porta = await portaDisponivel();
  baseUrl = 'http://127.0.0.1:' + porta;
  servidor = await iniciarServidor(porta);
});

after(() => {
  if (servidor && !servidor.killed) servidor.kill('SIGTERM');
});

test('redireciona a raiz para o login', async () => {
  const resposta = await requisitar('/', { redirect: 'manual' });
  assert.equal(resposta.status, 302);
  assert.equal(resposta.headers.get('location'), '/login');
});

test('serve as páginas de login e da carteira', async () => {
  for (const caminho of [
    '/login',
    '/login/',
    '/login2',
    '/login2/',
    '/minha-carteira/visao-geral/produto',
    '/minha-carteira/visao-geral/produto/',
    '/estatisticas',
    '/estatisticas/',
    '/mapa',
    '/mapa/'
  ]) {
    const resposta = await requisitar(caminho);
    assert.equal(resposta.status, 200, caminho);
    assert.match(resposta.headers.get('content-type') || '', /text\/html/, caminho);
  }
});

test('redireciona os atalhos da carteira', async () => {
  for (const caminho of ['/minha-carteira', '/minha-carteira/', '/minha-carteira/visao-geral']) {
    const resposta = await requisitar(caminho, { redirect: 'manual' });
    assert.equal(resposta.status, 302, caminho);
    assert.equal(resposta.headers.get('location'), '/minha-carteira/visao-geral/produto');
  }
});

test('responde 204 para o favicon e 404 em HTML para arquivo inexistente', async () => {
  const favicon = await requisitar('/favicon.ico');
  assert.equal(favicon.status, 204);

  const ausente = await requisitar('/nao-existe.html');
  assert.equal(ausente.status, 404);
  assert.match(ausente.headers.get('content-type') || '', /text\/html/);
  assert.match(await ausente.text(), /Página não encontrada/);
});

test('serve os assets e não expõe arquivos internos do projeto', async () => {
  const script = await requisitar('/assets/js/comum.js');
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type') || '', /text\/javascript/);

  for (const caminho of ['/server.js', '/package.json', '/src/app.js', '/testes/fixtures/ativos.json']) {
    const resposta = await requisitar(caminho);
    assert.equal(resposta.status, 404, caminho);
  }
});

test('informa que não há sessão sem expor token', async () => {
  const resposta = await requisitar('/api/sessao');
  assert.equal(resposta.status, 200);
  assert.deepEqual(await resposta.json(), { autenticado: false, modoTeste: true });
});

test('protege /api/carteira e /api/ativos quando não há sessão', async () => {
  for (const caminho of [
    '/api/carteira',
    '/api/carteira/',
    '/api/ativos',
    '/api/ativos/'
  ]) {
    const resposta = await requisitar(caminho);
    assert.equal(resposta.status, 401, caminho);
    assert.equal((await resposta.json()).erro, 'nao_autenticado');
  }
});

test('valida CPF, senha e JSON no login', async () => {
  const semCpf = await requisitar('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cpf: '123', senha: 'x' })
  });
  assert.equal(semCpf.status, 400);
  assert.equal((await semCpf.json()).erro, 'cpf');

  const semSenha = await requisitar('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cpf: '12345678909', senha: '' })
  });
  assert.equal(semSenha.status, 400);
  assert.equal((await semSenha.json()).erro, 'senha');

  const jsonInvalido = await requisitar('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{'
  });
  assert.equal(jsonInvalido.status, 400);
  assert.equal((await jsonInvalido.json()).erro, 'requisicao');

  const corpoGrande = await requisitar('/api/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '198.51.100.90'
    },
    body: JSON.stringify({ cpf: '12345678909', senha: 'x'.repeat(17000) })
  });
  assert.equal(corpoGrande.status, 400);
  const erroGrande = await corpoGrande.json();
  assert.equal(erroGrande.erro, 'requisicao');
  assert.match(erroGrande.mensagem, /muito grande/);
});

test('faz login no modo fixture, cria sessão e devolve os dados reais esperados', async () => {
  const login = await requisitar('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cpf: '123.456.789-09', senha: 'qualquer' })
  });

  assert.equal(login.status, 200);
  const corpo = await login.json();
  assert.equal(corpo.ok, true);
  assert.equal(corpo.modoTeste, true);
  assert.deepEqual(corpo.investidor, {
    nome: 'Investidor Teste',
    documento: '123.456.789-09',
    cpf: '12345678909'
  });

  const cookie = cookieDe(login);
  const setCookie = login.headers.getSetCookie().join('\n');
  assert.match(setCookie, /b3i_sessao=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.doesNotMatch(cookie, /token-de-teste/);

  const sessao = await requisitar('/api/sessao', { headers: { Cookie: cookie } });
  assert.equal(sessao.status, 200);
  const dadosSessao = await sessao.json();
  assert.equal(dadosSessao.autenticado, true);
  assert.equal(dadosSessao.modoTeste, true);
  assert.equal(JSON.stringify(dadosSessao).includes('token-de-teste'), false);

  const carteira = await requisitar('/api/carteira', { headers: { Cookie: cookie } });
  assert.equal(carteira.status, 200);
  const dadosCarteira = await carteira.json();
  assert.equal(dadosCarteira.origem, 'b3');
  assert.equal(dadosCarteira.investidor.documento, '123.456.789-09');
  assert.ok(Array.isArray(dadosCarteira.distribuicao.classe));

  const ativos = await requisitar('/api/ativos', { headers: { Cookie: cookie } });
  assert.equal(ativos.status, 200);
  const dadosAtivos = await ativos.json();
  assert.ok(Array.isArray(dadosAtivos.ativos));
  assert.ok(dadosAtivos.ativos.length > 0);
  assert.ok(dadosAtivos.ativos.every((ativo) => typeof ativo.tipoAtivo === 'string'));

  const logout = await requisitar('/api/logout', {
    method: 'POST',
    headers: { Cookie: cookie }
  });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.getSetCookie().join('\n'), /Max-Age=0/);

  const depois = await requisitar('/api/sessao', { headers: { Cookie: cookie } });
  assert.equal((await depois.json()).autenticado, false);
});

test('responde 405 com Allow nas rotas de API', async () => {
  const casos = [
    ['GET', '/api/login', 'POST'],
    ['GET', '/api/logout', 'POST'],
    ['POST', '/api/sessao', 'GET, HEAD'],
    ['DELETE', '/api/carteira', 'GET, HEAD'],
    ['DELETE', '/api/ativos', 'GET, HEAD']
  ];

  for (const [metodo, caminho, allow] of casos) {
    const resposta = await requisitar(caminho, { method: metodo });
    assert.equal(resposta.status, 405, metodo + ' ' + caminho);
    assert.equal(resposta.headers.get('allow'), allow, metodo + ' ' + caminho);
  }
});

test('responde 404 em JSON para rota de API inexistente', async () => {
  const resposta = await requisitar('/api/nao-existe');
  assert.equal(resposta.status, 404);
  assert.equal((await resposta.json()).erro, 'rota');
});

test('valida os parâmetros dos proxies de mercado antes de acessar a rede', async () => {
  const tickerInvalido = await requisitar('/api/mercado/yahoo?ticker=../../etc/passwd');
  assert.equal(tickerInvalido.status, 400);
  assert.equal((await tickerInvalido.json()).erro, 'ticker_invalido');

  const periodoInvalido = await requisitar('/api/mercado/yahoo?ticker=BOVA11.SA&range=500y');
  assert.equal(periodoInvalido.status, 400);
  assert.equal((await periodoInvalido.json()).erro, 'parametros_invalidos');

  const cdiInvalido = await requisitar('/api/mercado/cdi?dataInicial=2026-01-01&dataFinal=2026-02-01');
  assert.equal(cdiInvalido.status, 400);
  assert.equal((await cdiInvalido.json()).erro, 'datas_invalidas');
});

test('limita tentativas de login por IP', async () => {
  const ip = '203.0.113.77';
  const opcoes = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': ip
    },
    body: JSON.stringify({ cpf: '123', senha: 'x' })
  };

  for (let i = 0; i < 8; i++) {
    const resposta = await requisitar('/api/login', opcoes);
    assert.equal(resposta.status, 400, 'tentativa ' + (i + 1));
  }

  const excedeu = await requisitar('/api/login', opcoes);
  assert.equal(excedeu.status, 429);
  assert.equal((await excedeu.json()).erro, 'limite');
});
