# Área do Investidor B3 — login e carteira

Projeto **separado** dos HTMLs originais salvos na pasta acima. Reproduz, em HTML, CSS e JavaScript puro, o fluxo da Área do Investidor da B3:

1. **Login 1** (`/login`) — o usuário informa o CPF.
2. O CPF é enviado na URL para o **Login 2** (`/login2`) no parâmetro `doc_hint`, como no fluxo real.
3. **Login 2** lê o CPF da URL e pede a senha.
4. O servidor local autentica de verdade no **Azure AD B2C da B3** e obtém um token de acesso.
5. A **Minha Carteira** (`/minha-carteira/visao-geral/produto`) carrega os dados reais da API da B3: resumo, gráficos de pizza em SVG e a tabela de ativos.

> **Sem dados fictícios.** A carteira só mostra o que a API da B3 devolver para a sessão autenticada. Se a API falhar, aparece um erro explícito e nenhum número inventado.

## Como funciona a autenticação

O navegador **nunca** recebe o token de acesso. O fluxo acontece no `server.js`:

1. `POST /api/login` recebe `{ cpf, senha }` do Login 2.
2. O servidor abre uma instância **headless do Google Chrome** (sem janela visível) na página de login do Azure AD B2C da B3, com PKCE e `doc_hint=<CPF>`.
3. Dentro dessa página, o SDK antifraude da B3 (Transmit Security) gera o `session_token`. O servidor então preenche CPF + senha e envia o `SelfAsserted` **no mesmo contexto do navegador** — é isso que evita o erro `AADB2C90075` no passo `REST-ClientTriggerAction`.
4. O servidor captura o `code` do redirecionamento para o site oficial antes de carregá-lo e troca o `code` pelo `access_token` no endpoint `token` do B2C.
5. O `access_token` fica **somente em memória**, associado a um cookie de sessão `HttpOnly` (`b3i_sessao`).
6. `GET /api/carteira` e `GET /api/ativos` consultam a API real da B3 com `Authorization: Bearer <token>` e devolvem JSON já normalizado.
7. `POST /api/logout` apaga a sessão do servidor e o cookie.

A senha é usada uma única vez, dentro do processo do Chrome, e não é gravada em disco, em log ou em `sessionStorage`. O Chrome é encerrado ao fim de cada tentativa de login.

## Como executar

Requer **Node.js 22+** (usa `fetch` e `WebSocket` nativos) e **Google Chrome ou Chromium** instalados (o login é feito em um Chrome headless). Sem dependências npm:

```bash
cd area-investidor-demo
npm start          # ou: node server.js
```

Abra <http://localhost:3000/login> e entre com o seu CPF e a sua senha da Área do Investidor da B3.

Para usar outra porta:

```bash
PORT=8080 node server.js
```

O servidor procura o Chrome em `/usr/bin/google-chrome-stable`, `/usr/bin/google-chrome`, `/usr/bin/chromium`, `/snap/bin/chromium` e nos caminhos padrão do macOS/Windows. Se o seu estiver em outro lugar:

```bash
CHROME_PATH=/caminho/para/chrome node server.js
```

> É necessário acessar por `http://localhost:...` com o `server.js` em execução. Servir apenas como arquivo estático não funciona para o login, porque a autenticação e o token dependem do servidor.

### Modo de testes de interface (opcional)

Para rodar testes automatizados de layout sem credenciais reais:

```bash
B3_FIXTURES=1 node server.js
```

Nesse modo `POST /api/login` aceita qualquer senha e `/api/carteira` e `/api/ativos` devolvem fixtures de `testes/fixtures/`. **O modo normal (sem a variável) usa exclusivamente a API real.** As fixtures nunca são usadas no fluxo padrão.

## Rotas

| Rota | Conteúdo |
| --- | --- |
| `/login` | Login 1 — formulário de CPF |
| `/login2?doc_hint=…&…` | Login 2 — senha (CPF lido de `doc_hint`) |
| `/minha-carteira/visao-geral/produto` | Carteira com gráficos e tabela |
| `POST /api/login` | Autentica na B3 e cria a sessão (cookie `HttpOnly`) |
| `POST /api/logout` | Encerra a sessão |
| `GET /api/sessao` | Informa se há sessão ativa (sem expor o token) |
| `GET /api/carteira` | Resumo e distribuições reais da carteira |
| `GET /api/ativos` | Posições reais da carteira |

O `server.js` também serve arquivos estáticos e redireciona `/` para `/login`.

## Fluxo de URLs

O Login 1 monta a URL do Login 2 imitando o redirect de autenticação da B3:

```
/login2/?p=B2C_1A_SIGN_IN
        &client_id=711b0677-3672-4464-b183-76734fb21907
        &response_type=code id_token
        &redirect_uri=https://www.investidor.b3.com.br
        &response_mode=query
        &scope=openid https://b3Investidor.onmicrosoft.com/.../Read.All
        &prompt=login
        &state=…
        &nonce=…
        &code_challenge=…
        &code_challenge_method=S256
        &generationTime=…
        &doc_hint=12345678909
```

O Login 2 lê `doc_hint`, formata o CPF (`123.456.789-09`) e envia CPF + senha para `POST /api/login`. A sessão válida é a do servidor (cookie `HttpOnly`); a carteira redireciona para o login quando não há sessão.

## Estrutura

