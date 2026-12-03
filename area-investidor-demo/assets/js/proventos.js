/* ==========================================================================
   Proventos — gráfico de colunas (12 meses) e pizza (por ativo)
   ========================================================================== */
(function () {
  'use strict';

  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const NOMES_MES = [
    'Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun',
    'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'
  ];

  function $(id) { return document.getElementById(id); }

  function respostaJson(url, descricao) {
    return fetch(url, { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (resposta) {
        if (resposta.status === 401) {
          var erro = new Error('Sessão expirada.');
          erro.codigo = 'nao_autenticado';
          throw erro;
        }
        return resposta.json().catch(function () { return {}; }).then(function (corpo) {
          if (!resposta.ok) {
            var falha = new Error((corpo && corpo.mensagem) || 'HTTP ' + resposta.status);
            falha.codigo = corpo && corpo.erro;
            throw falha;
          }
          return corpo;
        });
      });
  }

  function mesLabel(d) { return NOMES_MES[d.mes - 1] + '/' + String(d.ano).slice(2); }

  function ordenarCronologicamente(lista) {
    return lista.slice().sort(function (a, b) {
      if (a.ano !== b.ano) return a.ano - b.ano;
      return a.mes - b.mes;
    });
  }

  function soma(campo, lista) {
    return lista.reduce(function (acc, d) { return acc + Number(d[campo] || 0); }, 0);
  }

  /* -------------------------------------------------------------- resumo */
  async function carregarResumo(mes, ano) {
    var params = new URLSearchParams({ mes: String(mes), ano: String(ano) });
    var json = await respostaJson('/api/proventos/resumo?' + params.toString(), 'Proventos (resumo)');
    var dados = Array.isArray(json.dados) ? json.dados : [];
    return ordenarCronologicamente(dados);
  }

  /* -------------------------------------------------------------- extrato (por ativo) */
  function campoValor(item) {
    var v = Number(item.valorLiquido);
    if (Number.isFinite(v) && v > 0) return v;
    var chaves = [
      'valorDividendo', 'valor', 'dividendo', 'valorProvento', 'valorRecebido',
      'valorTotal', 'valorSomado', 'quantidade', 'qtd'
    ];
    for (var i = 0; i < chaves.length; i++) {
      v = Number(item[chaves[i]]);
      if (Number.isFinite(v) && v > 0) return v;
    }
    return 0;
  }

  function campoNome(item) {
    return String(
      item.nomeProduto || item.nomeRazaoSocial || item.ativo || item.codigo ||
      item.nomeAtivo || item.ticker || item.codigoNegociacao || item.papel || 'Ativo'
    );
  }

  async function carregarExtrato(mes, ano) {
    var params = new URLSearchParams({ mes: String(mes), ano: String(ano) });
    var json = await respostaJson('/api/proventos/extrato?' + params.toString(), 'Proventos (extrato)');
    var lista = Array.isArray(json) ? json :
                Array.isArray(json.dados) ? json.dados :
                Array.isArray(json.itens) ? json.itens : [];
    var porAtivo = {};
    lista.forEach(function (item) {
      var nome = campoNome(item);
      var v = campoValor(item);
      if (v > 0) porAtivo[nome] = (porAtivo[nome] || 0) + v;
    });
    return Object.keys(porAtivo)
      .map(function (nome) { return { nome: nome, valor: porAtivo[nome] }; })
      .sort(function (a, b) { return b.valor - a.valor; });
  }

  /* -------------------------------------------------------------- gráficos */
  var chartColunas = null;
  var chartPizza = null;

  function criarGraficoColunas(dados) {
    var ctx = document.getElementById('graficoColunas');
    if (!ctx) return;
    if (chartColunas) chartColunas.destroy();
    var ordenados = ordenarCronologicamente(dados);
    chartColunas = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: ordenados.map(mesLabel),
        datasets: [{
          label: 'Valor somado (R$)',
          data: ordenados.map(function (d) { return Number(d.valorSomado || 0); }),
          backgroundColor: '#0033a0',
          borderColor: '#0f7bd7',
          borderWidth: 1,
          borderRadius: 4
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: {
          callbacks: { label: function (item) { return BRL.format(item.parsed.y); } }
        }},
        scales: {
          x: { grid: { display: false } },
          y: { beginAtZero: true, ticks: { callback: function (v) { return BRL.format(v); } } }
        }
      }
    });
  }

  function criarGraficoPizza(dados) {
    var ctx = document.getElementById('graficoPizza');
    var estadoVazio = document.getElementById('estadoVazioPizza');
    if (!ctx) return;
    if (chartPizza) chartPizza.destroy();
    var itens = dados.filter(function (d) { return Number(d.valor) > 0; });
    if (!itens.length) {
      if (estadoVazio) estadoVazio.hidden = false;
      ctx.hidden = true;
      return;
    }
    if (estadoVazio) estadoVazio.hidden = true;
    ctx.hidden = false;
    var CORES = [
      '#0033a0', '#0f7bd7', '#12b886', '#fab005', '#f76707',
      '#7048e8', '#e64980', '#22b8cf', '#868e96', '#c92a2a', '#5c7cfa'
    ];
    chartPizza = new Chart(ctx, {
      type: 'pie',
      data: {
        labels: itens.map(function (d) { return d.nome; }),
        datasets: [{
          data: itens.map(function (d) { return Number(d.valor); }),
          backgroundColor: itens.map(function (_, i) { return CORES[i % CORES.length]; }),
          borderColor: '#ffffff',
          borderWidth: 2
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { position: 'right', labels: { font: { size: 12 } } },
          tooltip: { callbacks: { label: function (ctx) { return ctx.label + ': ' + BRL.format(ctx.parsed); } } }
        }
      }
    });
  }

  /* -------------------------------------------------------------- render */
  async function renderizar() {
    var mes = 12, ano = 2026;
    $('atualizadoEm').textContent = 'Carregando…';
    $('avisoErro').hidden = true;

    try {
      var resumo = await carregarResumo(mes, ano);
      var total12 = soma('valorSomado', resumo);
      var totalRecebidos = soma('valorRecebidos', resumo);
      var totalAReceber = soma('valorReceber', resumo);

      $('total12Meses').textContent = BRL.format(total12);
      $('totalRecebidos').textContent = BRL.format(totalRecebidos);
      $('totalAReceber').textContent = BRL.format(totalAReceber);

      criarGraficoColunas(resumo);

      var porAtivo = [];
      try {
        porAtivo = await carregarExtrato(mes, ano);
      } catch (erroExtrato) {
        console.warn('Extrato de proventos indisponível:', erroExtrato.message);
      }
      criarGraficoPizza(porAtivo);

      var agora = new Date();
      $('atualizadoEm').textContent = 'Atualizado às ' + agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    } catch (erro) {
      console.error(erro);
      $('avisoErro').hidden = false;
      $('avisoErroTexto').textContent = erro.message || 'Não foi possível carregar os proventos.';
      $('atualizadoEm').textContent = 'Erro ao atualizar';
    }
  }

  renderizar();
})();
