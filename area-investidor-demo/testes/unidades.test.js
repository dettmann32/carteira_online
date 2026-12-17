'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const { carregarConfig } = require('../src/config');
const { ErroApi, ErroLogin } = require('../src/errors');
const { soDigitos, formatarCPF, numeroBR, numeroPtBR, primeiroNumero } = require('../src/lib/numeros');
const { dadosDoIdToken, nomeDoInvestidor } = require('../src/lib/jwt');
const {
  tipoMacroDoAtivo,
  enriquecerAtivos,
  normalizarItens,
  precoMedioDoItem,
  precoAtualDoItem
} = require('../src/domain/ativos');
const { ArmazenamentoSessoes } = require('../src/services/sessions');
const { criarLimitadorTentativas, ipDaRequisicao } = require('../src/middleware/rate-limit');
const { criarServicoMercado, dataValida } = require('../src/services/mercado');
const { criarClienteB3 } = require('../src/services/b3-client');
const {
  criarServicoCarteira,
  dataReferenciaPosicaoV2,
  mapaLimitado,
  itensDeRentabilidade,
  custoMedioDaRentabilidade,
  codigoDaNegociacao,
  calcularPrecosMediosDaNegociacao
} = require('../src/services/b3-dados');
const {
  criarDescobridorAmbienteB2C,
  montarConfiguracaoB2C
} = require('../src/services/b3-ambiente');
const { criarServicoAutenticacao } = require('../src/services/b2c');
const { criarApp } = require('../src/app');

const configTeste = () => {
  const config = carregarConfig({ B3_FIXTURES: '0' });
  // Evita que testes leiam/escrevam o cache JSON real em disco.
  config.ttlCacheArquivoMs = 0;
  config.diretorioDados = require('node:os').tmpdir() + '/b3-test-' + process.pid;
  return config;
};

async function comServidor(app, funcao) {
  const servidor = app.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  const { port } = servidor.address();
  const baseUrl = 'http://127.0.0.1:' + port;

  try {
    await funcao(baseUrl);
  } finally {
    await new Promise((resolver) => servidor.close(resolver));
  }
}

function cookieDe(resposta) {
  return resposta.headers
    .getSetCookie()
    .map((item) => item.split(';')[0])
    .join('; ');
}

function idTokenCom(claims) {
  return (
    'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.assinatura'
  );
}

test('converte números, CPF e campos no formato brasileiro', () => {
  assert.equal(soDigitos('123.456.789-09'), '12345678909');
  assert.equal(formatarCPF('12345678909'), '123.456.789-09');
  assert.equal(formatarCPF('123'), '123');

  assert.equal(numeroBR('R$ 1.234,56'), 1234.56);
  assert.equal(numeroBR('-3,2%'), -3.2);
  assert.equal(numeroBR('1234.56'), 1234.56);
  assert.equal(numeroBR('abc'), 0);
  assert.equal(numeroBR(null), 0);
  assert.equal(numeroBR(Infinity), 0);

  assert.equal(numeroPtBR('1.234,56'), 1234.56);
  assert.ok(Number.isNaN(numeroPtBR('')));

  assert.equal(primeiroNumero({ a: '0', b: '2,5' }, ['a', 'b']), 2.5);
  assert.equal(primeiroNumero({ a: '0' }, ['a'], true), 0);
  assert.equal(primeiroNumero({ a: 0, b: 7 }, ['a', 'b']), 0);
});

test('lê claims do id_token e nome do investidor', () => {
  const claims = { name: 'Maria Silva', given_name: 'Maria' };
  assert.deepEqual(dadosDoIdToken(idTokenCom(claims)), claims);
  assert.deepEqual(dadosDoIdToken('invalido'), {});

  assert.equal(nomeDoInvestidor(claims), 'Maria Silva');
  assert.equal(nomeDoInvestidor({ given_name: 'João', family_name: 'Souza' }), 'João Souza');
  assert.equal(nomeDoInvestidor({}), 'Investidor');
  assert.equal(nomeDoInvestidor(null), 'Investidor');
});

