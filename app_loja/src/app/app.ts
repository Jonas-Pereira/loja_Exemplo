import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterOutlet } from '@angular/router';
import { Auth, mensagemErro } from './auth';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  readonly auth = inject(Auth);
  usuario = '';
  senha = '';
  readonly erro = signal('');
  readonly enviando = signal(false);

  constructor() {
    void this.auth.verificarSessao();
  }

  async entrar(): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    this.erro.set('');
    try {
      await this.auth.entrar(this.usuario, this.senha);
      this.senha = '';
    } catch (erro) {
      this.erro.set(mensagemErro(erro));
    } finally {
      this.enviando.set(false);
    }
  }
}
