'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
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

  function diretorioMercado() {
    return path.join(config.diretorioDados || path.join(config.raiz, 'dados'), 'mercado');
  }

  function garantirDiretorioMercado() {
    const dir = diretorioMercado();
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function arquivoCache(chave) {
    const hash = crypto.createHash('sha1').update(String(chave)).digest('hex').slice(0, 20);
    const nome = String(chave).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 60);
    return path.join(diretorioMercado(), nome + '_' + hash + '.json');
  }

  function lerArquivoCache(chave) {
    try {
      const caminho = arquivoCache(chave);
      if (!fs.existsSync(caminho)) return null;
      const dados = JSON.parse(fs.readFileSync(caminho, 'utf8'));
      return dados && typeof dados === 'object' ? dados : null;
    } catch {
      return null;
    }
  }

  function salvarArquivoCache(chave, dados) {
    try {
      garantirDiretorioMercado();
      const caminho = arquivoCache(chave);
      const temporario = caminho + '.tmp';
      fs.writeFileSync(temporario, JSON.stringify({ atualizadoEm: new Date().toISOString(), dados }, null, 2), 'utf8');
      fs.renameSync(temporario, caminho);
    } catch {
      // cache em disco é best-effort
    }
  }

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
    cache.set(chave, { dados, expiraEm: now() + config.ttlCacheMercadoMs });
    salvarArquivoCache(chave, dados);
  }

  async function buscarJsonExterno(url, chaveCache, nomeFonte, opcoes = {}) {
    const forcar = !!opcoes.forcar;
    const emCache = !forcar ? respostaCache(chaveCache) : null;
    if (emCache) return emCache;

    if (!forcar) {
      const arquivo = lerArquivoCache(chaveCache);
      const ts = arquivo && arquivo.atualizadoEm ? Date.parse(arquivo.atualizadoEm) : NaN;
      const ttlConfigurado = Number(config.ttlCacheArquivoMs);
      const ttl = Number.isFinite(ttlConfigurado) ? ttlConfigurado : 5 * 60 * 1000;
      if (ttl > 0 && arquivo && arquivo.dados && Number.isFinite(ts) && (now() - ts) < ttl) {
        guardarCache(chaveCache, arquivo.dados);
        return arquivo.dados;
      }
    }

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
      const arquivo = lerArquivoCache(chaveCache);
      if (arquivo && arquivo.dados) {
        guardarCache(chaveCache, arquivo.dados);
        return arquivo.dados;
      }
      throw new ErroApi(
        'mercado_rede',
        'Não foi possível conectar à fonte de dados (' + nomeFonte + ').'
      );
    }

    if (!resposta.ok) {
      const arquivo = lerArquivoCache(chaveCache);
      if (arquivo && arquivo.dados) {
        guardarCache(chaveCache, arquivo.dados);
        return arquivo.dados;
      }
      throw new ErroApi(
        'mercado_fonte',
        nomeFonte + ' respondeu HTTP ' + resposta.status + '.'
      );
    }

    let dados;
    try {
      dados = await resposta.json();
    } catch {
      // Se falhou no parse mas existe cache em disco, usa o último dado.
      const arquivo = lerArquivoCache(chaveCache);
      if (arquivo && arquivo.dados) {
        guardarCache(chaveCache, arquivo.dados);
        return arquivo.dados;
      }
      throw new ErroApi(
        'mercado_formato',
        'A fonte ' + nomeFonte + ' retornou dados inválidos.'
      );
    }

    guardarCache(chaveCache, dados);
    return dados;
  }

  async function buscarYahoo({ ticker = '', range = '5y', interval = '1d', forcar = false }) {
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

    return buscarJsonExterno(destino, chave, 'Yahoo Finance', { forcar });
  }

  async function buscarFechamentoAnoB3(indice, ano, opcoes = {}) {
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

    return buscarJsonExterno(destino, 'b3:indice:' + indice + ':' + ano, 'B3 (índices)', opcoes);
  }

  async function buscarIfix({ anos, forcar = false } = {}) {
    let quantidadeAnos = Number(anos) || 10;
    if (!Number.isFinite(quantidadeAnos) || quantidadeAnos < 1) quantidadeAnos = 10;
    if (quantidadeAnos > config.maxIfixAnos) quantidadeAnos = config.maxIfixAnos;

    const anoFim = new Date(now()).getFullYear();
    const anoIni = anoFim - quantidadeAnos + 1;
    const serie = [];

    for (let ano = anoIni; ano <= anoFim; ano++) {
      try {
        const dados = await buscarFechamentoAnoB3('IFIX', ano, { forcar });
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

  async function buscarCdi({ dataInicial = '', dataFinal = '', forcar = false } = {}) {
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

    return buscarJsonExterno(destino, chave, 'Banco Central', { forcar });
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