test('classifica e enriquece ativos sem inventar preço', () => {
  assert.equal(tipoMacroDoAtivo({ codigo: 'PETR4', classe: 'Renda Variável' }), 'Ações');
  assert.equal(tipoMacroDoAtivo({ codigo: 'HGLG11', nome: 'Fundo' }), 'FIIs');
  assert.equal(tipoMacroDoAtivo({ codigo: 'IVVB11', nome: 'iShares S&P 500' }), 'ETFs');
  assert.equal(tipoMacroDoAtivo({ codigo: 'HASH11', nome: 'ETF de cripto' }), 'Cripto');
  assert.equal(tipoMacroDoAtivo({ codigo: 'AAPL34', nome: 'Apple' }), 'BDRs');
  assert.equal(tipoMacroDoAtivo({ codigo: 'CDB', classe: 'Renda Fixa' }), 'Renda Fixa');
  assert.equal(tipoMacroDoAtivo({ codigo: 'XPTO', nome: 'Outro' }), 'Outros');

  const ativos = enriquecerAtivos([
    {
      codigo: 'PETR4',
      nome: 'Petrobras PN',
      classe: 'Renda Variável',
      quantidade: 3200,
      preco: 38.42,
      precoMedio: 31.2
    },
    {
      codigo: 'CDB',
      nome: 'CDB Banco X',
      classe: 'Renda Fixa',
      quantidade: 1,
      precoAtual: 123,
      precoMedio: 100
    }
  ]);

  assert.equal(ativos[0].tipoAtivo, 'Ações');
  assert.equal(ativos[0].setor, 'Petróleo e Gás');
  assert.equal(ativos[0].especie, 'PN');
  assert.equal(ativos[0].precoAtual, 38.42);
  assert.equal(ativos[0].precoMedio, 31.2);

  assert.equal(ativos[1].tipoAtivo, 'Renda Fixa');
  assert.equal(ativos[1].precoAtual, 0);
  assert.equal(ativos[1].precoMedio, 0);

  assert.equal(precoMedioDoItem({ valorCusto: 100, quantidade: 4 }), 25);
  assert.equal(precoAtualDoItem({ valor: 200, quantidade: 4 }), 50);
});

test('normaliza itens e agrupa os filhos quando o grupo não tem valor', () => {
  const itens = normalizarItens([
    {
      id: 1,
      nomeProduto: 'Ações',
      valorTotalFormatado: 'R$ 10,00',
      porcentagem: '10%'
    },
    {
      codigoProduto: '2',
      nome: 'Grupo',
      itens: [{ valor: 5 }, { valor: 7 }]
    },
    { id: 3, nome: 'Zerado', valor: 0, porcentagem: 0 }
  ]);

  assert.equal(itens.length, 2);
  assert.equal(itens[0].id, '1');
  assert.equal(itens[0].valor, 10);
  assert.equal(itens[0].percentual, 10);
  assert.equal(itens[1].id, '2');
  assert.equal(itens[1].valor, 12);
});

test('extrai o custo médio pago do endpoint de rentabilidade', async () => {
  const resposta = [
    {
      descTpProduto: 'ações',
      rentabilidades: [
        { codAtivo: 'PETR4', custo: 31.2, custoFormatado: 'R$ 31,20' },
        { codAtivo: 'VALE3', custoFormatado: 'R$ 68,10' }
      ]
    },
    {
      descTpProduto: 'fundos imobiliários',
      rentabilidades: [{ codAtivo: 'HGLG11', custo: '151.30' }]
    }
  ];

  const itens = itensDeRentabilidade(resposta);
  assert.equal(itens.length, 3);
  assert.equal(custoMedioDaRentabilidade(itens[0]), 31.2);
  assert.equal(custoMedioDaRentabilidade(itens[1]), 68.1);
  assert.equal(custoMedioDaRentabilidade(itens[2]), 151.3);

  const chamadas = [];
  const servico = criarServicoCarteira({
    config: configTeste(),
    cliente: {
      apiB3: async (caminho) => {
        chamadas.push(caminho);
        return resposta;
      }
    }
  });

  const ativos = [
    { codigo: 'petr4 ', precoMedio: 0 },
    { codigo: 'VALE3', precoMedio: 0 },
    { codigo: 'HGLG11', precoMedio: 0 },
    { codigo: 'ITUB4', precoMedio: 0 }
  ];

  await servico.aplicarCustoMedio(ativos, [], 'token');

  assert.ok(chamadas[0].includes('/negocio-rentabilidade/api/v3/ativo'));
  assert.equal(ativos[0].precoMedio, 31.2);
  assert.equal(ativos[1].precoMedio, 68.1);
  assert.equal(ativos[2].precoMedio, 151.3);
  assert.equal(ativos[3].precoMedio, 0);
});

test('normaliza o código negociado no mercado fracionário', () => {
  assert.equal(codigoDaNegociacao({ codigoNegociacao: 'BBAS3F', mercado: 'Mercado Fracionário' }), 'BBAS3');
  assert.equal(codigoDaNegociacao({ codigoNegociacao: 'PETR4', mercado: 'Mercado à Vista' }), 'PETR4');
  assert.equal(codigoDaNegociacao({ codigoNegociacao: 'ABC', mercado: 'Mercado Fracionário' }), 'ABC');
  assert.equal(codigoDaNegociacao({}), '');
});

