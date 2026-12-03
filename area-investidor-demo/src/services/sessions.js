'use strict';

const crypto = require('node:crypto');

class ArmazenamentoSessoes {
  constructor({ ttlMs, now = () => Date.now(), gerarId } = {}) {
    this.ttlMs = ttlMs;
    this.now = now;
    this.gerarId =
      gerarId || (() => crypto.randomBytes(32).toString('base64url'));
    this.sessoes = new Map();
  }

  criar(token, investidor, expiraEm) {
    const id = this.gerarId();
    this.sessoes.set(id, {
      id,
      token,
      investidor,
      expiraEm: expiraEm ?? this.now() + this.ttlMs,
      cache: null,
      pendente: null
    });
    return id;
  }

  obter(id) {
    if (!id) return null;

    const sessao = this.sessoes.get(id);
    if (!sessao) return null;

    if (this.now() >= sessao.expiraEm) {
      this.sessoes.delete(id);
      return null;
    }

    return sessao;
  }

  remover(id) {
    if (id) this.sessoes.delete(id);
  }

  limparExpiradas() {
    const agora = this.now();
    this.sessoes.forEach((sessao, id) => {
      if (agora >= sessao.expiraEm) this.sessoes.delete(id);
    });
  }

  get tamanho() {
    return this.sessoes.size;
  }
}

module.exports = { ArmazenamentoSessoes };
