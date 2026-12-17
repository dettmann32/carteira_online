/* ==========================================================================
   Renderers — renderização da UI (DOM, gráficos, tabelas)
   ========================================================================== */

import { B3 } from './b3-globals.js';
import {
  escapar,
  setaRentabilidade,
  classeRentabilidade,
  sinalVariacao,
  iniciais,
  quantidadeDoAtivo,
  precoAtualEfetivo,
  rentabilidadeDoAtivo
} from './utils.js';

function formatarDataHora(iso) {
  if (!iso) return '';
  const data = new Date(iso);
  if (isNaN(data.getTime())) return String(iso);
  return data.toLocaleString('pt-BR', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit'
  });
}
import {
  agrupar,
  dadosIndividuais,
  dadosPorAtivo,
  linkDoAtivo,
  ativosFiltrados,
  agruparPorClasse
} from './domain.js';

export function renderizarIdentificacao(el, estado, sessao) {
  const investidor = (estado.carteira && estado.carteira.investidor) || {};
  const nome = (sessao && sessao.nome) || investidor.nome || 'Investidor';
  const documento = (sessao && sessao.documento) || investidor.documento || B3.formatarCPF(investidor.cpf || '');

  el.nome.textContent = nome;
  el.documento.textContent = documento || '—';
  el.avatar.textContent = iniciais(nome);
}

export function renderizarResumo(el, estado) {
  const carteira = estado.carteira || {};
  const resumo = carteira.resumo || {};
  const ativos = estado.ativos;

  let total = Number(resumo.valorTotal);
  if (!isFinite(total)) {
    total = ativos.reduce((s, a) => s + Number(a.valor ?? 0), 0);
  }

  const variacao = Number(resumo.valorVariacao ?? 0);
  const percentual = Number(resumo.porcentagemVariacao ?? 0);
  const positiva = resumo.variacaoPositiva != null ? !!resumo.variacaoPositiva : variacao >= 0;
  const data = resumo.dataAtualizacao || '—';

  let classes = agrupar(ativos, 'tipoAtivo');
  if (!classes.length || (classes.length === 1 && classes[0].nome === 'Não informado')) {
    classes = agrupar(ativos, 'classe');
  }
  const quantidadeAtivos = Number(resumo.quantidadeAtivos ?? ativos.length);

  el.valorTotal.textContent = estado.esconderValores ? '••••••' : B3.formatarMoeda(total);

  el.variacaoTotal.className = 'variacao ' + (positiva ? 'variacao--alta' : 'variacao--baixa');
  el.variacaoTotal.textContent = (positiva ? '▲' : '▼') + ' ' + B3.formatarPercentual(Math.abs(percentual)) + ' hoje';

  el.notaTotal.textContent = 'Atualizado em ' + data;

  el.valorVariacao.textContent = estado.esconderValores
    ? '••••••'
    : sinalVariacao(variacao) + ' ' + B3.formatarMoeda(Math.abs(variacao));
  el.valorVariacao.className = 'cartao-resumo__valor ' + (positiva ? 'texto-alta' : 'texto-baixa');

  el.notaVariacao.textContent = B3.formatarPercentual(Math.abs(percentual)) + ' vs. fechamento anterior';

  el.valorProventos.textContent = estado.esconderValores
    ? '••••••'
    : B3.formatarMoeda(resumo.valorProventos ?? 0);

  el.valorAtivos.textContent = B3.formatarNumero(quantidadeAtivos);
  el.notaAtivos.textContent = 'Em ' + classes.length + ' classe' + (classes.length === 1 ? '' : 's') + ' de investimento';

  el.chipData.textContent = data;
  let atualizacaoTexto = quantidadeAtivos + ' ativos distribuídos em ' + classes.length + ' classes.';
  if (estado.atualizadoEm) {
    atualizacaoTexto += ' Atualizado em ' + formatarDataHora(estado.atualizadoEm) + '.';
  }
  if (estado.desatualizado) {
    atualizacaoTexto += ' (mostrando último dado salvo; não foi possível atualizar agora)';
  }
  el.linhaAtualizacao.textContent = atualizacaoTexto;

  if (estado.erro) {
    el.chipOrigem.textContent = 'Falha ao consultar a B3';
  } else if (estado.desatualizado) {
    el.chipOrigem.textContent = 'Dados salvos (offline)';
  } else {
    el.chipOrigem.textContent = 'Dados reais da B3';
  }

  el.avisoApi.classList.toggle('aviso-api--visivel', !!estado.erro);
  if (estado.erro && el.avisoTexto) el.avisoTexto.textContent = estado.erro;
}

