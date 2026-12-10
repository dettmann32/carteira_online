/* ==========================================================================
   Domain Data — agrupamentos e transformações puras de dados
   ========================================================================== */

import { encurtar } from './utils.js';

export function agrupar(ativos, campo) {
  const mapa = {};
  for (const ativo of ativos) {
    const chave = ativo[campo] || 'Não informado';
    mapa[chave] = (mapa[chave] || 0) + Number(ativo.valor || 0);
  }
  return Object.keys(mapa)
    .map(chave => ({ nome: chave, valor: mapa[chave] }))
    .sort((a, b) => b.valor - a.valor);
}

export function dadosIndividuais(ativos) {
  return ativos
    .slice()
    .sort((a, b) => Number(b.valor ?? 0) - Number(a.valor ?? 0))
    .map(ativo => ({
      nome: ativo.nome || ativo.codigo || 'Ativo',
      valor: ativo.valor
    }));
}

export function dadosPorAtivo(ativos) {
  const ordenados = ativos
    .slice()
    .sort((a, b) => Number(b.valor ?? 0) - Number(a.valor ?? 0));

  const rotulo = ativo => encurtar(ativo.nome || ativo.codigo || 'Ativo', 24);

  if (ordenados.length <= 8) {
    return ordenados.map(a => ({ nome: rotulo(a), valor: a.valor }));
  }

  const topo = ordenados.slice(0, 7).map(a => ({ nome: rotulo(a), valor: a.valor }));
  const outros = ordenados.slice(7).reduce((soma, a) => soma + Number(a.valor ?? 0), 0);
  if (outros > 0) topo.push({ nome: 'Outros ativos', valor: outros });
  return topo;
}

export function linkDoAtivo(ativo) {
  const urlBase = 'https://investidor10.com.br/';
  const codigo = String(ativo.codigo || '').trim();
  if (!codigo) return '#';

  const pasta = {
    FIIs: 'fiis',
    'Ações': 'acoes',
    ETFs: 'etfs',
    BDRs: 'bdrs'
  }[ativo.tipoAtivo];

  if (!pasta) return '#';
  return urlBase + pasta + '/' + encodeURIComponent(codigo);
}