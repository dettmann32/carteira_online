/* ==========================================================================
   Etapa 2 — senha
   Lê o CPF recebido em doc_hint (mesmo parâmetro do fluxo real da B3) e
   autentica de verdade no servidor local, que conversa com o Azure AD B2C
   da B3. A senha não é gravada em lugar nenhum.
   ========================================================================== */

(function () {
  'use strict';

  var B3 = window.B3;

  var form = document.getElementById('form-senha');
  var senha = document.getElementById('senha');
  var campo = document.getElementById('campo-senha');
  var botao = document.getElementById('botao-entrar');
  var botaoMostrar = document.getElementById('botao-mostrar');
  var cpfEl = document.getElementById('cpf-formatado');
  var erroEl = document.getElementById('erro-senha');
  var linkEsqueci = document.getElementById('link-esqueci');
  var linkAjuda = document.getElementById('link-ajuda');

  var parametros = new URLSearchParams(window.location.search);
  var docHint = B3.somenteDigitos(parametros.get('doc_hint') || '');
  var cpf = docHint.length === 11 ? docHint : B3.somenteDigitos(B3.cpfLembrado());

  if (!cpf || cpf.length !== 11) {
    /* Sem CPF na URL: volta para a primeira etapa. */
    window.location.replace('../login/');
    return;
  }

  var cpfFormatado = B3.formatarCPF(cpf);
  cpfEl.textContent = cpfFormatado;

  /* ---------------------------------------------------------------- eventos */

  function esconderErro() {
    campo.classList.remove('campo--erro');
    senha.removeAttribute('aria-invalid');
    erroEl.textContent = '';
  }

  function mostrarErro(mensagem) {
    erroEl.textContent = mensagem;
    campo.classList.add('campo--erro');
    senha.setAttribute('aria-invalid', 'true');
    senha.focus();
  }

  function ocupado(estado) {
    botao.disabled = estado;
    botao.textContent = estado ? 'Entrando…' : 'Entrar';
  }

  senha.addEventListener('input', esconderErro);

  botaoMostrar.addEventListener('click', function () {
    var visivel = senha.type === 'text';
    senha.type = visivel ? 'password' : 'text';
    botaoMostrar.textContent = visivel ? 'Mostrar' : 'Ocultar';
    botaoMostrar.setAttribute('aria-pressed', visivel ? 'false' : 'true');
    senha.focus();
  });

  form.addEventListener('submit', function (evento) {
    evento.preventDefault();

    if (!senha.value) {
      mostrarErro('Informe a sua senha.');
      return;
    }

    esconderErro();
    ocupado(true);

    fetch('../api/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ cpf: cpf, senha: senha.value })
    })
      .then(function (resposta) {
        return resposta
          .json()
          .catch(function () {
            return {};
          })
          .then(function (corpo) {
            if (!resposta.ok) {
              var erro = new Error(
                corpo.mensagem || 'Não foi possível autenticar. Tente novamente.'
              );
              erro.status = resposta.status;
              erro.codigo = corpo.erro;
              throw erro;
            }
            return corpo;
          });
      })
      .then(function (corpo) {
        var investidor = corpo.investidor || {
          nome: 'Investidor',
          documento: cpfFormatado,
          cpf: cpf
        };

        B3.lembrarCPF(cpf);
        B3.salvarSessao(investidor);
        senha.value = '';

        window.location.href = '../minha-carteira/visao-geral/produto/';
      })
      .catch(function (erro) {
        ocupado(false);

        if (erro.codigo === 'limite') {
          mostrarErro(erro.message);
          return;
        }

        if (erro.status === 401 || erro.codigo === 'credenciais') {
          mostrarErro(erro.message || 'CPF/CNPJ ou senha incorretos.');
          return;
        }

        if (erro instanceof TypeError) {
          /* fetch falhou: normalmente o servidor local não está rodando. */
          mostrarErro(
            'Não foi possível falar com o servidor local. Inicie com "node server.js" e abra http://localhost:3000/login.'
          );
          return;
        }

        mostrarErro(erro.message || 'Falha ao autenticar na B3. Tente novamente.');
      });
  });

  if (linkEsqueci) {
    linkEsqueci.addEventListener('click', function (evento) {
      evento.preventDefault();
      B3.toast('A recuperação de senha é feita no site oficial da B3.');
    });
  }

  if (linkAjuda) {
    linkAjuda.addEventListener('click', function (evento) {
      evento.preventDefault();
      B3.toast('Central de ajuda oficial: https://www.investidor.b3.com.br');
    });
  }

  senha.focus();
})();