test('calcula o preço médio pela média ponderada das negociações', () => {
  const negociacoes = [
    // Fracionário: 4 + 3 cotas de BBAS3 a preços diferentes.
    { data: '2026-10-26T00:00:00', tipoMovimentacao: 'Compra', mercado: 'Mercado Fracionário', codigoNegociacao: 'BBAS3F', quantidade: 4, valor: 69.88 },
    { data: '2026-10-26T00:00:00', tipoMovimentacao: 'Compra', mercado: 'Mercado Fracionário', codigoNegociacao: 'BBAS3F', quantidade: 3, valor: 52.08 },
    // Venda parcial de VGIR11 deve manter o preço médio das cotas restantes.
    { data: '2026-10-15T00:00:00', tipoMovimentacao: 'Compra', mercado: 'Mercado à Vista', codigoNegociacao: 'VGIR11', quantidade: 3, valor: 29.01 },
    { data: '2026-10-16T00:00:00', tipoMovimentacao: 'Compra', mercado: 'Mercado à Vista', codigoNegociacao: 'VGIR11', quantidade: 3, valor: 29.13 },
    { data: '2026-10-20T00:00:00', tipoMovimentacao: 'Venda', mercado: 'Mercado à Vista', codigoNegociacao: 'VGIR11', quantidade: 3, valor: 28.86 },
    // Bonificação não tem valor pago e não deve entrar no cálculo.
    { data: '2026-10-21T00:00:00', tipoMovimentacao: 'Bonificação', mercado: 'Mercado à Vista', codigoNegociacao: 'VGIR11', quantidade: 1, valor: 0 }
  ];

  const precos = calcularPrecosMediosDaNegociacao(negociacoes);

  // BBAS3: (69,88 + 52,08) / 7 = 17,422857...
  assert.ok(Math.abs(precos.BBAS3.precoMedio - 121.96 / 7) < 1e-9);
  assert.equal(precos.BBAS3.quantidade, 7);

  // VGIR11: compras a (29,01 + 29,13) / 6 = 9,69; venda de 3 mantém 9,69.
  assert.ok(Math.abs(precos.VGIR11.precoMedio - (29.01 + 29.13) / 6) < 1e-9);
  assert.equal(precos.VGIR11.quantidade, 3);

  // Ativo totalmente vendido não deve aparecer.
  const vendido = calcularPrecosMediosDaNegociacao([
    { data: '2026-01-01T00:00:00', tipoMovimentacao: 'Compra', codigoNegociacao: 'XPTO3', quantidade: 2, valor: 20 },
    { data: '2026-01-02T00:00:00', tipoMovimentacao: 'Venda', codigoNegociacao: 'XPTO3', quantidade: 2, valor: 22 }
  ]);
  assert.deepEqual(vendido, {});
});

test('usa o histórico de negociações quando a rentabilidade não informa custo', async () => {
  const chamadas = [];
  const servico = criarServicoCarteira({
    config: configTeste(),
    cliente: {
      apiB3: async (caminho) => {
        chamadas.push(caminho);
        if (caminho.includes('/negocio-rentabilidade/')) {
          throw new Error('sem custo');
        }
        return {
          paginaAtual: 1,
          totalPaginas: 1,
          itens: [
            {
              data: '2026-10-26T00:00:00',
              negociacaoAtivos: [
                { tipoMovimentacao: 'Compra', mercado: 'Mercado Fracionário', codigoNegociacao: 'PETR4F', quantidade: 5, valor: 155.0 }
              ]
            }
          ]
        };
      }
    }
  });

  const ativos = [
    { codigo: 'PETR4', quantidade: 5, precoMedio: 0 },
    // Histórico não cobre a custódia (só 1 negociação de 5 cotas): mantém "—".
    { codigo: 'VALE3', quantidade: 10, precoMedio: 0 }
  ];

  await servico.aplicarCustoMedio(ativos, [], 'token');

  assert.ok(chamadas.some((caminho) => caminho.includes('/negocio-negociacaoativos/')));
  assert.equal(ativos[0].precoMedio, 31);
  assert.equal(ativos[1].precoMedio, 0);
});

test('recua um dia quando a B3 ainda não carregou a data final', async () => {
  let tentativasNegociacao = 0;

  const servico = criarServicoCarteira({
    config: configTeste(),
    cliente: {
      apiB3: async (caminho) => {
        if (caminho.includes('/negocio-rentabilidade/')) throw new Error('sem custo');

        tentativasNegociacao++;
        if (tentativasNegociacao === 1) {
          return { itens: [], totalPaginas: 1, excecoes: ['Negociação Ativos'] };
        }

        return {
          itens: [
            {
              data: '2026-10-26T00:00:00',
              negociacaoAtivos: [
                { tipoMovimentacao: 'Compra', mercado: 'Mercado à Vista', codigoNegociacao: 'PETR4', quantidade: 2, valor: 60 }
              ]
            }
          ],
          totalPaginas: 1,
          excecoes: []
        };
      }
    }
  });

  const ativos = [{ codigo: 'PETR4', quantidade: 2, precoMedio: 0 }];
  await servico.aplicarCustoMedio(ativos, [], 'token');

  assert.equal(tentativasNegociacao, 2);
  assert.equal(ativos[0].precoMedio, 30);
});

