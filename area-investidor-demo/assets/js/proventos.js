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

  async function respostaJson(url) {
    const resposta = await fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });

    let corpo = {};
    try { corpo = await resposta.json(); } catch (e) { corpo = {}; }

    if (resposta.status === 401 || (corpo && corpo.erro === 'nao_autenticado')) {
      const erro = new Error('Sessão expirada.');
      erro.codigo = 'nao_autenticado';
      throw erro;
    }

    if (!resposta.ok) {
      const falha = new Error((corpo && corpo.mensagem) || 'HTTP ' + resposta.status);
      falha.codigo = corpo && corpo.erro;
      throw falha;
    }

    return corpo;
  }

  function mesLabel(d) {
    return NOMES_MES[(Number(d.mes) - 1 + 12) % 12] + '/' + String(d.ano).slice(-2);
  }

  function ordenarCronologicamente(lista) {
    return lista.slice().sort(function (a, b) {
      if (Number(a.ano) !== Number(b.ano)) return Number(a.ano) - Number(b.ano);
      return Number(a.mes) - Number(b.mes);
    });
  }

  function soma(campo, lista) {
    return lista.reduce(function (acc, d) {
      const n = Number(d[campo]);
      return acc + (Number.isFinite(n) ? n : 0);
    }, 0);
  }

  function mostrarErro(mensagem) {
    const aviso = $('avisoErro');
    const texto = $('avisoErroTexto');
    if (texto) texto.textContent = mensagem || 'Não foi possível carregar os proventos.';
    if (aviso) {
      aviso.hidden = false;
      aviso.classList.add('aviso-api--visivel');
    }
  }

  function limparErro() {
    const aviso = $('avisoErro');
    if (aviso) {
      aviso.hidden = true;
      aviso.classList.remove('aviso-api--visivel');
    }
  }

  function normalizarLista(payload) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    if (Array.isArray(payload.dados)) return payload.dados;
    if (Array.isArray(payload.itens)) return payload.itens;
    if (Array.isArray(payload.lista)) return payload.lista;
    if (Array.isArray(payload.proventos)) return payload.proventos;
    return [];
  }

  function normalizarResumo(payload) {
    const lista = normalizarLista(payload);
    return ordenarCronologicamente(lista.map(function (d) {
      return {
        mes: Number(d.mes || d.mesReferencia || d.month || 0),
        ano: Number(d.ano || d.anoReferencia || d.year || 0),
        valorSomado: Number(d.valorSomado ?? d.valor ?? d.total ?? 0) || 0,
        valorRecebidos: Number(d.valorRecebidos ?? d.recebido ?? d.valorPago ?? 0) || 0,
        valorReceber: Number(d.valorReceber ?? d.aReceber ?? d.valorProvisionado ?? 0) || 0
      };
    }).filter(function (d) { return d.mes >= 1 && d.mes <= 12 && d.ano > 1900; }));
  }

  async function carregarResumo(mes, ano) {
    const params = new URLSearchParams({ mes: String(mes), ano: String(ano) });
    const json = await respostaJson('/api/proventos/resumo?' + params.toString());
    return normalizarResumo(json);
  }

  function campoValor(item) {
    const candidatos = [
      'valorLiquido', 'valorDividendo', 'valor', 'dividendo', 'valorProvento',
      'valorRecebido', 'valorTotal', 'valorSomado', 'valorBruto'
    ];
    for (let i = 0; i < candidatos.length; i++) {
      const v = Number(item[candidatos[i]]);
      if (Number.isFinite(v) && v > 0) return v;
    }
    // algumas APIs retornam quantidade como valor monetário em certos formatos;
    // só usar como último recurso se parecer monetário
    const qtd = Number(item.quantidade);
    if (Number.isFinite(qtd) && qtd > 0 && !item.valorLiquido && !item.valorBruto && !item.valor) return qtd;
    return 0;
  }

  function campoNome(item) {
    const nome = item.nomeProduto || item.nomeRazaoSocial || item.ativo || item.codigo ||
      item.nomeAtivo || item.ticker || item.codigoNegociacao || item.papel || item.descricaoAtivo;
    return String(nome || 'Ativo').trim() || 'Ativo';
  }

  async function carregarExtrato(mes, ano) {
    const params = new URLSearchParams({ mes: String(mes), ano: String(ano) });
    const json = await respostaJson('/api/proventos/extrato?' + params.toString());
    const lista = normalizarLista(json);
    const porAtivo = {};
    lista.forEach(function (item) {
      const nome = campoNome(item);
      const v = campoValor(item);
      if (v > 0) porAtivo[nome] = (porAtivo[nome] || 0) + v;
    });
    return Object.keys(porAtivo)
      .map(function (nome) { return { nome: nome, valor: porAtivo[nome] }; })
      .sort(function (a, b) { return b.valor - a.valor; });
  }

  let chartColunas = null;
  let chartPizza = null;

  function criarGraficoColunas(dados) {
    const ctx = document.getElementById('graficoColunas');
    if (!ctx || typeof Chart === 'undefined') return;
    if (chartColunas) chartColunas.destroy();

    const ordenados = ordenarCronologicamente(dados);
    const labels = ordenados.map(mesLabel);
    const valores = ordenados.map(function (d) { return Number(d.valorSomado || 0); });
    const temDados = valores.some(function (v) { return v > 0; });

    chartColunas = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [{
          label: 'Valor somado (R$)',
          data: valores,
          backgroundColor: '#0033a0',
          hoverBackgroundColor: '#0f5bd7',
          borderColor: '#0f7bd7',
          borderWidth: 1,
          borderRadius: 4,
          borderSkipped: false
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: function (item) { return ' ' + BRL.format(item.parsed.y || 0); }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { maxRotation: 0, autoSkip: true, font: { size: 11 } }
          },
          y: {
            beginAtZero: true,
            ticks: {
              callback: function (v) { return BRL.format(v); },
              font: { size: 11 }
            },
            suggestedMax: temDados ? undefined : 10
          }
        }
      }
    });
  }

  function criarGraficoPizza(dados) {
    const ctx = document.getElementById('graficoPizza');
    const estadoVazio = document.getElementById('estadoVazioPizza');
    if (!ctx) return;
    if (chartPizza) { chartPizza.destroy(); chartPizza = null; }

    const itens = (dados || []).filter(function (d) { return Number(d.valor) > 0; });
    if (!itens.length || typeof Chart === 'undefined') {
      if (estadoVazio) estadoVazio.hidden = false;
      ctx.style.display = 'none';
      return;
    }

    if (estadoVazio) estadoVazio.hidden = true;
    ctx.style.display = 'block';

    const CORES = [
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
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        plugins: {
          legend: {
            position: 'right',
            labels: { font: { size: 12 }, boxWidth: 12, padding: 10 }
          },
          tooltip: {
            callbacks: {
              label: function (item) {
                return ' ' + item.label + ': ' + BRL.format(item.parsed || 0);
              }
            }
          }
        }
      }
    });
  }

  function definirPeriodoLabel(dados) {
    const el = $('periodo12Meses');
    if (!el || !dados.length) return;
    const ordenados = ordenarCronologicamente(dados);
    const primeiro = ordenados[0];
    const ultimo = ordenados[ordenados.length - 1];
    if (primeiro && ultimo) {
      el.textContent = 'recebidos + a receber · ' + mesLabel(primeiro) + ' a ' + mesLabel(ultimo);
    }
  }

  async function renderizar() {
    const agoraRef = new Date();
    const mes = agoraRef.getMonth() + 1;
    const ano = agoraRef.getFullYear();

    const atualizadoEm = $('atualizadoEm');
    if (atualizadoEm) atualizadoEm.textContent = 'Carregando…';
    limparErro();

    try {
      const resumo = await carregarResumo(mes, ano);
      const total12 = soma('valorSomado', resumo);
      const totalRecebidos = soma('valorRecebidos', resumo);
      const totalAReceber = soma('valorReceber', resumo);

      const elTotal = $('total12Meses');
      const elRec = $('totalRecebidos');
      const elARec = $('totalAReceber');
      if (elTotal) elTotal.textContent = BRL.format(total12);
      if (elRec) elRec.textContent = BRL.format(totalRecebidos);
      if (elARec) elARec.textContent = BRL.format(totalAReceber);

      definirPeriodoLabel(resumo);
      criarGraficoColunas(resumo);

      let porAtivo = [];
      try {
        porAtivo = await carregarExtrato(mes, ano);
      } catch (erroExtrato) {
        console.warn('Extrato de proventos indisponível:', erroExtrato && erroExtrato.message);
        porAtivo = [];
      }
      criarGraficoPizza(porAtivo);

      if (!resumo.length && !porAtivo.length) {
        mostrarErro('Nenhum provento encontrado para os últimos 12 meses.');
      }

      const agora = new Date();
      if (atualizadoEm) {
        atualizadoEm.textContent = 'Atualizado às ' + agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      }
    } catch (erro) {
      console.error(erro);
      if (erro && erro.codigo === 'nao_autenticado') {
        window.location.replace('/login/');
        return;
      }
      mostrarErro((erro && erro.message) || 'Não foi possível carregar os proventos.');
      if (atualizadoEm) atualizadoEm.textContent = 'Erro ao atualizar';
      criarGraficoColunas([]);
      criarGraficoPizza([]);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', renderizar);
  } else {
    renderizar();
  }
})();
