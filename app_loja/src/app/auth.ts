import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';

export interface Usuario {
  id: number;
  usuario: string;
  administrador: boolean;
}

export function mensagemErro(erro: unknown): string {
  if (erro instanceof HttpErrorResponse) {
    if (erro.status === 0) return 'Não foi possível conectar à API. Verifique a conexão e tente novamente.';
    const mensagem: unknown = erro.error?.message;
    if (typeof mensagem === 'string') return mensagem;
    if (Array.isArray(mensagem) && mensagem.every(m => typeof m === 'string')) return mensagem.join(' ');
    return `A API retornou um erro (${erro.status}).`;
  }
  return erro instanceof Error ? erro.message : 'Ocorreu um erro inesperado.';
}

@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly http = inject(HttpClient);
  readonly usuario = signal<Usuario | null>(null);
  readonly carregando = signal(true);
  readonly erroInicial = signal('');

  async verificarSessao(): Promise<void> {
    this.carregando.set(true);
    this.erroInicial.set('');
    try {
      this.usuario.set(await firstValueFrom(this.http.get<Usuario>('/api/auth/sessao')));
    } catch (erro) {
      if (erro instanceof HttpErrorResponse && erro.status === 401) {
        this.usuario.set(null);
      } else {
        this.erroInicial.set(mensagemErro(erro));
      }
    } finally {
      this.carregando.set(false);
    }
  }

  async entrar(usuario: string, senha: string): Promise<void> {
    const resultado = await firstValueFrom(this.http.post<Usuario>('/api/auth/login', { usuario, senha }));
    this.usuario.set(resultado);
  }

  async sair(): Promise<void> {
    try {
      await firstValueFrom(this.http.post('/api/auth/sair', {}));
      this.usuario.set(null);
    } catch (erro) {
      this.verificarExpiracao(erro);
      throw erro;
    }
  }

  async criarUsuario(usuario: string, senha: string, administrador: boolean): Promise<void> {
    try {
      await firstValueFrom(this.http.post<Usuario>('/api/auth/usuarios', { usuario, senha, administrador }));
    } catch (erro) {
      this.verificarExpiracao(erro);
      throw erro;
    }
  }

  verificarExpiracao(erro: unknown): void {
    if (erro instanceof HttpErrorResponse && erro.status === 401) this.usuario.set(null);
  }
}