test('expira e remove sessões', () => {
  let agora = 1000;
  let sequencia = 0;
  const sessions = new ArmazenamentoSessoes({
    ttlMs: 100,
    now: () => agora,
    gerarId: () => 'sessao-' + ++sequencia
  });

  const id = sessions.criar('token', { nome: 'Teste' });
  assert.equal(id, 'sessao-1');
  assert.equal(sessions.obter(id).token, 'token');
  assert.equal(sessions.obter('inexistente'), null);

  agora = 1100;
  assert.equal(sessions.obter(id), null);
  assert.equal(sessions.tamanho, 0);

  sessions.criar('outro', { nome: 'Teste' });
  agora = 1300;
  sessions.limparExpiradas();
  assert.equal(sessions.tamanho, 0);
});

test('limita tentativas por IP e reinicia a janela', () => {
  let agora = 0;
  const limitador = criarLimitadorTentativas({ max: 2, windowMs: 100, now: () => agora });
  const requisicao = {
    headers: { 'x-forwarded-for': '198.51.100.10, 10.0.0.1' },
    socket: { remoteAddress: '127.0.0.1' }
  };

  assert.equal(ipDaRequisicao(requisicao), '198.51.100.10');
  assert.equal(limitador.podeTentar(requisicao), true);
  assert.equal(limitador.podeTentar(requisicao), true);
  assert.equal(limitador.podeTentar(requisicao), false);

  agora = 101;
  assert.equal(limitador.podeTentar(requisicao), true);

  limitador.limpar(requisicao);
  assert.equal(limitador.podeTentar(requisicao), true);

  assert.equal(
    ipDaRequisicao({ headers: {}, socket: { remoteAddress: '10.1.2.3' } }),
    '10.1.2.3'
  );
});

test('serviço de mercado valida parâmetros, busca e usa cache', async () => {
  const config = configTeste();
  let chamadas = 0;
  let agora = 1000;
  const urls = [];

  const mercado = criarServicoMercado({
    config,
    now: () => agora,
    fetchImpl: async (url) => {
      chamadas++;
      urls.push(url);
      return {
        ok: true,
        status: 200,
        json: async () => ({ chart: { result: [{ meta: { symbol: 'BOVA11.SA' } }] } })
      };
    }
  });

  await assert.rejects(
    mercado.buscarYahoo({ ticker: 'invalido' }),
    (erro) => erro.codigo === 'ticker_invalido'
  );
  await assert.rejects(
    mercado.buscarYahoo({ ticker: 'BOVA11.SA', range: '500y' }),
    (erro) => erro.codigo === 'parametros_invalidos'
  );

  const dados = await mercado.buscarYahoo({ ticker: 'BOVA11.SA', range: '1y' });
  assert.equal(dados.chart.result[0].meta.symbol, 'BOVA11.SA');
  assert.equal(chamadas, 1);
  assert.match(urls[0], /query1\.finance\.yahoo\.com/);
  assert.match(urls[0], /range=1y/);

  await mercado.buscarYahoo({ ticker: 'BOVA11.SA', range: '1y' });
  assert.equal(chamadas, 1, 'a segunda consulta deve vir do cache');

  agora += config.ttlCacheMercadoMs + 1;
  await mercado.buscarYahoo({ ticker: 'BOVA11.SA', range: '1y' });
  assert.equal(chamadas, 2, 'o cache deve expirar');

  assert.equal(dataValida('29/02/2024'), true);
  assert.equal(dataValida('31/02/2024'), false);
  await assert.rejects(
    mercado.buscarCdi({ dataInicial: '2024-01-01', dataFinal: '2024-02-01' }),
    (erro) => erro.codigo === 'datas_invalidas'
  );
});

test('serviço de mercado converte falhas externas em ErroApi', async () => {
  const config = configTeste();

  const semRede = criarServicoMercado({
    config,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  await assert.rejects(
    semRede.buscarYahoo({ ticker: 'BOVA11.SA' }),
    (erro) => erro instanceof ErroApi && erro.tipo === 'mercado_rede'
  );

  const comErro = criarServicoMercado({
    config,
    fetchImpl: async () => ({ ok: false, status: 503 })
  });
  await assert.rejects(
    comErro.buscarYahoo({ ticker: 'BOVA11.SA' }),
    (erro) => erro instanceof ErroApi && erro.tipo === 'mercado_fonte'
  );

  const respostaInvalida = criarServicoMercado({
    config,
    fetchImpl: async () => ({
      ok: true,
      json: async () => {
        throw new Error('json inválido');
      }
    })
  });
  await assert.rejects(
    respostaInvalida.buscarYahoo({ ticker: 'BOVA11.SA' }),
    (erro) => erro instanceof ErroApi && erro.tipo === 'mercado_formato'
  );
});

test('cliente da B3 envia token, cache-guid e traduz erros', async () => {
  const config = configTeste();
  let pedido;
  const cliente = criarClienteB3({
    config,
    fetchImpl: async (url, opcoes) => {
      pedido = { url, opcoes };
      return { ok: true, status: 200, text: async () => '{"data":{"ok":true}}' };
    }
  });

  const dados = await cliente.apiB3('/rota?x=1', 'token-secreto');
  assert.deepEqual(dados, { data: { ok: true } });
  assert.match(pedido.url, /^https:\/\/investidor\.b3\.com\.br\/rota\?x=1/);
  assert.match(pedido.url, /cache-guid=/);
  assert.equal(pedido.opcoes.headers.Authorization, 'Bearer token-secreto');

  const comErro = criarClienteB3({
    config,
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'negado' })
  });
  await assert.rejects(
    comErro.apiB3('/rota', 'token'),
    (erro) => erro instanceof ErroApi && erro.status === 401 && erro.tipo === 'b3'
  );

  const jsonInvalido = criarClienteB3({
    config,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => 'não é json' })
  });
  await assert.rejects(
    jsonInvalido.apiB3('/rota', 'token'),
    (erro) => erro instanceof ErroApi && /resposta inválida/.test(erro.message)
  );

  const semRede = criarClienteB3({
    config,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  await assert.rejects(
    semRede.apiB3('/rota', 'token'),
    (erro) => erro instanceof ErroApi && erro.tipo === 'rede'
  );
});

