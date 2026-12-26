# API da loja

API NestJS com MySQL/MariaDB, autenticação por sessão e estoque compartilhado.
Requer Node.js 24 ou superior. A API e o frontend devem ser publicados na
**mesma origem**; o frontend acessa a API pelo caminho `/api`.

## Conectar ao banco da Hostinger

1. No hPanel, abra **Databases** e crie ou atribua um banco MySQL **vazio** ao
   aplicativo Node.js. Confira que selecionou o banco correto. No assistente
   **Hostinger MySQL**, o hPanel pode configurar `DATABASE_URL` no ambiente do
   aplicativo. Não compartilhe a senha nem a adicione ao repositório.
   **Atenção:** ao atribuir um banco existente, o assistente pode alterar sua
   senha e afetar outras aplicações.
2. Inicialize o esquema uma única vez. No phpMyAdmin da Hostinger, selecione
   **somente o banco vazio**, confira novamente o nome e importe `schema.sql`.
   O arquivo não apaga tabelas, mas uma importação interrompida pode deixar
   tabelas parciais. Não importe em um banco com dados existentes.
3. Configure a aplicação Node.js para usar este projeto, Node 24, build
   `npm run build` e entrada `dist/main.js`. No ambiente da aplicação, configure
   `DATABASE_URL` e as variáveis de produção abaixo. A Hostinger normalmente
   fornece `PORT`; não fixe essa variável manualmente sem necessidade. O
   usuário do banco precisa de permissões de leitura e gravação; a inicialização
   também exige permissão para criar tabelas, índices e chaves estrangeiras.
4. Crie o primeiro administrador em um terminal interativo no servidor, usando
   `node dist/create-admin.js` e as mesmas configurações de banco da aplicação.
   Veja abaixo caso as variáveis do hPanel não estejam presentes no SSH.
5. Publique o frontend na mesma origem e encaminhe `/api` à API. Configure
   HTTPS, o proxy e o domínio de acordo com sua hospedagem.

Como alternativa à importação pelo phpMyAdmin, execute `npm run db:init` no
backend com as variáveis de conexão configuradas. Esse comando **recusa bancos
que já tenham tabelas**. Em um build já compilado, use `node dist/init-db.js`.
Se a inicialização falhar, ela pode deixar tabelas parciais: inspecione o banco
antes de tentar novamente. Não há migrações automáticas.

Os dados antigos do SQLite e do navegador não são apagados nem importados: o
banco MySQL começa vazio. Faça backup dos dados antigos antes de removê-los.

