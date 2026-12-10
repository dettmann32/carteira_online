/* ==========================================================================
   Events — handlers de eventos da UI
   ========================================================================== */

import { B3 } from './b3-globals.js';
import { renderizarTudo, renderizarResumo, renderizarGraficos, renderizarTabela } from './renderers.js';
import { carregarDados, aplicarDados, tratarFalha } from './api.js';
import { ativosFiltrados } from './domain.js';
import { rentabilidadeDoAtivo, quantidadeDoAtivo } from './utils.js';
import { escapar } from './utils.js';

export function bindEventos(el, estado, sessao) {
  // Botão ocultar/mostrar valores
  el.botaoOcultar.addEventListener('click', () => {
    estado.esconderValores = !estado.esconderValores;
    el.botaoOcultar.setAttribute('aria-pressed', String(estado.esconderValores));
    el.rotuloOcultar.textContent = estado.esconderValores ? 'Mostrar valores' : 'Ocultar valores';
    renderizarTudo(el, estado, sessao);
  });

  // Toggle de grupos (details)
  el.grupos.addEventListener('toggle', (evento) => {
    const detalhe = evento.target;
    if (!detalhe || detalhe.tagName !== 'DETAILS') return;
    const chave = detalhe.getAttribute('data-classe') || '';
    if (detalhe.open) estado.gruposAbertos[chave] = true;
    else delete estado.gruposAbertos[chave];
  }, true);

  // Botão atualizar (força refresh)
  el.botaoAtualizar.addEventListener('click', async () => {
    el.botaoAtualizar.disabled = true;
    el.botaoAtualizar.innerHTML =
      '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> Atualizando';

    try {
      const resultado = await carregarDados(true);
      aplicarDados(estado, resultado, true);
      B3.toast('Dados reais da B3 atualizados.');
    } catch (erro) {
      tratarFalha(estado, erro);
      renderizarResumo(el, estado);
      B3.toast(estado.erro);
    } finally {
      el.botaoAtualizar.disabled = false;
      el.botaoAtualizar.innerHTML =
        '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
        '<path d="M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
        '</svg> Atualizar';
    }
  });

  // Busca
  el.busca.addEventListener('input', () => {
    estado.busca = el.busca.value;
    renderizarTabela(el, estado);
  });

  // Filtro de classe
  el.filtroClasse.addEventListener('change', () => {
    estado.classe = el.filtroClasse.value;
    renderizarTabela(el, estado);
  });

  // Limpar filtros
  el.botaoLimpar.addEventListener('click', () => {
    estado.busca = '';
    estado.classe = '';
    el.busca.value = '';
    el.filtroClasse.value = '';
    renderizarTabela(el, estado);
  });

  // Exportar CSV
  el.botaoCsv.addEventListener('click', () => {
    const filtrados = ativosFiltrados(estado.ativos, estado.busca, estado.classe);
    if (!filtrados.length) {
      B3.toast('Nenhum ativo para exportar.');
      return;
    }
    exportarCSV(filtrados);
  });

  // Sair
  if (el.botaoSair && !el.botaoSair.dataset.b3Bound) {
    el.botaoSair.dataset.b3Bound = '1';
    el.botaoSair.addEventListener('click', () => {
      B3.sair().finally(() => {
        B3.encerrarSessao();
        window.location.href = '../../../login/';
      });
    });
  }

  // Links de recursos indisponíveis
  document.querySelectorAll('[data-recurso]').forEach(link => {
    link.addEventListener('click', (evento) => {
      evento.preventDefault();
      B3.toast(link.getAttribute('data-recurso') + ' disponível apenas no site oficial da B3.');
    });
  });
}

function exportarCSV(filtrados) {
  const linhas = [
    ['Ativo', 'Código', 'Classe', 'Instituição', 'Quantidade', 'Preço médio (R$)', 'Preço atual (R$)', 'Rentabilidade (%)', 'Percentual da carteira (%)', 'Valor (R$)']
  ];

  for (const ativo of filtrados) {
    const rentabilidade = rentabilidadeDoAtivo(ativo);
    linhas.push([
      ativo.nome,
      ativo.codigo,
      ativo.tipoAtivo || ativo.classe,
      ativo.instituicao,
      String(Number(ativo.quantidade ?? 0)).replace('.', ','),
      ativo.precoMedio ? String(ativo.precoMedio).replace('.', ',') : '',
      ativo.precoAtual ? String(ativo.precoAtual).replace('.', ',') : '',
      rentabilidade == null ? '' : String(rentabilidade.toFixed(2)).replace('.', ','),
      String(Number(ativo.percentual ?? 0).toFixed(2)).replace('.', ','),
      String(ativo.valor).replace('.', ',')
    ]);
  }

  const csv = '\uFEFF' + linhas
    .map(linha => linha.map(campo => '"' + String(campo ?? '').replace(/"/g, '""') + '"').join(';'))
    .join('\r\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'carteira-b3.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  B3.toast('CSV exportado com ' + filtrados.length + ' ativos.');
}