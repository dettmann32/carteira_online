'use strict';

class ErroLogin extends Error {
  constructor(tipo, mensagem, extra = null) {
    super(mensagem);
    this.name = 'ErroLogin';
    this.tipo = tipo;
    this.extra = extra;
  }
}

class ErroApi extends Error {
  constructor(tipo, mensagem) {
    super(mensagem);
    this.name = 'ErroApi';
    this.tipo = tipo;
    this.status = 0;
    this.corpo = '';
  }
}

class ErroRequisicao extends Error {
  constructor(codigo, mensagem, status = 400) {
    super(mensagem);
    this.name = 'ErroRequisicao';
    this.codigo = codigo;
    this.status = status;
  }
}

module.exports = { ErroLogin, ErroApi, ErroRequisicao };
