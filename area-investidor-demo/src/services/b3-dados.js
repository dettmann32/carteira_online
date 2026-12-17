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

/**
 * O endpoint de rentabilidade devolve grupos por tipo de produto
 * (`[{ descTpProduto, rentabilidades: [...] }]`). Achata os grupos em uma
 * única lista de ativos.
 */
function itensDeRentabilidade(resposta) {
  const corpo =
    resposta && Object.prototype.hasOwnProperty.call(resposta, 'data')
      ? resposta.data
      : resposta;

  const grupos = Array.isArray(corpo)
    ? corpo
    : (corpo && (corpo.itens || corpo.grupos)) || [];

  const itens = [];
  grupos.forEach((grupo) => {
    if (!grupo) return;

    if (Array.isArray(grupo.rentabilidades)) {
      itens.push(...grupo.rentabilidades);
      return;
    }

    if (Array.isArray(grupo.ativos)) {
      itens.push(...grupo.ativos);
      return;
    }

    if (grupo.codAtivo != null || grupo.custo != null) itens.push(grupo);
  });

  return itens;
}

/** Custo médio pago por cota/ação informado pelo endpoint de rentabilidade. */
function custoMedioDaRentabilidade(item) {
  const bruto =
    item.custo != null
      ? item.custo
      : item.custoMedio != null
        ? item.custoMedio
        : item.custoFormatado != null
          ? item.custoFormatado
          : item.custoMedioFormatado;
  const valor = numeroBR(bruto);
  return Number.isFinite(valor) && valor > 0 ? valor : 0;
}

function somarDiasNaData(dataISO, dias) {
  const [ano, mes, dia] = String(dataISO).split('-').map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
}

/** A B3 aceita, no máximo, uma janela de 10 anos no extrato de negociação. */
function inicioJanelaNegociacao(dataFim) {
  const [ano, mes, dia] = String(dataFim).split('-').map(Number);
  const data = new Date(Date.UTC(ano - 10, mes - 1, dia));
  data.setUTCDate(data.getUTCDate() + 1);
  return data.toISOString().slice(0, 10);
}

/**
 * Código do ativo em uma negociação. Compras fracionárias vêm com o sufixo
 * `F` (ex.: `PETR4F`) e precisam ser cruzadas com o código da custódia
 * (`PETR4`).
 */
function codigoDaNegociacao(item) {
  let codigo = String(item && item.codigoNegociacao ? item.codigoNegociacao : '')
    .trim()
    .toUpperCase();
  if (!codigo) return '';

  const mercado = String(item.mercado || '').toLowerCase();
  if (/fracion/.test(mercado) && codigo.length > 5 && codigo.endsWith('F')) {
    codigo = codigo.slice(0, -1);
  }

  return codigo;
}

/**
 * Calcula o preço médio pago por ativo a partir do histórico de negociações
 * da B3, usando o método da média ponderada móvel: compras entram pelo valor
 * efetivamente pago e vendas saem pelo preço médio vigente.
 *
 * Devolve `{ CODIGO: { precoMedio, quantidade } }`. A quantidade resultante
 * serve para conferir se o histórico cobre a custódia atual: se for menor,
 * faltam negociações antigas e o preço médio não deve ser exibido.
 */
