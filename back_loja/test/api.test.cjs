require('reflect-metadata');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const mysql = require('mysql2/promise');
const { randomUUID, randomBytes } = require('node:crypto');
const { mkdtempSync, unlinkSync, rmdirSync, writeFileSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { criarAplicacao } = require('../dist/app');
const { AuthService } = require('../dist/auth');
const { Database } = require('../dist/database');
const { inicializarBanco } = require('../dist/schema');

const servidor = process.env.TEST_MYSQL_URL;
if (!servidor) throw new Error('Configure TEST_MYSQL_URL para um servidor MySQL isolado de testes.');
if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(servidor).hostname)) {
  throw new Error('TEST_MYSQL_URL deve apontar para um servidor local isolado.');
}

async function comBanco(callback) {
  const url = new URL(servidor);
  const conexao = await mysql.createConnection(servidor);
  const nome = `loja_test_${randomBytes(12).toString('hex')}`;
  let criado = false;
  const anterior = process.env.DATABASE_URL;
  try {
    await conexao.query(`CREATE DATABASE \`${nome}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`);
    criado = true;
    url.pathname = `/${nome}`;
    process.env.DATABASE_URL = url.toString();
    await callback();
  } finally {
    if (anterior === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = anterior;
    if (criado) await conexao.query(`DROP DATABASE \`${nome}\``);
    await conexao.end();
  }
}

async function prepararBanco() {
  const database = new Database();
  try {
    await inicializarBanco(database);
  } finally {
    await database.onModuleDestroy();
  }
}

test('autenticação, permissões e vendas transacionais', async () => {
  await comBanco(async () => {
    process.env.APP_ORIGIN = 'http://localhost:4200';
    await prepararBanco();
    const app = await criarAplicacao();
    await app.init();
    try {
      const server = app.getHttpServer();
      const origin = 'http://localhost:4200';
      const admin = request.agent(server);
      const operador = request.agent(server);
      await app.get(AuthService).criarUsuario({ usuario: 'admin', senha: 'senha-segura-123', administrador: true });

      await request(server).get('/api/estoque').expect(401);
      await request(server).post('/api/auth/login').send({ usuario: 'admin', senha: 'senha-segura-123' }).expect(403);
      await request(server).post('/api/auth/login').set('Origin', 'https://outro.example')
        .send({ usuario: 'admin', senha: 'senha-segura-123' }).expect(403);
      await admin.post('/api/auth/login').set('Origin', origin)
        .send({ usuario: 'admin', senha: 'senha-segura-123' }).expect(201);
      await admin.post('/api/auth/usuarios').set('Origin', origin)
        .send({ usuario: 'operador', senha: 'outra-senha-segura', administrador: false }).expect(201);
      await operador.post('/api/auth/login').set('Origin', origin)
        .send({ usuario: 'operador', senha: 'outra-senha-segura' }).expect(201);
      await operador.post('/api/auth/usuarios').set('Origin', origin)
        .send({ usuario: 'proibido', senha: 'outra-senha-segura', administrador: true }).expect(403);

      await operador.post('/api/estoque/produtos').set('Origin', origin)
        .send({ nome: 'Camisa', unidade: 'UND', precoCentavos: 1250, minimo: 1, quantidade: 4 }).expect(201);
      await operador.post('/api/estoque/produtos').set('Origin', origin)
        .send({ nome: 'Calça', unidade: ' pacote ', precoCentavos: 2000, minimo: 1, quantidade: 4 }).expect(201);
      for (const unidade of [null, '', '   ', 'x'.repeat(21)]) {
        await operador.post('/api/estoque/produtos').set('Origin', origin)
          .send({ nome: 'Inválido', unidade, precoCentavos: 100, minimo: 0, quantidade: 0 }).expect(400);
      }
      await operador.post('/api/estoque/produtos').set('Origin', origin)
        .send({ nome: 'Inválido', precoCentavos: 100, minimo: 0, quantidade: 0 }).expect(400);
      await operador.post('/api/estoque/entradas').set('Origin', origin)
        .send({ produtoId: 1, quantidade: 1 }).expect(201);
      const venda = { operacaoId: randomUUID(), itens: [
        { produtoId: 1, quantidade: 2, precoCentavos: 1250 },
        { produtoId: 2, quantidade: 1, precoCentavos: 2000 },
      ] };
      await operador.post('/api/estoque/vendas').set('Origin', origin).send(venda).expect(201);
      await operador.post('/api/estoque/vendas').set('Origin', origin).send(venda).expect(201);
      await operador.post('/api/estoque/vendas').set('Origin', origin)
        .send({ ...venda, itens: [{ produtoId: 1, quantidade: 1, precoCentavos: 1250 }] }).expect(400);
      const antes = await operador.get('/api/estoque').expect(200);
      assert.equal(antes.body.vendas[0].totalCentavos, 4500);
      assert.deepEqual(antes.body.vendas[0].itens.map(item => ({
        produtoId: item.produtoId, nome: item.nome, precoCentavos: item.precoCentavos, quantidade: item.quantidade,
      })), [
        { produtoId: 1, nome: 'Camisa', precoCentavos: 1250, quantidade: 2 },
        { produtoId: 2, nome: 'Calça', precoCentavos: 2000, quantidade: 1 },
      ]);
      assert.deepEqual(antes.body.produtos.map(p => p.quantidade), [3, 3]);
      assert.deepEqual(antes.body.produtos.map(p => [p.id, p.unidade]), [[1, 'UND'], [2, 'pacote']]);
      assert.equal(antes.body.entradas.length, 3);

      const repetida = { operacaoId: randomUUID(), itens: [{ produtoId: 1, quantidade: 1, precoCentavos: 1250 }] };
      const repeticoes = await Promise.all([1, 2].map(() => operador.post('/api/estoque/vendas')
        .set('Origin', origin).send(repetida)));
      assert.deepEqual(repeticoes.map(v => v.status).sort(), [201, 201]);
      const vendas = await Promise.all([1, 2].map(() => operador.post('/api/estoque/vendas')
        .set('Origin', origin).send({ operacaoId: randomUUID(), itens: [{ produtoId: 1, quantidade: 2, precoCentavos: 1250 }] })));
      assert.deepEqual(vendas.map(v => v.status).sort(), [201, 400]);
      const depois = await operador.get('/api/estoque').expect(200);
      assert.deepEqual(depois.body.produtos.map(p => p.quantidade), [0, 3]);
      assert.equal(depois.body.vendas.length, 3);
      await operador.put('/api/estoque/produtos/2').set('Origin', origin)
        .send({ nome: 'Calça', unidade: 'CX', precoCentavos: 2500, minimo: 1 }).expect(200);
      await operador.post('/api/estoque/vendas').set('Origin', origin)
        .send({ operacaoId: randomUUID(), itens: [{ produtoId: 2, quantidade: 1, precoCentavos: 2000 }] }).expect(400);
      const aposPreco = await operador.get('/api/estoque').expect(200);
      assert.equal(aposPreco.body.produtos[1].quantidade, 3);
      assert.equal(aposPreco.body.produtos[1].unidade, 'CX');
      assert.equal(aposPreco.body.vendas.length, 3);
      const vendaId = antes.body.vendas[0].id;
      await request(server).post(`/api/estoque/vendas/${vendaId}/cancelamento`).set('Origin', origin).expect(401);
      await operador.post(`/api/estoque/vendas/${vendaId}/cancelamento`).set('Origin', origin).expect(403);
      await admin.post('/api/estoque/vendas/999999/cancelamento').set('Origin', origin).expect(404);
      const cancelamentos = await Promise.all([1, 2].map(() =>
        admin.post(`/api/estoque/vendas/${vendaId}/cancelamento`).set('Origin', origin)));
      assert.deepEqual(cancelamentos.map(resposta => resposta.status).sort(), [201, 201]);
      await operador.post('/api/estoque/vendas').set('Origin', origin).send(venda).expect(201);
      const cancelada = await operador.get('/api/estoque').expect(200);
      assert.deepEqual(cancelada.body.produtos.map(p => p.quantidade), [2, 4]);
      assert.ok(cancelada.body.vendas.find(v => v.id === vendaId).canceladaEm);
      assert.equal(cancelada.body.entradas.length, 3);

      await operador.post('/api/estoque/vendas').set('Origin', origin).send({
        operacaoId: randomUUID(), itens: [
          { produtoId: 1, quantidade: 1, precoCentavos: 1250 },
          { produtoId: 2, quantidade: 1, precoCentavos: 2500 },
        ],
      }).expect(201);
      await operador.post('/api/estoque/entradas').set('Origin', origin)
        .send({ produtoId: 2, quantidade: 999997 }).expect(201);
      const cheia = await operador.get('/api/estoque').expect(200);
      const ultimaVenda = cheia.body.vendas.at(-1);
      await admin.post(`/api/estoque/vendas/${ultimaVenda.id}/cancelamento`).set('Origin', origin).expect(400);
      const aposFalha = await operador.get('/api/estoque').expect(200);
      assert.deepEqual(aposFalha.body.produtos.map(p => p.quantidade), [1, 1_000_000]);
      assert.equal(aposFalha.body.vendas.find(v => v.id === ultimaVenda.id).canceladaEm, null);

      await operador.delete('/api/estoque/produtos/1').set('Origin', origin).expect(403);
      await admin.delete('/api/estoque/produtos/1').set('Origin', origin).expect(200);
      await admin.delete('/api/estoque/produtos/1').set('Origin', origin).expect(200);
      await operador.post('/api/estoque/entradas').set('Origin', origin)
        .send({ produtoId: 1, quantidade: 1 }).expect(404);
      await operador.put('/api/estoque/produtos/1').set('Origin', origin)
        .send({ nome: 'Camisa', unidade: 'UND', precoCentavos: 1250, minimo: 1 }).expect(404);
      await operador.post('/api/estoque/produtos').set('Origin', origin)
        .send({ nome: 'Camisa', unidade: 'UND', precoCentavos: 1250, minimo: 1, quantidade: 0 }).expect(400);
      await operador.post('/api/estoque/vendas').set('Origin', origin)
        .send({ operacaoId: randomUUID(), itens: [{ produtoId: 1, quantidade: 1, precoCentavos: 1250 }] }).expect(404);
      const excluida = await operador.get('/api/estoque').expect(200);
      assert.ok(excluida.body.produtos.find(p => p.id === 1).excluidoEm);
      await admin.post(`/api/estoque/vendas/${ultimaVenda.id}/cancelamento`).set('Origin', origin).expect(400);
      const estornoFalhou = await operador.get('/api/estoque').expect(200);
      assert.ok(estornoFalhou.body.produtos.find(p => p.id === 1).excluidoEm);
      assert.equal(estornoFalhou.body.produtos.find(p => p.id === 1).quantidade, 1);
      await operador.post('/api/estoque/vendas').set('Origin', origin)
        .send({ operacaoId: randomUUID(), itens: [{ produtoId: 2, quantidade: 1, precoCentavos: 2500 }] }).expect(201);
      await admin.post(`/api/estoque/vendas/${ultimaVenda.id}/cancelamento`).set('Origin', origin).expect(201);
      const reativada = await operador.get('/api/estoque').expect(200);
      assert.equal(reativada.body.produtos.find(p => p.id === 1).excluidoEm, null);
      assert.equal(reativada.body.produtos.find(p => p.id === 1).quantidade, 2);

      await admin.delete('/api/estoque/produtos/1').set('Origin', origin).expect(200);
      await operador.post('/api/estoque/produtos/1/restauracao').set('Origin', origin).expect(403);
      await admin.post('/api/estoque/produtos/1/restauracao').set('Origin', origin).expect(201);
      await admin.post('/api/estoque/produtos/1/restauracao').set('Origin', origin).expect(201);
      const restaurada = await operador.get('/api/estoque').expect(200);
      assert.equal(restaurada.body.produtos.find(p => p.id === 1).quantidade, 2);
      assert.equal(restaurada.body.produtos.find(p => p.id === 1).excluidoEm, null);
      assert.ok(restaurada.body.vendas.find(v => v.id === vendaId).canceladaEm);
      await operador.post('/api/auth/sair').set('Origin', origin).expect(201);
      await operador.get('/api/estoque').expect(401);
    } finally {
      await app.close();
    }

    const reaberto = new Database();
    try {
      await reaberto.onModuleInit();
      const [linhas] = await reaberto.pool.query('SELECT quantidade FROM produtos WHERE nome = ?', ['Calça']);
      assert.equal(linhas[0].quantidade, 1_000_000);
    } finally {
      await reaberto.onModuleDestroy();
    }
  });
});

test('migrações preservam produtos e vendas antigas', async () => {
  await comBanco(async () => {
    await prepararBanco();
    const db = new Database();
    try {
      await db.pool.query('ALTER TABLE produtos DROP COLUMN unidade');
      await db.pool.query('ALTER TABLE produtos DROP COLUMN excluido_em');
      await db.pool.query('ALTER TABLE vendas DROP COLUMN cancelada_em');
      await db.pool.query('UPDATE loja_controle SET versao = 1 WHERE id = 1');
      await db.pool.query("INSERT INTO produtos(nome, nome_chave, preco_centavos, quantidade, minimo) VALUES ('Antigo', 'antigo', 100, 4, 1)");
      await db.pool.execute("INSERT INTO vendas(operacao_id, data, total_centavos) VALUES (?, ?, ?)",
        [randomUUID(), new Date().toISOString(), 100]);
      await db.pool.query("INSERT INTO itens_venda(venda_id, produto_id, nome, preco_centavos, quantidade) VALUES (1, 1, 'Antigo', 100, 1)");
      await assert.rejects(db.onModuleInit(), /Versão do esquema incompatível/);
      for (const arquivo of ['migracao-1-para-2.sql', 'migracao-2-para-3.sql', 'migracao-3-para-4.sql']) {
        const migracao = readFileSync(join(__dirname, '..', arquivo), 'utf8');
        for (const sql of migracao.split(';').map(parte => parte.trim()).filter(Boolean)) await db.pool.query(sql);
      }
      await db.onModuleInit();
      const [produtos] = await db.pool.query('SELECT id, unidade, excluido_em, quantidade FROM produtos');
      assert.deepEqual(produtos.map(p => ({ id: p.id, unidade: p.unidade, excluidoEm: p.excluido_em, quantidade: p.quantidade })),
        [{ id: 1, unidade: null, excluidoEm: null, quantidade: 4 }]);

      process.env.APP_ORIGIN = 'http://localhost:4200';
      const app = await criarAplicacao();
      await app.init();
      try {
        await app.get(AuthService).criarUsuario({ usuario: 'admin', senha: 'senha-segura-123', administrador: true });
        const operador = request.agent(app.getHttpServer());
        await operador.post('/api/auth/login').set('Origin', process.env.APP_ORIGIN)
          .send({ usuario: 'admin', senha: 'senha-segura-123' }).expect(201);
        const edicao = { nome: 'Antigo', unidade: null, precoCentavos: 200, minimo: 1 };
        await operador.put('/api/estoque/produtos/1').set('Origin', process.env.APP_ORIGIN).send(edicao).expect(200);
        const antes = await operador.get('/api/estoque').expect(200);
        assert.equal(antes.body.produtos[0].unidade, null);
        assert.equal(antes.body.vendas[0].canceladaEm, null);
        await operador.post('/api/estoque/vendas/1/cancelamento').set('Origin', process.env.APP_ORIGIN).expect(201);
        await operador.put('/api/estoque/produtos/1').set('Origin', process.env.APP_ORIGIN)
          .send({ ...edicao, unidade: 'CX' }).expect(200);
        const depois = await operador.get('/api/estoque').expect(200);
        assert.equal(depois.body.produtos[0].unidade, 'CX');
        assert.equal(depois.body.produtos[0].quantidade, 5);
        assert.ok(depois.body.vendas[0].canceladaEm);
      } finally {
        await app.close();
      }
    } finally {
      await db.onModuleDestroy();
    }
  });
});

test('inicialização não altera bancos existentes', async () => {
  await comBanco(async () => {
    const db = new Database();
    try {
      await assert.rejects(db.onModuleInit(), /Banco não inicializado/);
      await db.pool.query('CREATE TABLE tabela_existente (id INT NOT NULL PRIMARY KEY)');
      await db.pool.query('INSERT INTO tabela_existente (id) VALUES (42)');
      await assert.rejects(inicializarBanco(db), /banco deve estar vazio/i);
      const [linhas] = await db.pool.query('SELECT id FROM tabela_existente');
      assert.equal(linhas[0].id, 42);
    } finally {
      await db.onModuleDestroy();
    }
  });
});

test('em produção exige HTTPS e usa cookie protegido', async () => {
  await comBanco(async () => {
    await prepararBanco();
    process.env.NODE_ENV = 'production';
    process.env.APP_ORIGIN = 'http://loja.example';
    await assert.rejects(criarAplicacao(), /HTTPS/);
    process.env.APP_ORIGIN = 'https://loja.example';
    const app = await criarAplicacao();
    await app.init();
    try {
      await app.get(AuthService).criarUsuario({ usuario: 'admin', senha: 'senha-segura-123', administrador: true });
      const resposta = await request(app.getHttpServer()).post('/api/auth/login')
        .set('Origin', 'https://loja.example')
        .send({ usuario: 'admin', senha: 'senha-segura-123' }).expect(201);
      const cookie = resposta.headers['set-cookie'][0];
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /Secure/);
      assert.match(cookie, /SameSite=Strict/);
    } finally {
      await app.close();
      delete process.env.NODE_ENV;
    }
  });
});

