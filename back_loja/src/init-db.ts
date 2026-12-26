import 'reflect-metadata';
import { Database } from './database';
import { inicializarBanco } from './schema';

async function main(): Promise<void> {
  const database = new Database();
  try {
    await inicializarBanco(database);
    console.log('Banco inicializado.');
  } finally {
    await database.onModuleDestroy();
  }
}

main().catch(error => {
  console.error('Não foi possível inicializar o banco:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