test('usa curl por padrão, sem colocar o token em argumentos', async () => {
  const config = configTeste();
  let recebido = null;

  const cliente = criarClienteB3({
    config,
    curlImpl: async (url, token, cfg) => {
      recebido = { url, token, ua: cfg.uaChrome };
      return { status: 200, texto: '{"data":{"ok":true}}' };
    }
  });

  const dados = await cliente.apiB3('/rota?x=1', 'token-secreto');
  assert.deepEqual(dados, { data: { ok: true } });
  assert.match(recebido.url, /^https:\/\/investidor\.b3\.com\.br\/rota\?x=1/);
  assert.match(recebido.url, /cache-guid=/);
  assert.equal(recebido.token, 'token-secreto');

  const negado = criarClienteB3({
    config,
    curlImpl: async () => ({ status: 401, texto: 'negado' })
  });
  await assert.rejects(
    negado.apiB3('/rota', 'token'),
    (erro) => erro instanceof ErroApi && erro.status === 401 && erro.tipo === 'b3'
  );
});

test('cai para o fetch quando o curl não está disponível', async () => {
  const config = configTeste();
  let usouFetch = false;

  const cliente = criarClienteB3({
    config,
    usarCurl: true,
    curlImpl: async () => {
      throw new Error('curl ausente');
    },
    fetchImpl: async () => {
      usouFetch = true;
      return { ok: true, status: 200, text: async () => '{"fallback":true}' };
    }
  });

  assert.deepEqual(await cliente.apiB3('/rota', 'token'), { fallback: true });
  assert.equal(usouFetch, true);
});

test('calcula a data D-1 no fuso de São Paulo e executa mapa limitado', async () => {
  assert.equal(
    dataReferenciaPosicaoV2(new Date('2026-12-03T12:00:00Z')),
    '2026-12-02'
  );

  const resultados = await mapaLimitado([1, 2, 3], 2, async (valor) => {
    if (valor === 2) throw new Error('falhou');
    return valor * 10;
  });
  assert.deepEqual(resultados, [10, [], 30]);
});

test('login real usa o token apenas no servidor e mapeia erros do B2C', async () => {
  const config = configTeste();
  const sessions = new ArmazenamentoSessoes({ ttlMs: config.ttlSessaoMs });
  const erros = {
    credenciais: 401,
    mfa: 409,
    antifraude: 403,
    ambiente: 503,
    b2c: 502,
    rede: 502
  };

  const autenticacao = {
    async autenticarB3(cpf, senha) {
      if (senha in erros) throw new ErroLogin(senha, 'erro ' + senha, { codigo: 'X' });
      return {
        accessToken: 'token-secreto',
        idToken: idTokenCom({ name: 'Fulano de Tal' }),
        expiresIn: 3600
      };
    }
  };

  const app = criarApp({
    config,
    sessions,
    autenticacao,
    logger: { error() {} }
  });

  await comServidor(app, async (baseUrl) => {
    const login = await fetch(baseUrl + '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cpf: '12345678909', senha: 'correta' })
    });

    assert.equal(login.status, 200);
    const corpo = await login.json();
    assert.equal(corpo.investidor.nome, 'Fulano de Tal');
    assert.equal(corpo.investidor.documento, '123.456.789-09');

    const cookie = cookieDe(login);
    const id = cookie.split('=')[1];
    assert.equal(sessions.obter(id).token, 'token-secreto');

    const sessao = await fetch(baseUrl + '/api/sessao', { headers: { Cookie: cookie } });
    const dadosSessao = await sessao.json();
    assert.equal(dadosSessao.autenticado, true);
    assert.equal(JSON.stringify(dadosSessao).includes('token-secreto'), false);

    for (const [tipo, status] of Object.entries(erros)) {
      const resposta = await fetch(baseUrl + '/api/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.0.0.' + Object.keys(erros).indexOf(tipo)
        },
        body: JSON.stringify({ cpf: '12345678909', senha: tipo })
      });

      assert.equal(resposta.status, status, tipo);
      const dados = await resposta.json();
      assert.equal(dados.erro, tipo);
      assert.deepEqual(dados.detalhe, { codigo: 'X' });
    }
  });
});

