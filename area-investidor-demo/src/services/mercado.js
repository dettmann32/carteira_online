'use strict';

const { ErroApi, ErroRequisicao } = require('../errors');
const { numeroPtBR } = require('../lib/numeros');

function dataValida(valor) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(valor)) return false;
  const partes = valor.split('/');
  const data = new Date(
    Number(partes[2]),
    Number(partes[1]) - 1,
    Number(partes[0])
  );

  return (
    data.getFullYear() === Number(partes[2]) &&
    data.getMonth() === Number(partes[1]) - 1 &&
    data.getDate() === Number(partes[0])
  );
}

function criarServicoMercado({
  config,
  fetchImpl = globalThis.fetch,
  now = () => Date.now()
} = {}) {
  const cache = new Map();

  function respostaCache(chave) {
    const item = cache.get(chave);
    if (!item) return null;

    if (now() >= item.expiraEm) {
      cache.delete(chave);
      return null;
    }

    return item.dados;
  }

  function guardarCache(chave, dados) {
    cache.set(chave, {
      dados,
      expiraEm: now() + config.ttlCacheMercadoMs
    });
  }

  async function buscarJsonExterno(url, chaveCache, nomeFonte) {
    const emCache = respostaCache(chaveCache);
    if (emCache) return emCache;

    let resposta;
    try {
      resposta = await fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': config.uaChrome
        },
        signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw new ErroApi(
        'mercado_rede',
        'Não foi possível conectar à fonte de dados (' + nomeFonte + ').'
      );
    }

    if (!resposta.ok) {
      throw new ErroApi(
        'mercado_fonte',
        nomeFonte + ' respondeu HTTP ' + resposta.status + '.'
      );
    }

    let dados;
    try {
      dados = await resposta.json();
    } catch {
      throw new ErroApi(
        'mercado_formato',
        'A fonte ' + nomeFonte + ' retornou dados inválidos.'
      );
    }

    guardarCache(chaveCache, dados);
    return dados;
  }

  async function buscarYahoo({ ticker = '', range = '5y', interval = '1d' }) {
    const tickerValido =
      config.tickersMercadoPermitidos[ticker] || /^[A-Z0-9]{4,12}\.SA$/.test(ticker);

    if (!tickerValido) {
      throw new ErroRequisicao('ticker_invalido', 'Ticker não permitido.');
    }

    if (!/^(1y|2y|5y|10y|5mo|max)$/.test(range) || interval !== '1d') {
      throw new ErroRequisicao(
        'parametros_invalidos',
        'Período ou intervalo inválido.'
      );
    }

    const chave = 'yahoo:' + ticker + ':' + range + ':' + interval;
    const destino =
      'https://query1.finance.yahoo.com/v8/finance/chart/' +
      encodeURIComponent(ticker) +
      '?range=' +
      encodeURIComponent(range) +
      '&interval=' +
      encodeURIComponent(interval) +
      '&events=history';

    return buscarJsonExterno(destino, chave, 'Yahoo Finance');
  }

  async function buscarFechamentoAnoB3(indice, ano) {
    const payload = Buffer.from(
      JSON.stringify({
        index: indice,
        year: ano,
        semesterInitial: false,
        pageSize: 20,
        language: 'pt-br'
      }),
      'utf8'
    ).toString('base64');

    const destino =
      'https://sistemaswebb3-listados.b3.com.br/indexStatisticsProxy/IndexCall/GetPortfolioDay/' +
      payload;

    return buscarJsonExterno(destino, 'b3:indice:' + indice + ':' + ano, 'B3 (índices)');
  }

  async function buscarIfix({ anos } = {}) {
    let quantidadeAnos = Number(anos) || 10;
    if (!Number.isFinite(quantidadeAnos) || quantidadeAnos < 1) quantidadeAnos = 10;
    if (quantidadeAnos > config.maxIfixAnos) quantidadeAnos = config.maxIfixAnos;

    const anoFim = new Date(now()).getFullYear();
    const anoIni = anoFim - quantidadeAnos + 1;
    const serie = [];

    for (let ano = anoIni; ano <= anoFim; ano++) {
      try {
        const dados = await buscarFechamentoAnoB3('IFIX', ano);
        const resultados = (dados && dados.results) || [];

        resultados.forEach((linha) => {
          for (let mes = 1; mes <= 12; mes++) {
            const valor = numeroPtBR(linha['rateValue' + mes]);
            if (Number.isFinite(valor) && valor > 0) {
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
      } catch {
        // Ano sem dados: segue para o próximo.
      }
    }

    serie.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));

    return {
      indice: 'IFIX',
      fonte: 'B3 — estatísticas de índices',
      de: serie.length ? serie[0].data : null,
      ate: serie.length ? serie[serie.length - 1].data : null,
      n: serie.length,
      serie
    };
  }

  async function buscarCdi({ dataInicial = '', dataFinal = '' } = {}) {
    if (!dataValida(dataInicial) || !dataValida(dataFinal)) {
      throw new ErroRequisicao(
        'datas_invalidas',
        'Informe dataInicial e dataFinal no formato dd/mm/aaaa.'
      );
    }

    const chave = 'bcb:cdi:' + dataInicial + ':' + dataFinal;
    const destino =
      'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json' +
      '&dataInicial=' +
      encodeURIComponent(dataInicial) +
      '&dataFinal=' +
      encodeURIComponent(dataFinal);

    return buscarJsonExterno(destino, chave, 'Banco Central');
  }

  function limparCacheExpirado() {
    const agora = now();
    cache.forEach((item, chave) => {
      if (agora >= item.expiraEm) cache.delete(chave);
    });
  }

  return {
    buscarYahoo,
    buscarIfix,
    buscarCdi,
    limparCacheExpirado
  };
}

module.exports = { criarServicoMercado, dataValida };
