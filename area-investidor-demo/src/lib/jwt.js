'use strict';

function dadosDoIdToken(idToken) {
  try {
    const parte = String(idToken).split('.')[1];
    if (!parte) return {};

    const json = Buffer.from(
      parte.replace(/-/g, '+').replace(/_/g, '/'),
      'base64'
    ).toString('utf8');

    return JSON.parse(json);
  } catch {
    return {};
  }
}

function nomeDoInvestidor(claims) {
  if (!claims) return 'Investidor';
  if (claims.name) return String(claims.name);

  const partes = [claims.given_name, claims.family_name].filter(Boolean);
  if (partes.length) return partes.join(' ');
  return 'Investidor';
}

module.exports = { dadosDoIdToken, nomeDoInvestidor };
