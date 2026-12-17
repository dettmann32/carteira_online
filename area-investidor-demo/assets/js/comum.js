/* ==========================================================================
   Utilitários compartilhados — Área do Investidor B3 (demo)
   ========================================================================== */

(function (global) {
  'use strict';

  var CHAVE_SESSAO = 'b3.area-investidor.demo';
  var CHAVE_CPF = 'b3.area-investidor.ultimo-cpf';
  var CHAVE_CARTEIRA = 'b3.area-investidor.carteira';

  /* Versões antigas gravavam CPF e carteira no localStorage (permanente).
     Ao carregar, apaga esses resíduos e passa a usar sessionStorage, que
     some quando a aba é fechada. */
  function limparDadosAntigos() {
    try {
      global.localStorage.removeItem(CHAVE_CPF);
      global.localStorage.removeItem(CHAVE_CARTEIRA);
    } catch (e) {
      /* storage indisponível */
    }
  }

  var CORES = [
    '#0033a0',
    '#0f7bd7',
    '#12b886',
    '#fab005',
    '#f76707',
    '#7048e8',
    '#e64980',
    '#22b8cf',
    '#868e96',
    '#c92a2a',
    '#5c7cfa'
  ];

  /* ---------------------------------------------------------------- números */

  var moedaBR = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2
  });

  var numeroBR = new Intl.NumberFormat('pt-BR');

  function formatarMoeda(valor) {
    return moedaBR.format(Number(valor) || 0);
  }

  function formatarNumero(valor, casas) {
    if (typeof casas === 'number') {
      return Number(valor || 0).toLocaleString('pt-BR', {
        minimumFractionDigits: casas,
        maximumFractionDigits: casas
      });
    }
    return numeroBR.format(Number(valor) || 0);
  }

  function formatarPercentual(valor, casas) {
    var n = Number(valor) || 0;
    return (
      n.toLocaleString('pt-BR', {
        minimumFractionDigits: casas == null ? 2 : casas,
        maximumFractionDigits: casas == null ? 2 : casas
      }) + '%'
    );
  }

  function formatarCompacto(valor) {
    var n = Number(valor) || 0;
    var abs = Math.abs(n);
    if (abs >= 1e9) return 'R$ ' + (n / 1e9).toFixed(2).replace('.', ',') + ' bi';
    if (abs >= 1e6) return 'R$ ' + (n / 1e6).toFixed(2).replace('.', ',') + ' mi';
    if (abs >= 1e3) return 'R$ ' + (n / 1e3).toFixed(1).replace('.', ',') + ' mil';
    return formatarMoeda(n);
  }

  /* -------------------------------------------------------------------- CPF */

  function somenteDigitos(texto) {
    return String(texto == null ? '' : texto).replace(/\D+/g, '');
  }

  function formatarCPF(valor) {
    var d = somenteDigitos(valor).slice(0, 11);
    if (d.length > 9) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, '$1.$2.$3-$4');
    if (d.length > 6) return d.replace(/(\d{3})(\d{3})(\d{0,3})/, '$1.$2.$3');
    if (d.length > 3) return d.replace(/(\d{3})(\d{0,3})/, '$1.$2');
    return d;
  }

  function validarCPF(valor) {
    var cpf = somenteDigitos(valor);
    if (cpf.length !== 11) return false;
    if (/^(\d)\1{10}$/.test(cpf)) return false;

    var soma = 0;
    var i;
    for (i = 0; i < 9; i++) soma += Number(cpf[i]) * (10 - i);
    var resto = (soma * 10) % 11;
    if (resto === 10) resto = 0;
    if (resto !== Number(cpf[9])) return false;

    soma = 0;
    for (i = 0; i < 10; i++) soma += Number(cpf[i]) * (11 - i);
    resto = (soma * 10) % 11;
    if (resto === 10) resto = 0;
    return resto === Number(cpf[10]);
  }

  /* ---------------------------------------------------------------- sessão */

  function salvarSessao(dados) {
    try {
      global.sessionStorage.setItem(CHAVE_SESSAO, JSON.stringify(dados));
    } catch (e) {
      /* modo privado / file:// sem storage */
    }
  }

  function obterSessao() {
    try {
      var bruto = global.sessionStorage.getItem(CHAVE_SESSAO);
      return bruto ? JSON.parse(bruto) : null;
    } catch (e) {
      return null;
    }
  }

  function encerrarSessao() {
    try {
      global.sessionStorage.removeItem(CHAVE_SESSAO);
    } catch (e) {
      /* ignora */
    }
  }

  function lembrarCPF(cpf) {
    try {
      global.sessionStorage.setItem(CHAVE_CPF, somenteDigitos(cpf));
    } catch (e) {
      /* ignora */
    }
  }

  function cpfLembrado() {
    try {
      return global.sessionStorage.getItem(CHAVE_CPF) || '';
    } catch (e) {
      return '';
    }
  }

  /* -------------------------------------------------------------- carteira */

  function salvarCarteira(dados) {
    try {
      global.sessionStorage.setItem(CHAVE_CARTEIRA, JSON.stringify(dados));
    } catch (e) {
      /* modo privado / storage cheio */
    }
  }

  function obterCarteira() {
    try {
      var bruto = global.sessionStorage.getItem(CHAVE_CARTEIRA);
      return bruto ? JSON.parse(bruto) : null;
    } catch (e) {
      return null;
    }
  }

  function limparCarteira() {
    try {
      global.sessionStorage.removeItem(CHAVE_CARTEIRA);
    } catch (e) {
      /* ignora */
    }
  }

  /* ----------------------------------------------------------------- toast */

  var toastTimer = null;

  function toast(mensagem, ms) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = mensagem;
    el.classList.add('toast--visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('toast--visivel');
    }, ms || 2600);
  }

  /* ------------------------------------------------------- gráfico de pizza */

  function svgEl(tag, attrs) {
    var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (chave) {
      el.setAttribute(chave, attrs[chave]);
    });
    return el;
  }

  function ponto(cx, cy, raio, angulo) {
    return [cx + raio * Math.cos(angulo), cy + raio * Math.sin(angulo)];
  }

  function caminhoFatia(cx, cy, rExterno, rInterno, inicio, fim) {
    var a = ponto(cx, cy, rExterno, inicio);
    var b = ponto(cx, cy, rExterno, fim);
    var c = ponto(cx, cy, rInterno, fim);
    var d = ponto(cx, cy, rInterno, inicio);
    var grandeArco = fim - inicio > Math.PI ? 1 : 0;

    return [
      'M', a[0].toFixed(3), a[1].toFixed(3),
      'A', rExterno, rExterno, 0, grandeArco, 1, b[0].toFixed(3), b[1].toFixed(3),
      'L', c[0].toFixed(3), c[1].toFixed(3),
      'A', rInterno, rInterno, 0, grandeArco, 0, d[0].toFixed(3), d[1].toFixed(3),
      'Z'
    ].join(' ');
  }

  /**
   * Desenha um gráfico de rosca em SVG puro.
   * @param {HTMLElement} container elemento .grafico
   * @param {Array<{nome:string, valor:number, cor?:string}>} dados
   * @param {{rotuloCentro?:string, mascarar?:boolean}} opcoes
   */
  function criarGraficoPizza(container, dados, opcoes) {
    opcoes = opcoes || {};
    if (!container) return;

    var itens = (dados || [])
      .filter(function (d) { return Number(d.valor) > 0; })
      .map(function (d, i) {
        return {
          nome: d.nome,
          valor: Number(d.valor),
          cor: d.cor || CORES[i % CORES.length]
        };
      });

    container.innerHTML = '';

    if (!itens.length) {
      container.innerHTML =
        '<p class="estado-vazio">' +
        (opcoes.mensagemVazio || 'Sem dados para exibir.') +
        '</p>';
      return;
    }

    var total = itens.reduce(function (soma, d) { return soma + d.valor; }, 0);
    var mascarar = !!opcoes.mascarar;

    var tamanho = 200;
    var cx = tamanho / 2;
    var cy = tamanho / 2;
    var rExterno = 86;
    var rInterno = 55;

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + tamanho + ' ' + tamanho,
      class: 'grafico__svg',
      role: 'img',
      'aria-label': opcoes.rotuloCentro || 'Gráfico de distribuição'
    });

    var grupo = svgEl('g', {});
    var fatias = [];

    if (itens.length === 1) {
      var anel = svgEl('circle', {
        cx: cx,
        cy: cy,
        r: (rExterno + rInterno) / 2,
        fill: 'none',
        stroke: itens[0].cor,
        'stroke-width': rExterno - rInterno
      });
      grupo.appendChild(anel);
      fatias.push(anel);
    } else {
      var angulo = -Math.PI / 2;
      itens.forEach(function (item, i) {
        var fracao = item.valor / total;
        var fim = angulo + fracao * Math.PI * 2;
        var path = svgEl('path', {
          d: caminhoFatia(cx, cy, rExterno, rInterno, angulo, fim),
          fill: item.cor,
          class: 'grafico__fatia'
        });
        var titulo = svgEl('title', {});
        titulo.textContent =
          item.nome + ': ' + formatarMoeda(item.valor) + ' (' + formatarPercentual(fracao * 100) + ')';
        path.appendChild(titulo);
        grupo.appendChild(path);
        fatias.push(path);
        angulo = fim;
      });
    }

    svg.appendChild(grupo);

    var valorCentro = svgEl('text', {
      x: cx,
      y: cy - 2,
      class: 'grafico__centro-valor'
    });
    valorCentro.textContent = mascarar ? '••••••' : formatarCompacto(total);

    var rotuloCentro = svgEl('text', {
      x: cx,
      y: cy + 13,
      class: 'grafico__centro-rotulo'
    });
    rotuloCentro.textContent = opcoes.rotuloCentro || 'Total';

    svg.appendChild(valorCentro);
    svg.appendChild(rotuloCentro);
    container.appendChild(svg);

    /* legenda */
    var lista = document.createElement('ul');
    lista.className = 'legenda';

    itens.forEach(function (item, i) {
      var pct = (item.valor / total) * 100;
      var li = document.createElement('li');
      li.className = 'legenda__item';

      var cor = document.createElement('span');
      cor.className = 'legenda__cor';
      cor.style.background = item.cor;

      var nome = document.createElement('span');
      nome.className = 'legenda__nome';
      nome.textContent = item.nome;
      nome.title = item.nome;

      var valor = document.createElement('span');
      valor.className = 'legenda__valor';
      valor.textContent = mascarar ? '••••••' : formatarMoeda(item.valor);

      var pctEl = document.createElement('span');
      pctEl.className = 'legenda__pct';
      pctEl.textContent = formatarPercentual(pct);

      li.appendChild(cor);
      li.appendChild(nome);
      li.appendChild(valor);
      li.appendChild(pctEl);
      lista.appendChild(li);

      function destacar(ativo) {
        fatias.forEach(function (f, j) {
          f.classList.toggle('grafico__fatia--apagada', ativo && j !== i);
        });
        if (ativo) {
          valorCentro.textContent = mascarar ? '••••••' : formatarCompacto(item.valor);
          rotuloCentro.textContent = item.nome;
        } else {
          valorCentro.textContent = mascarar ? '••••••' : formatarCompacto(total);
          rotuloCentro.textContent = opcoes.rotuloCentro || 'Total';
        }
      }

      li.addEventListener('mouseenter', function () { destacar(true); });
      li.addEventListener('mouseleave', function () { destacar(false); });
      li.addEventListener('focus', function () { destacar(true); });
      li.addEventListener('blur', function () { destacar(false); });

      if (fatias[i]) {
        fatias[i].addEventListener('mouseenter', function () { destacar(true); });
        fatias[i].addEventListener('mouseleave', function () { destacar(false); });
      }
    });

    container.appendChild(lista);
  }

  /* --------------------------------------------------------- carregar dados */

  function requisitarJson(url, opcoes) {
    return fetch(url, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      method: (opcoes && opcoes.method) || 'GET'
    }).then(function (resposta) {
      if (resposta.status === 401) {
        var naoAutenticado = new Error('Sessão expirada.');
        naoAutenticado.codigo = 'nao_autenticado';
        throw naoAutenticado;
      }

      return resposta
        .json()
        .catch(function () {
          return {};
        })
        .then(function (corpo) {
          if (!resposta.ok) {
            var falha = new Error(
              (corpo && corpo.mensagem) || 'A API respondeu HTTP ' + resposta.status + '.'
            );
            falha.codigo = (corpo && corpo.erro) || 'http';
            falha.status = resposta.status;
            falha.corpo = corpo;
            throw falha;
          }
          return corpo;
        });
    });
  }

  /**
   * Busca os dados reais da carteira no servidor local, que por sua vez
   * consulta a API da B3 com o token obtido no login. O servidor usa um
   * JSON em disco como cache (banco local): se tiver sido atualizado há
   * menos de 5 minutos, devolve o JSON sem consultar a B3.
   * Passe { forcar: true } para ignorar o cache e atualizar.
   */
  function carregarDados(opcoes) {
    var sufixo = opcoes && opcoes.forcar ? '?forcar=1' : '';
    return Promise.all([
      requisitarJson('../../../api/carteira' + sufixo),
      requisitarJson('../../../api/ativos' + sufixo)
    ]).then(function (resultados) {
      return {
        carteira: resultados[0],
        ativos: resultados[1],
        origem: 'b3'
      };
    });
  }

  function obterSessaoRemota() {
    return requisitarJson('../../../api/sessao').catch(function () {
      return { autenticado: false };
    });
  }

  function sair() {
    return fetch('../../../api/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    }).catch(function () {
      return null;
    });
  }

  /* ---------------------------------------------------- busca de ativo (header) */

  function normalizarTickerBusca(valor) {
    return String(valor || '').trim().toUpperCase().replace(/[^A-Z0-9.\-]/g, '');
  }

  function detectarTipoAtivo(codigo) {
    var c = normalizarTickerBusca(codigo);
    if (!c) return 'Ativo';
    if (c.indexOf('.') !== -1) return 'Ação EUA';
    if (/^[A-Z]{4}(34|35|39)$/.test(c)) return 'BDR';
    if (/^[A-Z]{4}11$/.test(c)) return 'FII/ETF';
    if (/^[A-Z]{4}(3|4|5|6)$/.test(c)) return 'Ação B3';
    if (/^[A-Z]{1,5}$/.test(c)) return 'Internacional';
    return 'Ativo';
  }

  function pastaInvestidor10(codigo, tipoAtivo) {
    var tipo = String(tipoAtivo || '').trim();
    var c = normalizarTickerBusca(codigo);

    // Tipos explícitos (vindos da carteira ou sugestão)
    if (tipo === 'FIIs' || tipo === 'FII') return 'fiis';
    if (tipo === 'Ações' || tipo === 'Ação B3') return 'acoes';
    if (tipo === 'Ação EUA' || tipo === 'Stock' || tipo === 'Stocks') return 'stocks';
    if (tipo === 'ETF Global' || tipo === 'ETF Internacional' || tipo === 'ETFs Global') return 'etfs-global';
    if (tipo === 'BDRs' || tipo === 'BDR') return 'bdrs';
    if (tipo === 'ETFs' || tipo === 'ETF') {
      // ETF da B3 (ex.: IVVB11) usa /etfs/; ETF internacional usa /etfs-global/
      if (/^[A-Z]{4}11$/.test(c)) return 'etfs';
      if (/^[A-Z]{1,5}$/.test(c)) return 'etfs-global';
      return 'etfs';
    }

    // Sem tipo explícito: inferir apenas quando não houver ambiguidade
    if (!c) return '';
    if (c.indexOf('.') !== -1) return 'stocks';
    if (/^[A-Z]{4}(34|35|39)$/.test(c)) return 'bdrs';
    if (/^[A-Z]{4}11$/.test(c)) {
      // Ambíguo entre FII e ETF na B3: usa busca para não errar.
      return '';
    }
    if (/^[A-Z]{4}(3|4|5|6)$/.test(c)) return 'acoes';
    // Internacional sem tipo (pode ser ação ou ETF): não chutar "stocks".
    return '';
  }

  function urlInvestidor10(codigo, tipoAtivo) {
    var c = normalizarTickerBusca(codigo);
    if (!c) return 'https://investidor10.com.br/';
    var pasta = pastaInvestidor10(c, tipoAtivo);
    if (pasta) return 'https://investidor10.com.br/' + pasta + '/' + encodeURIComponent(c.toLowerCase()) + '/';
    return 'https://investidor10.com.br/busca/?q=' + encodeURIComponent(c);
  }

  function coletarAtivosLocais() {
    var itens = [];
    var visto = {};
    function add(codigo, nome, tipo) {
      var c = normalizarTickerBusca(codigo);
      if (!c || visto[c]) return;
      visto[c] = true;
      itens.push({ codigo: c, nome: String(nome || c).trim(), tipo: tipo || detectarTipoAtivo(c) });
    }
    try {
      var carteira = obterCarteira();
      var ativos = carteira && Array.isArray(carteira.ativos) ? carteira.ativos : [];
      ativos.forEach(function (a) { add(a.codigo, a.nome, a.tipoAtivo || a.classe || detectarTipoAtivo(a.codigo)); });
    } catch (e) { /* ignora */ }
    [
      ['PETR4', 'Petrobras PN', 'Ação B3'],
      ['VALE3', 'Vale ON', 'Ação B3'],
      ['ITUB4', 'Itaú Unibanco PN', 'Ação B3'],
      ['MXRF11', 'Maxi Renda FII', 'FII'],
      ['IVVB11', 'iShares S&P 500 (B3)', 'ETF'],
      ['AAPL', 'Apple', 'Ação EUA'],
      ['MSFT', 'Microsoft', 'Ação EUA'],
      ['NVDA', 'NVIDIA', 'Ação EUA'],
      ['SPY', 'S&P 500 ETF', 'ETF Global']
    ].forEach(function (s) { add(s[0], s[1], s[2]); });
    return itens;
  }

  function configurarBuscaTicker() {
    var toggle = document.getElementById('busca-toggle');
    var painel = document.getElementById('busca-painel');
    var input = document.getElementById('busca-ticker-input');
    var lista = document.getElementById('busca-resultados');
    var dica = document.getElementById('busca-dica');
    if (!toggle || !painel || !input || !lista) return;

    var ativos = coletarAtivosLocais();
    var indiceAtivo = -1;
    var itensRenderizados = [];

    function escaparHtml(texto) {
      return String(texto || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function abrir() {
      painel.hidden = false;
      toggle.setAttribute('aria-expanded', 'true');
      toggle.classList.add('busca-toggle--ativo');
      ativos = coletarAtivosLocais();
      renderizar(input.value);
      setTimeout(function () { input.focus(); }, 0);
    }
    function fechar() {
      painel.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.classList.remove('busca-toggle--ativo');
      indiceAtivo = -1;
    }
    function navegar(url) { if (!url) return; window.open(url, '_blank', 'noopener'); fechar(); }

    function filtrar(termo) {
      var t = String(termo || '').trim().toLowerCase();
      var ticker = normalizarTickerBusca(termo);
      var resultados = [];
      if (t) {
        resultados = ativos.filter(function (a) {
          return a.codigo.toLowerCase().indexOf(t) !== -1 || a.nome.toLowerCase().indexOf(t) !== -1;
        }).slice(0, 8);
      } else {
        resultados = ativos.slice(0, 6);
      }
      if (ticker && !resultados.some(function (a) { return a.codigo === ticker; })) {
        resultados.unshift({ codigo: ticker, nome: 'Pesquisar no Investidor10', tipo: detectarTipoAtivo(ticker), direto: true });
        resultados = resultados.slice(0, 8);
      }
      return resultados;
    }

    function atualizarSelecao() {
      var itens = lista.querySelectorAll('.busca-painel__item');
      itens.forEach(function (el, i) { el.classList.toggle('busca-painel__item--ativo', i === indiceAtivo); });
    }

    function renderizar(termo) {
      var resultados = filtrar(termo);
      itensRenderizados = resultados;
      indiceAtivo = -1;
      lista.innerHTML = '';
      if (!resultados.length) {
        if (dica) { dica.textContent = 'Nenhum ativo encontrado. Digite um ticker (ex: PETR4 ou AAPL).'; dica.style.display = 'block'; }
        return;
      }
      if (dica) {
        dica.textContent = String(termo || '').trim() ? 'Enter abre o ativo no Investidor10.' : 'Sugestões da sua carteira e do mercado.';
        dica.style.display = 'block';
      }
      resultados.forEach(function (item, i) {
        var li = document.createElement('li');
        li.className = 'busca-painel__item';
        li.setAttribute('role', 'option');
        li.dataset.index = String(i);
        li.innerHTML =
          '<span class="busca-painel__ticker">' + escaparHtml(item.codigo) + '</span>' +
          '<span class="busca-painel__nome">' + escaparHtml(item.nome) + '</span>' +
          '<span class="busca-painel__tipo">' + escaparHtml(item.tipo) + '</span>';
        li.addEventListener('mousedown', function (e) { e.preventDefault(); navegar(urlInvestidor10(item.codigo, item.tipo)); });
        lista.appendChild(li);
      });
    }

    toggle.addEventListener('click', function (e) { e.preventDefault(); if (painel.hidden) abrir(); else fechar(); });
    input.addEventListener('input', function () { renderizar(input.value); });
    input.addEventListener('keydown', function (e) {
      var itens = lista.querySelectorAll('.busca-painel__item');
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!itens.length) return; indiceAtivo = Math.min(indiceAtivo + 1, itens.length - 1); atualizarSelecao(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); indiceAtivo = Math.max(indiceAtivo - 1, -1); atualizarSelecao(); }
      else if (e.key === 'Enter') { e.preventDefault(); var escolhido = itensRenderizados[indiceAtivo] || itensRenderizados[0]; var ticker = escolhido ? escolhido.codigo : normalizarTickerBusca(input.value); var tipo = escolhido ? escolhido.tipo : detectarTipoAtivo(ticker); if (ticker) navegar(urlInvestidor10(ticker, tipo)); }
      else if (e.key === 'Escape') { fechar(); toggle.focus(); }
    });
    document.addEventListener('click', function (e) {
      if (painel.hidden) return;
      if (toggle.contains(e.target) || painel.contains(e.target)) return;
      fechar();
    });
  }

  function inicializarCabecalho() {
    configurarBuscaTicker();
    var botaoSair = document.getElementById('botao-sair');
    if (botaoSair && !botaoSair.dataset.b3Bound) {
      botaoSair.dataset.b3Bound = '1';
      botaoSair.addEventListener('click', function () {
        sair().finally(function () { encerrarSessao(); window.location.href = '/login/'; });
      });
    }
    var nomeEl = document.getElementById('nome-usuario') || document.getElementById('nome-investidor');
    var avatarEl = document.getElementById('avatar-usuario') || document.getElementById('avatar-investidor');
    var docEl = document.getElementById('documento-investidor');
    if (!nomeEl && !avatarEl && !docEl) return;
    function aplicarIdentidade(info) {
      if (!info) return;
      var nome = info.nome || 'Investidor';
      if (nomeEl && (!nomeEl.textContent || nomeEl.textContent === 'Investidor')) nomeEl.textContent = nome;
      if (avatarEl) {
        var atual = (avatarEl.textContent || '').trim();
        if (!atual || atual === 'I' || atual === 'ID') {
          var partes = String(nome).trim().split(/\s+/).filter(Boolean);
          avatarEl.textContent = partes.length > 1 ? (partes[0][0] + partes[partes.length - 1][0]).toUpperCase() : (partes[0] || 'I').slice(0, 2).toUpperCase();
        }
      }
      if (docEl && (!docEl.textContent || docEl.textContent === '—')) docEl.textContent = info.documento || formatarCPF(info.cpf || '') || '—';
    }
    var local = obterSessao();
    if (local) aplicarIdentidade(local);
    obterSessaoRemota().then(function (info) {
      if (info && info.autenticado && info.investidor) { salvarSessao(info.investidor); aplicarIdentidade(info.investidor); }
    }).catch(function () { /* silencioso */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inicializarCabecalho);
  else inicializarCabecalho();

  /* ------------------------------------------------------------------ expor */

  limparDadosAntigos();

  global.B3 = {
    CORES: CORES,
    formatarMoeda: formatarMoeda,
    formatarNumero: formatarNumero,
    formatarPercentual: formatarPercentual,
    formatarCompacto: formatarCompacto,
    formatarCPF: formatarCPF,
    somenteDigitos: somenteDigitos,
    validarCPF: validarCPF,
    salvarSessao: salvarSessao,
    obterSessao: obterSessao,
    encerrarSessao: encerrarSessao,
    lembrarCPF: lembrarCPF,
    cpfLembrado: cpfLembrado,
    salvarCarteira: salvarCarteira,
    obterCarteira: obterCarteira,
    limparCarteira: limparCarteira,
    toast: toast,
    criarGraficoPizza: criarGraficoPizza,
    carregarDados: carregarDados,
    obterSessaoRemota: obterSessaoRemota,
    sair: sair,
    requisitarJson: requisitarJson,
    configurarBuscaTicker: configurarBuscaTicker
  };
})(window);
