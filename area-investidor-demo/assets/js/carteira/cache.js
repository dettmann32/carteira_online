/* ==========================================================================
   Cache Management — localStorage com expiração de 5 minutos
   ========================================================================== */

const CHAVE_CACHE = 'b3.carteira.cache';
const TEMPO_CACHE_MS = 5 * 60 * 1000;

export function lerCache() {
  try {
    const bruto = localStorage.getItem(CHAVE_CACHE);
    if (!bruto) return null;
    const cache = JSON.parse(bruto);
    if (!cache || !cache.data || !cache.timestamp) return null;
    const idade = Date.now() - new Date(cache.timestamp).getTime();
    if (idade > TEMPO_CACHE_MS) return null;
    return cache.data;
  } catch {
    return null;
  }
}

export function salvarCache(dados) {
  try {
    localStorage.setItem(CHAVE_CACHE, JSON.stringify({
      data: dados,
      timestamp: new Date().toISOString()
    }));
  } catch { /* ignora */ }
}

export function limparCache() {
  try {
    localStorage.removeItem(CHAVE_CACHE);
  } catch { /* ignora */ }
}