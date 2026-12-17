/* ==========================================================================
   Minha Carteira — visão geral (entry point modular)
   ========================================================================== */

import { B3 } from './b3-globals.js';
import { lerCache } from './cache.js';
import { renderizarTudo, renderizarIdentificacao } from './renderers.js';
import { aplicarDados, carregarDados, tratarFalha } from './api.js';
import { bindEventos } from './events.js';
import { preencherOpcoesClasses } from './domain.js';
import { iniciais } from './utils.js';

/* ------------------------------------------------------------------ estado */

const estado = {
  carteira: null,
  ativos: [],
  origem: 'b3',
  esconderValores: false,
  busca: '',
  classe: '',
  gruposAbertos: {},
  carregando: true,
  erro: null
};

/* --------------------------------------------------------------- elementos */

const el = {
  nome: document.getElementById('nome-investidor'),
  documento: document.getElementById('documento-investidor'),
  avatar: document.getElementById('avatar-investidor'),
  linhaAtualizacao: document.getElementById('linha-atualizacao'),
  chipData: document.getElementById('chip-data'),
  chipOrigem: document.getElementById('chip-origem'),
  avisoApi: document.getElementById('aviso-api'),
  avisoTexto: document.querySelector('#aviso-api span'),
  valorTotal: document.getElementById('valor-total'),
  variacaoTotal: document.getElementById('variacao-total'),
  notaTotal: document.getElementById('nota-total'),
  valorVariacao: document.getElementById('valor-variacao'),
  notaVariacao: document.getElementById('nota-variacao'),
  valorProventos: document.getElementById('valor-proventos'),
  valorAtivos: document.getElementById('valor-ativos'),
  notaAtivos: document.getElementById('nota-ativos'),
  graficoAtivo: document.getElementById('grafico-ativo'),
  graficoInstituicao: document.getElementById('grafico-instituicao'),
  graficoMacro: document.getElementById('grafico-macro'),
  graficoFii: document.getElementById('grafico-fii'),
  graficoAcao: document.getElementById('grafico-acao'),
  graficoEtf: document.getElementById('grafico-etf'),
  subtituloFiis: document.getElementById('subtitulo-fiis'),
  subtituloAcoes: document.getElementById('subtitulo-acoes'),
  subtituloEtfs: document.getElementById('subtitulo-etfs'),
  busca: document.getElementById('busca-ativo'),
  filtroClasse: document.getElementById('filtro-classe'),
  contagem: document.getElementById('contagem-ativos'),
  grupos: document.getElementById('grupos-ativos'),
  tabelaVazia: document.getElementById('tabela-vazia'),
  botaoOcultar: document.getElementById('botao-ocultar'),
  rotuloOcultar: document.getElementById('rotulo-ocultar'),
  botaoAtualizar: document.getElementById('botao-atualizar'),
  botaoLimpar: document.getElementById('botao-limpar'),
  botaoCsv: document.getElementById('botao-csv'),
  botaoSair: document.getElementById('botao-sair')
};

/* --------------------------------------------------------------- sessão */

let sessao = B3.obterSessao();

/* --------------------------------------------------------------- inicialização */

async function inicializar() {
  // Tenta carregar do cache local primeiro (sem feedback visual)
  const cache = lerCache();
  if (cache) {
    aplicarDados(estado, cache, false);
    preencherFiltroClasses();
    renderizarTudo(el, estado, sessao);
  }

  // Sincroniza sessão remota
  try {
    const info = await B3.obterSessaoRemota();
    if (info && info.autenticado && info.investidor) {
      sessao = info.investidor;
      B3.salvarSessao(sessao);
      renderizarIdentificacao(el, estado, sessao);
    }
  } catch {
    // Ignora falha de sessão remota
  }

  // Bind eventos
  bindEventos(el, estado, sessao);

  // Carrega dados (servidor devolve JSON em cache se < 5 min; sem forçar B3)
  try {
    const resultado = await carregarDados(false);
    aplicarDados(estado, resultado, true);
    preencherFiltroClasses();
    renderizarTudo(el, estado, sessao);
  } catch (erro) {
    tratarFalha(estado, erro);
    renderizarTudo(el, estado, sessao);
  }
}

function preencherFiltroClasses() {
  const classes = preencherOpcoesClasses(estado.ativos);
  const atual = el.filtroClasse.value;
  el.filtroClasse.innerHTML =
    '<option value="">Todas as classes</option>' +
    classes.map(c => '<option value="' + c + '">' + c + '</option>').join('');
  el.filtroClasse.value = atual || '';
  if (el.filtroClasse.value !== atual) estado.classe = '';
}

// Inicia quando DOM estiver pronto
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', inicializar);
} else {
  inicializar();
}