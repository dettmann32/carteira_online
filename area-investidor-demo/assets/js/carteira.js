/* ==========================================================================
   Minha Carteira — visão geral
   Versão estática: consulta a API da B3 direto do navegador usando o token
   salvo no localStorage. Endpoints externos em assets/data/endpoints.json.
   ========================================================================== */

(function () {
  'use strict';

  var B3 = window.B3;

  /* ------------------------------------------------------------------ sessão */

  var sessao = B3.obterSessao();

  /* ------------------------------------------------------------------ estado */

  var estado = {
    carteira: null,
    ativos: [],
    origem: 'b3',
    esconderValores: false,
    busca: '',
    classe: '',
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
    corpo: document.getElementById('corpo-ativos'),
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
      if (estado.classe && ativo.tipoAtivo !== estado.classe) return false;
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
      var tipo = ativo.tipoAtivo || ativo.classe;
      if (tipo && classes.indexOf(tipo) === -1) classes.push(tipo);
    });

    var prioridade = {
      'Renda Fixa': 1,
      'Ações': 2,
      'BDRs': 3,
      'ETFs': 4,
      'FIIs': 5,
      'Cripto': 6,
      'Outros': 7
    };
    classes.sort(function (a, b) {
      return (prioridade[a] || 99) - (prioridade[b] || 99);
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

  function renderizarTabela() {
    var filtrados = ativosFiltrados();
    var total = filtrados.reduce(function (soma, ativo) {
      return soma + Number(ativo.valor || 0);
    }, 0);
    var totalGeral = estado.ativos.length;

    el.corpo.innerHTML = filtrados
      .map(function (ativo) {
        var percentual = Number(ativo.percentual || 0);
        var quantidade = Number(ativo.quantidade || 0);
        var precoMedio = Number(ativo.precoMedio || 0);
        var precoAtual = Number(ativo.precoAtual || 0);
        var codigo = String(ativo.codigo || '');
        var nome = String(ativo.nome || '');
        var codigoCurto = codigo ? encurtar(codigo, 18) : '';

        return (
          '<tr>' +
          '<td>' +
          '<div class="ativo-celula">' +
          '<span class="ativo-celula__codigo">' + escapar(codigoCurto || '—') + '</span>' +
          '<a class="ativo-celula__nome" href="' + escapar(linkDoAtivo(ativo)) + '" target="_blank" rel="noopener">' +
          escapar(encurtar(nome || codigo || '—', 42)) +
          '</a>' +
          '</div>' +
          '</td>' +
          '<td><span class="tag">' + escapar(ativo.tipoAtivo || ativo.classe || '—') + '</span></td>' +
          '<td>' + escapar(ativo.instituicao || '—') + '</td>' +
          '<td class="num">' +
          (quantidade > 0 ? B3.formatarNumero(quantidade) : '—') +
          '</td>' +
          '<td class="num">' + (precoMedio > 0 ? moeda(precoMedio) : '—') + '</td>' +
          '<td class="num">' + (precoAtual > 0 ? moeda(precoAtual) : '—') + '</td>' +
          '<td class="num">' + B3.formatarPercentual(percentual) + '</td>' +
          '<td class="num"><strong>' + moeda(ativo.valor) + '</strong></td>' +
          '</tr>'
        );
      })
      .join('');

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

  function aplicarDados(resultado) {
    estado.carteira = resultado.carteira || {};
    estado.ativos = (resultado.ativos && resultado.ativos.ativos) || [];
    estado.origem = resultado.origem;
    estado.erro = null;
    estado.carregando = false;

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

    return B3.carregarDados()
      .then(function (resultado) {
        aplicarDados(resultado);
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
        'Percentual da carteira (%)',
        'Valor (R$)'
      ]
    ];

    filtrados.forEach(function (ativo) {
      linhas.push([
        ativo.nome,
        ativo.codigo,
        ativo.tipoAtivo || ativo.classe,
        ativo.instituicao,
        String(Number(ativo.quantidade || 0)).replace('.', ','),
        ativo.precoMedio ? String(ativo.precoMedio).replace('.', ',') : '',
        ativo.precoAtual ? String(ativo.precoAtual).replace('.', ',') : '',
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
    } else if (!info || !info.autenticado) {
      // sem token salvo: volta para login
      window.location.replace('../../../login2/');
      return;
    }
  });

  carregar(false);
})();
