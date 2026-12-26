import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RowDataPacket } from 'mysql2/promise';
import { Database } from './database';

export async function inicializarBanco(database: Database): Promise<void> {
  const [tabelas] = await database.pool.query<RowDataPacket[]>(
    'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
  );
  if (tabelas.length) throw new Error('O banco deve estar vazio. Nenhuma tabela foi alterada.');
  const schema = readFileSync(join(__dirname, '..', 'schema.sql'), 'utf8')
    .split(';').map(sql => sql.trim()).filter(Boolean);
  try {
    for (const sql of schema) await database.pool.query(sql);
  } catch (error) {
    console.error('A inicialização falhou e pode ter criado tabelas parcialmente. Inspecione o banco antes de tentar novamente.');
    throw error;
  }
}
