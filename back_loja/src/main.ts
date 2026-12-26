import 'dotenv/config';
import 'reflect-metadata';
import { criarAplicacao } from './app';

async function main(): Promise<void> {
  const app = await criarAplicacao();
  try {
    const port = Number(process.env['PORT'] ?? 3000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
    await app.listen(port, process.env['HOST'] ?? '127.0.0.1');
  } catch (error) {
    await app.close();
    throw error;
  }
}

main().catch(error => {
  console.error('Não foi possível iniciar a API:', error);
  process.exitCode = 1;
});