test('rotas de dados traduzem erros da B3 e removem a sessão expirada', async () => {
  const config = configTeste();
  const sessions = new ArmazenamentoSessoes({ ttlMs: config.ttlSessaoMs });
  const id = sessions.criar('token', { nome: 'Teste', documento: '000.000.000-00' });
  const cookie = 'b3i_sessao=' + id;
  let erroAtual = null;

  const carteira = {
    async obterDados() {
      if (erroAtual) throw erroAtual;
      return {
        carteira: { resumo: { valorTotal: 1 } },
        ativos: { ativos: [] }
      };
    }
  };

  const app = criarApp({
    config,
    sessions,
    carteira,
    autenticacao: { async autenticarB3() { throw new Error('não usado'); } },
    logger: { error() {} }
  });

  await comServidor(app, async (baseUrl) => {
    const ok = await fetch(baseUrl + '/api/carteira', { headers: { Cookie: cookie } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { resumo: { valorTotal: 1 } });

    erroAtual = new ErroApi('b3', 'falhou');
    const falha = await fetch(baseUrl + '/api/ativos', { headers: { Cookie: cookie } });
    assert.equal(falha.status, 502);
    assert.equal((await falha.json()).erro, 'b3');

    erroAtual = new ErroApi('b3', 'expirado');
    erroAtual.status = 401;
    const expirada = await fetch(baseUrl + '/api/carteira', { headers: { Cookie: cookie } });
    assert.equal(expirada.status, 401);
    assert.equal((await expirada.json()).erro, 'nao_autenticado');
    assert.equal(sessions.obter(id), null);
  });
});

test('monta a configuração do B2C a partir do environment.json da B3', () => {
  const padroes = configTeste().b2c;

  const completa = montarConfiguracaoB2C({
    ambiente: {
      b2cClientId: 'cliente-da-b3',
      b2cLoginEndpoint: 'https://b2c.exemplo/authorize',
      b2cTokenEndpoint: 'https://b2c.exemplo/token',
      b2cPolicySignIn: 'POLITICA',
      b2cScope: 'openid escopo'
    },
    padroes
  });

  assert.deepEqual(completa, {
    clientId: 'cliente-da-b3',
    loginEndpoint: 'https://b2c.exemplo/authorize',
    tokenEndpoint: 'https://b2c.exemplo/token',
    policy: 'POLITICA',
    redirectUri: padroes.redirectUri,
    scope: 'openid escopo',
    host: 'https://b2c.exemplo'
  });

  const forcado = montarConfiguracaoB2C({
    ambiente: { b2cClientId: 'ignorado' },
    padroes: { ...padroes, scope: 'openid escopo' },
    clientId: 'via-ambiente'
  });
  assert.equal(forcado.clientId, 'via-ambiente');
  assert.equal(forcado.loginEndpoint, padroes.loginEndpoint);

  assert.equal(montarConfiguracaoB2C({ ambiente: {}, padroes: { redirectUri: 'https://www.investidor.b3.com.br' } }), null);
  const comDefaults = montarConfiguracaoB2C({
    ambiente: {},
    padroes
  });
  assert.ok(comDefaults, 'com defaults públicos completos monta a configuração');
  assert.equal(comDefaults.clientId, padroes.clientId);
  assert.equal(
    montarConfiguracaoB2C({
      ambiente: { b2cClientId: 'x' },
      padroes: { ...padroes, loginEndpoint: 'endereco-invalido' }
    }),
    null
  );
});

test('descobre o ambiente do B2C na primeira tela e mantém cache', async () => {
  const config = {
    ...configTeste(),
    urlAmbienteB3: 'https://exemplo.test/assets/environment.json',
    b2cClientId: ''
  };
  const ambienteJson = {
    b2cClientId: 'cliente-de-teste-da-b3',
    b2cLoginEndpoint: 'https://b3investidor.b2clogin.com/tenant/oauth2/v2.0/authorize',
    b2cTokenEndpoint: 'https://b3investidor.b2clogin.com/tenant/oauth2/v2.0/token',
    b2cPolicySignIn: 'B2C_1A_SIGN_IN',
    b2cScope: 'openid https://tenant/Read.All'
  };

  let agora = 1000;
  let chamadas = 0;
  const urls = [];
  const descobridor = criarDescobridorAmbienteB2C({
    config,
    now: () => agora,
    logger: { error() {} },
    fetchImpl: async (url) => {
      chamadas++;
      urls.push(url);
      return { ok: true, status: 200, json: async () => ambienteJson };
    }
  });

  const primeira = await descobridor.obter();
  const segunda = await descobridor.obter();

  assert.equal(chamadas, 1, 'a segunda leitura deve vir do cache');
  assert.equal(urls[0], config.urlAmbienteB3);
  assert.equal(primeira.clientId, ambienteJson.b2cClientId);
  assert.equal(primeira.host, 'https://b3investidor.b2clogin.com');
  assert.deepEqual(segunda, primeira);

  agora += config.ttlAmbienteB3Ms + 1;
  await descobridor.obter();
  assert.equal(chamadas, 2, 'o cache deve expirar');

  descobridor.limparCache();
  await descobridor.obter();
  assert.equal(chamadas, 3);
});

test('deduplica buscas simultâneas do ambiente da B3', async () => {
  const config = {
    ...configTeste(),
    urlAmbienteB3: 'https://exemplo.test/assets/environment.json',
    b2cClientId: ''
  };

  let resolver;
  let chamadas = 0;
  const respostaPendente = new Promise((resolverPromessa) => {
    resolver = resolverPromessa;
  });

  const descobridor = criarDescobridorAmbienteB2C({
    config,
    logger: { error() {} },
    fetchImpl: () => {
      chamadas++;
      return respostaPendente;
    }
  });

  const a = descobridor.obter();
  const b = descobridor.obter();
  resolver({
    ok: true,
    status: 200,
    json: async () => ({
      b2cClientId: 'cliente',
      b2cLoginEndpoint: 'https://b2c.exemplo/authorize',
      b2cTokenEndpoint: 'https://b2c.exemplo/token',
      b2cPolicySignIn: 'P',
      b2cScope: 'openid x'
    })
  });

  const [resultadoA, resultadoB] = await Promise.all([a, b]);
  assert.equal(chamadas, 1);
  assert.deepEqual(resultadoA, resultadoB);
});

test('erros ao descobrir o ambiente viram ErroLogin de ambiente quando não há fallback completo', async () => {
  const base = {
    ...configTeste(),
    urlAmbienteB3: 'https://exemplo.test/assets/environment.json',
    b2cClientId: '',
    b2c: { ...configTeste().b2c, clientId: '', scope: '' }
  };

  const falhaDeRede = criarDescobridorAmbienteB2C({
    config: base,
    logger: { error() {}, warn() {} },
    usarCurl: false,
    fetchImpl: async () => {
      throw new Error('offline');
    }
  });
  await assert.rejects(
    falhaDeRede.obter(),
    (erro) => erro instanceof ErroLogin && erro.tipo === 'ambiente'
  );

  const respostaRuim = criarDescobridorAmbienteB2C({
    config: base,
    logger: { error() {}, warn() {} },
    usarCurl: false,
    fetchImpl: async () => ({ ok: false, status: 503 })
  });
  await assert.rejects(
    respostaRuim.obter(),
    (erro) =>
      erro instanceof ErroLogin &&
      erro.tipo === 'ambiente' &&
      /configuração de login/.test(erro.message)
  );

  const jsonIncompleto = criarDescobridorAmbienteB2C({
    config: base,
    logger: { error() {}, warn() {} },
    usarCurl: false,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({})
    })
  });
  await assert.rejects(
    jsonIncompleto.obter(),
    (erro) => erro instanceof ErroLogin && erro.tipo === 'ambiente'
  );
});

