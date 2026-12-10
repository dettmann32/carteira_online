/* ==========================================================================
   Domain — lógica de negócio: agrupamentos, transformações de dados
   ========================================================================== */

import {
  agrupar,
  dadosIndividuais,
  dadosPorAtivo,
  linkDoAtivo
} from './domain-data.js';

import {
  classeDoAtivo,
  prioridadeDaClasse,
  resumoDoGrupo
} from './utils.js';

export function agruparPorClasse(ativos) {
  const mapa = {};
  for (const ativo of ativos) {
    const chave = classeDoAtivo(ativo);
    if (!mapa[chave]) mapa[chave] = [];
    mapa[chave].push(ativo);
  }
  return Object.keys(mapa)
    .map(chave => {
      const itens = mapa[chave].slice().sort((a, b) => Number(b.valor ?? 0) - Number(a.valor ?? 0));
      return { classe: chave, ativos: itens, resumo: resumoDoGrupo(itens) };
    })
    .sort((a, b) => prioridadeDaClasse(a.classe) - prioridadeDaClasse(b.classe));
}

export function ativosFiltrados(ativos, busca, classeFiltro) {
  const termo = busca.trim().toLowerCase();
  return ativos.filter(ativo => {
    if (classeFiltro && classeDoAtivo(ativo) !== classeFiltro) return false;
    if (!termo) return true;
    return [
      ativo.codigo,
      ativo.nome,
      ativo.tipoAtivo,
      ativo.classe,
      ativo.instituicao,
      ativo.setor,
      ativo.segmento,
      ativo.especie
    ].join(' ').toLowerCase().includes(termo);
  });
}

export function preencherOpcoesClasses(ativos) {
  const classes = [...new Set(ativos.map(classeDoAtivo).filter(Boolean))];
  classes.sort((a, b) => prioridadeDaClasse(a) - prioridadeDaClasse(b));
  return classes;
}

// Re-export domain-data functions
export { agrupar, dadosIndividuais, dadosPorAtivo, linkDoAtivo };