Referências oficiais da Hostinger: [banco de dados](https://docs.hostinger.com/websites/databases)
e [aplicações Node.js](https://docs.hostinger.com/node.js/creating-an-app).

## Configuração da conexão

As variáveis são lidas do ambiente; não há carregamento automático de `.env`.
`DATABASE_URL`, quando definida, tem prioridade sobre as variáveis `DB_*`.
Use o valor gerado pela Hostinger, sem adicioná-lo ao código ou aos logs. Se
montar a URL manualmente, caracteres especiais do usuário e da senha devem ser
codificados para URL. Parâmetros de consulta na URL não são aceitos.
O arquivo `.env.example` é apenas um modelo para `/etc/loja-back.env` usado
como `EnvironmentFile` pelo systemd na VPS; não o renomeie para `.env`
esperando que o Node carregue as variáveis automaticamente. Substitua todos
os valores de exemplo, proteja o arquivo de ambiente e nunca publique senhas.

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `DATABASE_URL` | Não definida | URL `mysql://` do banco, incluindo credenciais e nome do banco. |
| `DB_HOST` | `127.0.0.1` | Host MySQL, usado quando `DATABASE_URL` não está definida. |
| `DB_PORT` | `3306` | Porta MySQL. |
| `DB_USER` | Obrigatória | Usuário MySQL. |
| `DB_PASSWORD` | Obrigatória | Senha MySQL. |
| `DB_NAME` | Obrigatória | Nome do banco vazio dedicado à aplicação. |
| `DB_SSL` | `false` | Use `true` para TLS com validação do certificado. Obrigatória para hosts não locais. |
| `DB_SSL_CA_PATH` | Não definida | Caminho para a autoridade certificadora, se não estiver no repositório de confiança do sistema. Exige `DB_SSL=true`. |
| `PORT` | `3000` | Porta da API, normalmente fornecida pela hospedagem. |
| `HOST` | `127.0.0.1` | Endereço de escuta da API; ajuste conforme o proxy da hospedagem. |
| `APP_ORIGIN` | `http://localhost:4200` em desenvolvimento | Origem exata do navegador, sem barra final. Obrigatória com HTTPS em produção. |
| `NODE_ENV` | Não definido | Use `production` em produção; exige origem HTTPS e cookies `Secure`. |
| `TRUST_PROXY_HOPS` | `0` | Número de proxies confiáveis entre o cliente e a API, somente quando necessário. |

Para aplicativos Node.js no mesmo serviço de hospedagem, a Hostinger documenta
`127.0.0.1:3306` para o MySQL. Consulte os dados do seu painel: VPS ou banco em
outro servidor podem ter configuração diferente. Conexões remotas exigem
`DB_SSL=true` e um certificado válido; também é possível usar um túnel seguro.
Não habilite acesso externo amplo ao banco.

### Atualizar um banco já existente

Esta versão usa o esquema 4. Faça backup, interrompa a API e confirme a
versão no banco correto pelo phpMyAdmin:

```sql
SELECT versao FROM loja_controle WHERE id = 1;
```

- Versão 1: confirme que `produtos` não tem a coluna `unidade`; importe
  `migracao-1-para-2.sql` e confira que a versão passou para 2. Produtos
  antigos permanecem com unidade não informada. Em seguida, siga a etapa da
  versão 2.
- Versão 2: confirme que `vendas` não tem a coluna `cancelada_em`; importe
  `migracao-2-para-3.sql` e confira que a versão passou para 3. As vendas
  anteriores permanecem ativas. Em seguida, siga a etapa da versão 3.
- Versão 3: confirme que `produtos` não tem a coluna `excluido_em`; importe
  `migracao-3-para-4.sql` e confira que a versão passou para 4. Os produtos
  anteriores permanecem ativos.
- Versão 4: não execute as migrações novamente.

Confira que as colunas foram criadas antes de publicar o backend e frontend
atualizados. Se uma migração falhar parcialmente, não a execute novamente sem
inspecionar o banco: alterações de tabelas MySQL podem ser aplicadas mesmo
após um erro. Para um banco novo e vazio, use somente o `schema.sql` atual.

O código do produto é o identificador gerado pelo banco. Novos produtos
exigem uma unidade; produtos antigos podem ser editados sem informá-la.
Estoque e vendas contam quantidades nessa unidade, sem conversão automática
quando ela é alterada.
Administradores podem excluir produtos do catálogo e restaurá-los; seus
nomes permanecem reservados e o histórico e o estoque são preservados. Ao
cancelar uma venda com um produto excluído, ele volta ao catálogo com o
estoque devolvido. O faturamento é agrupado por dia no fuso
`America/Sao_Paulo`, usando o relógio do dispositivo e sem apagar vendas.
Os dados refletem a última atualização da tela; ao virar o dia, a aplicação
consulta a API novamente.

### Criar administrador pelo SSH

No Bash do servidor, dentro da pasta do backend já compilado, se a sessão SSH
não tiver `DATABASE_URL`, informe os dados privadamente:

```bash
unset DATABASE_URL
export DB_HOST=127.0.0.1 DB_PORT=3306
read -r -p "Banco MySQL: " DB_NAME; export DB_NAME
read -r -p "Usuário MySQL: " DB_USER; export DB_USER
read -r -s -p "Senha MySQL: " DB_PASSWORD; echo; export DB_PASSWORD
node dist/create-admin.js
unset DB_PASSWORD
```

O comando do administrador é interativo e não mostra a senha da **conta da
loja** na tela. Ele só funciona enquanto não houver usuários. O login deve ter
3 a 50 letras, números, ponto, hífen ou sublinhado; a senha deve ter pelo menos
12 caracteres e no máximo 72 bytes. Depois, administradores podem criar outros
usuários pela tela. Usuários comuns podem operar produtos e vendas, mas não
podem excluir ou restaurar produtos, cancelar vendas finalizadas nem cadastrar
usuários. Ainda não há recuperação de senha,
desativação ou exclusão de usuários.

## Desenvolvimento local

Com um banco MySQL/MariaDB vazio e as variáveis configuradas, na pasta
`back_loja`:

```powershell
npm install
npm run db:init
npm run create-admin
npm run dev
```

Em outro terminal, na pasta `app_loja`, execute `npm install` e `npm start`, e
acesse `http://localhost:4200`. O servidor Angular encaminha `/api` para
`http://127.0.0.1:3000`. Os comandos de inicialização, criação do administrador
e execução da API devem apontar para o mesmo banco.

## Segurança e operação

Use HTTPS, `NODE_ENV=production` e `APP_ORIGIN` com o domínio real. Não exponha
o banco ou as credenciais na internet. Mantenha a API acessível apenas ao proxy
confiável, quando a hospedagem permitir. Se configurar `TRUST_PROXY_HOPS`,
informe o número exato de proxies confiáveis e faça-os substituir os cabeçalhos
de encaminhamento.

As sessões expiram após oito horas e usam cookie `HttpOnly`, `SameSite=Strict`
e, em produção, `Secure`. Alterações exigem a origem configurada. O limite de
login é de cinco tentativas em 15 minutos por IP e por processo: use uma única
instância ou implemente limitação compartilhada antes de escalar. Configure
monitoramento e backups do MySQL e teste sua restauração; o aplicativo não faz
backup automático.

As vendas são transacionais e recusam preço alterado ou estoque insuficiente;
repetir uma mesma operação não baixa o estoque novamente. Produtos são
limitados a 1.000.000.000 centavos e estoques a 1.000.000 unidades.
O cancelamento por administrador devolve os itens uma única vez, preserva a
venda no histórico e a exclui dos totais e relatórios. Ele é recusado sem
alterações se a devolução exceder o limite de algum produto. Não há conversão
de quantidades se a unidade do produto tiver mudado desde a venda.

## Testes

Os testes exigem `TEST_MYSQL_URL` apontando para um servidor MySQL/MariaDB
**local e isolado**, com um usuário que possa criar e apagar bancos temporários.
Eles criam bancos com nomes aleatórios `loja_test_*` e os apagam ao terminar.
Nunca use credenciais ou servidor de produção. Configure a variável em um
ambiente seguro e execute `npm test`; sem ela, os testes falham explicitamente.

Os endpoints principais são `POST /api/auth/login`, `GET /api/auth/sessao`,
`POST /api/auth/sair`, `POST /api/auth/usuarios` (administrador),
`GET /api/estoque`, `POST /api/estoque/produtos`,
`PUT /api/estoque/produtos/:id`, `DELETE /api/estoque/produtos/:id`,
`POST /api/estoque/produtos/:id/restauracao`, `POST /api/estoque/entradas`,
`POST /api/estoque/vendas` e `POST /api/estoque/vendas/:id/cancelamento`.
Exclusão, restauração e cancelamento exigem administrador. As vendas recebem
`operacaoId` UUID v4 e `itens`
com `produtoId`, `quantidade` e `precoCentavos` previamente exibido.
