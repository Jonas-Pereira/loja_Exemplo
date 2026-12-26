import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { createPool, Pool, PoolConnection, PoolOptions, RowDataPacket } from 'mysql2/promise';

function configuracao(): PoolOptions {
  const endereco = process.env['DATABASE_URL'];
  let host: string;
  let port: number;
  let user: string;
  let password: string;
  let database: string;

  if (endereco) {
    try {
      const url = new URL(endereco);
      if (url.protocol !== 'mysql:' || url.search || url.hash) throw new Error();
      host = url.hostname.replace(/^\[|\]$/g, '');
      port = url.port ? Number(url.port) : 3306;
      user = decodeURIComponent(url.username);
      password = decodeURIComponent(url.password);
      database = decodeURIComponent(url.pathname.slice(1));
    } catch {
      throw new Error('DATABASE_URL inválida. Use uma URL mysql sem parâmetros adicionais.');
    }
  } else {
    host = process.env['DB_HOST'] ?? '127.0.0.1';
    port = Number(process.env['DB_PORT'] ?? 3306);
    user = process.env['DB_USER'] ?? '';
    password = process.env['DB_PASSWORD'] ?? '';
    database = process.env['DB_NAME'] ?? '';
  }
  if (!host || !user || !password || !database || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Configure o endereço, a porta, o usuário, a senha e o nome do banco MySQL.');
  }
  const ssl = process.env['DB_SSL'] ?? 'false';
  if (ssl !== 'true' && ssl !== 'false') throw new Error('DB_SSL deve ser true ou false.');
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host) && ssl !== 'true') {
    throw new Error('Conexões MySQL remotas exigem DB_SSL=true.');
  }
  const caPath = process.env['DB_SSL_CA_PATH'];
  if (caPath && ssl !== 'true') throw new Error('DB_SSL_CA_PATH exige DB_SSL=true.');
  return {
    host, port, user, password, database,
    charset: 'utf8mb4',
    connectionLimit: 10,
    supportBigNumbers: true,
    bigNumberStrings: false,
    connectTimeout: 10_000,
    ...(ssl === 'true' ? { ssl: { rejectUnauthorized: true, ...(caPath ? { ca: readFileSync(caPath, 'utf8') } : {}) } } : {}),
  };
}

@Injectable()
export class Database implements OnModuleInit, OnModuleDestroy {
  readonly pool: Pool = createPool(configuracao());

  async onModuleInit(): Promise<void> {
    try {
      const [rows] = await this.pool.query<RowDataPacket[]>('SELECT versao FROM loja_controle WHERE id = 1');
      if (rows.length !== 1 || rows[0]['versao'] !== 4) {
        throw new Error('Versão do esquema incompatível. Consulte as instruções de migração do banco.');
      }
    } catch (error) {
      if (erroMysql(error, 'ER_NO_SUCH_TABLE')) {
        throw new Error('Banco não inicializado. Execute npm run db:init no banco vazio.');
      }
      throw error;
    }
  }

  async transaction<T>(operation: (connection: PoolConnection) => Promise<T>): Promise<T> {
    const connection = await this.pool.getConnection();
    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await connection.beginTransaction();
      try {
        const result = await operation(connection);
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    } finally {
      connection.release();
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}

export function erroMysql(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}
