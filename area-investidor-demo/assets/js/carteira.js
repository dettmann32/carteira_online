/* ==========================================================================
   Minha Carteira — visão geral
   Consome /api/carteira e /api/ativos. Essas rotas são servidas por
   server.js, que consulta a API real da B3 com o token obtido no login.
   Não há dados fictícios: sem sessão válida a página volta ao login.
   ========================================================================== */

(function () {
  'use strict';

  var B3 = window.B3;

  /* ------------------------------------------------------------------ sessão */

  var sessao = B3.obterSessao();

  /* --------------------------------------------------------------- cache */

  var CHAVE_CACHE = 'b3.carteira.cache';
  var TEMPO_CACHE_MS = 5 * 60 * 1000; // 5 minutos

  function lerCache() {
    try {
      var bruto = localStorage.getItem(CHAVE_CACHE);
      if (!bruto) return null;
      var cache = JSON.parse(bruto);
      if (!cache || !cache.data || !cache.timestamp) return null;
      var idade = Date.now() - new Date(cache.timestamp).getTime();
      if (idade > TEMPO_CACHE_MS) return null;
      return cache.data;
    } catch (e) {
      return null;
    }
  }

  function salvarCache(dados) {
    try {
      localStorage.setItem(CHAVE_CACHE, JSON.stringify({
        data: dados,
        timestamp: new Date().toISOString()
      }));
    } catch (e) { /* ignora */ }
  }

  function limparCache() {
    try {
      localStorage.removeItem(CHAVE_CACHE);
    } catch (e) { /* ignora */ }
  }

  /* --------------------------------------------------------------- estado */

  var estado = {
    carteira: null,
    ativos: [],
    origem: 'b3',
    esconderValores: false,
    busca: '',
    classe: '',
    gruposAbertos: {},
    carregando: true,
    erro: null
  };

  /* --------------------------------------------------------------- elementos */

  var el = {
    nome: document.getElementById('nome-investidor'),
    documento: document.getElementById('documento-investidor'),
    avatar: document.getElementById('avatar-investidor'),
    linhaAtualizacao: document.getElementById('linha-atualizacao'),
    chipData: document.getElementById('chip-data'),
    chipOrigem: document.getElementById('chip-origem'),
    avisoApi: document.getElementById('aviso-api'),
    avisoTexto: document.querySelector('#aviso-api span'),
    valorTotal: document.getElementById('valor-total'),
    variacaoTotal: document.getElementById('variacao-total'),
    notaTotal: document.getElementById('nota-total'),
    valorVariacao: document.getElementById('valor-variacao'),
    notaVariacao: document.getElementById('nota-variacao'),
    valorProventos: document.getElementById('valor-proventos'),
    valorAtivos: document.getElementById('valor-ativos'),
    notaAtivos: document.getElementById('nota-ativos'),
    graficoAtivo: document.getElementById('grafico-ativo'),
    graficoInstituicao: document.getElementById('grafico-instituicao'),
    graficoMacro: document.getElementById('grafico-macro'),
    graficoFii: document.getElementById('grafico-fii'),
    graficoAcao: document.getElementById('grafico-acao'),
    graficoEtf: document.getElementById('grafico-etf'),
    subtituloFiis: document.getElementById('subtitulo-fiis'),
    subtituloAcoes: document.getElementById('subtitulo-acoes'),
    subtituloEtfs: document.getElementById('subtitulo-etfs'),
    busca: document.getElementById('busca-ativo'),
    filtroClasse: document.getElementById('filtro-classe'),
    contagem: document.getElementById('contagem-ativos'),
    grupos: document.getElementById('grupos-ativos'),
    tabelaVazia: document.getElementById('tabela-vazia'),
    botaoOcultar: document.getElementById('botao-ocultar'),
    rotuloOcultar: document.getElementById('rotulo-ocultar'),
    botaoAtualizar: document.getElementById('botao-atualizar'),
    botaoLimpar: document.getElementById('botao-limpar'),
    botaoCsv: document.getElementById('botao-csv'),
    botaoSair: document.getElementById('botao-sair')
  };

  /* -------------------------------------------------------------- utilidades */

  function escapar(texto) {
    return String(texto == null ? '' : texto)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function moeda(valor) {
    return estado.esconderValores ? '••••••' : B3.formatarMoeda(valor);
  }

  function sinalVariacao(valor) {
    return Number(valor) >= 0 ? '+' : '−';
  }

  function encurtar(texto, limite) {
    var valor = String(texto == null ? '' : texto);
    if (valor.length <= limite) return valor;
    return valor.slice(0, limite - 1) + '…';
  }

  /* Link para a página do ativo no investidor10, montado com o ticker (código)
     e a classificação macro (tipoAtivo), que independe do texto da classe. */
  function linkDoAtivo(ativo) {
    var urlBase = 'https://investidor10.com.br/';
    var codigo = String(ativo.codigo || '').trim();
    if (!codigo) return '#';

    var pasta = {
      FIIs: 'fiis',
      'Ações': 'acoes',
      ETFs: 'etfs',
      BDRs: 'bdrs'
    }[ativo.tipoAtivo];

    if (!pasta) return '#';
    return urlBase + pasta + '/' + encodeURIComponent(codigo);
  }

  function agrupar(ativos, campo) {
    var mapa = {};
    ativos.forEach(function (ativo) {
      var chave = ativo[campo] || 'Não informado';
      mapa[chave] = (mapa[chave] || 0) + Number(ativo.valor || 0);
    });
    return Object.keys(mapa)
      .map(function (chave) {
        return { nome: chave, valor: mapa[chave] };
      })
      .sort(function (a, b) {
        return b.valor - a.valor;
      });
  }

  /* Um item por ativo (sem agrupar), usado nos gráficos de FIIs e Ações:
     todos os FIIs e todas as ações aparecem pelo nome do ativo. */
  function dadosIndividuais(ativos) {
    return ativos
      .slice()
      .sort(function (a, b) {
        return b.valor - a.valor;
      })
      .map(function (ativo) {
        return {
          nome: ativo.nome || ativo.codigo || 'Ativo',
          valor: ativo.valor
        };
      });
  }

  function dadosPorAtivo(ativos) {
    var ordenados = ativos
      .slice()
      .sort(function (a, b) {
        return b.valor - a.valor;
      });

    var rotulo = function (ativo) {
      return encurtar(ativo.nome || ativo.codigo || 'Ativo', 24);
    };

    if (ordenados.length <= 8) {
      return ordenados.map(function (a) {
        return { nome: rotulo(a), valor: a.valor };
      });
    }

    var topo = ordenados.slice(0, 7).map(function (a) {
      return { nome: rotulo(a), valor: a.valor };
    });

    var outros = ordenados.slice(7).reduce(function (soma, a) {
      return soma + Number(a.valor || 0);
    }, 0);

    if (outros > 0) topo.push({ nome: 'Outros ativos', valor: outros });
    return topo;
  }

  function iniciais(nome) {
    var partes = String(nome || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!partes.length) return 'ID';
    if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
    return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
  }

  /* ------------------------------------------------------- classes e preços */

  var PRIORIDADE_CLASSES = {
    'Ações': 1,
    FIIs: 2,
    ETFs: 3,
    BDRs: 4,
    'Renda Fixa': 5,
    Cripto: 6,
    Outros: 7
  };

  function prioridadeDaClasse(classe) {
    return PRIORIDADE_CLASSES[classe] || 99;
  }

  function classeDoAtivo(ativo) {
    return ativo.tipoAtivo || ativo.classe || 'Outros';
  }

  function quantidadeDoAtivo(ativo) {
    return Number(ativo.quantidade || 0);
  }

  function precoAtualEfetivo(ativo) {
    var preco = Number(ativo.precoAtual || 0);
    if (preco > 0) return preco;
    var quantidade = quantidadeDoAtivo(ativo);
    return quantidade > 0 ? Number(ativo.valor || 0) / quantidade : 0;
  }

  function valorAtualDoAtivo(ativo) {
    var valor = Number(ativo.valor || 0);
    if (valor > 0) return valor;
    return precoAtualEfetivo(ativo) * quantidadeDoAtivo(ativo);
  }

  /* Rentabilidade = variação do preço atual em relação ao preço médio pago.
     Sem preço médio confiável, devolve null e a célula mostra "—". */
  function rentabilidadeDoAtivo(ativo) {
    var precoMedio = Number(ativo.precoMedio || 0);
    if (!(precoMedio > 0)) return null;
    var precoAtual = precoAtualEfetivo(ativo);
    if (!(precoAtual > 0)) return null;
    return ((precoAtual - precoMedio) / precoMedio) * 100;
  }

  function setaRentabilidade(rentabilidade) {
    if (rentabilidade == null) return '';
    return rentabilidade >= 0 ? '▲' : '▼';
  }

  function classeRentabilidade(rentabilidade) {
    if (rentabilidade == null) return 'rentabilidade--neutra';
    return rentabilidade >= 0 ? 'rentabilidade--alta' : 'rentabilidade--baixa';
  }

  function resumoDoGrupo(ativos) {
    var investido = 0;
    var atualComCusto = 0;
    var atualTotal = 0;
    var comCusto = 0;

    ativos.forEach(function (ativo) {
      var quantidade = quantidadeDoAtivo(ativo);
      var precoMedio = Number(ativo.precoMedio || 0);
      var atual = valorAtualDoAtivo(ativo);
      atualTotal += atual;

      if (precoMedio > 0 && quantidade > 0) {
        investido += precoMedio * quantidade;
        atualComCusto += atual;
        comCusto++;
      }
    });

    return {
      investido: investido,
      atualTotal: atualTotal,
      variacao: atualComCusto - investido,
      comCusto: comCusto,
      total: ativos.length,
      rentabilidade:
        investido > 0 ? ((atualComCusto - investido) / investido) * 100 : null
    };
  }

  /* ---------------------------------------------------------------- resumo */

  function renderizarIdentificacao() {
    var investidor = (estado.carteira && estado.carteira.investidor) || {};
    var nome = (sessao && sessao.nome) || investidor.nome || 'Investidor';
    var documento =
      (sessao && sessao.documento) ||
      investidor.documento ||
      B3.formatarCPF(investidor.cpf || '');

    el.nome.textContent = nome;
    el.documento.textContent = documento || '—';
    el.avatar.textContent = iniciais(nome);
  }

  function renderizarResumo() {
    var carteira = estado.carteira || {};
    var resumo = carteira.resumo || {};
    var ativos = estado.ativos;

    var total = Number(resumo.valorTotal);
    if (!isFinite(total)) {
      total = ativos.reduce(function (s, a) {
        return s + Number(a.valor || 0);
      }, 0);
    }

    var variacao = Number(resumo.valorVariacao || 0);
    var percentual = Number(resumo.porcentagemVariacao || 0);
    var positiva =
      resumo.variacaoPositiva != null ? !!resumo.variacaoPositiva : variacao >= 0;
    var data = resumo.dataAtualizacao || '—';
    var classes = agrupar(ativos, 'tipoAtivo');
    if (!classes.length || (classes.length === 1 && classes[0].nome === 'Não informado')) {
      classes = agrupar(ativos, 'classe');
    }
    var quantidadeAtivos = Number(resumo.quantidadeAtivos || ativos.length);

    el.valorTotal.textContent = estado.esconderValores
      ? '••••••'
      : B3.formatarMoeda(total);

    el.variacaoTotal.className = 'variacao ' + (positiva ? 'variacao--alta' : 'variacao--baixa');
    el.variacaoTotal.textContent =
      (positiva ? '▲' : '▼') + ' ' + B3.formatarPercentual(Math.abs(percentual)) + ' hoje';

    el.notaTotal.textContent = 'Atualizado em ' + data;

    el.valorVariacao.textContent = estado.esconderValores
      ? '••••••'
      : sinalVariacao(variacao) + ' ' + B3.formatarMoeda(Math.abs(variacao));
    el.valorVariacao.className =
      'cartao-resumo__valor ' + (positiva ? 'texto-alta' : 'texto-baixa');

    el.notaVariacao.textContent =
      B3.formatarPercentual(Math.abs(percentual)) + ' vs. fechamento anterior';

    el.valorProventos.textContent = estado.esconderValores
      ? '••••••'
      : B3.formatarMoeda(resumo.valorProventos || 0);

    el.valorAtivos.textContent = B3.formatarNumero(quantidadeAtivos);
    el.notaAtivos.textContent =
      'Em ' + classes.length + ' classe' + (classes.length === 1 ? '' : 's') + ' de investimento';

    el.chipData.textContent = data;
    el.linhaAtualizacao.textContent =
      quantidadeAtivos + ' ativos distribuídos em ' + classes.length + ' classes.';

    if (estado.erro) {
      el.chipOrigem.textContent = 'Falha ao consultar a B3';
    } else {
      el.chipOrigem.textContent = 'Dados reais da B3';
    }

    el.avisoApi.classList.toggle('aviso-api--visivel', !!estado.erro);
    if (estado.erro && el.avisoTexto) el.avisoTexto.textContent = estado.erro;
  }

  /* --------------------------------------------------------------- gráficos */

  function renderizarGraficos() {
    var carteira = estado.carteira || {};
    var distribuicao = carteira.distribuicao || {};
    var instituicoes = distribuicao.instituicao || agrupar(estado.ativos, 'instituicao');

    if (!instituicoes.length) instituicoes = agrupar(estado.ativos, 'instituicao');

    var macro = agrupar(estado.ativos, 'tipoAtivo');
    if (macro.length === 1 && macro[0].nome === 'Não informado') {
      macro = agrupar(estado.ativos, 'classe');
    }

    var fiis = estado.ativos.filter(function (ativo) {
      return ativo.tipoAtivo === 'FIIs';
    });
    var acoes = estado.ativos.filter(function (ativo) {
      return ativo.tipoAtivo === 'Ações';
    });
    var etfs = estado.ativos.filter(function (ativo) {
      return ativo.tipoAtivo === 'ETFs';
    });

    var dadosFiis = dadosIndividuais(fiis);
    var dadosAcoes = dadosIndividuais(acoes);
    var dadosEtfs = dadosIndividuais(etfs);

    if (el.subtituloFiis) {
      el.subtituloFiis.textContent = fiis.length
        ? 'Todos os FIIs da carteira'
        : 'Nenhum FII na carteira';
    }

    if (el.subtituloAcoes) {
      el.subtituloAcoes.textContent = acoes.length
        ? 'Todas as ações da carteira'
        : 'Nenhuma ação na carteira';
    }

    if (el.subtituloEtfs) {
      el.subtituloEtfs.textContent = etfs.length
        ? 'Todos os ETFs da carteira'
        : 'Nenhum ETF na carteira';
    }

    B3.criarGraficoPizza(el.graficoAtivo, dadosPorAtivo(estado.ativos), {
      rotuloCentro: 'Em ativos',
      mascarar: estado.esconderValores
    });

    B3.criarGraficoPizza(el.graficoInstituicao, instituicoes, {
      rotuloCentro: 'Custódia',
      mascarar: estado.esconderValores
    });

    B3.criarGraficoPizza(el.graficoMacro, macro, {
      rotuloCentro: 'Tipo de ativo',
      mascarar: estado.esconderValores,
      mensagemVazio: 'Sem ativos para classificar.'
    });

    B3.criarGraficoPizza(el.graficoFii, dadosFiis, {
      rotuloCentro: 'FIIs',
      mascarar: estado.esconderValores,
      mensagemVazio: 'Nenhum FII na carteira.'
    });

    B3.criarGraficoPizza(el.graficoAcao, dadosAcoes, {
      rotuloCentro: 'Ações',
      mascarar: estado.esconderValores,
      mensagemVazio: 'Nenhuma ação na carteira.'
    });

    B3.criarGraficoPizza(el.graficoEtf, dadosEtfs, {
      rotuloCentro: 'ETFs',
      mascarar: estado.esconderValores,
      mensagemVazio: 'Nenhum ETF na carteira.'
    });
  }

  /* ----------------------------------------------------------------- tabela */

  function ativosFiltrados() {
    var termo = estado.busca.trim().toLowerCase();

    return estado.ativos.filter(function (ativo) {
      if (estado.classe && classeDoAtivo(ativo) !== estado.classe) return false;
      if (!termo) return true;

      return [
        ativo.codigo,
        ativo.nome,
        ativo.tipoAtivo,
        ativo.classe,
        ativo.instituicao,
        ativo.setor,
        ativo.segmento,
        ativo.especie
      ]
        .join(' ')
        .toLowerCase()
        .indexOf(termo) !== -1;
    });
  }

  function preencherFiltroClasses() {
    var classes = [];
    estado.ativos.forEach(function (ativo) {
      var tipo = classeDoAtivo(ativo);
      if (tipo && classes.indexOf(tipo) === -1) classes.push(tipo);
    });

    classes.sort(function (a, b) {
      return prioridadeDaClasse(a) - prioridadeDaClasse(b);
    });
    var atual = el.filtroClasse.value;
    el.filtroClasse.innerHTML =
      '<option value="">Todas as classes</option>' +
      classes
        .map(function (classe) {
          return '<option value="' + escapar(classe) + '">' + escapar(classe) + '</option>';
        })
        .join('');

    el.filtroClasse.value = atual || '';
    if (el.filtroClasse.value !== atual) estado.classe = '';
  }

  function agruparPorClasse(ativos) {
    var mapa = {};

    ativos.forEach(function (ativo) {
      var chave = classeDoAtivo(ativo);
      if (!mapa[chave]) mapa[chave] = [];
      mapa[chave].push(ativo);
    });

    return Object.keys(mapa)
      .map(function (chave) {
        var itens = mapa[chave].slice().sort(function (a, b) {
          return Number(b.valor || 0) - Number(a.valor || 0);
        });
        return { classe: chave, ativos: itens, resumo: resumoDoGrupo(itens) };
      })
      .sort(function (a, b) {
        return prioridadeDaClasse(a.classe) - prioridadeDaClasse(b.classe);
      });
  }

  function linhaDoAtivo(ativo) {
    var percentual = Number(ativo.percentual || 0);
    var quantidade = quantidadeDoAtivo(ativo);
    var precoMedio = Number(ativo.precoMedio || 0);
    var precoAtual = precoAtualEfetivo(ativo);
    var rentabilidade = rentabilidadeDoAtivo(ativo);
    var nome = String(ativo.nome || ativo.codigo || '—');

    return (
      '<tr>' +
      '<td>' +
      '<a class="ativo-celula__nome ativo-celula__nome--linha" href="' + escapar(linkDoAtivo(ativo)) + '" target="_blank" rel="noopener" title="' + escapar(nome) + '">' +
      escapar(nome) +
      '</a>' +
      '</td>' +
      '<td>' + escapar(ativo.instituicao || '—') + '</td>' +
      '<td class="num">' +
      (quantidade > 0 ? B3.formatarNumero(quantidade) : '—') +
      '</td>' +
      '<td class="num">' + (precoMedio > 0 ? moeda(precoMedio) : '—') + '</td>' +
      '<td class="num">' + (precoAtual > 0 ? moeda(precoAtual) : '—') + '</td>' +
      '<td class="num ' + classeRentabilidade(rentabilidade) + '">' +
      (rentabilidade == null
        ? '—'
        : '<span class="rentabilidade__seta" aria-hidden="true">' + setaRentabilidade(rentabilidade) + '</span> ' +
          B3.formatarPercentual(Math.abs(rentabilidade))) +
      '</td>' +
      '<td class="num">' + B3.formatarPercentual(percentual) + '</td>' +
      '<td class="num"><strong>' + moeda(ativo.valor) + '</strong></td>' +
      '</tr>'
    );
  }

  function cabecalhoDoGrupo(grupo) {
    var resumo = grupo.resumo;
    var buscaAtiva = !!estado.busca.trim();
    var aberto = buscaAtiva || !!estado.gruposAbertos[grupo.classe];
    var investido = resumo.investido > 0 ? moeda(resumo.investido) : '—';
    var atual = resumo.atualTotal > 0 ? moeda(resumo.atualTotal) : '—';
    var rentabilidade = resumo.rentabilidade;

    var detalheCusto =
      resumo.comCusto === 0
        ? 'Nenhum ativo do grupo tem preço médio informado.'
        : resumo.comCusto < resumo.total
          ? 'Rentabilidade calculada com ' + resumo.comCusto + ' de ' + resumo.total + ' ativos com preço médio.'
          : 'Rentabilidade calculada sobre o preço médio pago.';

    var variacao =
      resumo.comCusto > 0
        ? ' Resultado: ' +
          (resumo.variacao >= 0 ? '+' : '−') +
          moeda(Math.abs(resumo.variacao)) +
          '.'
        : '';

    return (
      '<details class="grupo-ativos" data-classe="' + escapar(grupo.classe) + '"' + (aberto ? ' open' : '') + '>' +
      '<summary class="grupo-ativos__cabecalho">' +
      '<span class="grupo-ativos__seta" aria-hidden="true">▸</span>' +
      '<span class="grupo-ativos__titulo">' +
      '<strong>' + escapar(grupo.classe) + '</strong>' +
      '<span>' + grupo.ativos.length + ' ativo' + (grupo.ativos.length === 1 ? '' : 's') + '</span>' +
      '</span>' +
      '<span class="grupo-ativos__metricas">' +
      '<span class="grupo-ativos__metrica">' +
      '<span class="grupo-ativos__rotulo">Total investido</span>' +
      '<strong>' + investido + '</strong>' +
      '</span>' +
      '<span class="grupo-ativos__metrica">' +
      '<span class="grupo-ativos__rotulo">Valor atual</span>' +
      '<strong>' + atual + '</strong>' +
      '</span>' +
      '<span class="grupo-ativos__metrica ' + classeRentabilidade(rentabilidade) + '" title="' + escapar(detalheCusto + variacao) + '">' +
      '<span class="grupo-ativos__rotulo">Rentabilidade</span>' +
      '<strong>' +
      (rentabilidade == null
        ? '—'
        : '<span class="rentabilidade__seta" aria-hidden="true">' + setaRentabilidade(rentabilidade) + '</span> ' +
          B3.formatarPercentual(Math.abs(rentabilidade))) +
      '</strong>' +
      '</span>' +
      '</span>' +
      '</summary>' +
      '<div class="tabela-envoltorio">' +
      '<table class="tabela tabela--grupo">' +
      '<thead><tr>' +
      '<th scope="col">Ativo / produto</th>' +
      '<th scope="col">Instituição</th>' +
      '<th scope="col" class="num">Quantidade</th>' +
      '<th scope="col" class="num" title="Preço médio pago por cota/ação">Preço médio</th>' +
      '<th scope="col" class="num" title="Preço atual por cota/ação">Preço atual</th>' +
      '<th scope="col" class="num" title="Variação do preço atual em relação ao preço médio pago">Rentabilidade</th>' +
      '<th scope="col" class="num">% da carteira</th>' +
      '<th scope="col" class="num">Valor</th>' +
      '</tr></thead>' +
      '<tbody>' +
      grupo.ativos.map(linhaDoAtivo).join('') +
      '</tbody>' +
      '</table>' +
      '</div>' +
      '</details>'
    );
  }

  function renderizarTabela() {
    var filtrados = ativosFiltrados();
    var total = filtrados.reduce(function (soma, ativo) {
      return soma + Number(ativo.valor || 0);
    }, 0);
    var totalGeral = estado.ativos.length;
    var grupos = agruparPorClasse(filtrados);

    el.grupos.innerHTML = grupos.map(cabecalhoDoGrupo).join('');
    el.tabelaVazia.hidden = filtrados.length > 0;

    if (filtrados.length === totalGeral) {
      el.contagem.textContent = totalGeral + ' ativos · ' + moeda(total);
    } else {
      el.contagem.textContent =
        filtrados.length + ' de ' + totalGeral + ' ativos · ' + moeda(total);
    }
  }

  /* ------------------------------------------------------------------ ações */

  function renderizarTudo() {
    renderizarIdentificacao();
    renderizarResumo();
    renderizarGraficos();
    renderizarTabela();
  }

  function aplicarDados(resultado, salvarNoCache) {
    estado.carteira = resultado.carteira || {};
    estado.ativos = (resultado.ativos && resultado.ativos.ativos) || [];
    estado.origem = resultado.origem;
    estado.erro = null;
    estado.carregando = false;

    if (salvarNoCache) {
      salvarCache(resultado);
    }

    /* Guarda a carteira inteira para a simulação na página Estatísticas. */
    B3.salvarCarteira({
      carteira: estado.carteira,
      ativos: estado.ativos,
      atualizadoEm: new Date().toISOString()
    });

    preencherFiltroClasses();
    renderizarTudo();
  }

  function tratarFalha(erro, mostrarFeedback) {
    estado.carregando = false;

    if (erro && erro.codigo === 'nao_autenticado') {
      B3.encerrarSessao();
      window.location.replace('../../../login/');
      return;
    }

    estado.erro =
      (erro && erro.message) ||
      'Não foi possível consultar a API da B3. Verifique sua conexão e tente novamente.';

    renderizarResumo();

    if (mostrarFeedback) B3.toast(estado.erro);
  }

  function carregar(mostrarFeedback) {
    if (mostrarFeedback) {
      el.botaoAtualizar.disabled = true;
      el.botaoAtualizar.innerHTML =
        '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> Atualizando';
    }

    /* Se não for atualização forçada, tenta usar cache */
    if (!mostrarFeedback) {
      var cache = lerCache();
      if (cache) {
        aplicarDados(cache, false);
        if (mostrarFeedback) B3.toast('Dados carregados do cache (menos de 5 min).');
        return Promise.resolve();
      }
    }

    return B3.carregarDados()
      .then(function (resultado) {
        aplicarDados(resultado, true);
        if (mostrarFeedback) B3.toast('Dados reais da B3 atualizados.');
      })
      .catch(function (erro) {
        tratarFalha(erro, mostrarFeedback);
      })
      .finally(function () {
        if (mostrarFeedback) {
          el.botaoAtualizar.disabled = false;
          el.botaoAtualizar.innerHTML =
            '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
            '<path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
            '</svg> Atualizar';
        }
      });
  }

  el.botaoOcultar.addEventListener('click', function () {
    estado.esconderValores = !estado.esconderValores;
    el.botaoOcultar.setAttribute('aria-pressed', String(estado.esconderValores));
    el.rotuloOcultar.textContent = estado.esconderValores
      ? 'Mostrar valores'
      : 'Ocultar valores';
    renderizarResumo();
    renderizarGraficos();
    renderizarTabela();
  });

  /* Mantém o estado aberto/fechado de cada classe entre buscas e filtros.
     Por padrão todos começam fechados. */
  el.grupos.addEventListener(
    'toggle',
    function (evento) {
      var detalhe = evento.target;
      if (!detalhe || detalhe.tagName !== 'DETAILS') return;

      var chave = detalhe.getAttribute('data-classe') || '';
      if (detalhe.open) estado.gruposAbertos[chave] = true;
      else delete estado.gruposAbertos[chave];
    },
    true
  );

  el.botaoAtualizar.addEventListener('click', function () {
    carregar(true);
  });

  el.busca.addEventListener('input', function () {
    estado.busca = el.busca.value;
    renderizarTabela();
  });

  el.filtroClasse.addEventListener('change', function () {
    estado.classe = el.filtroClasse.value;
    renderizarTabela();
  });

  el.botaoLimpar.addEventListener('click', function () {
    estado.busca = '';
    estado.classe = '';
    el.busca.value = '';
    el.filtroClasse.value = '';
    renderizarTabela();
  });

  el.botaoCsv.addEventListener('click', function () {
    var filtrados = ativosFiltrados();
    if (!filtrados.length) {
      B3.toast('Nenhum ativo para exportar.');
      return;
    }

    var linhas = [
      [
        'Ativo',
        'Código',
        'Classe',
        'Instituição',
        'Quantidade',
        'Preço médio (R$)',
        'Preço atual (R$)',
        'Rentabilidade (%)',
        'Percentual da carteira (%)',
        'Valor (R$)'
      ]
    ];

    filtrados.forEach(function (ativo) {
      var rentabilidade = rentabilidadeDoAtivo(ativo);

      linhas.push([
        ativo.nome,
        ativo.codigo,
        ativo.tipoAtivo || ativo.classe,
        ativo.instituicao,
        String(Number(ativo.quantidade || 0)).replace('.', ','),
        ativo.precoMedio ? String(ativo.precoMedio).replace('.', ',') : '',
        ativo.precoAtual ? String(ativo.precoAtual).replace('.', ',') : '',
        rentabilidade == null
          ? ''
          : String(rentabilidade.toFixed(2)).replace('.', ','),
        String(Number(ativo.percentual || 0).toFixed(2)).replace('.', ','),
        String(ativo.valor).replace('.', ',')
      ]);
    });

    var csv =
      '\uFEFF' +
      linhas
        .map(function (linha) {
          return linha
            .map(function (campo) {
              return '"' + String(campo == null ? '' : campo).replace(/"/g, '""') + '"';
            })
            .join(';');
        })
        .join('\r\n');

    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'carteira-b3.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    B3.toast('CSV exportado com ' + filtrados.length + ' ativos.');
  });

  if (el.botaoSair && !el.botaoSair.dataset.b3Bound) {
    el.botaoSair.dataset.b3Bound = '1';
    el.botaoSair.addEventListener('click', function () {
      B3.sair().finally(function () {
        B3.encerrarSessao();
        window.location.href = '../../../login/';
      });
    });
  }

  document.querySelectorAll('[data-recurso]').forEach(function (link) {
    link.addEventListener('click', function (evento) {
      evento.preventDefault();
      B3.toast(link.getAttribute('data-recurso') + ' disponível apenas no site oficial da B3.');
    });
  });

  /* ----------------------------------------------------------------- início */

  B3.obterSessaoRemota().then(function (info) {
    if (info && info.autenticado && info.investidor) {
      sessao = info.investidor;
      B3.salvarSessao(sessao);
      renderizarIdentificacao();
    }
  });

  carregar(false);
})();