```
area-investidor-demo/
├── index.html                     redireciona para /login
├── server.js                      servidor HTTP + autenticação B2C + proxy da API
├── package.json
├── README.md
├── testes/
│   └── fixtures/                  dados apenas para B3_FIXTURES=1
│       ├── carteira.json
│       └── ativos.json
├── assets/
│   ├── css/estilo.css
│   ├── favicon.svg
│   └── js/
│       ├── comum.js               máscaras, CPF, sessão, gráfico de pizza SVG
│       ├── login.js
│       ├── login2.js
│       └── carteira.js
├── login/index.html
├── login2/index.html
└── minha-carteira/visao-geral/produto/index.html
```

## Endpoints da B3 usados pelo servidor

- `GET /negocio-home/api/home/v1/minha-carteira/resumo`
- `GET /negocio-home/api/home/v1/minha-carteira/total-acumulado`
- `GET /negocio-home/api/home/v3/minha-carteira?agrupamento=1|2|3&quantidadeItensAgrupamento=…`
- `GET /negocio-posicao/api/extrato-posicao/v2/posicao?data=<D-1>&pagina=<n>` (posições detalhadas paginadas — quantidade, preço de fechamento e valor atualizado; fonte principal da tabela)
- `GET /negocio-posicao/api/extrato-posicao/v1/minha-carteira/ativos?agrupamento=2&codigoProduto=…&tamanhoPagina=10000` (alternativa, usada só se o v2 falhar)

Todos com `Authorization: Bearer <token>` e `cache-guid` aleatório.

## Dados de mercado (página Estatísticas)

A página `/estatisticas` usa fontes públicas via proxy do servidor (`/api/mercado/*`), com cache curto:

- **Yahoo Finance** (`/api/mercado/yahoo`) — dólar (USDBRL=X), Bitcoin (BTC-USD), Ibovespa (BOVA11.SA), IVVB11, ouro e prata.
- **Banco Central** (`/api/mercado/cdi`) — série diária do CDI (SGS 12).
- **IFIX** (`/api/mercado/ifix?anos=<n>`) — fechamento diário do índice de FIIs, direto da **API pública de estatísticas de índices da B3** (cobre 2010 até hoje, sem chave). `anos` controla quantos anos a série retorna (padrão 10, máx. 16).
- **Ativos da carteira** — qualquer ticker B3 `.SA` (ex.: `BBAS3.SA`) é aceito pelo proxy Yahoo, permitindo buscar o histórico das posições da carteira.

### Simulação "Minha carteira"

A carteira inteira (resumo + ativos) é salva em `localStorage` (`b3.area-investidor.carteira`) sempre que a página Minha Carteira carrega. Na página Estatísticas, o gráfico "Quanto teria rendido?" ganha a linha **Minha carteira**, que simula manter as **mesmas quantidades atuais** desde o início do período: para cada data, soma `quantidade × fechamento` de cada ativo (ticker `.SA` no Yahoo) e normaliza para o valor inicial escolhido. Ativos sem ticker (renda fixa, fundos) ficam de fora da simulação.

## Recursos da carteira

- Cards de patrimônio total, variação, proventos/insights e quantidade de ativos.
- Gráficos de pizza (rosca) em **SVG puro**, sem bibliotecas: macro alocação (Renda Fixa, Ações, BDRs, ETFs, FIIs, Cripto), por ativo, por instituição, todos os FIIs e todas as ações (cada ativo pelo nome).
- A classificação macro separa **Renda Fixa** (CDB, LCI, Tesouro etc.), **Ações**, **BDRs**, **ETFs**, **FIIs** e **Cripto** (incluindo ETFs de cripto como HASH11/QBTC11). Fundos e Previdência, quando presentes, aparecem como **Outros**. Se a API não informar setor/segmento, o código e o nome do ativo completam a classificação.
- Interação nas fatias e na legenda, com detalhe no centro do gráfico.
- Tabela de ativos com nome/código, classe, instituição, **quantidade de cotas/ações**, **preço médio pago por cota/ação**, **preço atual por cota/ação**, percentual da carteira e valor. Quantidade, preço atual e valor vêm do endpoint `extrato-posicao/v2/posicao`; o preço médio (custo pago na compra) é cruzado por código com o `v1/minha-carteira/ativos` e só aparece quando a B3 informa o custo (senão fica "—").
- Botão **Ocultar valores** (mascarar valores monetários).
- Busca por ativo/classe/instituição, filtro por classe e contador de resultados.
- Exportação da tabela filtrada em CSV (separador `;`, compatível com Excel pt-BR).
- Botão **Atualizar**, que refaz a consulta à API (cache de 30 s no servidor).
- Tratamento explícito de erro da API e redirecionamento ao login quando a sessão expira.
- Layout responsivo (desktop, tablet e celular).

## Limitações conhecidas

- **MFA/verificação adicional:** se a sua conta B3 exigir código por SMS/e-mail, o fluxo não conclui essa etapa automaticamente. O servidor responde com erro `409` e a mensagem orienta a concluir a verificação no site oficial.
- **Antifraude:** a etapa do Transmit Security é executada de verdade pelo SDK dentro do Chrome headless. Se a B3 ainda assim recusar o risco, o servidor responde `403` com erro `antifraude` (por exemplo, `AADB2C90075`); o erro é exibido na tela, sem dados fictícios.
- **Chrome necessário:** o login depende de um Chrome/Chromium instalado (caminho configurável por `CHROME_PATH`). O navegador é aberto apenas durante a autenticação e é fechado em seguida.
- **Credenciais reais** são necessárias para validar o token e as respostas autenticadas. Sem elas, o login retorna corretamente “CPF/CNPJ ou senha incorretos”.
- O token expira junto com a sessão (respeitando o `expires_in` do B2C) e é mantido apenas em memória; reiniciar o servidor encerra todas as sessões.