test('conecta usando variáveis individuais', async () => {
  await comBanco(async () => {
    const url = new URL(process.env.DATABASE_URL);
    const nomes = ['DATABASE_URL', 'DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'DB_SSL'];
    const anteriores = Object.fromEntries(nomes.map(nome => [nome, process.env[nome]]));
    try {
      delete process.env.DATABASE_URL;
      process.env.DB_HOST = url.hostname;
      process.env.DB_PORT = url.port;
      process.env.DB_USER = decodeURIComponent(url.username);
      process.env.DB_PASSWORD = decodeURIComponent(url.password);
      process.env.DB_NAME = url.pathname.slice(1);
      process.env.DB_SSL = 'false';
      await prepararBanco();
      const db = new Database();
      try {
        await db.onModuleInit();
      } finally {
        await db.onModuleDestroy();
      }
    } finally {
      for (const nome of nomes) {
        if (anteriores[nome] === undefined) delete process.env[nome];
        else process.env[nome] = anteriores[nome];
      }
    }
  });
});

test('protege configuração remota e não expõe credenciais em erros de URL', () => {
  const anterior = process.env.DATABASE_URL;
  const ssl = process.env.DB_SSL;
  try {
    process.env.DATABASE_URL = 'mysql://usuario:senha-teste@exemplo.invalid/banco';
    process.env.DB_SSL = 'false';
    assert.throws(() => new Database(), /remotas exigem DB_SSL=true/);
    process.env.DATABASE_URL = 'mysql://usuario:senha-teste@exemplo.invalid:invalida/banco';
    assert.throws(() => new Database(), erro => {
      assert.match(erro.message, /DATABASE_URL inválida/);
      assert.doesNotMatch(erro.message, /senha-teste/);
      return true;
    });
  } finally {
    if (anterior === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = anterior;
    if (ssl === undefined) delete process.env.DB_SSL;
    else process.env.DB_SSL = ssl;
  }
});

test('cria o primeiro administrador pelo comando interativo apenas uma vez', { timeout: 15000 }, async () => {
  await comBanco(async () => {
    await prepararBanco();
    const pasta = mkdtempSync(join(tmpdir(), 'loja-admin-teste-'));
    const simulador = join(pasta, 'terminal.cjs');
    writeFileSync(simulador, `
      Object.defineProperty(process.stdin, 'isTTY', { value: true });
      process.stdin.setRawMode = () => process.stdin;
    `);
    const executar = () => new Promise((resolve, reject) => {
      const filho = spawn(process.execPath, ['--require', simulador, join(__dirname, '../dist/create-admin.js')], {
        env: { ...process.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let saida = '';
      let erros = '';
      let etapa = 0;
      filho.stdout.on('data', dados => {
        saida += dados.toString();
        if (etapa === 0 && saida.includes('Nome de usuário')) {
          etapa = 1;
          filho.stdin.write('admin\n');
        } else if (etapa === 1 && saida.includes('Senha (')) {
          etapa = 2;
          filho.stdin.write('senha-segura-123\n');
        } else if (etapa === 2 && saida.includes('Confirme a senha')) {
          etapa = 3;
          filho.stdin.write('senha-segura-123\n');
        }
      });
      filho.stderr.on('data', dados => { erros += dados.toString(); });
      filho.on('error', reject);
      filho.on('close', codigo => resolve({ codigo, saida, erros }));
    });
    try {
      const tentativas = await Promise.all([executar(), executar()]);
      assert.deepEqual(tentativas.map(t => t.codigo).sort(), [0, 1]);
      const primeiro = tentativas.find(t => t.codigo === 0);
      assert.match(primeiro.saida, /Administrador criado/);
      assert.doesNotMatch(primeiro.saida, /senha-segura-123/);
      assert.match(tentativas.find(t => t.codigo === 1).erros, /Já existe um usuário/);
      const segundo = await executar();
      assert.equal(segundo.codigo, 1);
      assert.match(segundo.erros, /Já existe um usuário/);
    } finally {
      unlinkSync(simulador);
      rmdirSync(pasta);
    }
  });
});
