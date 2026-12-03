/* ==========================================================================
   Etapa 1 — CPF
   Valida o CPF e redireciona para /login2 com os mesmos parâmetros
   usados pelo fluxo de autenticação da B3 (doc_hint = CPF).
   ========================================================================== */

(function () {
  'use strict';

  var B3 = window.B3;

  var form = document.getElementById('form-cpf');
  var input = document.getElementById('cpf');
  var campo = document.getElementById('campo-cpf');
  var botao = document.getElementById('botao-continuar');
  var botaoDemo = document.getElementById('botao-demo');
  var linkAjuda = document.getElementById('link-ajuda');
  var linkCadastro = document.getElementById('link-cadastro');

  var CPF_DEMO = '12345678909';

  /* ------------------------------------------------------------- utilidades */

  function aleatorioBase64Url(bytes) {
    var array = new Uint8Array(bytes || 32);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(array);
    } else {
      for (var i = 0; i < array.length; i++) array[i] = Math.floor(Math.random() * 256);
    }
    var binario = '';
    for (var j = 0; j < array.length; j++) binario += String.fromCharCode(array[j]);
    return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function esconderErro() {
    campo.classList.remove('campo--erro');
    input.removeAttribute('aria-invalid');
  }

  function mostrarErro(mensagem) {
    var erro = document.getElementById('erro-cpf');
    erro.textContent = mensagem || 'Informe um CPF válido com 11 dígitos.';
    campo.classList.add('campo--erro');
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }

  /**
   * Pede ao servidor os parâmetros públicos do B2C da B3. O `client_id` é
   * lido do ambiente oficial da B3 (assets/environment.json) a cada sessão
   * e nunca fica fixo no JavaScript.
   */
  function carregarConfiguracaoLogin() {
    return fetch('../api/configuracao-login', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    })
      .then(function (resposta) {
        if (!resposta.ok) return null;
        return resposta.json().catch(function () {
          return null;
        });
      })
      .catch(function () {
        return null;
      });
  }

  /**
   * Monta a URL do Login2 imitando o redirect de autenticação da B3.
   * O CPF vai em doc_hint, exatamente como no fluxo real. Os parâmetros do
   * B2C vêm do servidor; se ele não responder, o Login2 ainda funciona
   * porque só precisa de doc_hint.
   */
  function montarUrlLogin2(cpf, configuracao) {
    var parametros = new URLSearchParams();
    var cfg = configuracao || {};

    if (cfg.p) parametros.set('p', cfg.p);
    if (cfg.client_id) parametros.set('client_id', cfg.client_id);
    if (cfg.response_type) parametros.set('response_type', cfg.response_type);
    if (cfg.redirect_uri) parametros.set('redirect_uri', cfg.redirect_uri);
    if (cfg.response_mode) parametros.set('response_mode', cfg.response_mode);
    if (cfg.scope) parametros.set('scope', cfg.scope);
    if (cfg.prompt) parametros.set('prompt', cfg.prompt);

    parametros.set('state', aleatorioBase64Url(24));
    parametros.set('nonce', aleatorioBase64Url(24));
    parametros.set('code_challenge', aleatorioBase64Url(32));
    parametros.set('code_challenge_method', 'S256');
    parametros.set('generationTime', String(Date.now()));
    parametros.set('doc_hint', cpf);

    return '../login2/?' + parametros.toString();
  }

  /* ---------------------------------------------------------------- eventos */

  input.addEventListener('input', function () {
    esconderErro();
    var digitos = B3.somenteDigitos(input.value).slice(0, 11);
    input.value = B3.formatarCPF(digitos);
  });

  input.addEventListener('blur', function () {
    var digitos = B3.somenteDigitos(input.value);
    if (digitos && !B3.validarCPF(digitos)) {
      mostrarErro('CPF inválido. Confira os números digitados.');
    }
  });

  form.addEventListener('submit', function (evento) {
    evento.preventDefault();

    var digitos = B3.somenteDigitos(input.value);

    if (!digitos) {
      mostrarErro('Informe seu CPF para continuar.');
      return;
    }
    if (!B3.validarCPF(digitos)) {
      mostrarErro('CPF inválido. Confira os números digitados.');
      return;
    }

    esconderErro();
    B3.lembrarCPF(digitos);

    botao.disabled = true;
    botao.textContent = 'Redirecionando…';

    carregarConfiguracaoLogin().then(function (configuracao) {
      window.location.href = montarUrlLogin2(digitos, configuracao);
    });
  });

  botaoDemo.addEventListener('click', function () {
    input.value = B3.formatarCPF(CPF_DEMO);
    esconderErro();
    B3.toast('CPF de exemplo preenchido. Para autenticar, use o seu CPF e a sua senha reais.');
    input.focus();
  });

  if (linkAjuda) {
    linkAjuda.addEventListener('click', function (evento) {
      evento.preventDefault();
      B3.toast('Central de ajuda oficial: https://www.investidor.b3.com.br');
    });
  }

  if (linkCadastro) {
    linkCadastro.addEventListener('click', function (evento) {
      evento.preventDefault();
      B3.toast('O cadastro é feito no site oficial da B3: https://www.investidor.b3.com.br');
    });
  }

  /* ------------------------------------------------------------ inicialização */

  var cpfSalvo = B3.cpfLembrado();
  if (cpfSalvo && cpfSalvo.length === 11) {
    input.value = B3.formatarCPF(cpfSalvo);
    botao.focus();
  } else {
    input.focus();
  }
})();