test('usa curl como fallback quando o fetch do Node é bloqueado', async () => {
  const config = {
    ...configTeste(),
    urlAmbienteB3: 'https://exemplo.test/assets/environment.json',
    b2cClientId: ''
  };

  let comando = '';
  let argumentos = [];
  const descobridor = criarDescobridorAmbienteB2C({
    config,
    logger: { error() {} },
    usarCurl: true,
    fetchImpl: async () => ({ ok: false, status: 403 }),
    executarImpl: async (cmd, args) => {
      comando = cmd;
      argumentos = args;
      return {
        stdout: JSON.stringify({
          b2cClientId: 'cliente-via-curl',
          b2cLoginEndpoint: 'https://b2c.exemplo/authorize',
          b2cTokenEndpoint: 'https://b2c.exemplo/token',
          b2cPolicySignIn: 'P',
          b2cScope: 'openid x'
        })
      };
    }
  });

  const b2c = await descobridor.obter();
  assert.equal(b2c.clientId, 'cliente-via-curl');
  assert.equal(comando, 'curl');
  assert.ok(argumentos.includes(config.urlAmbienteB3));
});

test('usa configuração pública padrão da B3 como fallback', () => {
  const cfg = configTeste();
  assert.equal(cfg.b2c.clientId, '711b0677-3672-4464-b183-76734fb21907');
  assert.equal(
    cfg.b2c.scope,
    'openid https://b3Investidor.onmicrosoft.com/802348e6-6f23-4d99-9445-45836861cdf4/Read.All'
  );
});

