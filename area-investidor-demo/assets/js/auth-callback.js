/* ==========================================================================
   Callback OAuth (PKCE) — troca o code pelo access_token da B3
   Funciona em modo estático (GitHub Pages). Endpoints vêm de endpoints.json.
   ========================================================================== */
(function () {
  'use strict';

  var B3 = window.B3;
  var statusEl = document.getElementById('auth-status');
  var erroEl = document.getElementById('auth-erro');
  var ajudaEl = document.getElementById('auth-ajuda');

  function mostrarErro(msg) {
    if (statusEl) statusEl.textContent = 'Não foi possível concluir o login automático.';
    if (erroEl) { erroEl.textContent = msg; erroEl.style.display = 'block'; }
    if (ajudaEl) ajudaEl.style.display = 'block';
  }

  function setStatus(msg) { if (statusEl) statusEl.textContent = msg; }

  function getParam(name) {
    var q = new URLSearchParams(window.location.search);
    if (q.get(name)) return q.get(name);
    // alguns fluxos retornam no fragment
    var h = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    return h.get(name);
  }

  function base64UrlDecodeToString(str) {
    try {
      var s = str.replace(/-/g, '+').replace(/_/g, '/');
      while (s.length % 4) s += '=';
      return decodeURIComponent(escape(atob(s)));
    } catch (e) {
      try { return atob(str.replace(/-/g, '+').replace(/_/g, '/')); } catch (e2) { return ''; }
    }
  }

  function parseJwtPayload(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length < 2) return null;
      return JSON.parse(base64UrlDecodeToString(parts[1]));
    } catch (e) { return null; }
  }

  function limparParamsDaUrl() {
    try {
      var url = window.location.origin + window.location.pathname;
      window.history.replaceState({}, document.title, url);
    } catch (e) {}
  }

  var code = getParam('code');
  var error = getParam('error_description') || getParam('error');
  var state = getParam('state');

  if (error) {
    mostrarErro('A B3 retornou um erro: ' + error);
    return;
  }
  if (!code) {
    mostrarErro('Nenhum código de autorização foi recebido na URL.');
    return;
  }

  // Recupera PKCE salvo no início do login
  var pkceRaw = null;
  try { pkceRaw = localStorage.getItem('b3.oauth.pkce'); } catch (e) {}
  var pkce = null;
  try { pkce = pkceRaw ? JSON.parse(pkceRaw) : null; } catch (e) { pkce = null; }

  if (!pkce || !pkce.verifier) {
    mostrarErro('Não encontrei o verificador PKCE (sessão do login expirou). Inicie o login novamente.');
    return;
  }
  if (pkce.state && state && pkce.state !== state) {
    mostrarErro('Estado de segurança inválido (state). Inicie o login novamente.');
    return;
  }

  setStatus('Código recebido. Trocando pelo token de acesso na B3…');

  B3.api.carregarEndpoints().then(function (ep) {
    var b3 = ep.b3 || {};
    var tokenEndpoint = pkce.tokenEndpoint || b3.tokenEndpoint;
    var clientId = pkce.clientId || b3.clientId;
    var redirectUri = pkce.redirectUri || b3.redirectUri;
    var scope = pkce.scope || b3.scope;
    var policy = pkce.policy || b3.policy || 'B2C_1A_SIGN_IN';

    if (!tokenEndpoint || !clientId || !redirectUri) {
      throw new Error('Configuração de login incompleta (tokenEndpoint/clientId/redirectUri).');
    }

    var url = tokenEndpoint + (tokenEndpoint.indexOf('?') === -1 ? '?' : '&') + 'p=' + encodeURIComponent(policy);
    // aplica proxy se configurado (token endpoint pode bloquear CORS)
    if (ep.corsProxy) {
      var proxy = ep.corsProxy;
      if (proxy.indexOf('{url}') !== -1) url = proxy.replace('{url}', encodeURIComponent(url));
      else if (proxy.indexOf('?url=') !== -1 || proxy.slice(-1) === '=') url = proxy + encodeURIComponent(url);
      else if (proxy.slice(-1) === '/') url = proxy + url;
      else url = proxy + url;
    }

    var body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      scope: scope,
      code: code,
      redirect_uri: redirectUri,
      code_verifier: pkce.verifier
    });

    return fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json'
      },
      body: body.toString()
    }).then(function (res) {
      return res.text().then(function (t) {
        var json = null;
        try { json = JSON.parse(t); } catch (e) { json = { raw: t }; }
        if (!res.ok) {
          var detalhe = (json && (json.error_description || json.error)) || ('HTTP ' + res.status);
          throw new Error('Falha ao obter token: ' + detalhe);
        }
        return json;
      });
    });
  }).then(function (token) {
    if (!token || !token.access_token) {
      throw new Error('Resposta da B3 não trouxe access_token.');
    }

    B3.api.salvarToken(token.access_token);

    // tenta extrair nome/cpf do id_token para a sessão
    var claims = parseJwtPayload(token.id_token || token.access_token) || {};
    var nome = claims.name || [claims.given_name, claims.family_name].filter(Boolean).join(' ') || claims.givenName || 'Investidor';
    var doc = claims.doc || claims.extension_Documento || claims.documento || '';
    var cpf = (B3.somenteDigitos && B3.somenteDigitos(doc)) || '';
    var cpfFmt = (cpf && cpf.length === 11 && B3.formatarCPF) ? B3.formatarCPF(cpf) : (doc || '');

    // se não veio no token, reaproveita CPF lembrado
    if (!cpfFmt) {
      var salvo = B3.cpfLembrado ? B3.cpfLembrado() : '';
      if (salvo && salvo.length === 11) cpfFmt = B3.formatarCPF(salvo);
    }

    B3.salvarSessao({ nome: nome, documento: cpfFmt, cpf: B3.somenteDigitos ? B3.somenteDigitos(cpfFmt) : '' });
    if (cpfFmt) B3.lembrarCPF(cpfFmt);

    try { localStorage.removeItem('b3.oauth.pkce'); } catch (e) {}
    limparParamsDaUrl();

    setStatus('Login concluído. Redirecionando para a carteira…');
    window.location.replace('../../minha-carteira/visao-geral/produto/');
  }).catch(function (err) {
    console.error('Callback OAuth erro:', err);
    var msg = (err && err.message) ? err.message : String(err);
    // dica útil para CORS
    if (/Failed to fetch|NetworkError|CORS/i.test(msg)) {
      msg += ' (Possível bloqueio de CORS no endpoint de token. Configure "corsProxy" em assets/data/endpoints.json.)';
    }
    mostrarErro(msg);
  });
})();
