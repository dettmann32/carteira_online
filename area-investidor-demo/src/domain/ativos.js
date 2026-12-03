'use strict';

const { primeiroNumero } = require('../lib/numeros');

function valorDoItem(item) {
  return primeiroNumero(item, [
    'valorTotal',
    'valor',
    'valorTotalProduto',
    'valorTotalFormatado',
    'valorFormatado'
  ]);
}

function quantidadeDoItem(item) {
  return primeiroNumero(item, [
    'quantidade',
    'quantidadeTotal',
    'quantidadeDisponivel',
    'quantidadeCustodia',
    'quantidadeAtivo',
    'quantidadeCotas',
    'quantidadeCota',
    'quantidadeFormatada',
    'qtde',
    'qtd'
  ]);
}

function custoDoItem(item) {
  return primeiroNumero(item, [
    'valorCusto',
    'valorAplicado',
    'valorInvestido',
    'custoTotal',
    'valorTotalCusto',
    'valorCustoFormatado',
    'valorAplicadoFormatado'
  ]);
}

/** Preço médio pago por cota/ação. Sempre que possível, calcula custo / quantidade. */
function precoMedioDoItem(item) {
  const informado = primeiroNumero(item, [
    'precoMedio',
    'precoMedioAquisicao',
    'precoMedioCompra',
    'precoMedioFormatado',
    'custoMedio',
    'valorCustoMedio',
    'valorCustoMedioFormatado',
    'precoCompra'
  ]);
  if (informado) return informado;

  const custo = custoDoItem(item);
  const quantidade = quantidadeDoItem(item);
  if (custo > 0 && quantidade > 0) return custo / quantidade;
  return 0;
}

/** Preço atual por cota/ação. Sem cotação explícita, usa valor / quantidade. */
function precoAtualDoItem(item) {
  const informado = primeiroNumero(item, [
    'precoAtual',
    'cotacaoAtual',
    'precoAtualizado',
    'precoMercado',
    'precoUnitario',
    'cotacao',
    'cotacaoFormatada',
    'precoFormatado',
    'preco'
  ]);
  if (informado) return informado;

  const valor = valorDoItem(item);
  const quantidade = quantidadeDoItem(item);
  if (valor > 0 && quantidade > 0) return valor / quantidade;
  return 0;
}

function percentualDoItem(item) {
  return primeiroNumero(
    item,
    [
      'porcentagemCarteira',
      'porcentagem',
      'porcentualProduto',
      'porcentagemCarteiraFormatado',
      'porcentagemFormatada',
      'porcentualProdutoTratado'
    ],
    true
  );
}

/* --------------------------------------------------------------------------
   Classificação por código/nome. A B3 nem sempre devolve setor/segmento; os
   mapas abaixo são apenas metadados de apresentação — valores continuam
   vindo exclusivamente da API.
   -------------------------------------------------------------------------- */

const SETORES_ACOES = Object.freeze({
  PETR3: 'Petróleo e Gás',
  PETR4: 'Petróleo e Gás',
  PRIO3: 'Petróleo e Gás',
  RRRP3: 'Petróleo e Gás',
  RECV3: 'Petróleo e Gás',
  VALE3: 'Mineração',
  CMIN3: 'Mineração',
  ITUB3: 'Bancos',
  ITUB4: 'Bancos',
  BBDC3: 'Bancos',
  BBDC4: 'Bancos',
  BBAS3: 'Bancos',
  SANB11: 'Bancos',
  BPAC11: 'Bancos',
  ABCB4: 'Bancos',
  BPAN4: 'Bancos',
  BRSR6: 'Bancos',
  BRSR3: 'Bancos',
  BMGB4: 'Bancos',
  WEGE3: 'Bens Industriais',
  EMBR3: 'Bens Industriais',
  RAPT4: 'Bens Industriais',
  ABEV3: 'Consumo',
  MGLU3: 'Consumo',
  LREN3: 'Consumo',
  PCAR3: 'Consumo',
  CRFB3: 'Consumo',
  AMER3: 'Consumo',
  HAPV3: 'Saúde',
  RDOR3: 'Saúde',
  FLRY3: 'Saúde',
  QUAL3: 'Saúde',
  DASA3: 'Saúde',
  ELET3: 'Energia Elétrica',
  ELET6: 'Energia Elétrica',
  CMIG4: 'Energia Elétrica',
  CPLE6: 'Energia Elétrica',
  EGIE3: 'Energia Elétrica',
  ENGI11: 'Energia Elétrica',
  TAEE11: 'Energia Elétrica',
  TRPL4: 'Energia Elétrica',
  ISAE4: 'Energia Elétrica',
  SBSP3: 'Saneamento',
  SAPR11: 'Saneamento',
  CSMG3: 'Saneamento',
  VIVT3: 'Telecomunicações',
  TIMS3: 'Telecomunicações',
  OIBR3: 'Telecomunicações',
  SUZB3: 'Papel e Celulose',
  KLBN11: 'Papel e Celulose',
  RAIL3: 'Transporte e Logística',
  CCRO3: 'Transporte e Logística',
  ECOR3: 'Transporte e Logística',
  GOLL4: 'Transporte e Logística',
  AZUL4: 'Transporte e Logística',
  B3SA3: 'Serviços Financeiros',
  CIEL3: 'Serviços Financeiros',
  BBSE3: 'Seguros',
  CXSE3: 'Seguros',
  IRBR3: 'Seguros',
  COGN3: 'Educação',
  YDUQ3: 'Educação',
  ANIM3: 'Educação',
  CYRE3: 'Imobiliário',
  EVEN3: 'Imobiliário',
  MRVE3: 'Imobiliário',
  DIRR3: 'Imobiliário',
  TEND3: 'Imobiliário',
  SLCE3: 'Agro',
  AGRO3: 'Agro',
  BRFS3: 'Agro',
  JBSS3: 'Agro',
  TOTS3: 'Tecnologia',
  LWSA3: 'Tecnologia'
});

