/* ==========================================================================
   API — carregamento de dados da B3 com cache
   ========================================================================== */

import { B3 } from './b3-globals.js';
import { lerCache, salvarCache } from './cache.js';

export async function carregarDados(forcarAtualizacao = false) {
  if (!forcarAtualizacao) {
    const cache = lerCache();
    if (cache) return cache;
  }
  return B3.carregarDados({ forcar: !!forcarAtualizacao });
}

export function aplicarDados(estado, resultado, salvarNoCache = true) {
  estado.carteira = resultado.carteira || {};
  estado.ativos = (resultado.ativos && resultado.ativos.ativos) || [];
  estado.origem = resultado.origem;
  estado.atualizadoEm = (resultado.carteira && resultado.carteira.atualizadoEm) || null;
  estado.desatualizado = !!(resultado.carteira && resultado.carteira.desatualizado);
  estado.erro = null;
  estado.carregando = false;

  if (salvarNoCache) {
    salvarCache(resultado);
  }

  B3.salvarCarteira({
    carteira: estado.carteira,
    ativos: estado.ativos,
    atualizadoEm: estado.atualizadoEm || new Date().toISOString()
  });
}

export function tratarFalha(estado, erro) {
  estado.carregando = false;

  if (erro && erro.codigo === 'nao_autenticado') {
    B3.encerrarSessao();
    window.location.replace('../../../login/');
    return;
  }

  estado.erro = erro?.message || 'Não foi possível consultar a API da B3. Verifique sua conexão e tente novamente.';
}