function calcularPrecosMediosDaNegociacao(negociacoes) {
  const estadoPorCodigo = {};
  const ordenadas = (negociacoes || []).slice().sort((a, b) => {
    return String(a.data || '').localeCompare(String(b.data || ''));
  });

  ordenadas.forEach((item) => {
    const codigo = codigoDaNegociacao(item);
    const quantidade = Number(item.quantidade) || 0;
    if (!codigo || quantidade <= 0) return;

    const tipo = String(item.tipoMovimentacao || '').toLowerCase();
    const estado = estadoPorCodigo[codigo] || { quantidade: 0, custo: 0 };

    if (/venda/.test(tipo)) {
      if (estado.quantidade <= 0) return;
      const medio = estado.custo / estado.quantidade;
      const vendida = Math.min(quantidade, estado.quantidade);
      estado.custo -= medio * vendida;
      estado.quantidade -= vendida;
      if (estado.quantidade <= 0) {
        estado.quantidade = 0;
        estado.custo = 0;
      }
    } else if (/compra/.test(tipo)) {
      const valor = Number(item.valor);
      const total =
        Number.isFinite(valor) && valor > 0
          ? valor
          : (Number(item.preco) || 0) * quantidade;
      estado.quantidade += quantidade;
      estado.custo += total;
    } else {
      // Bonificações, transferências etc. não têm preço pago; ignoramos para
      // não inventar custo.
      return;
    }

    estadoPorCodigo[codigo] = estado;
  });

  const precos = {};
  Object.keys(estadoPorCodigo).forEach((codigo) => {
    const estado = estadoPorCodigo[codigo];
    if (estado.quantidade > 0 && estado.custo > 0) {
      precos[codigo] = {
        precoMedio: estado.custo / estado.quantidade,
        quantidade: estado.quantidade
      };
    }
  });

  return precos;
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

  function diretorioDados() {
    return config.diretorioDados || path.join(config.raiz, 'dados');
  }

  function garantirDiretorioDados() {
    const dir = diretorioDados();
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function arquivoCarteira(sessao) {
    const cpf = String(
      (sessao && sessao.investidor && (sessao.investidor.cpf || sessao.investidor.documento)) ||
        'padrao'
    ).replace(/\D+/g, '') || 'padrao';
    return path.join(diretorioDados(), `carteira_${cpf}.json`);
  }

  function lerArquivoCarteira(caminho) {
    try {
      if (!fs.existsSync(caminho)) return null;
      const bruto = fs.readFileSync(caminho, 'utf8');
      const dados = JSON.parse(bruto);
      if (!dados || typeof dados !== 'object') return null;
      return dados;
    } catch {
      return null;
    }
  }

  function salvarArquivoCarteira(caminho, dados) {
    try {
      garantirDiretorioDados();
      const temporario = caminho + '.tmp';
      fs.writeFileSync(temporario, JSON.stringify(dados, null, 2), 'utf8');
      fs.renameSync(temporario, caminho);
    } catch (erro) {
      // Falha ao persistir cache não deve impedir a resposta da API.
      console.warn('[carteira] não foi possível salvar JSON:', erro.message);
    }
  }

  function idadeCacheMs(dados) {
    const atualizadoEm = dados && (dados.atualizadoEm || (dados.carteira && dados.carteira.atualizadoEm));
    const ts = atualizadoEm ? Date.parse(atualizadoEm) : NaN;
    if (!Number.isFinite(ts)) return Infinity;
    return Date.now() - ts;
  }

  function cacheArquivoValido(dados) {
    if (!dados || !dados.carteira || !dados.ativos) return false;
    const ttl = Number(config.ttlCacheArquivoMs) || 5 * 60 * 1000;
    return idadeCacheMs(dados) < ttl;
  }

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

  /** Custo médio pago, por código, vindo do endpoint de rentabilidade da B3. */
  async function carregarCustoMedioRentabilidade(token) {
    const resposta = await clienteB3.apiB3(
      '/negocio-rentabilidade/api/v3/ativo',
      token
    );

    const custoPorCodigo = {};
    itensDeRentabilidade(resposta).forEach((item) => {
      const chave = String(item.codAtivo || item.codigo || '')
        .trim()
        .toUpperCase();
      const medio = custoMedioDaRentabilidade(item);
      if (chave && medio > 0 && !custoPorCodigo[chave]) {
        custoPorCodigo[chave] = medio;
      }
    });

    return custoPorCodigo;
  }

  /**
   * Histórico de negociações (compras e vendas) da B3. É a fonte usada para
   * calcular o preço médio quando a API de rentabilidade não devolve custo.
   */
  async function carregarNegociacoes(token, dataFim = dataReferenciaPosicaoV2()) {
    const limitePaginas = 80;

    async function baixar(fim) {
      const dataInicio = inicioJanelaNegociacao(fim);
      const negociacoes = [];
      let pagina = 1;
      let totalPaginas = 1;

      do {
        const parametros = new URLSearchParams({
          dataInicio,
          dataFim: fim,
          pagina: String(pagina)
        });

        const resposta = await clienteB3.apiB3(
          '/negocio-negociacaoativos/api/extrato-negociacao-ativos/v1/negociacao-ativos/' +
            pagina +
            '?' +
            parametros.toString(),
          token
        );

        const corpo =
          resposta && Object.prototype.hasOwnProperty.call(resposta, 'data')
            ? resposta.data
            : resposta;

        const grupos = (corpo && corpo.itens) || [];
        grupos.forEach((grupo) => {
          (grupo.negociacaoAtivos || []).forEach((item) => {
            negociacoes.push({ ...item, data: grupo.data });
          });
        });

        // A B3 devolve 200 com `excecoes` quando a data final é posterior à
        // última carga (comum em fins de semana/feriados). Nesse caso vale
        // recuar um dia em vez de considerar que não há negociações.
        const excecoes = (corpo && corpo.excecoes) || [];
        if (excecoes.length) {
          const falha = new Error(
            'A B3 não retornou o extrato de negociação para ' + fim + '.'
          );
          falha.semCarga = true;
          throw falha;
        }

        totalPaginas = Number(corpo && corpo.totalPaginas) || 1;
        pagina++;
      } while (pagina <= totalPaginas && pagina <= limitePaginas);

      return negociacoes;
    }

    // A B3 recusa uma data final posterior à última carga do sistema (o que
    // acontece em fins de semana/feriados). Nesses casos recuamos um dia.
    let fim = dataFim;
    for (let tentativa = 0; tentativa < 8; tentativa++) {
      try {
        return await baixar(fim);
      } catch (erro) {
        const corpo = String((erro && erro.corpo) || '');
        if (tentativa < 7 && (erro.semCarga || corpo.includes('data de carga'))) {
          fim = somarDiasNaData(fim, -1);
          continue;
        }
        throw erro;
      }
    }

    return [];
  }

  async function carregarCustoMedioNegociacao(token) {
    return calcularPrecosMediosDaNegociacao(await carregarNegociacoes(token));
  }

  /**
   * Preenche o preço médio pago por cota/ação cruzando o código do ativo.
   * Fontes, em ordem: custo informado pela rentabilidade da B3; histórico de
   * negociações da B3 (média ponderada móvel); e, por último, o v1/ativos.
   */
  async function aplicarCustoMedio(ativos, produtos, token) {
    const preencher = (custoPorCodigo) => {
      let preenchidos = 0;

      ativos.forEach((ativo) => {
        const chave = String(ativo.codigo || '').trim().toUpperCase();
        const info = chave ? custoPorCodigo[chave] : null;
        if (!info) return;

        const medio = typeof info === 'number' ? info : info.precoMedio;
        if (!(medio > 0)) return;

        // Se o histórico calculado tem menos cotas do que a custódia, faltam
        // negociações antigas: melhor deixar "—" do que inventar um custo.
        if (typeof info === 'object' && info.quantidade != null) {
          const emCustodia = Number(ativo.quantidade) || 0;
          if (emCustodia > 0 && info.quantidade + 1e-6 < emCustodia) return;
        }

        if (!(ativo.precoMedio > 0)) {
          ativo.precoMedio = medio;
          preenchidos++;
        }
      });

      return preenchidos;
    };

    const faltando = () => ativos.some((ativo) => !(ativo.precoMedio > 0));

    try {
      const custoPorCodigo = await carregarCustoMedioRentabilidade(token);
      preencher(custoPorCodigo);
    } catch {
      /* tenta o histórico de negociações abaixo */
    }

    if (faltando()) {
      try {
        const custoPorCodigo = await carregarCustoMedioNegociacao(token);
        preencher(custoPorCodigo);
      } catch {
        /* tenta a fonte alternativa abaixo */
      }
    }

    if (!produtos.length || !faltando()) return ativos;

    try {
      const detalhadosV1 = await carregarAtivosDetalhados(produtos, token);
      const custoPorCodigo = {};

      detalhadosV1.forEach((item) => {
        const chave = String(item.codigo || '').trim().toUpperCase();
        const medio = Number(item.precoMedio) || 0;
        if (chave && medio > 0 && !custoPorCodigo[chave]) custoPorCodigo[chave] = medio;
      });

      preencher(custoPorCodigo);
    } catch {
      /* mantém os preços médios já conhecidos */
    }

    return ativos;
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

    if (ativosDetalhados.length) {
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
      ativos: ativosDetalhados,
      atualizadoEm: carteira.atualizadoEm
    };

    return { carteira, ativos, atualizadoEm: carteira.atualizadoEm };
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

  async function obterDados(sessao, opcoes = {}) {
    const forcar = !!(opcoes && opcoes.forcar);
    const caminho = arquivoCarteira(sessao);
    const arquivo = lerArquivoCarteira(caminho);

    // Cache em memória da sessão (rápido, mesmo processo).
    if (!forcar && sessao.cache && sessao.cache.expiraEm > Date.now()) {
      return sessao.cache.dados;
    }

    // Cache em arquivo JSON (persiste entre reloads/reinícios do servidor).
    // Se for recente (< 5 min), devolve imediatamente sem consultar a B3.
    if (!forcar && cacheArquivoValido(arquivo)) {
      sessao.cache = {
        dados: arquivo,
        expiraEm: Date.now() + config.ttlCacheMs
      };
      return arquivo;
    }

    // Evita duas buscas completas quando /api/carteira e /api/ativos chegam
    // em paralelo na primeira carga da página.
    if (sessao.pendente) return sessao.pendente;

    sessao.pendente = (async () => {
      try {
        const dados = config.modoFixture
          ? montarDadosFixture()
          : await montarDadosReais(sessao);

        // Marca de atualização e persiste no JSON para a próxima carga.
        if (!dados.atualizadoEm) dados.atualizadoEm = new Date().toISOString();
        salvarArquivoCarteira(caminho, dados);

        sessao.cache = {
          dados,
          expiraEm: Date.now() + config.ttlCacheMs
        };

        return dados;
      } catch (erro) {
        // Se a B3 falhar mas existir JSON salvo, devolve o último dado conhecido
        // em vez de quebrar a tela (útil quando sessão/serviço oscila).
        if (arquivo && arquivo.carteira && arquivo.ativos) {
          const dadosAntigos = {
            ...arquivo,
            origem: (arquivo.origem || 'b3') + '-cache',
            desatualizado: true,
            erroAtualizacao: erro && erro.message ? erro.message : String(erro)
          };
          sessao.cache = {
            dados: dadosAntigos,
            expiraEm: Date.now() + config.ttlCacheMs
          };
          return dadosAntigos;
        }
        throw erro;
      }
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
  dataReferenciaPosicaoV2,
  itensDeRentabilidade,
  custoMedioDaRentabilidade,
  codigoDaNegociacao,
  calcularPrecosMediosDaNegociacao
};
