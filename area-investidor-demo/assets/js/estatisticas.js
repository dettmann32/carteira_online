/* ==========================================================================
   Estatísticas de mercado — consultas pelo backend local
   ========================================================================== */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const PCT = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 2 });
  const CORES = {
    BOVA11: '#155eef', CDI: '#12a36b', IVVB11: '#8b5cf6',
    IFIX: '#e39a22', OURO: '#b58a22', PRATA: '#8392a5',
    CARTEIRA: '#111827', ACOES: '#2563eb', FIIS: '#16a34a'
  };

  const CHAVE_CONTROLES = 'b3.estatisticas.controles';
  const CONTROLES_PADRAO = {
    valorInicial: 10000,
    periodo: '5y',
    dataInicial: '',
    series: { carteira: true, acoes: false, fiis: false }
  };

  function lerControles() {
    const padrao = {
      valorInicial: CONTROLES_PADRAO.valorInicial,
      periodo: CONTROLES_PADRAO.periodo,
      dataInicial: CONTROLES_PADRAO.dataInicial,
      series: Object.assign({}, CONTROLES_PADRAO.series)
    };
    try {
      const bruto = localStorage.getItem(CHAVE_CONTROLES);
      if (bruto) {
        const salvo = JSON.parse(bruto);
        return Object.assign(padrao, salvo, {
          series: Object.assign({}, CONTROLES_PADRAO.series, salvo.series || {})
        });
      }
      /* migra do formato antigo (só as séries) */
      const seriesAntigo = localStorage.getItem('b3.estatisticas.series');
      if (seriesAntigo) {
        padrao.series = Object.assign(padrao.series, JSON.parse(seriesAntigo));
      }
    } catch (e) { /* ignora */ }
    return padrao;
  }

  function salvarControles() {
    try {
      localStorage.setItem(CHAVE_CONTROLES, JSON.stringify({
        valorInicial: $('valorInicial').value,
        periodo: $('periodo').value,
        dataInicial: $('dataInicial').value,
        series: lerSeriesDosInputs()
      }));
    } catch (e) { /* ignora */ }
  }

  function lerSeriesDosInputs() {
    return {
      carteira: $('serieCarteira').checked,
      acoes: $('serieAcoes').checked,
      fiis: $('serieFiis').checked
    };
  }

  function aplicarSeriesNosInputs(opcoes) {
    $('serieCarteira').checked = !!opcoes.carteira;
    $('serieAcoes').checked = !!opcoes.acoes;
    $('serieFiis').checked = !!opcoes.fiis;
  }

  function aplicarControles(controles) {
    if (controles.valorInicial != null && controles.valorInicial !== '') {
      $('valorInicial').value = controles.valorInicial;
    }
    if (controles.periodo) $('periodo').value = controles.periodo;
    if (controles.dataInicial) $('dataInicial').value = controles.dataInicial;
    aplicarSeriesNosInputs(controles.series || {});
  }

  const CHAVE_VISIBILIDADE = 'b3.estatisticas.visibilidade';

  function lerVisibilidade() {
    try {
      const bruto = localStorage.getItem(CHAVE_VISIBILIDADE);
      return bruto ? JSON.parse(bruto) : {};
    } catch (e) {
      return {};
    }
  }

  function salvarVisibilidade(visibilidade) {
    try {
      localStorage.setItem(CHAVE_VISIBILIDADE, JSON.stringify(visibilidade));
    } catch (e) { /* ignora */ }
  }
  const ATIVOS = [
    { id: 'BOVA11', nome: 'BOVA11', tipo: 'yahoo', ticker: 'BOVA11.SA' },
    { id: 'CDI', nome: 'CDI', tipo: 'cdi' },
    { id: 'IVVB11', nome: 'IVVB11', tipo: 'yahoo', ticker: 'IVVB11.SA' },
    { id: 'IFIX', nome: 'IFIX', tipo: 'ifix' },
    { id: 'OURO', nome: 'Ouro', tipo: 'metal', ticker: 'GC=F' },
    { id: 'PRATA', nome: 'Prata', tipo: 'metal', ticker: 'SI=F' }
  ];

  let chartPrincipal;
  let chartsMini = {};
  let ultimaAtualizacao = null;

  const dataISO = (date) => date.toISOString().slice(0, 10);
  const hoje = new Date();
  const dataDefault = new Date(hoje);
  dataDefault.setFullYear(dataDefault.getFullYear() - 5);
  $('dataInicial').value = dataISO(dataDefault);

  function mostrarAviso(mensagem, erro = false) {
    const aviso = $('avisoDados');
    aviso.classList.add('aviso-api--visivel');
    aviso.innerHTML = `<span>${erro ? '⚠' : 'ⓘ'}</span><span>${mensagem}</span>`;
  }

  let forcarAtualizacao = false;

  async function respostaJson(url, descricao) {
    const response = await fetch(url);
    const json = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(json.mensagem || `${descricao}: HTTP ${response.status}`);
    }
    return json;
  }

  async function yahooChart(ticker, range = '5y', interval = '1d') {
    const params = new URLSearchParams({ ticker, range, interval });
    if (forcarAtualizacao) params.set('forcar', '1');
    const json = await respostaJson(`/api/mercado/yahoo?${params}`, `Yahoo Finance (${ticker})`);
    const result = json.chart && json.chart.result && json.chart.result[0];
    if (!result) throw new Error(`Sem série histórica para ${ticker}`);
    const timestamps = result.timestamp || [];
    const quote = result.indicators.quote[0];
    const adj = result.indicators.adjclose && result.indicators.adjclose[0].adjclose;
    return timestamps.map((time, i) => ({
      date: new Date(time * 1000).toISOString().slice(0, 10),
      value: (adj && adj[i] != null) ? adj[i] : quote.close[i]
    })).filter(p => Number.isFinite(p.value) && p.value > 0);
  }

  async function buscarCDI(inicio, fim) {
    const inicioBR = inicio.split('-').reverse().join('/');
    const fimBR = fim.split('-').reverse().join('/');
    const params = new URLSearchParams({ dataInicial: inicioBR, dataFinal: fimBR });
    if (forcarAtualizacao) params.set('forcar', '1');
    const dados = await respostaJson(`/api/mercado/cdi?${params}`, 'Banco Central (CDI)');
    return dados.map(item => ({
      date: item.data.split('/').reverse().join('-'),
      value: Number(String(item.valor).replace(',', '.'))
    })).filter(p => Number.isFinite(p.value) && p.value >= 0);
  }

  async function ifixChart(anos = 10) {
    const params = new URLSearchParams({ anos: String(anos) });
    if (forcarAtualizacao) params.set('forcar', '1');
    const json = await respostaJson(`/api/mercado/ifix?${params}`, 'B3 (IFIX)');
    const serie = Array.isArray(json.serie) ? json.serie : [];
    return serie.map(p => ({
      date: p.data,
      value: Number(p.fechamento)
    })).filter(p => Number.isFinite(p.value) && p.value > 0);
  }

  /* Ticker Yahoo de um ativo da carteira (só B3 .SA; renda fixa e afins ficam de fora). */
  function tickerDoAtivo(ativo) {
    const codigo = String(ativo.codigo || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(codigo)) return null;
    return codigo + '.SA';
  }

  /* Monta a série histórica do valor da carteira (mesmas quantidades atuais)
     ao longo do período, usando o fechamento diário de cada ativo no Yahoo. */
  async function serieCarteira(ativos, range) {
    const itens = (ativos || [])
      .map(a => ({ ticker: tickerDoAtivo(a), qtd: Number(a.quantidade) || 0 }))
      .filter(x => x.ticker && x.qtd > 0);
    if (!itens.length) return [];

    const buscas = await Promise.allSettled(itens.map(x => yahooChart(x.ticker, range)));
    const series = itens.map((x, i) => ({
      ticker: x.ticker,
      qtd: x.qtd,
      pontos: buscas[i].status === 'fulfilled' ? buscas[i].value : []
    }));

    const porData = new Map();
    series.forEach(s => s.pontos.forEach(p => {
      if (!porData.has(p.date)) porData.set(p.date, {});
      porData.get(p.date)[s.ticker] = p.value;
    }));

    const datas = [...porData.keys()].sort();
    const ultimo = {};
    const serie = [];
    datas.forEach(d => {
      const mapa = porData.get(d);
      let valor = 0;
      let ok = false;
      series.forEach(s => {
        if (mapa[s.ticker] != null) ultimo[s.ticker] = mapa[s.ticker];
        if (ultimo[s.ticker] != null) {
          valor += s.qtd * ultimo[s.ticker];
          ok = true;
        }
      });
      if (ok && valor > 0) serie.push({ date: d, value: valor });
    });
    return serie;
  }

  function combinarMetalComDolar(metal, dolar) {
    const cambioPorData = new Map(dolar.map(p => [p.date, p.value]));
    let ultimoCambio = null;
    return metal.map(p => {
      if (cambioPorData.has(p.date)) ultimoCambio = cambioPorData.get(p.date);
      return ultimoCambio ? { date: p.date, value: p.value * ultimoCambio } : null;
    }).filter(Boolean);
  }

  function filtrarDesde(serie, dataInicio) {
    return serie.filter(p => p.date >= dataInicio);
  }

  function normalizar(serie, valorInicial, dataInicio) {
    if (!serie.length) return [];

    const base = serie[0].value;
    if (!base) return [];

    const pontos = serie.map(p => ({
      x: new Date(`${p.date}T12:00:00Z`).getTime(),
      y: valorInicial * (p.value / base)
    }));

    // Garante que todas as linhas comecem no mesmo ponto horizontal.
    // Algumas fontes não têm cotação exatamente na data selecionada.
    const xInicio = new Date(`${dataInicio}T12:00:00Z`).getTime();
    if (pontos.length && pontos[0].x > xInicio) {
      pontos.unshift({ x: xInicio, y: valorInicial });
    }

    return pontos;
  }

  function valorFinal(serie) {
    return serie.length ? serie[serie.length - 1].y : null;
  }

  function criarGraficoPrincipal(datasets, dataInicio, dataFim) {
    const ctx = $('comparacao');
    if (chartPrincipal) chartPrincipal.destroy();
    const xMin = new Date(`${dataInicio}T12:00:00Z`).getTime();
    const xMax = new Date(`${dataFim}T12:00:00Z`).getTime();
    chartPrincipal = new Chart(ctx, {
      type: 'line',
      data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false, interaction: { mode: 'nearest', intersect: false, axis: 'x' },
        elements: { point: { radius: 0, hitRadius: 8 }, line: { borderWidth: 2, tension: .16 } },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              title(items) {
                return items.length
                  ? new Date(items[0].parsed.x).toLocaleDateString('pt-BR')
                  : '';
              },
              label(item) { return `${item.dataset.label}: ${BRL.format(item.parsed.y)}`; }
            }
          }
        },
        scales: {
          x: {
            type: 'linear',
            min: xMin,
            max: xMax,
            ticks: {
              maxTicksLimit: 8,
              maxRotation: 0,
              callback(value) {
                return new Date(Number(value)).toLocaleDateString('pt-BR', {
                  month: '2-digit',
                  year: 'numeric'
                });
              }
            },
            grid: { display: false }
          },
          y: {
            ticks: { callback: v => BRL.format(v) },
            grid: { color: 'rgba(120,140,165,.14)' }
          }
        }
      }
    });
    renderizarLegenda(datasets);
  }

  function renderizarLegenda(datasets) {
    const visibilidade = lerVisibilidade();
    $('legendaAtivos').innerHTML = datasets.map(ds => {
      const visivel = visibilidade[ds.label] !== false;
      return `
      <label class="legenda-ativo">
        <input type="checkbox" ${visivel ? 'checked' : ''} data-ativo="${ds.label}">
        <span class="legenda-ativo__cor" style="background:${ds.borderColor}"></span>
        <span>${ds.label}</span>
      </label>`;
    }).join('');

    let mudouVisibilidade = false;
    $('legendaAtivos').querySelectorAll('input').forEach(input => {
      const rotulo = input.dataset.ativo;
      const indiceInicial = chartPrincipal.data.datasets.findIndex(ds => ds.label === rotulo);
      if (indiceInicial >= 0 && !input.checked) {
        chartPrincipal.setDatasetVisibility(indiceInicial, false);
        mudouVisibilidade = true;
      }
      input.addEventListener('change', () => {
        const index = chartPrincipal.data.datasets.findIndex(ds => ds.label === input.dataset.ativo);
        chartPrincipal.setDatasetVisibility(index, input.checked);
        chartPrincipal.update();
        const atual = lerVisibilidade();
        atual[rotulo] = input.checked;
        salvarVisibilidade(atual);
      });
    });

    // Aplica de fato as visibilidades salvas no gráfico (sem isso, só
    // surtia efeito depois de clicar em alguma caixa).
    if (mudouVisibilidade) chartPrincipal.update();
  }

  function renderizarTabela(resultados, valorInicial) {
    const tbody = $('tabelaResultados');
    tbody.innerHTML = resultados.map(item => {
      const variacao = item.valor / valorInicial - 1;
      const diferenca = item.valor - valorInicial;
      const classe = variacao >= 0 ? 'variacao-mini--alta' : 'variacao-mini--baixa';
      return `<tr>
        <td><div class="ativo-celula"><span class="ativo-celula__codigo">${item.id}</span><span class="ativo-celula__nome">${item.nome}</span></div></td>
        <td class="num">${BRL.format(item.valor)}</td>
        <td class="num"><span class="variacao-mini ${classe}">${PCT.format(variacao)}</span></td>
        <td class="num"><span class="variacao-mini ${classe}">${diferenca >= 0 ? '+' : ''}${BRL.format(diferenca)}</span></td>
      </tr>`;
    }).join('');
    $('resultadoPeriodo').textContent = `${resultados.length} ativos com dados disponíveis`;
  }

  async function carregarComparacao(opcoes = {}) {
    const forcar = !!opcoes.forcar;
    forcarAtualizacao = forcar;
    const valorInicial = Number($('valorInicial').value);
    if (!Number.isFinite(valorInicial) || valorInicial <= 0) {
      mostrarAviso('Informe um valor inicial maior que zero.', true); return;
    }
    const inicio = $('dataInicial').value || dataISO(dataDefault);
    const fim = dataISO(hoje);
    const periodo = $('periodo').value;
    $('resumoPeriodo').textContent = `Desde ${new Date(`${inicio}T12:00:00`).toLocaleDateString('pt-BR')}`;
    mostrarAviso(forcar ? 'Atualizando as séries históricas…' : 'Carregando séries históricas (usando cache quando disponível)…');
    $('atualizarGrafico').disabled = true;

    try {
      const range = periodo === 'max' ? 'max' : periodo;
      const inicioRange = new Date(hoje);
      if (range !== 'max') inicioRange.setFullYear(inicioRange.getFullYear() - Number(range.replace('y', '')));
      const dataConsulta = inicio > dataISO(inicioRange) ? inicio : dataISO(inicioRange);
      const resultadosBusca = await Promise.allSettled([
        yahooChart('USDBRL=X', range),
        ...ATIVOS.map(a => a.tipo === 'cdi'
          ? buscarCDI(dataConsulta, fim)
          : a.tipo === 'ifix'
            ? ifixChart(range === 'max' ? 16 : Number(range.replace('y', '')) || 10)
            : yahooChart(a.ticker, range))
      ]);

      const dolar = resultadosBusca[0].status === 'fulfilled'
        ? resultadosBusca[0].value
        : [];

      const respostas = resultadosBusca.slice(1).map((r, i) => {
        if (r.status === 'fulfilled') return r.value;

        console.warn(`Falha ao carregar ${ATIVOS[i].nome}:`, r.reason);
        return [];
      });

      const datasets = [];
      const resultados = [];
      for (let i = 0; i < ATIVOS.length; i++) {
        const ativo = ATIVOS[i];
        let serie = respostas[i];
        if (ativo.tipo === 'metal') serie = combinarMetalComDolar(serie, dolar);
        serie = filtrarDesde(serie, dataConsulta);
        if (serie.length < 2) continue;

        if (ativo.tipo === 'cdi') {
          let acumulado = 1;
          serie = serie.map(p => {
            acumulado *= 1 + (p.value / 100);
            return { date: p.date, value: acumulado };
          });
        }
        const pontos = normalizar(serie, valorInicial, dataConsulta);
        if (pontos.length < 2) continue;
        datasets.push({
          label: ativo.nome, data: pontos, borderColor: CORES[ativo.id],
          backgroundColor: CORES[ativo.id], fill: false, parsing: { xAxisKey: 'x', yAxisKey: 'y' }
        });
        resultados.push({ id: ativo.id, nome: ativo.nome, valor: valorFinal(pontos) });
      }

      /* Linhas da carteira (opções marcadas): simulam manter as mesmas
         quantidades atuais desde o início do período. */
      const opcoesSeries = lerSeriesDosInputs();
      let carteira = window.B3 && B3.obterCarteira();
      if ((!carteira || !Array.isArray(carteira.ativos) || !carteira.ativos.length)
        && window.B3 && B3.carregarDados) {
        try {
          const dados = await B3.carregarDados();
          const ativosCarteira = (dados.ativos && dados.ativos.ativos) || [];
          if (ativosCarteira.length) {
            carteira = { carteira: dados.carteira, ativos: ativosCarteira };
            B3.salvarCarteira(carteira);
          }
        } catch (e) { /* sem sessão válida: segue sem as séries da carteira */ }
      }
      if (carteira && Array.isArray(carteira.ativos) && carteira.ativos.length) {
        const grupos = [];
        if (opcoesSeries.carteira) {
          grupos.push({ id: 'CARTEIRA', nome: 'Minha carteira', cor: CORES.CARTEIRA, ativos: carteira.ativos });
        }
        if (opcoesSeries.acoes) {
          grupos.push({
            id: 'ACOES', nome: 'Ações', cor: CORES.ACOES,
            ativos: carteira.ativos.filter(a => a.tipoAtivo === 'Ações')
          });
        }
        if (opcoesSeries.fiis) {
          grupos.push({
            id: 'FIIS', nome: 'FIIs', cor: CORES.FIIS,
            ativos: carteira.ativos.filter(a => a.tipoAtivo === 'FIIs')
          });
        }

        for (const grupo of grupos) {
          try {
            let serieGrupo = await serieCarteira(grupo.ativos, range);
            serieGrupo = filtrarDesde(serieGrupo, dataConsulta);
            if (serieGrupo.length > 1) {
              const pontosGrupo = normalizar(serieGrupo, valorInicial, dataConsulta);
              if (pontosGrupo.length > 1) {
                datasets.push({
                  label: grupo.nome, data: pontosGrupo,
                  borderColor: grupo.cor, backgroundColor: grupo.cor,
                  fill: false, parsing: { xAxisKey: 'x', yAxisKey: 'y' }
                });
                resultados.push({ id: grupo.id, nome: grupo.nome, valor: valorFinal(pontosGrupo) });
              }
            }
          } catch (e) {
            console.warn('Falha ao simular ' + grupo.nome + ':', e);
          }
        }
      }

      if (!datasets.length) throw new Error('Nenhuma série histórica foi retornada para o período selecionado.');
      criarGraficoPrincipal(datasets, dataConsulta, fim);
      renderizarTabela(resultados, valorInicial);
      $('avisoDados').classList.remove('aviso-api--visivel');
      $('resultadoPeriodo').textContent = `${resultados.length} ativos · ${dataConsulta} a ${fim}`;
      ultimaAtualizacao = new Date();
      $('atualizadoEm').textContent = `Atualizado às ${ultimaAtualizacao.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      $('atualizadoEm').previousElementSibling?.classList.add('ok');
    } catch (error) {
      console.error(error);
      mostrarAviso(`Não foi possível carregar os dados: ${error.message}`, true);
    } finally {
      $('atualizarGrafico').disabled = false;
    }
  }

  function criarMiniGrafico(canvasId, serie, cor) {
    const canvas = $(canvasId);
    if (chartsMini[canvasId]) chartsMini[canvasId].destroy();
    chartsMini[canvasId] = new Chart(canvas, {
      type: 'line',
      data: { labels: serie.map(p => p.date), datasets: [{ data: serie.map(p => p.value), borderColor: cor, borderWidth: 2, pointRadius: 0, tension: .25, fill: false }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: false } }, scales: { x: { display: false }, y: { display: false } } }
    });
  }

  function preencherIndicador(id, atual, variacao, periodo = '5 meses') {
    $(id + 'Valor').textContent = BRL.format(atual);
    const el = $(id + 'Variacao');
    el.textContent = `${variacao >= 0 ? '▲' : '▼'} ${PCT.format(Math.abs(variacao))} em ${periodo}`;
    el.classList.toggle('alta', variacao >= 0);
    el.classList.toggle('baixa', variacao < 0);
  }

  async function carregarDestaques(opcoes = {}) {
    const forcarAntes = forcarAtualizacao;
    if (opcoes.forcar) forcarAtualizacao = true;
    try {
      const [dolarR, btcR, ifixR, ibovR, ivvb11R, ouroR] = await Promise.allSettled([
        yahooChart('USDBRL=X', '5mo', '1d'),
        yahooChart('BTC-USD', '5mo', '1d'),
        ifixChart(1),
        yahooChart('BOVA11.SA', '5mo', '1d'),
        yahooChart('IVVB11.SA', '5mo', '1d'),
        yahooChart('GC=F', '5mo', '1d')
      ]);
      const dolar = dolarR.status === 'fulfilled' ? dolarR.value : [];
      const btc = btcR.status === 'fulfilled' ? btcR.value : [];
      const ifix = ifixR.status === 'fulfilled' ? ifixR.value : [];
      const ibov = ibovR.status === 'fulfilled' ? ibovR.value : [];
      const ivvb11 = ivvb11R.status === 'fulfilled' ? ivvb11R.value : [];
      const ouro = ouroR.status === 'fulfilled' ? ouroR.value : [];

      if (dolar.length > 1) {
        criarMiniGrafico('dolarMini', dolar, '#155eef');
        preencherIndicador('dolar', dolar.at(-1).value, dolar.at(-1).value / dolar[0].value - 1);
      } else {
        $('dolarVariacao').textContent = 'Cotação indisponível';
      }
      if (btc.length > 1) {
        criarMiniGrafico('btcMini', btc, '#e39a22');
        preencherIndicador('btc', btc.at(-1).value, btc.at(-1).value / btc[0].value - 1);
      } else {
        $('btcVariacao').textContent = 'Cotação indisponível';
      }
      if (ifix.length > 1) {
        criarMiniGrafico('ifixMini', ifix, '#e39a22');
        preencherIndicador('ifix', ifix.at(-1).value, ifix.at(-1).value / ifix[0].value - 1, '12 meses');
      } else {
        $('ifixVariacao').textContent = 'Cotação indisponível';
      }
      if (ibov.length > 1) {
        criarMiniGrafico('ibovMini', ibov, '#155eef');
        preencherIndicador('ibov', ibov.at(-1).value, ibov.at(-1).value / ibov[0].value - 1);
      } else {
        $('ibovVariacao').textContent = 'Cotação indisponível';
      }
      if (ivvb11.length > 1) {
        criarMiniGrafico('ivvb11Mini', ivvb11, CORES.IVVB11);
        preencherIndicador('ivvb11', ivvb11.at(-1).value, ivvb11.at(-1).value / ivvb11[0].value - 1);
      } else {
        $('ivvb11Variacao').textContent = 'Cotação indisponível';
      }
      if (ouro.length > 1 && dolar.length > 1) {
        const lastDolar = dolar.find(p => p.date === ouro.at(-1).date) || dolar.at(-1);
        const ouroBrl = ouro.map(p => {
          const d = dolar.find(x => x.date === p.date);
          return d ? { date: p.date, value: p.value * d.value } : null;
        }).filter(Boolean);
        criarMiniGrafico('ouroMini', ouroBrl.length > 1 ? ouroBrl : ouro, '#b58a22');
        const ouroUsd = ouro.at(-1).value;
        const ouroBrlVal = ouroBrl.length ? ouroBrl.at(-1).value : (ouroUsd * (dolar.at(-1)?.value || 1));
        const varPct = (ouroUsd - ouro[0].value) / ouro[0].value;
        $('ouroValor').textContent = `US$ ${ouroUsd.toFixed(2).replace('.', ',')} / R$ ${ouroBrlVal.toFixed(2).replace('.', ',')}`;
        $('ouroVariacao').textContent = (varPct >= 0 ? '▲ ' : '▼ ') + B3.formatarPercentual(Math.abs(varPct)) + ' em 5 meses';
        $('ouroVariacao').className = 'mercado-card__variacao ' + (varPct >= 0 ? 'alta' : 'baixa');
      } else if (ouro.length > 1) {
        criarMiniGrafico('ouroMini', ouro, '#b58a22');
        const varPct = (ouro.at(-1).value - ouro[0].value) / ouro[0].value;
        $('ouroValor').textContent = `US$ ${ouro.at(-1).value.toFixed(2).replace('.', ',')}`;
        $('ouroVariacao').textContent = (varPct >= 0 ? '▲ ' : '▼ ') + B3.formatarPercentual(Math.abs(varPct)) + ' em 5 meses';
        $('ouroVariacao').className = 'mercado-card__variacao ' + (varPct >= 0 ? 'alta' : 'baixa');
      } else {
        $('ouroVariacao').textContent = 'Cotação indisponível';
      }
    } catch (error) {
      console.warn('Falha ao carregar cards de mercado:', error);
      $('dolarVariacao').textContent = 'Cotação indisponível';
      $('btcVariacao').textContent = 'Cotação indisponível';
      $('ifixVariacao').textContent = 'Cotação indisponível';
      $('ibovVariacao').textContent = 'Cotação indisponível';
      $('ivvb11Variacao').textContent = 'Cotação indisponível';
      $('ouroVariacao').textContent = 'Cotação indisponível';
    } finally {
      if (opcoes.forcar) forcarAtualizacao = forcarAntes;
    }
  }

  $('valorInicial').addEventListener('change', salvarControles);
  $('dataInicial').addEventListener('change', salvarControles);
  $('periodo').addEventListener('change', () => {
    const anos = $('periodo').value;
    if (anos !== 'max') {
      const d = new Date();
      d.setFullYear(d.getFullYear() - Number(anos.replace('y', '')));
      $('dataInicial').value = dataISO(d);
    }
    salvarControles();
  });
  $('atualizarGrafico').addEventListener('click', () => {
    carregarDestaques({ forcar: true });
    carregarComparacao({ forcar: true });
  });

  aplicarControles(lerControles());
  ['serieCarteira', 'serieAcoes', 'serieFiis'].forEach(id => {
    $(id).addEventListener('change', () => {
      salvarControles();
      carregarComparacao();
    });
  });

  document.querySelectorAll('[data-recurso]').forEach(link => {
    link.addEventListener('click', (evento) => {
      evento.preventDefault();
      if (window.B3 && B3.toast) {
        B3.toast(link.getAttribute('data-recurso') + ' disponível apenas no site oficial da B3.');
      }
    });
  });

  carregarDestaques();
  carregarComparacao();

  const LINKS_MERCADO = {
    dolar: 'https://br.investing.com/currencies/usd-brl',
    btc: 'https://br.investing.com/crypto/bitcoin',
    ifix: 'https://br.investing.com/indices/bm-fbovespa-real-estate-ifix',
    ibov: 'https://br.investing.com/indices/bovespa',
    ivvb11: 'https://br.investing.com/indices/us-spx-500',
    ouro: 'https://br.investing.com/commodities/gold'
  };

  document.querySelectorAll('.mercado-card').forEach(card => {
    const valorId = card.querySelector('[id$="Valor"]')?.id;
    if (!valorId) return;
    const key = valorId.replace('Valor', '').toLowerCase();
    const url = LINKS_MERCADO[key];
    if (url) {
      card.style.cursor = 'pointer';
      card.addEventListener('click', () => window.open(url, '_blank', 'noopener,noreferrer'));
    }
  });
})();
