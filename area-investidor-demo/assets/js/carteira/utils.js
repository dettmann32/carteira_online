/* ==========================================================================
   Utilidades — formatação, escape, helpers genéricos
   ========================================================================== */

export function escapar(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function encurtar(texto, limite) {
  const valor = String(texto ?? '');
  return valor.length <= limite ? valor : valor.slice(0, limite - 1) + '…';
}

export function iniciais(nome) {
  const partes = String(nome ?? '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return 'ID';
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase();
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase();
}

export const PRIORIDADE_CLASSES = {
  'Ações': 1,
  FIIs: 2,
  ETFs: 3,
  BDRs: 4,
  'Renda Fixa': 5,
  Cripto: 6,
  Outros: 7
};

export function prioridadeDaClasse(classe) {
  return PRIORIDADE_CLASSES[classe] ?? 99;
}

export function classeDoAtivo(ativo) {
  return ativo.tipoAtivo || ativo.classe || 'Outros';
}

export function quantidadeDoAtivo(ativo) {
  return Number(ativo.quantidade ?? 0);
}

export function precoAtualEfetivo(ativo) {
  const preco = Number(ativo.precoAtual ?? 0);
  if (preco > 0) return preco;
  const quantidade = quantidadeDoAtivo(ativo);
  return quantidade > 0 ? Number(ativo.valor ?? 0) / quantidade : 0;
}

export function valorAtualDoAtivo(ativo) {
  const valor = Number(ativo.valor ?? 0);
  if (valor > 0) return valor;
  return precoAtualEfetivo(ativo) * quantidadeDoAtivo(ativo);
}

export function rentabilidadeDoAtivo(ativo) {
  const precoMedio = Number(ativo.precoMedio ?? 0);
  if (!(precoMedio > 0)) return null;
  const precoAtual = precoAtualEfetivo(ativo);
  if (!(precoAtual > 0)) return null;
  return ((precoAtual - precoMedio) / precoMedio) * 100;
}

export function setaRentabilidade(rentabilidade) {
  if (rentabilidade == null) return '';
  return rentabilidade >= 0 ? '▲' : '▼';
}

export function classeRentabilidade(rentabilidade) {
  if (rentabilidade == null) return 'rentabilidade--neutra';
  return rentabilidade >= 0 ? 'rentabilidade--alta' : 'rentabilidade--baixa';
}

export function sinalVariacao(valor) {
  return Number(valor) >= 0 ? '+' : '−';
}

export function resumoDoGrupo(ativos) {
  let investido = 0;
  let atualComCusto = 0;
  let atualTotal = 0;
  let comCusto = 0;

  for (const ativo of ativos) {
    const quantidade = quantidadeDoAtivo(ativo);
    const precoMedio = Number(ativo.precoMedio ?? 0);
    const atual = valorAtualDoAtivo(ativo);
    atualTotal += atual;

    if (precoMedio > 0 && quantidade > 0) {
      investido += precoMedio * quantidade;
      atualComCusto += atual;
      comCusto++;
    }
  }

  return {
    investido,
    atualTotal,
    variacao: atualComCusto - investido,
    comCusto,
    total: ativos.length,
    rentabilidade: investido > 0 ? ((atualComCusto - investido) / investido) * 100 : null
  };
}