export function renderizarGraficos(el, estado) {
  const carteira = estado.carteira || {};
  const distribuicao = carteira.distribuicao || {};
  let instituicoes = distribuicao.instituicao || agrupar(estado.ativos, 'instituicao');
  if (!instituicoes.length) instituicoes = agrupar(estado.ativos, 'instituicao');

  let macro = agrupar(estado.ativos, 'tipoAtivo');
  if (macro.length === 1 && macro[0].nome === 'Não informado') {
    macro = agrupar(estado.ativos, 'classe');
  }

  const fiis = estado.ativos.filter(a => a.tipoAtivo === 'FIIs');
  const acoes = estado.ativos.filter(a => a.tipoAtivo === 'Ações');
  const etfs = estado.ativos.filter(a => a.tipoAtivo === 'ETFs');

  const dadosFiis = dadosIndividuais(fiis);
  const dadosAcoes = dadosIndividuais(acoes);
  const dadosEtfs = dadosIndividuais(etfs);

  if (el.subtituloFiis) {
    el.subtituloFiis.textContent = fiis.length ? 'Todos os FIIs da carteira' : 'Nenhum FII na carteira';
  }
  if (el.subtituloAcoes) {
    el.subtituloAcoes.textContent = acoes.length ? 'Todas as ações da carteira' : 'Nenhuma ação na carteira';
  }
  if (el.subtituloEtfs) {
    el.subtituloEtfs.textContent = etfs.length ? 'Todos os ETFs da carteira' : 'Nenhum ETF na carteira';
  }

  const mascarar = estado.esconderValores;
  B3.criarGraficoPizza(el.graficoAtivo, dadosPorAtivo(estado.ativos), { rotuloCentro: 'Em ativos', mascarar });
  B3.criarGraficoPizza(el.graficoInstituicao, instituicoes, { rotuloCentro: 'Custódia', mascarar });
  B3.criarGraficoPizza(el.graficoMacro, macro, { rotuloCentro: 'Tipo de ativo', mascarar, mensagemVazio: 'Sem ativos para classificar.' });
  B3.criarGraficoPizza(el.graficoFii, dadosFiis, { rotuloCentro: 'FIIs', mascarar, mensagemVazio: 'Nenhum FII na carteira.' });
  B3.criarGraficoPizza(el.graficoAcao, dadosAcoes, { rotuloCentro: 'Ações', mascarar, mensagemVazio: 'Nenhuma ação na carteira.' });
  B3.criarGraficoPizza(el.graficoEtf, dadosEtfs, { rotuloCentro: 'ETFs', mascarar, mensagemVazio: 'Nenhum ETF na carteira.' });
}

function linhaDoAtivo(ativo, estado) {
  const percentual = Number(ativo.percentual ?? 0);
  const quantidade = quantidadeDoAtivo(ativo);
  const precoMedio = Number(ativo.precoMedio ?? 0);
  const precoAtual = precoAtualEfetivo(ativo);
  const rentabilidade = rentabilidadeDoAtivo(ativo);
  const nome = String(ativo.nome || ativo.codigo || '—');

  return (
    '<tr>' +
    '<td>' +
    '<a class="ativo-celula__nome ativo-celula__nome--linha" href="' + escapar(linkDoAtivo(ativo)) + '" target="_blank" rel="noopener" title="' + escapar(nome) + '">' +
    escapar(nome) +
    '</a>' +
    '</td>' +
    '<td class="num">' + (quantidade > 0 ? B3.formatarNumero(quantidade) : '—') + '</td>' +
    '<td class="num">' + (precoMedio > 0 ? (estado.esconderValores ? '••••••' : B3.formatarMoeda(precoMedio)) : '—') + '</td>' +
    '<td class="num">' + (precoAtual > 0 ? (estado.esconderValores ? '••••••' : B3.formatarMoeda(precoAtual)) : '—') + '</td>' +
    '<td class="num ' + classeRentabilidade(rentabilidade) + '">' +
    (rentabilidade == null
      ? '—'
      : '<span class="rentabilidade__seta" aria-hidden="true">' + setaRentabilidade(rentabilidade) + '</span> ' +
        B3.formatarPercentual(Math.abs(rentabilidade))) +
    '</td>' +
    '<td class="num">' + B3.formatarPercentual(percentual) + '</td>' +
    '<td class="num"><strong>' + (estado.esconderValores ? '••••••' : B3.formatarMoeda(ativo.valor)) + '</strong></td>' +
    '</tr>'
  );
}