test('configuração padrão permite autenticar mesmo com environment.json bloqueado', async () => {
  const config = configTeste();
  const descobridor = criarDescobridorAmbienteB2C({
    config,
    logger: { error() {}, warn() {} },
    usarCurl: false,
    fetchImpl: async () => {
      throw new Error('bloqueado');
    }
  });

  const b2c = await descobridor.obter();
  assert.equal(b2c.clientId, config.b2c.clientId);
  assert.equal(b2c.scope, config.b2c.scope);
  assert.equal(b2c.loginEndpoint, config.b2c.loginEndpoint);
});

test('B3_CLIENT_ID tem prioridade e evita acessar a rede', async () => {
  const config = {
    ...configTeste(),
    b2c: { ...configTeste().b2c, scope: 'openid escopo' },
    b2cClientId: 'cliente-forcado',
    urlAmbienteB3: 'https://exemplo.test/assets/environment.json'
  };

  let chamadas = 0;
  const descobridor = criarDescobridorAmbienteB2C({
    config,
    logger: { error() {} },
    fetchImpl: async () => {
      chamadas++;
      throw new Error('não deveria buscar');
    }
  });

  const b2c = await descobridor.obter();
  assert.equal(chamadas, 0);
  assert.equal(b2c.clientId, 'cliente-forcado');
  assert.equal(b2c.loginEndpoint, config.b2c.loginEndpoint);
  assert.equal(b2c.policy, config.b2c.policy);
});

test('expõe os parâmetros públicos do login sem vazar token', async () => {
  const config = configTeste();
  const b2c = {
    clientId: 'cliente-atual',
    loginEndpoint: 'https://b2c.exemplo/authorize',
    tokenEndpoint: 'https://b2c.exemplo/token',
    policy: 'B2C_1A_SIGN_IN',
    redirectUri: 'https://www.investidor.b3.com.br',
    scope: 'openid escopo',
    host: 'https://b2c.exemplo'
  };

  const app = criarApp({
    config,
    ambiente: { async obter() { return b2c; } },
    logger: { error() {} }
  });

  await comServidor(app, async (baseUrl) => {
    const resposta = await fetch(baseUrl + '/api/configuracao-login');
    assert.equal(resposta.status, 200);
    const dados = await resposta.json();
    assert.deepEqual(dados, {
      p: b2c.policy,
      client_id: b2c.clientId,
      response_type: 'code id_token',
      redirect_uri: b2c.redirectUri,
      response_mode: 'query',
      scope: b2c.scope,
      prompt: 'login'
    });
    assert.equal('tokenEndpoint' in dados, false);
    assert.equal(JSON.stringify(dados).includes(b2c.tokenEndpoint), false);

    const post = await fetch(baseUrl + '/api/configuracao-login', {
      method: 'POST'
    });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get('allow'), 'GET, HEAD');
  });
});

test('devolve 503 quando a configuração do B2C não puder ser lida', async () => {
  const config = configTeste();
  const app = criarApp({
    config,
    ambiente: {
      async obter() {
        throw new ErroLogin('ambiente', 'sem configuração da B3');
      }
    },
    logger: { error() {} }
  });

  await comServidor(app, async (baseUrl) => {
    const resposta = await fetch(baseUrl + '/api/configuracao-login');
    assert.equal(resposta.status, 503);
    assert.deepEqual(await resposta.json(), {
      erro: 'ambiente',
      mensagem: 'sem configuração da B3'
    });
  });
});

test('o login consulta o ambiente da B3 antes de abrir o Chrome', async () => {
  const config = configTeste();
  let chromeChamado = false;

  const servico = criarServicoAutenticacao({
    config,
    ambiente: {
      async obter() {
        throw new ErroLogin('ambiente', 'sem configuração da B3');
      }
    },
    logger: { error() {} },
    chrome: {
      localizarChrome() {
        chromeChamado = true;
        return null;
      },
      esperarArquivo() {},
      conectarCdp() {},
      avaliarNoChrome() {}
    }
  });

  await assert.rejects(
    servico.autenticarB3('12345678909', 'senha'),
    (erro) => erro instanceof ErroLogin && erro.tipo === 'ambiente'
  );
  assert.equal(chromeChamado, false);
});

test('erros inesperados viram 500 em JSON', async () => {
  const config = configTeste();
  const sessions = new ArmazenamentoSessoes({ ttlMs: config.ttlSessaoMs });
  const id = sessions.criar('token', { nome: 'Teste' });

  const app = criarApp({
    config,
    sessions,
    carteira: {
      async obterDados() {
        throw new Error('boom');
      }
    },
    logger: { error() {} }
  });

  await comServidor(app, async (baseUrl) => {
    const resposta = await fetch(baseUrl + '/api/carteira', {
      headers: { Cookie: 'b3i_sessao=' + id }
    });
    assert.equal(resposta.status, 500);
    assert.deepEqual(await resposta.json(), {
      erro: 'interno',
      mensagem: 'Erro interno no servidor local.'
    });
  });
});