const SEGMENTOS_FII = Object.freeze({
  HGLG11: 'Logística',
  XPLG11: 'Logística',
  BTLG11: 'Logística',
  GGRC11: 'Logística',
  VILG11: 'Logística',
  LVBI11: 'Logística',
  TRBL11: 'Logística',
  BRCO11: 'Logística',
  MXRF11: 'Papel',
  KNCR11: 'Papel',
  KNIP11: 'Papel',
  VRTA11: 'Papel',
  CPTS11: 'Papel',
  RECR11: 'Papel',
  IRDM11: 'Papel',
  DEVA11: 'Papel',
  VISC11: 'Shoppings',
  XPML11: 'Shoppings',
  MALL11: 'Shoppings',
  HSML11: 'Shoppings',
  KNRI11: 'Híbrido',
  ALZR11: 'Híbrido',
  HGRU11: 'Híbrido',
  RCRB11: 'Escritórios',
  BRCR11: 'Escritórios',
  VGHF11: 'Fundo de Fundos',
  BCFF11: 'Fundo de Fundos',
  KNCA11: 'Fiagro',
  RURA11: 'Fiagro',
  FGAA11: 'Fiagro'
});

const ETFS_CONHECIDOS = Object.freeze({
  BOVA11: true,
  IVVB11: true,
  SMAL11: true,
  XINA11: true,
  NASD11: true,
  GOLD11: true,
  DOLA11: true,
  SPXI11: true,
  BRAX11: true,
  FIND11: true
});

const CRIPTO_CONHECIDAS = Object.freeze({
  HASH11: true,
  QBTC11: true,
  ETHH11: true,
  BITH11: true,
  ETHE11: true,
  SOLH11: true,
  XRP11: true,
  ADA11: true,
  DOGE11: true,
  BTC: true,
  ETH: true,
  SOL: true,
  USDT: true,
  USDC: true,
  BNB: true,
  XRP: true,
  ADA: true,
  DOGE: true
});

