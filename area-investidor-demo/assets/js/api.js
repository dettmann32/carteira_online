/* ==========================================================================
   API client (frontend-only) — Área do Investidor B3
   - Endpoints externos ficam em /assets/data/endpoints.json
   - Token/sessão ficam no localStorage
   - Chamadas feitas direto do navegador (sem servidor Node)
   ========================================================================== */
(function (global) {
  'use strict';

  var B3 = global.B3 = global.B3 || {};
  var CHAVE_TOKEN = 'b3.area-investidor.token';
  var CHAVE_CONFIG = 'b3.area-investidor.endpoints';
  var ENDPOINTS_URL = (function () {
    // Resolve relativo à raiz do site (funciona no GitHub Pages em subpasta)
    var scripts = document.getElementsByTagName('script');
    for (var i = 0; i < scripts.length; i++) {
      var src = scripts[i].getAttribute('src') || '';
      if (src.indexOf('assets/js/api.js') !== -1) {
        return src.replace('assets/js/api.js', 'assets/data/endpoints.json');
      }
    }
    return './assets/data/endpoints.json';
  })();

  // Fallback embutido (espelha assets/data/endpoints.json) para funcionar também em file://
  var DEFAULT_ENDPOINTS = {
    corsProxy: '',
    b3: {
      ambiente: 'https://www.investidor.b3.com.br/assets/environment.json',
      loginEndpoint: 'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/authorize',
      tokenEndpoint: 'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/token',
      policy: 'B2C_1A_SIGN_IN',
      redirectUri: 'https://www.investidor.b3.com.br',
      clientId: '711b0677-3672-4464-b183-76734fb21907',
      scope: 'openid https://b3Investidor.onmicrosoft.com/802348e6-6f23-4d99-9445-45836861cdf4/Read.All',
      apiGateway: 'https://investidor.b3.com.br/',
      carteiraResumo: 'https://investidor.b3.com.br/negocio-home/api/home/v1/minha-carteira/resumo',
      carteiraTotalAcumulado: 'https://investidor.b3.com.br/negocio-home/api/home/v1/minha-carteira/total-acumulado',
      carteiraAgrupamento: 'https://investidor.b3.com.br/negocio-home/api/home/v3/minha-carteira',
      posicaoAgrupamento: 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v1/minha-carteira',
      posicaoV2: 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v2/posicao',
      extratoAtivos: 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v1/minha-carteira/ativos',
      proventosResumo: 'https://investidor.b3.com.br/negocio-eventosprovisionados/api/extrato-eventos-provisionados/v1/proventos/investidor/resumo',
      proventosExtrato: 'https://investidor.b3.com.br/negocio-eventosprovisionados/api/extrato-eventos-provisionados/v1/proventos/investidor',
      redirectUriCallback: ''
    },
    mercado: {
      yahooChart: 'https://query1.finance.yahoo.com/v8/finance/chart/',
      bcbCdi: 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados',
      b3Indice: 'https://sistemaswebb3-listados.b3.com.br/indexStatisticsProxy/IndexCall/GetPortfolioDay/'
    },
    links: {
      siteB3: 'https://www.investidor.b3.com.br',
      investidor10: 'https://investidor10.com.br/'
    }
  };

  var _endpointsPromise = null;

  function carregarEndpoints() {
    if (_endpointsPromise) return _endpointsPromise;

    function usarFallback() {
      try {
        var bruto = global.localStorage.getItem(CHAVE_CONFIG);
        if (bruto) {
          var salvo = JSON.parse(bruto);
          // mescla com defaults para garantir campos novos
          return { corsProxy: salvo.corsProxy || DEFAULT_ENDPOINTS.corsProxy,
            b3: Object.assign({}, DEFAULT_ENDPOINTS.b3, salvo.b3 || {}),
            mercado: Object.assign({}, DEFAULT_ENDPOINTS.mercado, salvo.mercado || {}),
            links: Object.assign({}, DEFAULT_ENDPOINTS.links, salvo.links || {}) };
        }
      } catch (e) {}
      return DEFAULT_ENDPOINTS;
    }

    // Em file:// o fetch do JSON é bloqueado pelo browser; usa fallback direto.
    if (global.location && global.location.protocol === 'file:') {
      _endpointsPromise = Promise.resolve(usarFallback());
      return _endpointsPromise;
    }

    _endpointsPromise = fetch(ENDPOINTS_URL, { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('Não foi possível carregar endpoints.json');
        return r.json();
      })
      .then(function (dados) {
        try { global.localStorage.setItem(CHAVE_CONFIG, JSON.stringify(dados)); } catch (e) {}
        return dados;
      })
      .catch(function () {
        return usarFallback();
      });
    return _endpointsPromise;
  }

  function aplicarProxy(url, ep) {
    var proxy = (ep && ep.corsProxy) || '';
    if (!proxy) return url;
    // suporta formatos: "https://proxy/?url=" ou "https://proxy/"
    if (proxy.indexOf('{url}') !== -1) return proxy.replace('{url}', encodeURIComponent(url));
    if (proxy.indexOf('?url=') !== -1 || proxy.slice(-1) === '=' ) return proxy + encodeURIComponent(url);
    if (proxy.slice(-1) === '/') return proxy + url;
    return proxy + url;
  }

  function obterToken() {
    try { return global.localStorage.getItem(CHAVE_TOKEN) || ''; } catch (e) { return ''; }
  }

  function salvarToken(token) {
    try {
      if (token) global.localStorage.setItem(CHAVE_TOKEN, token);
      else global.localStorage.removeItem(CHAVE_TOKEN);
    } catch (e) {}
  }

  function limparToken() { salvarToken(''); }

  function temToken() { return !!obterToken(); }

  function headersB3(token) {
    return {
      'Accept': 'application/json, text/plain, */*',
      'Authorization': 'Bearer ' + token
    };
  }

  function fetchJson(url, opcoes) {
    return fetch(url, opcoes).then(function (resposta) {
      var ct = (resposta.headers.get('content-type') || '');
      var promessaCorpo = ct.indexOf('application/json') !== -1
        ? resposta.json().catch(function () { return {}; })
        : resposta.text().then(function (t) {
            try { return JSON.parse(t); } catch (e) { return { texto: t }; }
          });

      return promessaCorpo.then(function (corpo) {
        if (!resposta.ok) {
          var err = new Error((corpo && (corpo.mensagem || corpo.message)) || 'HTTP ' + resposta.status);
          err.status = resposta.status;
          err.codigo = resposta.status === 401 || resposta.status === 403 ? 'nao_autenticado' : 'http';
          err.corpo = corpo;
          throw err;
        }
        return corpo;
      });
    });
  }

  function apiB3Get(caminhoOuUrl) {
    return carregarEndpoints().then(function (ep) {
      var token = obterToken();
      if (!token) {
        var err = new Error('Sessão expirada ou inexistente. Entre novamente.');
        err.codigo = 'nao_autenticado';
        throw err;
      }
      var base = (ep.b3 && ep.b3.apiGateway) || 'https://investidor.b3.com.br/';
      var url = /^https?:\/\//i.test(caminhoOuUrl) ? caminhoOuUrl : new URL(caminhoOuUrl, base).toString();
      // cache-buster como o servidor fazia
      var sep = url.indexOf('?') === -1 ? '?' : '&';
      url = url + sep + 'cache-guid=' + String(Date.now()) + '-' + Math.random().toString(16).slice(2);
      var finalUrl = aplicarProxy(url, ep);
      return fetchJson(finalUrl, { method: 'GET', headers: headersB3(token), cache: 'no-store' });
    });
  }

  function obterConfiguracaoLogin() {
    return carregarEndpoints().then(function (ep) {
      var b2c = ep.b3 || {};
      // tenta ler ambiente oficial da B3 para pegar client_id/scope atualizados
      var ambienteUrl = b2c.ambiente;
      var base = Promise.resolve(null);
      if (ambienteUrl) {
        base = fetch(ambienteUrl, { cache: 'no-store' })
          .then(function (r) { return r.ok ? r.json() : null; })
          .catch(function () { return null; });
      }
      return base.then(function (amb) {
        var core = (amb && (amb.api && amb.api.coreApi)) || (amb && amb.coreApi) || {};
        var auth = (amb && amb.auth) || (amb && amb.b2c) || {};
        var clientId = auth.clientId || auth.client_id || b2c.clientId || '';
        var scope = auth.scope || b2c.scope || '';
        var redirectUri = auth.redirectUri || auth.redirect_uri || b2c.redirectUri || '';
        var policy = auth.policy || auth.signInPolicy || b2c.policy || 'B2C_1A_SIGN_IN';
        var loginEndpoint = auth.loginEndpoint || auth.authorizeEndpoint || b2c.loginEndpoint || '';
        var tokenEndpoint = auth.tokenEndpoint || b2c.tokenEndpoint || '';
        var apiGateway = core.apiGateway || core.url || b2c.apiGateway || '';
        return {
          p: policy,
          client_id: clientId,
          response_type: 'code id_token',
          redirect_uri: redirectUri,
          response_mode: 'query',
          scope: scope,
          prompt: 'login',
          loginEndpoint: loginEndpoint,
          tokenEndpoint: tokenEndpoint,
          apiGateway: apiGateway
        };
      });
    });
  }

  /* ------------------------------ dados da carteira (direto na B3) */
  function desembrulhar(corpo) {
    if (!corpo || typeof corpo !== 'object') return corpo;
    if (Object.prototype.hasOwnProperty.call(corpo, 'data')) return corpo.data;
    return corpo;
  }
  function normalizarItens(lista) {
    if (!Array.isArray(lista)) return [];
    return lista.map(function (item) {
      var tipo = item.tipo || item.tipoProduto || item.descricaoTipoProduto || item.nome || '';
      var valor = Number(item.valor || item.valorAtualizado || item.valorTotal || 0) || 0;
      var percentual = Number(item.percentual || item.percentualCarteira || 0) || 0;
      var quantidade = Number(item.quantidade || item.quantidadeTotal || item.qtde || 0) || 0;
      return {
        nome: item.nome || item.descricao || tipo || 'Item',
        valor: valor,
        percentual: percentual,
        quantidade: quantidade,
        tipo: tipo,
        raw: item
      };
    });
  }
  function valorDoItem(item) {
    var v = item && (item.valorAtualizado != null ? item.valorAtualizado : item.valor);
    return Number(v) || 0;
  }
  function quantidadeDoItem(item) {
    return Number(item && (item.quantidade != null ? item.quantidade : item.qtde)) || 0;
  }
  function precoMedioDoItem(item) {
    return Number(item && (item.precoMedio != null ? item.precoMedio : item.precoMedioCompra)) || 0;
  }
  function precoAtualDoItem(item) {
    return Number(item && (item.precoAtual != null ? item.precoAtual : (item.precoFechamento != null ? item.precoFechamento : item.preco))) || 0;
  }

  function dataReferenciaPosicaoV2(agora) {
    var d = new Date(agora || Date.now());
    // aproxima fuso SP (-3) quando ambiente local não é SP
    // usa data local do navegador, que é suficiente para uso pessoal
    d.setDate(d.getDate() - 1);
    var ano = d.getFullYear();
    var mes = String(d.getMonth() + 1).padStart(2, '0');
    var dia = String(d.getDate()).padStart(2, '0');
    return ano + '-' + mes + '-' + dia;
  }

  function enriquecerAtivos(ativos) {
    // classificação simples (mesma ideia do backend)
    return (ativos || []).map(function (a) {
      var codigo = String(a.codigo || '').trim();
      var tipoAtivo = a.tipoAtivo;
      if (!tipoAtivo) {
        var t = String(a.tipoInformado || a.classe || '').toUpperCase();
        if (/FII|FUNDO IMOB/.test(t) || /^[A-Z]{4}11B?$/.test(codigo) && /FII/.test(t)) tipoAtivo = 'FIIs';
        else if (/ETF/.test(t)) tipoAtivo = 'ETFs';
        else if (/BDR/.test(t) || /34$/.test(codigo)) tipoAtivo = 'BDRs';
        else if (/ACOES|AÇÕES|ACAO|AÇÃO/.test(t) || /^[A-Z]{4}[3-8]$/.test(codigo)) tipoAtivo = 'Ações';
        else if (/RENDA FIXA|TESOURO|CDB|DEBENT|CRI|CRA|LCI|LCA/.test(t)) tipoAtivo = 'Renda Fixa';
        else tipoAtivo = a.classe || 'Outros';
        // heurística por código quando tipo não ajudou
        if (tipoAtivo === (a.classe || 'Outros')) {
          if (/^[A-Z]{4}11$/.test(codigo)) tipoAtivo = 'FIIs';
          else if (/^[A-Z]{4}(3|4|5|6|7|8)$/.test(codigo)) tipoAtivo = 'Ações';
        }
      }
      return {
        codigo: codigo,
        nome: a.nome || codigo || 'Sem nome',
        classe: a.classe || '',
        instituicao: a.instituicao || '—',
        valor: Number(a.valor) || 0,
        percentual: Number(a.percentual) || 0,
        quantidade: Number(a.quantidade) || 0,
        precoMedio: Number(a.precoMedio) || 0,
        precoAtual: Number(a.precoAtual) || 0,
        tipoAtivo: tipoAtivo,
        setor: a.setor || '',
        segmento: a.segmento || '',
        especie: a.especie || ''
      };
    });
  }

  function carregarPosicoesV2() {
    return carregarEndpoints().then(function (ep) {
      var base = (ep.b3 && ep.b3.posicaoV2) || 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v2/posicao';
      var data = dataReferenciaPosicaoV2();
      var ativos = [];
      var pagina = 1;
      var totalPaginas = 1;
      var limitePaginas = 100;

      function passo() {
        if (pagina > totalPaginas || pagina > limitePaginas) return Promise.resolve(ativos);
        var url = base + '?data=' + encodeURIComponent(data) + '&pagina=' + pagina;
        return apiB3Get(url).then(function (resposta) {
          var corpo = desembrulhar(resposta) || {};
          var grupos = corpo.itens || [];
          grupos.forEach(function (grupo) {
            var posicoes = grupo.posicoes || [];
            var descricaoTipo = grupo.descricaoTipoProduto || grupo.tipoProduto || '';
            posicoes.forEach(function (pos) {
              var codigo = String(pos.codigoNegociacao != null ? pos.codigoNegociacao : (pos.codigo != null ? pos.codigo : '')).trim();
              var nome = pos.produto || pos.razaoSocial || pos.nome || pos.nomeProduto || codigo || 'Sem nome';
              ativos.push({
                codigo: codigo,
                nome: nome,
                classe: descricaoTipo,
                instituicao: pos.instituicao || pos.nomeInstituicao || '—',
                valor: valorDoItem({ valorAtualizado: pos.valorAtualizado }),
                percentual: 0,
                quantidade: quantidadeDoItem(pos),
                precoMedio: 0,
                precoAtual: precoAtualDoItem({ precoFechamento: pos.precoFechamento }),
                tipoInformado: [grupo.tipoProduto, grupo.categoriaProduto, pos.tipo].filter(Boolean).join(' '),
                setor: pos.setor || pos.setorAtuacao || '',
                segmento: pos.segmento || pos.nomeSegmento || ''
              });
            });
          });
          totalPaginas = Number(corpo.totalPaginas) || 1;
          pagina += 1;
          return passo();
        });
      }
      return passo();
    });
  }

  function montarCarteira() {
    var epCache = null;
    return carregarEndpoints().then(function (ep) {
      epCache = ep;
      var b3 = ep.b3 || {};
      var urls = {
        resumo: b3.carteiraResumo || 'https://investidor.b3.com.br/negocio-home/api/home/v1/minha-carteira/resumo',
        total: b3.carteiraTotalAcumulado || 'https://investidor.b3.com.br/negocio-home/api/home/v1/minha-carteira/total-acumulado',
        agrup1: (b3.carteiraAgrupamento || 'https://investidor.b3.com.br/negocio-home/api/home/v3/minha-carteira') + '?agrupamento=1&quantidadeItensAgrupamento=100',
        agrup2: (b3.carteiraAgrupamento || 'https://investidor.b3.com.br/negocio-home/api/home/v3/minha-carteira') + '?agrupamento=2&quantidadeItensAgrupamento=1000',
        agrup3: (b3.carteiraAgrupamento || 'https://investidor.b3.com.br/negocio-home/api/home/v3/minha-carteira') + '?agrupamento=3&quantidadeItensAgrupamento=1000',
        pos1: (b3.posicaoAgrupamento || 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v1/minha-carteira') + '?agrupamento=1',
        pos2: (b3.posicaoAgrupamento || 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v1/minha-carteira') + '?agrupamento=2',
        pos3: (b3.posicaoAgrupamento || 'https://investidor.b3.com.br/negocio-posicao/api/extrato-posicao/v1/minha-carteira') + '?agrupamento=3'
      };
      var chaves = Object.keys(urls);
      return Promise.all(chaves.map(function (k) {
        return apiB3Get(urls[k]).then(function (v) { return { k: k, v: v, ok: true }; }, function (e) { return { k: k, e: e, ok: false }; });
      }));
    }).then(function (resultados) {
      var mapa = {};
      resultados.forEach(function (r) { mapa[r.k] = r.ok ? r.v : null; });
      function corpoDe(r) { return desembrulhar(r) || {}; }
      function itensDe(r) { return normalizarItens((corpoDe(r).itens) || []); }
      function agrupDe(r) { return normalizarItens((corpoDe(r).agrupamentos) || []); }
      function primeiroComDados() {
        for (var i = 0; i < arguments.length; i++) {
          var l = arguments[i];
          if (l && l.length) return l;
        }
        return [];
      }
      var resumo = corpoDe(mapa.resumo);
      var totalAcumulado = corpoDe(mapa.total);
      var produtos = primeiroComDados(agrupDe(mapa.agrup1), itensDe(mapa.pos1), itensDe(mapa.agrup1));
      var instituicoes = primeiroComDados(agrupDe(mapa.agrup2), itensDe(mapa.pos2), itensDe(mapa.agrup2));
      var tipos = primeiroComDados(agrupDe(mapa.agrup3), itensDe(mapa.pos3), itensDe(mapa.agrup3));

      return carregarPosicoesV2().catch(function () { return []; }).then(function (ativos) {
        // fallback para lista simples se v2 falhar
        if (!ativos.length) {
          var listaSimples = primeiroComDados(itensDe(mapa.pos3), itensDe(mapa.pos2), itensDe(mapa.agrup3));
          ativos = listaSimples.map(function (item) {
            return {
              codigo: String(item.raw && (item.raw.codigoNegociacao || item.raw.codigo || item.raw.id) || ''),
              nome: item.nome,
              classe: item.tipo || '',
              instituicao: (item.raw && (item.raw.instituicao || item.raw.nomeInstituicao)) || '—',
              valor: item.valor,
              percentual: item.percentual,
              quantidade: item.quantidade,
              precoMedio: 0,
              precoAtual: 0,
              tipoInformado: item.tipo || '',
              setor: '',
              segmento: ''
            };
          });
        }
        ativos = enriquecerAtivos(ativos);
        var total = ativos.reduce(function (s, a) { return s + (Number(a.valor) || 0); }, 0);
        if (total > 0) {
          ativos.forEach(function (a) { a.percentual = ((Number(a.valor) || 0) / total) * 100; });
        }
        ativos.sort(function (a, b) { return b.valor - a.valor; });

        var totalResumo = Number(resumo.valorTotal || resumo.total || totalAcumulado.valorTotal || total) || total;
        var carteira = {
          origem: 'b3',
          atualizadoEm: new Date().toISOString(),
          investidor: {},
          resumo: {
            valorTotal: totalResumo,
            valorVariacao: Number(resumo.valorVariacao || 0),
            porcentagemVariacao: Number(resumo.porcentagemVariacao || 0),
            variacaoPositiva: resumo.variacaoPositiva,
            valorProventos: Number(resumo.valorProventos || 0),
            quantidadeAtivos: ativos.length,
            dataAtualizacao: resumo.dataAtualizacao || new Date().toLocaleDateString('pt-BR')
          },
          distribuicao: {
            produto: produtos,
            instituicao: instituicoes,
            tipo: tipos
          }
        };
        return { carteira: carteira, ativos: { origem: 'b3', itens: ativos, ativos: ativos } };
      });
    });
  }

  /* ------------------------------ proventos */
  function consultarProventos(tipo, mes, ano) {
    return carregarEndpoints().then(function (ep) {
      var b3 = ep.b3 || {};
      var base = tipo === 'extrato' ? b3.proventosExtrato : b3.proventosResumo;
      var url = base + '?agrupamento=1&mes=' + encodeURIComponent(mes) + '&ano=' + encodeURIComponent(ano);
      return apiB3Get(url);
    });
  }

  /* ------------------------------ mercado */
  function buscarYahoo(ticker, range, interval) {
    return carregarEndpoints().then(function (ep) {
      var base = (ep.mercado && ep.mercado.yahooChart) || 'https://query1.finance.yahoo.com/v8/finance/chart/';
      var url = base + encodeURIComponent(ticker) + '?range=' + encodeURIComponent(range || '5y') + '&interval=' + encodeURIComponent(interval || '1d') + '&events=history';
      return fetchJson(aplicarProxy(url, ep), { method: 'GET', headers: { 'Accept': 'application/json' } });
    });
  }
  function buscarCdi(dataInicial, dataFinal) {
    return carregarEndpoints().then(function (ep) {
      var base = (ep.mercado && ep.mercado.bcbCdi) || 'https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados';
      var url = base + '?formato=json&dataInicial=' + encodeURIComponent(dataInicial) + '&dataFinal=' + encodeURIComponent(dataFinal);
      return fetchJson(aplicarProxy(url, ep), { method: 'GET', headers: { 'Accept': 'application/json' } });
    });
  }
  function buscarIfix(anos) {
    return carregarEndpoints().then(function (ep) {
      var base = (ep.mercado && ep.mercado.b3Indice) || 'https://sistemaswebb3-listados.b3.com.br/indexStatisticsProxy/IndexCall/GetPortfolioDay/';
      var anoFim = new Date().getFullYear();
      var quantidadeAnos = Math.max(1, Math.min(Number(anos) || 10, 16));
      var anoIni = anoFim - quantidadeAnos + 1;
      var serie = [];
      var ano = anoIni;
      function passo() {
        if (ano > anoFim) {
          serie.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
          return { indice: 'IFIX', fonte: 'B3 — estatísticas de índices', de: serie[0] ? serie[0].data : null, ate: serie[serie.length - 1] ? serie[serie.length - 1].data : null, n: serie.length, serie: serie };
        }
        var payload = btoa(JSON.stringify({ index: 'IFIX', year: ano, semesterInitial: false, pageSize: 20, language: 'pt-br' }));
        var url = base + payload;
        return fetchJson(aplicarProxy(url, ep), { method: 'GET', headers: { 'Accept': 'application/json' } }).then(function (dados) {
          var resultados = (dados && dados.results) || [];
          resultados.forEach(function (linha) {
            for (var mes = 1; mes <= 12; mes++) {
              var raw = linha['rateValue' + mes];
              var valor = Number(String(raw == null ? '' : raw).replace(/\./g, '').replace(',', '.'));
              if (isFinite(valor) && valor > 0) {
                serie.push({ data: ano + '-' + String(mes).padStart(2, '0') + '-' + String(linha.day).padStart(2, '0'), fechamento: valor });
              }
            }
          });
        }).catch(function () { /* ano sem dados */ }).then(function () { ano += 1; return passo(); });
      }
      return passo();
    });
  }

  // Expor
  B3.api = {
    carregarEndpoints: carregarEndpoints,
    obterConfiguracaoLogin: obterConfiguracaoLogin,
    obterToken: obterToken,
    salvarToken: salvarToken,
    limparToken: limparToken,
    temToken: temToken,
    apiB3Get: apiB3Get,
    montarCarteira: montarCarteira,
    consultarProventos: consultarProventos,
    mercado: {
      yahoo: buscarYahoo,
      cdi: buscarCdi,
      ifix: buscarIfix
    }
  };
})(window);
