'use strict';

const { carregarConfig } = require('./src/config');
const { criarApp } = require('./src/app');

function iniciar() {
  const config = carregarConfig();
  const app = criarApp({ config });

  const servidor = app.listen(config.porta, () => {
    console.log('');
    console.log('  Área do Investidor B3 — servidor local');
    console.log('  --------------------------------------');
    console.log('  Login 1 (CPF):     http://localhost:' + config.porta + '/login');
    console.log('  Login 2 (senha):   http://localhost:' + config.porta + '/login2');
    console.log(
      '  Minha carteira:    http://localhost:' +
        config.porta +
        '/minha-carteira/visao-geral/produto'
    );
    console.log('  API (B3 real):     /api/carteira e /api/ativos');
    console.log('');

    if (config.modoFixture) {
      console.log('  ATENÇÃO: B3_FIXTURES=1 — respostas de teste, sem acesso à B3.');
    } else {
      console.log('  Login real via Azure AD B2C. O token fica apenas em memória.');
    }

    console.log('  Pressione Ctrl+C para encerrar.');
    console.log('');
  });

  return { app, servidor, config };
}

if (require.main === module) {
  iniciar();
}

module.exports = { iniciar };
