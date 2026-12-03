'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ErroApi } = require('../errors');
const { numeroBR } = require('../lib/numeros');
const {
  valorDoItem,
  quantidadeDoItem,
  precoMedioDoItem,
  precoAtualDoItem,
  percentualDoItem,
  normalizarItens,
  enriquecerAtivos
} = require('../domain/ativos');
const { criarClienteB3 } = require('./b3-client');

function desembrulhar(resultado) {
  if (!resultado || resultado.status !== 'fulfilled') return null;
  const corpo = resultado.value;
  if (corpo && Object.prototype.hasOwnProperty.call(corpo, 'data')) return corpo.data;
  return corpo;
}

async function mapaLimitado(itens, limite, funcao) {
  const resultados = new Array(itens.length);
  let proximo = 0;

  async function trabalhador() {
    while (proximo < itens.length) {
      const indice = proximo++;
      try {
        resultados[indice] = await funcao(itens[indice], indice);
      } catch {
        resultados[indice] = [];
      }
    }
  }

  const trabalhadores = [];
  const quantidade = Math.min(limite, itens.length);
  for (let i = 0; i < quantidade; i++) trabalhadores.push(trabalhador());

  await Promise.all(trabalhadores);
  return resultados;
}

/** Data de referência (D-1) no fuso de São Paulo, no formato YYYY-MM-DD. */
function dataReferenciaPosicaoV2(agora = new Date()) {
  const sp = new Date(agora.toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  sp.setDate(sp.getDate() - 1);

  const ano = sp.getFullYear();
  const mes = String(sp.getMonth() + 1).padStart(2, '0');
  const dia = String(sp.getDate()).padStart(2, '0');
  return ano + '-' + mes + '-' + dia;
}

function criarServicoCarteira({ config, cliente }) {
  const clienteB3 = cliente || criarClienteB3({ config });

  async function carregarAtivosDetalhados(produtos, token) {
    const selecionados = produtos.slice(0, 60);

    const listas = await mapaLimitado(selecionados, 5, async (produto) => {
      const parametros = new URLSearchParams({
        agrupamento: '2',
        codigoProduto: produto.id,
        tamanhoPagina: '10000'
      });

      const resposta = await clienteB3.apiB3(
        '/negocio-posicao/api/extrato-posicao/v1/minha-carteira/ativos?' +
          parametros.toString(),
        token
      );

      const corpo =
        resposta && Object.prototype.hasOwnProperty.call(resposta, 'data')
          ? resposta.data
          : resposta;
      const itens = (corpo && (corpo.ativos || corpo.itens)) || [];

      return itens.map((item) => ({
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
      }));
    });

    return listas.reduce((todos, lista) => todos.concat(lista), []);
  }

  /**
   * Busca todas as posições detalhadas no endpoint v2/posicao, que devolve a
   * carteira inteira agrupada por tipo de produto e paginada.
   */
  async function carregarPosicoesV2(token) {
    const data = dataReferenciaPosicaoV2();
    const limitePaginas = 100;
    const ativos = [];
    let pagina = 1;
    let totalPaginas = 1;

    do {
      const parametros = new URLSearchParams({ data, pagina: String(pagina) });
      const resposta = await clienteB3.apiB3(
        '/negocio-posicao/api/extrato-posicao/v2/posicao?' + parametros.toString(),
        token
      );

      const corpo =
        resposta && Object.prototype.hasOwnProperty.call(resposta, 'data')
          ? resposta.data
          : resposta;

      const grupos = (corpo && corpo.itens) || [];

      grupos.forEach((grupo) => {
        const posicoes = grupo.posicoes || [];
        const descricaoTipo = grupo.descricaoTipoProduto || grupo.tipoProduto || '';

        posicoes.forEach((pos) => {
          const codigo = String(
            pos.codigoNegociacao != null
              ? pos.codigoNegociacao
              : pos.codigo != null
                ? pos.codigo
                : ''
          ).trim();

          const nome =
            pos.produto ||
            pos.razaoSocial ||
            pos.nome ||
            pos.nomeProduto ||
            codigo ||
            'Sem nome';

          ativos.push({
            codigo,
            nome,
            classe: descricaoTipo,
            instituicao: pos.instituicao || pos.nomeInstituicao || '—',
            valor: valorDoItem({ valor: pos.valorAtualizado }),
            percentual: 0,
            quantidade: quantidadeDoItem(pos),
            // O v2/posicao não informa o preço médio pago; fica 0 e a tabela
            // exibe "—" para não inventar custo.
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

  /** Preenche o preço médio cruzando o código com o v1/ativos (custo pago). */
  async function aplicarCustoMedio(ativos, produtos, token) {
    try {
      const detalhadosV1 = await carregarAtivosDetalhados(produtos, token);
      const custoPorCodigo = {};

      detalhadosV1.forEach((item) => {
        const chave = String(item.codigo || '').trim().toUpperCase();
        const medio = Number(item.precoMedio) || 0;
        if (chave && medio > 0 && !custoPorCodigo[chave]) custoPorCodigo[chave] = medio;
      });

      ativos.forEach((ativo) => {
        const chave = String(ativo.codigo || '').trim().toUpperCase();
        if (chave && custoPorCodigo[chave]) ativo.precoMedio = custoPorCodigo[chave];
      });

      return ativos;
    } catch {
      return ativos;
    }
  }

  async function montarDadosReais(sessao) {
    const token = sessao.token;

    const pedidos = await Promise.allSettled([
      clienteB3.apiB3('/negocio-home/api/home/v1/minha-carteira/resumo', token),
      clienteB3.apiB3(
        '/negocio-home/api/home/v1/minha-carteira/total-acumulado',
        token
      ),
      clienteB3.apiB3(
        '/negocio-home/api/home/v3/minha-carteira?agrupamento=1&quantidadeItensAgrupamento=100',
        token
      ),
      clienteB3.apiB3(
        '/negocio-home/api/home/v3/minha-carteira?agrupamento=2&quantidadeItensAgrupamento=1000',
        token
      ),
      clienteB3.apiB3(
        '/negocio-home/api/home/v3/minha-carteira?agrupamento=3&quantidadeItensAgrupamento=1000',
        token
      ),
      clienteB3.apiB3(
        '/negocio-posicao/api/extrato-posicao/v1/minha-carteira?agrupamento=1',
        token
      ),
      clienteB3.apiB3(
        '/negocio-posicao/api/extrato-posicao/v1/minha-carteira?agrupamento=2',
        token
      ),
      clienteB3.apiB3(
        '/negocio-posicao/api/extrato-posicao/v1/minha-carteira?agrupamento=3',
        token
      )
    ]);

    const corpoDe = (resultado) => desembrulhar(resultado) || {};
    const itensDe = (resultado) => normalizarItens(corpoDe(resultado).itens);
    const agrupamentosDe = (resultado) =>
      normalizarItens(corpoDe(resultado).agrupamentos);

    const primeiroComDados = (...listas) =>
      listas.find((lista) => lista && lista.length) || [];

    const resumoBruto = corpoDe(pedidos[0]);
    const totalBruto = corpoDe(pedidos[1]);
    const posicaoClasse = corpoDe(pedidos[5]);
    const posicaoProduto = corpoDe(pedidos[6]);

    // O app da B3 usa o extrato de posição para classe/produto (itens e
    // agrupamentos) e o endpoint v3 para instituições.
    let classes = primeiroComDados(
      itensDe(pedidos[5]),
      agrupamentosDe(pedidos[5]),
      itensDe(pedidos[2])
    );
    const produtos = primeiroComDados(
      itensDe(pedidos[6]),
      agrupamentosDe(pedidos[6]),
      itensDe(pedidos[3])
    );
    const instituicoes = primeiroComDados(
      itensDe(pedidos[4]),
      itensDe(pedidos[7]),
      agrupamentosDe(pedidos[7])
    );

    const tudoFalhou =
      !resumoBruto.variacaoPatrimonio &&
      !totalBruto.totalAcumuladoFormatado &&
      !classes.length &&
      !produtos.length;

    if (tudoFalhou) {
      const primeiraFalha = pedidos.find((pedido) => pedido.status === 'rejected');
      if (primeiraFalha) throw primeiraFalha.reason;
      throw new ErroApi('vazio', 'A API da B3 não retornou dados para esta carteira.');
    }

    if (!classes.length && !produtos.length && !instituicoes.length) {
      const falhaPosicao = [
        pedidos[2],
        pedidos[3],
        pedidos[4],
        pedidos[5],
        pedidos[6],
        pedidos[7]
      ].find((pedido) => pedido.status === 'rejected');

      if (falhaPosicao) throw falhaPosicao.reason;
    }

    if (!classes.length && produtos.length) classes = produtos.slice();
    if (!classes.length) classes = instituicoes.slice();

    const somaClasses = classes.reduce((soma, item) => soma + item.valor, 0);
    const somaProdutos = produtos.reduce((soma, item) => soma + item.valor, 0);

    const totalAcumulado = numeroBR(
      totalBruto.totalAcumuladoFormatado != null
        ? totalBruto.totalAcumuladoFormatado
        : totalBruto.totalAcumulado != null
          ? totalBruto.totalAcumulado
          : resumoBruto.valorTotal != null
            ? resumoBruto.valorTotal
            : 0
    );

    const valorTotal = totalAcumulado || somaClasses || somaProdutos;

    // Alguns agrupamentos só trazem percentual; derivamos o valor a partir do
    // patrimônio total para os gráficos não ficarem vazios.
    const completarValores = (lista) => {
      if (!valorTotal) return;
      lista.forEach((item) => {
        if (!item.valor && item.percentual > 0) {
          item.valor = (item.percentual / 100) * valorTotal;
        }
      });
    };

    completarValores(classes);
    completarValores(produtos);
    completarValores(instituicoes);

    const variacao = resumoBruto.variacaoPatrimonio || {};
    const insights = resumoBruto.insights || {};

    let quantidadeAtivos = Number(posicaoClasse.totalAtivos);
    if (!Number.isFinite(quantidadeAtivos) || quantidadeAtivos <= 0) {
      quantidadeAtivos = Number(posicaoProduto.totalAtivos);
    }
    if (!Number.isFinite(quantidadeAtivos) || quantidadeAtivos <= 0) {
      quantidadeAtivos = produtos.reduce(
        (soma, item) => soma + item.quantidadeAtivos,
        0
      );
    }

    let ativosDetalhados = [];
    try {
      ativosDetalhados = await carregarPosicoesV2(token);
    } catch {
      ativosDetalhados = [];
    }

    if (ativosDetalhados.length && produtos.length) {
      await aplicarCustoMedio(ativosDetalhados, produtos, token);
    }

    if (!ativosDetalhados.length && produtos.length) {
      ativosDetalhados = await carregarAtivosDetalhados(produtos, token);
    }

    if (!ativosDetalhados.length && produtos.length) {
      ativosDetalhados = produtos.map((produto) => ({
        codigo: produto.id,
        nome: produto.nome,
        classe: produto.nome,
        instituicao: '—',
        valor: produto.valor,
        percentual: 0
      }));
    }

    ativosDetalhados.forEach((ativo) => {
      ativo.percentual = valorTotal > 0 ? (ativo.valor / valorTotal) * 100 : 0;
    });

    enriquecerAtivos(ativosDetalhados);

    if (!quantidadeAtivos) {
      quantidadeAtivos =
        ativosDetalhados.length || produtos.length || classes.length;
    }

    const dataAtualizacao =
      totalBruto.dataAtualizacao ||
      resumoBruto.dataAtualizacao ||
      posicaoClasse.dataAtualizacao ||
      posicaoProduto.dataAtualizacao ||
      new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

    const carteira = {
      investidor: sessao.investidor,
      resumo: {
        valorTotal,
        valorVariacao: numeroBR(
          variacao.valorFormatado != null ? variacao.valorFormatado : variacao.valor
        ),
        porcentagemVariacao: numeroBR(
          variacao.porcentagemFormatada != null
            ? variacao.porcentagemFormatada
            : variacao.porcentagem
        ),
        variacaoPositiva:
          variacao.positivo != null
            ? !!variacao.positivo
            : numeroBR(
                variacao.valorFormatado != null
                  ? variacao.valorFormatado
                  : variacao.valor
              ) >= 0,
        quantidadeDias:
          variacao.quantidadeDias != null ? String(variacao.quantidadeDias) : null,
        valorProventos: numeroBR(
          insights.valorFormatado != null ? insights.valorFormatado : insights.valor
        ),
        quantidadeAtivos,
        quantidadeProdutos: produtos.length,
        dataAtualizacao
      },
      distribuicao: {
        classe: classes,
        produto: produtos,
        instituicao: instituicoes
      },
      produtos,
      origem: 'b3',
      atualizadoEm: new Date().toISOString()
    };

    const ativos = {
      dataAtualizacao,
      total: valorTotal,
      origem: 'b3',
      ativos: ativosDetalhados
    };

    return { carteira, ativos };
  }

  function lerFixture(nome) {
    const caminho = path.join(config.raiz, 'testes', 'fixtures', nome);
    return JSON.parse(fs.readFileSync(caminho, 'utf8'));
  }

  function montarDadosFixture() {
    const carteira = lerFixture('carteira.json');
    const ativos = lerFixture('ativos.json');
    enriquecerAtivos(ativos.ativos || []);
    return { carteira, ativos };
  }

  async function obterDados(sessao) {
    if (sessao.cache && sessao.cache.expiraEm > Date.now()) {
      return sessao.cache.dados;
    }

    // Evita duas buscas completas quando /api/carteira e /api/ativos chegam
    // em paralelo na primeira carga da página.
    if (sessao.pendente) return sessao.pendente;

    sessao.pendente = (async () => {
      const dados = config.modoFixture
        ? montarDadosFixture()
        : await montarDadosReais(sessao);

      sessao.cache = {
        dados,
        expiraEm: Date.now() + config.ttlCacheMs
      };

      return dados;
    })();

    try {
      return await sessao.pendente;
    } finally {
      sessao.pendente = null;
    }
  }

  return {
    obterDados,
    montarDadosReais,
    carregarAtivosDetalhados,
    carregarPosicoesV2,
    aplicarCustoMedio
  };
}

module.exports = {
  criarServicoCarteira,
  desembrulhar,
  mapaLimitado,
  dataReferenciaPosicaoV2
};
