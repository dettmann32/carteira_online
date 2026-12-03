'use strict';

function soDigitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D+/g, '');
}

function formatarCPF(valor) {
  const digitos = soDigitos(valor).slice(0, 11);
  if (digitos.length !== 11) return digitos;
  return (
    digitos.slice(0, 3) +
    '.' +
    digitos.slice(3, 6) +
    '.' +
    digitos.slice(6, 9) +
    '-' +
    digitos.slice(9)
  );
}

/** Converte "R$ 1.234,56", "47,68%", "-3,2" e "1234.56" em número. */
function numeroBR(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  if (valor == null) return 0;

  let limpo = String(valor).replace(/[^\d,.-]/g, '');
  if (!limpo) return 0;

  const negativo = limpo.includes('-');
  limpo = limpo.replace(/-/g, '');

  if (limpo.includes(',')) {
    limpo = limpo.replace(/\./g, '').replace(',', '.');
  }

  const numero = Number(limpo);
  if (!Number.isFinite(numero)) return 0;
  return negativo ? -numero : numero;
}

function numeroPtBR(valor) {
  if (valor == null) return NaN;
  const texto = String(valor).trim();
  if (!texto) return NaN;
  return Number(texto.replace(/\./g, '').replace(',', '.'));
}

/**
 * Pega o primeiro campo numérico de uma lista de nomes possíveis.
 * Strings vazias/zero são ignoradas, como no comportamento original da B3.
 */
function primeiroNumero(item, campos, aceitarZeroTexto = false) {
  for (const campo of campos) {
    const valor = item[campo];
    if (typeof valor === 'number' && Number.isFinite(valor)) return valor;
  }

  for (const campo of campos) {
    const valor = item[campo];
    if (typeof valor === 'string' && valor.trim()) {
      const numero = numeroBR(valor);
      if (numero || aceitarZeroTexto) return numero;
    }
  }

  return 0;
}

module.exports = { soDigitos, formatarCPF, numeroBR, numeroPtBR, primeiroNumero };
