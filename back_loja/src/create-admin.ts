import 'reflect-metadata';
import { hash } from 'bcryptjs';
import { emitKeypressEvents } from 'node:readline';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { RowDataPacket } from 'mysql2/promise';
import { validarSenha } from './auth';
import { Database } from './database';

async function lerSenha(pergunta: string): Promise<string> {
  if (!stdin.isTTY) throw new Error('Execute o comando em um terminal interativo.');
  stdout.write(pergunta);
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  stdin.resume();
  try {
    return await new Promise<string>((resolve, reject) => {
      let senha = '';
      const onKey = (character: string, key: { name?: string; ctrl?: boolean }) => {
        if (key.ctrl && key.name === 'c') {
          stdin.off('keypress', onKey);
          reject(new Error('Operação cancelada.'));
        } else if (key.name === 'return' || key.name === 'enter') {
          stdin.off('keypress', onKey);
          resolve(senha);
        } else if (key.name === 'backspace') {
          senha = senha.slice(0, -1);
        } else if (character && !key.ctrl && !/[\x00-\x1f\x7f]/.test(character)) {
          senha += character;
        }
      };
      stdin.on('keypress', onKey);
    });
  } finally {
    stdin.setRawMode(false);
    stdin.pause();
    stdout.write('\n');
  }
}

async function main(): Promise<void> {
  if (!stdin.isTTY) throw new Error('Execute o comando em um terminal interativo.');
  const database = new Database();
  try {
    await database.onModuleInit();
    const [usuarios] = await database.pool.query<RowDataPacket[]>('SELECT id FROM usuarios LIMIT 1');
    if (usuarios.length) {
      throw new Error('Já existe um usuário. O primeiro administrador só pode ser criado uma vez.');
    }
    const prompt = createInterface({ input: stdin, output: stdout });
    const usuario = (await prompt.question('Nome de usuário (3 a 50 letras, números, ponto, _ ou -): ')).toLowerCase();
    prompt.close();
    if (!/^[a-z0-9._-]{3,50}$/.test(usuario)) throw new Error('Nome de usuário inválido.');
    const senha = await lerSenha('Senha (mínimo 12 caracteres, máximo 72 bytes): ');
    validarSenha(senha);
    if (senha !== await lerSenha('Confirme a senha: ')) throw new Error('As senhas não coincidem.');
    const senhaHash = await hash(senha, 12);
    await database.transaction(async conexao => {
      await conexao.query('SELECT id FROM loja_controle WHERE id = 1 FOR UPDATE');
      const [existentes] = await conexao.query<RowDataPacket[]>('SELECT id FROM usuarios LIMIT 1');
      if (existentes.length) throw new Error('Já existe um usuário.');
      await conexao.execute('INSERT INTO usuarios(usuario, senha_hash, administrador) VALUES (?, ?, 1)', [usuario, senhaHash]);
    });
    console.log('Administrador criado.');
  } finally {
    await database.onModuleDestroy();
  }
}

main().catch(error => {
  console.error('Não foi possível criar o administrador:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