function cabecalhoDoGrupo(grupo, estado) {
  const resumo = grupo.resumo;
  const buscaAtiva = !!estado.busca.trim();
  const aberto = buscaAtiva || !!estado.gruposAbertos[grupo.classe];
  const investido = resumo.investido > 0 ? (estado.esconderValores ? '••••••' : B3.formatarMoeda(resumo.investido)) : '—';
  const atual = resumo.atualTotal > 0 ? (estado.esconderValores ? '••••••' : B3.formatarMoeda(resumo.atualTotal)) : '—';
  const rentabilidade = resumo.rentabilidade;

  const detalheCusto =
    resumo.comCusto === 0
      ? 'Nenhum ativo do grupo tem preço médio informado.'
      : resumo.comCusto < resumo.total
        ? 'Rentabilidade calculada com ' + resumo.comCusto + ' de ' + resumo.total + ' ativos com preço médio.'
        : 'Rentabilidade calculada sobre o preço médio pago.';

  const variacao =
    resumo.comCusto > 0
      ? ' Resultado: ' + (resumo.variacao >= 0 ? '+' : '−') + (estado.esconderValores ? '••••••' : B3.formatarMoeda(Math.abs(resumo.variacao))) + '.'
      : '';

  return (
    '<details class="grupo-ativos" data-classe="' + escapar(grupo.classe) + '"' + (aberto ? ' open' : '') + '>' +
    '<summary class="grupo-ativos__cabecalho">' +
    '<span class="grupo-ativos__seta" aria-hidden="true">▸</span>' +
    '<span class="grupo-ativos__titulo">' +
    '<strong>' + escapar(grupo.classe) + '</strong>' +
    '<span>' + grupo.ativos.length + ' ativo' + (grupo.ativos.length === 1 ? '' : 's') + '</span>' +
    '</span>' +
    '<span class="grupo-ativos__metricas">' +
    '<span class="grupo-ativos__metrica">' +
    '<span class="grupo-ativos__rotulo">Total investido</span>' +
    '<strong>' + investido + '</strong>' +
    '</span>' +
    '<span class="grupo-ativos__metrica">' +
    '<span class="grupo-ativos__rotulo">Valor atual</span>' +
    '<strong>' + atual + '</strong>' +
    '</span>' +
    '<span class="grupo-ativos__metrica ' + classeRentabilidade(rentabilidade) + '" title="' + escapar(detalheCusto + variacao) + '">' +
    '<span class="grupo-ativos__rotulo">Rentabilidade</span>' +
    '<strong>' +
    (rentabilidade == null
      ? '—'
      : '<span class="rentabilidade__seta" aria-hidden="true">' + setaRentabilidade(rentabilidade) + '</span> ' +
        B3.formatarPercentual(Math.abs(rentabilidade))) +
    '</strong>' +
    '</span>' +
    '</span>' +
    '</summary>' +
    '<div class="tabela-envoltorio">' +
    '<table class="tabela tabela--grupo">' +
    '<thead><tr>' +
    '<th scope="col">Ativo / produto</th>' +
    '<th scope="col" class="num">Quantidade</th>' +
    '<th scope="col" class="num" title="Preço médio pago por cota/ação">Preço médio</th>' +
    '<th scope="col" class="num" title="Preço atual por cota/ação">Preço atual</th>' +
    '<th scope="col" class="num" title="Variação do preço atual em relação ao preço médio pago">Rentabilidade</th>' +
    '<th scope="col" class="num">% da carteira</th>' +
    '<th scope="col" class="num">Valor</th>' +
    '</tr></thead>' +
    '<tbody>' +
    grupo.ativos.map(a => linhaDoAtivo(a, estado)).join('') +
    '</tbody>' +
    '</table>' +
    '</div>' +
    '</details>'
  );
}

export function renderizarTabela(el, estado) {
  const filtrados = ativosFiltrados(estado.ativos, estado.busca, estado.classe);
  const total = filtrados.reduce((soma, ativo) => soma + Number(ativo.valor ?? 0), 0);
  const totalGeral = estado.ativos.length;
  const grupos = agruparPorClasse(filtrados);

  el.grupos.innerHTML = grupos.map(g => cabecalhoDoGrupo(g, estado)).join('');
  el.tabelaVazia.hidden = filtrados.length > 0;

  if (filtrados.length === totalGeral) {
    el.contagem.textContent = totalGeral + ' ativos · ' + (estado.esconderValores ? '••••••' : B3.formatarMoeda(total));
  } else {
    el.contagem.textContent = filtrados.length + ' de ' + totalGeral + ' ativos · ' + (estado.esconderValores ? '••••••' : B3.formatarMoeda(total));
  }
}

export function renderizarTudo(el, estado, sessao) {
  renderizarIdentificacao(el, estado, sessao);
  renderizarResumo(el, estado);
  renderizarGraficos(el, estado);
  renderizarTabela(el, estado);
}