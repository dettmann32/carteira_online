'use strict';

const fs = require('node:fs');

function atraso(ms) {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function localizarChrome(config) {
  for (const caminho of config.caminhosChrome) {
    if (caminho && fs.existsSync(caminho)) return caminho;
  }
  return null;
}

async function esperarArquivo(caminho, limiteMs) {
  const inicio = Date.now();
  while (Date.now() - inicio < limiteMs) {
    try {
      const conteudo = fs.readFileSync(caminho, 'utf8');
      if (conteudo) return conteudo;
    } catch {
      // O arquivo ainda não foi criado.
    }
    await atraso(100);
  }
  return null;
}

/** Cliente mínimo do Chrome DevTools Protocol (CDP) via WebSocket. */
function conectarCdp(url) {
  return new Promise((resolver, rejeitar) => {
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      rejeitar(new Error('Não foi possível abrir o canal com o Chrome.'));
      return;
    }

    let sequencia = 0;
    const pendentes = new Map();
    const ouvintes = [];
    let aberto = false;

    const api = {
      enviar(metodo, parametros) {
        return new Promise((res, rej) => {
          if (!aberto) {
            rej(new Error('O canal com o Chrome não está aberto.'));
            return;
          }
          const id = ++sequencia;
          pendentes.set(id, { resolver: res, rejeitar: rej });
          ws.send(JSON.stringify({ id, method: metodo, params: parametros || {} }));
        });
      },
      aoReceber(funcao) {
        ouvintes.push(funcao);
      },
      fechar() {
        aberto = false;
        try {
          ws.close();
        } catch {
          // Ignora.
        }
      }
    };

    ws.addEventListener('open', () => {
      aberto = true;
      resolver(api);
    });

    ws.addEventListener('error', () => {
      if (!aberto) rejeitar(new Error('Falha na conexão com o Chrome.'));
    });

    ws.addEventListener('close', () => {
      aberto = false;
      pendentes.forEach((pendente) => {
        pendente.rejeitar(new Error('O Chrome encerrou a conexão.'));
      });
      pendentes.clear();
    });

    ws.addEventListener('message', (evento) => {
      let mensagem;
      try {
        mensagem = JSON.parse(evento.data);
      } catch {
        return;
      }

      if (mensagem.id && pendentes.has(mensagem.id)) {
        const pendente = pendentes.get(mensagem.id);
        pendentes.delete(mensagem.id);
        if (mensagem.error) {
          pendente.rejeitar(new Error(JSON.stringify(mensagem.error)));
        } else {
          pendente.resolver(mensagem.result);
        }
        return;
      }

      if (mensagem.method) {
        ouvintes.forEach((funcao) => {
          try {
            funcao(mensagem);
          } catch {
            // Um ouvinte com problema não derruba o login.
          }
        });
      }
    });
  });
}

async function avaliarNoChrome(cdp, expressao, aguardarPromessa) {
  const resultado = await cdp.enviar('Runtime.evaluate', {
    expression: expressao,
    returnByValue: true,
    awaitPromise: !!aguardarPromessa,
    userGesture: true
  });

  if (resultado && resultado.exceptionDetails) {
    const detalhe = resultado.exceptionDetails;
    const descricao =
      (detalhe.exception && (detalhe.exception.description || detalhe.exception.value)) ||
      detalhe.text ||
      'erro na página de login';
    const erro = new Error(String(descricao));
    erro.daPagina = true;
    throw erro;
  }

  return resultado && resultado.result ? resultado.result.value : undefined;
}

/* O B2C responde em `code id_token`; o `code` pode vir na query ou no hash. */
function parametrosDeDestino(url) {
  const destino = new URL(url);
  const consulta = destino.search.replace(/^\?/, '');
  const fragmento = destino.hash.replace(/^#/, '');
  return new URLSearchParams([consulta, fragmento].filter(Boolean).join('&'));
}

function respostaTemCodigo(url) {
  return /[#?&](code|error|error_description)=/.test(url);
}

function mensagemMfa() {
  return (
    'Sua conta exige uma verificação adicional (MFA/código). ' +
    'Conclua essa etapa no site oficial da B3 e tente novamente.'
  );
}

module.exports = {
  atraso,
  localizarChrome,
  esperarArquivo,
  conectarCdp,
  avaliarNoChrome,
  parametrosDeDestino,
  respostaTemCodigo,
  mensagemMfa
};
