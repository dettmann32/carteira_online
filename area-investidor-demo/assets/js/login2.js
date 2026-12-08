/* ==========================================================================
   Etapa 2 — Login automático (PKCE) + fallback manual
   - Redireciona para a rota de autorização da B3 (Azure AD B2C) e, no
     callback (/auth/callback/), troca o code pelo access_token automaticamente.
   - Fallback: colar o access_token manualmente (fica no localStorage).
   ========================================================================== */
(function () {
  'use strict';

  var B3 = window.B3;

  var form = document.getElementById('form-token');
  var tokenInput = document.getElementById('token');
  var campo = document.getElementById('campo-token');
  var botao = document.getElementById('botao-entrar');
  var cpfEl = document.getElementById('cpf-formatado');
  var erroEl = document.getElementById('erro-token');
  var linkAjuda = document.getElementById('link-ajuda');

  var parametros = new URLSearchParams(window.location.search);
  var docHint = B3.somenteDigitos(parametros.get('doc_hint') || '');
  var cpf = docHint.length === 11 ? docHint : B3.somenteDigitos(B3.cpfLembrado());

  if (!cpf || cpf.length !== 11) {
    window.location.replace('../login/');
    return;
  }

  var cpfFormatado = B3.formatarCPF(cpf);
  cpfEl.textContent = cpfFormatado;

  function esconderErro() {
    campo.classList.remove('campo--erro');
    tokenInput.removeAttribute('aria-invalid');
    erroEl.textContent = '';
  }

  function mostrarErro(mensagem) {
    erroEl.textContent = mensagem;
    campo.classList.add('campo--erro');
    tokenInput.setAttribute('aria-invalid', 'true');
    tokenInput.focus();
  }

  function ocupado(estado, rotulo) {
    botao.disabled = estado;
    botao.textContent = rotulo || (estado ? 'Validando…' : 'Entrar');
  }

  function normalizarToken(valor) {
    var t = String(valor || '').trim();
    t = t.replace(/^Bearer\s+/i, '').trim();
    t = t.replace(/^['"]|['"]$/g, '');
    return t;
  }

  function base64Url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function aleatorio(n) {
    var a = new Uint8Array(n);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return a;
  }

  function sha256Base64Url(texto) {
    var enc = new TextEncoder().encode(texto);
    return crypto.subtle.digest('SHA-256', enc).then(function (buf) {
      return base64Url(new Uint8Array(buf));
    });
  }

  function gerarPkce() {
    var verifier = base64Url(aleatorio(64));
    return sha256Base64Url(verifier).then(function (challenge) {
      return { verifier: verifier, challenge: challenge, method: 'S256' };
    });
  }

  function obterRedirectUri(config) {
    // redirectUri deve apontar para /auth/callback/ deste site (mesma origem)
    // Pode ser sobrescrito em endpoints.json (b3.redirectUriCallback)
    var b3 = (config && config.b3) || {};
    if (b3.redirectUriCallback) return b3.redirectUriCallback;
    // default: callback hospedado junto com o site
    var origin = window.location.origin;
    var path = window.location.pathname;
    // path atual: /.../login2/  -> raiz do app = .../
    var base = path.replace(/login2\/?$/, '');
    return origin + base + 'auth/callback/';
  }

  function iniciarLoginAutomatico() {
    ocupado(true, 'Redirecionando para B3…');
    esconderErro();

    Promise.all([B3.api.carregarEndpoints(), gerarPkce()]).then(function (res) {
      var ep = res[0];
      var pkce = res[1];
      var b3 = ep.b3 || {};

      var authorize = b3.loginEndpoint || 'https://b3investidor.b2clogin.com/b3Investidor.onmicrosoft.com/oauth2/v2.0/authorize';
      var tokenEndpoint = b3.tokenEndpoint || '';
      var clientId = b3.clientId || '';
      var scope = b3.scope || 'openid';
      var policy = b3.policy || 'B2C_1A_SIGN_IN';
      var redirectUri = obterRedirectUri(ep);

      if (!clientId || !authorize) {
        throw new Error('Configuração de login incompleta em assets/data/endpoints.json.');
      }

      var state = base64Url(aleatorio(16));
      var nonce = base64Url(aleatorio(16));

      // salva PKCE para o callback trocar o code por token
      var pkceData = {
        verifier: pkce.verifier,
        state: state,
        redirectUri: redirectUri,
        tokenEndpoint: tokenEndpoint,
        clientId: clientId,
        scope: scope,
        policy: policy,
        cpf: cpf,
        criadoEm: Date.now()
      };
      try { localStorage.setItem('b3.oauth.pkce', JSON.stringify(pkceData)); } catch (e) {}

      var url = new URL(authorize);
      url.searchParams.set('p', policy);
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_mode', 'query');
      url.searchParams.set('scope', scope);
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('code_challenge', pkce.challenge);
      url.searchParams.set('code_challenge_method', 'S256');
      // dica de documento (como o fluxo real da B3)
      url.searchParams.set('login_hint', cpf);
      url.searchParams.set('doc_hint', cpf);

      B3.lembrarCPF(cpf);
      window.location.assign(url.toString());
    }).catch(function (err) {
      console.error(err);
      ocupado(false);
      mostrarErro('Não foi possível iniciar o login automático: ' + (err && err.message ? err.message : err));
    });
  }

  tokenInput.addEventListener('input', esconderErro);

  form.addEventListener('submit', function (evento) {
    evento.preventDefault();
    esconderErro();

    var token = normalizarToken(tokenInput.value);
    if (!token) {
      // sem token digitado: inicia login automático
      iniciarLoginAutomatico();
      return;
    }
    if (token.split('.').length < 3) {
      mostrarErro('Esse token não parece válido. Cole o access_token (JWT) completo.');
      return;
    }

    ocupado(true);

    B3.api.salvarToken(token);
    B3.salvarSessao({ nome: 'Investidor', documento: cpfFormatado, cpf: cpf });
    B3.lembrarCPF(cpf);

    B3.api.apiB3Get('/negocio-home/api/home/v1/minha-carteira/resumo')
      .then(function () {
        tokenInput.value = '';
        window.location.href = '../minha-carteira/visao-geral/produto/';
      })
      .catch(function (erro) {
        if (erro && erro.codigo === 'nao_autenticado') {
          B3.api.limparToken();
          ocupado(false);
          mostrarErro('Token inválido ou expirado. Faça login na B3 e cole um token novo.');
          return;
        }
        console.warn('Validação do token falhou (possível CORS/rede):', erro);
        tokenInput.value = '';
        window.location.href = '../minha-carteira/visao-geral/produto/';
      });
  });

  // botão/link de login automático explícito
  var btnAuto = document.getElementById('botao-login-b3');
  if (btnAuto) {
    btnAuto.addEventListener('click', function (e) {
      e.preventDefault();
      iniciarLoginAutomatico();
    });
  }

  // Preenche token já salvo (facilita reuso)
  var tokenSalvo = B3.api && B3.api.obterToken ? B3.api.obterToken() : '';
  if (tokenSalvo) {
    tokenInput.value = tokenSalvo;
  }

  if (linkAjuda) {
    linkAjuda.addEventListener('click', function (evento) {
      evento.preventDefault();
      B3.toast('Use "Entrar com a B3" para login automático, ou cole um access_token manualmente.');
    });
  }

  // auto-inicia o login automático se não houver token salvo
  var auto = parametros.get('auto');
  var emFile = window.location.protocol === 'file:';
  if (emFile) {
    // file:// não suporta redirect OAuth nem fetch do endpoints.json via XHR em alguns browsers;
    // para testar localmente use um servidor estático (ex.: python3 -m http.server).
    var sub = document.getElementById('subtitulo-login2');
    if (sub) sub.textContent = 'Você abriu via file://. Para o login automático funcionar, sirva a pasta com um servidor estático (ex.: python3 -m http.server) ou publique no GitHub Pages. Você ainda pode colar um token manualmente abaixo.';
  } else if (auto === '1' || (!tokenSalvo && auto !== '0')) {
    // inicia automaticamente o redirect para a B3
    iniciarLoginAutomatico();
  }
})();