function textoNormalizado(valor) {
  return String(valor == null ? '' : valor)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function codigoNormalizado(valor) {
  return String(valor == null ? '' : valor).trim().toUpperCase();
}

function dicaDoAtivo(ativo) {
  return textoNormalizado(ativo.tipoInformado || ativo.tipo || ativo.categoria);
}

function pareceFii(ativo) {
  const codigo = codigoNormalizado(ativo.codigo);
  const classe = textoNormalizado(ativo.classe);
  const nome = textoNormalizado(ativo.nome);
  const dica = dicaDoAtivo(ativo);

  if (SEGMENTOS_FII[codigo]) return true;
  if (/fundo imobiliario|\bfii\b|fiagro/.test(classe + ' ' + nome + ' ' + dica)) return true;
  return (
    /11$/.test(codigo) &&
    /logistic|galp|shopping|papel|recebiveis|hibrid|renda urbana|escritorio|residencial|fundo de fundos|fof|agro/.test(
      nome
    )
  );
}

function pareceCripto(ativo) {
  const codigo = codigoNormalizado(ativo.codigo);
  const classe = textoNormalizado(ativo.classe);
  const nome = textoNormalizado(ativo.nome);
  const dica = dicaDoAtivo(ativo);

  if (CRIPTO_CONHECIDAS[codigo]) return true;
  return /cripto|crypto|bitcoin|ethereum|solana|criptoativo|criptomoeda/.test(
    classe + ' ' + nome + ' ' + dica
  );
}

function pareceEtf(ativo) {
  const codigo = codigoNormalizado(ativo.codigo);
  const classe = textoNormalizado(ativo.classe);
  const nome = textoNormalizado(ativo.nome);
  const dica = dicaDoAtivo(ativo);

  if (ETFS_CONHECIDOS[codigo]) return true;
  return /\betf\b|ishares|index|s&p|nasdaq|bova|ivvb|smal|xina|gold|dolar/.test(
    classe + ' ' + nome + ' ' + dica
  );
}

function tipoMacroDoAtivo(ativo) {
  const classe = textoNormalizado(ativo.classe);
  const nome = textoNormalizado(ativo.nome);
  const codigo = codigoNormalizado(ativo.codigo);
  const dica = dicaDoAtivo(ativo);

  if (pareceCripto(ativo)) return 'Cripto';
  if (pareceFii(ativo)) return 'FIIs';
  if (pareceEtf(ativo)) return 'ETFs';
  if (/\bbdr\b/.test(classe + ' ' + nome + ' ' + dica) || /(3[2-9])$/.test(codigo)) {
    return 'BDRs';
  }
  if (/renda fixa/.test(classe) || /tesouro/.test(classe) || /tesouro/.test(nome)) {
    return 'Renda Fixa';
  }

  const pareceTicker = /^[A-Z0-9]{4,10}$/.test(codigo);
  if (
    /renda variavel|acao|acoes/.test(classe) ||
    (pareceTicker && /(3|4|5|6|7|8|9|11)$/.test(codigo))
  ) {
    return 'Ações';
  }

  return 'Outros';
}

function segmentoDoFii(ativo) {
  let informado = String(
    ativo.segmento || ativo.segmentoInformado || ativo.setor || ''
  ).trim();
  const codigo = codigoNormalizado(ativo.codigo);
  const nome = textoNormalizado(ativo.nome);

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
  const informado = String(ativo.setor || ativo.setorInformado || '').trim();
  const codigo = codigoNormalizado(ativo.codigo);

  if (informado && !/renda variavel|fundo|etf|fii/i.test(informado)) return informado;
  return SETORES_ACOES[codigo] || '';
}

function especieDoAtivo(ativo) {
  const codigo = codigoNormalizado(ativo.codigo);
  const nome = textoNormalizado(ativo.nome);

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
  const tiposComPreco = {
    Ações: true,
    FIIs: true,
    ETFs: true,
    BDRs: true,
    Cripto: true
  };

  (ativos || []).forEach((ativo) => {
    const tipo = tipoMacroDoAtivo(ativo);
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
      ativo.precoAtual = 0;
      ativo.precoMedio = 0;
    }
  });

  return ativos;
}

function normalizarItens(itens) {
  if (!Array.isArray(itens)) return [];

  return itens
    .map((item) => {
      const id =
        item.id != null
          ? item.id
          : item.codigoProduto != null
            ? item.codigoProduto
            : item.codigo != null
              ? item.codigo
              : '';

      let valor = valorDoItem(item);
      let percentual = percentualDoItem(item);

      // Agrupamentos do extrato trazem os itens dentro de `itens`, sem
      // valor/percentual próprios.
      if (Array.isArray(item.itens)) {
        if (!valor) {
          valor = item.itens.reduce((soma, filho) => soma + valorDoItem(filho), 0);
        }
        if (!percentual) {
          percentual = item.itens.reduce(
            (soma, filho) => soma + percentualDoItem(filho),
            0
          );
        }
      }

      return {
        id: String(id),
        nome: item.nome || item.nomeProduto || item.nomeProdutoExibicao || 'Sem nome',
        valor,
        percentual,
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
    .filter((item) => item.valor > 0 || item.percentual > 0);
}

module.exports = {
  valorDoItem,
  quantidadeDoItem,
  custoDoItem,
  precoMedioDoItem,
  precoAtualDoItem,
  percentualDoItem,
  textoNormalizado,
  codigoNormalizado,
  pareceFii,
  pareceCripto,
  pareceEtf,
  tipoMacroDoAtivo,
  segmentoDoFii,
  setorDoAtivo,
  especieDoAtivo,
  enriquecerAtivos,
  normalizarItens
};
