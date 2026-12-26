import { BadRequestException, Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Injectable, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { compare, hash, hashSync, truncates } from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { Request, Response } from 'express';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { Database, erroMysql } from './database';
import { CredenciaisDto, NovoUsuarioDto } from './dtos';

export interface Usuario {
  id: number;
  usuario: string;
  administrador: boolean;
}

interface UsuarioDb {
  id: number;
  usuario: string;
  senha_hash: string;
  administrador: number;
}

function usuarioDb(linha: Record<string, unknown> | undefined): UsuarioDb | undefined {
  if (!linha) return undefined;
  const { id, usuario, senha_hash, administrador } = linha;
  if (typeof id !== 'number' || typeof usuario !== 'string' || typeof senha_hash !== 'string' ||
      (administrador !== 0 && administrador !== 1)) {
    throw new Error('Registro de usuário inválido no banco de dados.');
  }
  return { id, usuario, senha_hash, administrador };
}

interface RequestAutenticado extends Request {
  usuarioAutenticado: Usuario;
}

const COOKIE = 'loja_sessao';
const DURACAO = 8 * 60 * 60 * 1000;
const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');
const publico = (usuario: UsuarioDb): Usuario => ({
  id: usuario.id, usuario: usuario.usuario, administrador: usuario.administrador === 1,
});

export function validarSenha(senha: string): void {
  if (senha.length < 12 || senha.length > 72 || truncates(senha)) {
    throw new BadRequestException('A senha deve ter pelo menos 12 caracteres e no máximo 72 bytes.');
  }
}

@Injectable()
export class AuthService {
  private readonly hashFicticio = hashSync(randomBytes(32).toString('base64url'), 12);

  constructor(private readonly database: Database) {}

  async login(credenciais: CredenciaisDto): Promise<{ usuario: Usuario; token: string }> {
    validarSenha(credenciais.senha);
    const [linhas] = await this.database.pool.execute<RowDataPacket[]>(
      'SELECT * FROM usuarios WHERE usuario = ?', [credenciais.usuario.toLowerCase()],
    );
    const usuario = usuarioDb(linhas[0]);
    const senhaCorreta = await compare(credenciais.senha, usuario?.senha_hash ?? this.hashFicticio);
    if (!usuario || !senhaCorreta) {
      throw new UnauthorizedException('Usuário ou senha inválidos.');
    }
    const token = randomBytes(32).toString('base64url');
    await this.database.transaction(async conexao => {
      await conexao.execute('DELETE FROM sessoes WHERE expira_em <= ?', [Date.now()]);
      await conexao.execute('INSERT INTO sessoes(token_hash, usuario_id, expira_em) VALUES (?, ?, ?)',
        [tokenHash(token), usuario.id, Date.now() + DURACAO]);
    });
    return { usuario: publico(usuario), token };
  }

  async usuarioDaSessao(token: unknown): Promise<Usuario | null> {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const [linhas] = await this.database.pool.execute<RowDataPacket[]>(`
      SELECT u.* FROM usuarios u JOIN sessoes s ON s.usuario_id = u.id
      WHERE s.token_hash = ? AND s.expira_em > ?
    `, [tokenHash(token), Date.now()]);
    const usuario = usuarioDb(linhas[0]);
    return usuario ? publico(usuario) : null;
  }

  async sair(token: unknown): Promise<void> {
    if (typeof token === 'string') await this.database.pool.execute('DELETE FROM sessoes WHERE token_hash = ?', [tokenHash(token)]);
  }

  async criarUsuario(dto: NovoUsuarioDto): Promise<Usuario> {
    validarSenha(dto.senha);
    const usuario = dto.usuario.toLowerCase();
    const senhaHash = await hash(dto.senha, 12);
    try {
      const [resultado] = await this.database.pool.execute<ResultSetHeader>(
        'INSERT INTO usuarios(usuario, senha_hash, administrador) VALUES (?, ?, ?)',
        [usuario, senhaHash, dto.administrador ? 1 : 0],
      );
      return { id: resultado.insertId, usuario, administrador: dto.administrador };
    } catch (error) {
      if (erroMysql(error, 'ER_DUP_ENTRY')) throw new BadRequestException('Este nome de usuário já está em uso.');
      throw error;
    }
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestAutenticado>();
    const usuario = await this.auth.usuarioDaSessao(request.cookies?.[COOKIE]);
    if (!usuario) throw new UnauthorizedException('Faça login para continuar.');
    request.usuarioAutenticado = usuario;
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestAutenticado>();
    if (!request.usuarioAutenticado.administrador) throw new ForbiddenException('Acesso exclusivo para administradores.');
    return true;
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Throttle({ default: { limit: 5, ttl: 900_000 } })
  async login(@Body() dto: CredenciaisDto, @Res({ passthrough: true }) response: Response): Promise<Usuario> {
    const { usuario, token } = await this.auth.login(dto);
    response.cookie(COOKIE, token, {
      httpOnly: true, secure: process.env['NODE_ENV'] === 'production', sameSite: 'strict',
      path: '/api', maxAge: DURACAO,
    });
    return usuario;
  }

  @Get('sessao')
  @UseGuards(SessionGuard)
  sessao(@Req() request: RequestAutenticado): Usuario {
    return request.usuarioAutenticado;
  }

  @Post('sair')
  @UseGuards(SessionGuard)
  async sair(@Req() request: RequestAutenticado, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.auth.sair(request.cookies?.[COOKIE]);
    response.clearCookie(COOKIE, { httpOnly: true, secure: process.env['NODE_ENV'] === 'production', sameSite: 'strict', path: '/api' });
  }

  @Post('usuarios')
  @UseGuards(SessionGuard, AdminGuard)
  criarUsuario(@Body() dto: NovoUsuarioDto): Promise<Usuario> {
    return this.auth.criarUsuario(dto);
  }
}
