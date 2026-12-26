import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { Auth, mensagemErro } from './auth';

export interface Produto {
  id: number;
  nome: string;
  unidade: string | null;
  excluidoEm: string | null;
  precoCentavos: number;
  quantidade: number;
  minimo: number;
}

export interface ItemVenda {
  produtoId: number;
  nome: string;
  precoCentavos: number;
  quantidade: number;
}

export interface Venda {
  id: number;
  data: string;
  itens: ItemVenda[];
  totalCentavos: number;
  canceladaEm: string | null;
}

export interface Entrada {
  id: number;
  data: string;
  produtoId: number;
  nome: string;
  quantidade: number;
}

interface Dados {
  produtos: Produto[];
  vendas: Venda[];
  entradas: Entrada[];
}

export interface ItemCarrinho {
  produtoId: number;
  quantidade: number;
  precoCentavos: number;
}

const vazio = (): Dados => ({ produtos: [], vendas: [], entradas: [] });
const inteiro = (valor: number | null): valor is number =>
  valor !== null && Number.isSafeInteger(valor) && valor >= 0;

@Injectable({ providedIn: 'root' })
export class Estoque {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(Auth);
  private readonly estado = signal<Dados>(vazio());
  readonly carregando = signal(false);
  readonly erroCarregamento = signal('');
  readonly produtos = computed(() => this.estado().produtos.filter(p => p.excluidoEm === null));
  readonly produtosExcluidos = computed(() => this.estado().produtos.filter(p => p.excluidoEm !== null));
  readonly vendas = computed(() => this.estado().vendas);
  readonly entradas = computed(() => this.estado().entradas);
  readonly estoqueBaixo = computed(() => this.produtos().filter(p => p.quantidade <= p.minimo));

  async carregar(limpar = false): Promise<void> {
    if (limpar) this.estado.set(vazio());
    this.carregando.set(true);
    try {
      this.estado.set(await firstValueFrom(this.http.get<Dados>('/api/estoque')));
      this.erroCarregamento.set('');
    } catch (erro) {
      this.auth.verificarExpiracao(erro);
      this.erroCarregamento.set(mensagemErro(erro));
      throw erro;
    } finally {
      this.carregando.set(false);
    }
  }

  async salvarProduto(nome: string, unidade: string, preco: number | null, minimo: number | null, quantidade: number | null, id?: number): Promise<void> {
    const nomeLimpo = nome.trim();
    const unidadeLimpa = unidade.trim();
    const centavos = preco === null ? NaN : Math.round(preco * 100);
    if (!nomeLimpo || nomeLimpo.length > 100) throw new Error('Informe um nome com até 100 caracteres.');
    if (unidadeLimpa.length > 20 || (id === undefined && !unidadeLimpa)) {
      throw new Error('Informe uma unidade com até 20 caracteres.');
    }
    if (preco === null || !Number.isFinite(preco) || preco < 0 ||
        !Number.isSafeInteger(centavos) || centavos > 1_000_000_000 || Math.abs(preco * 100 - centavos) > 0.000001) {
      throw new Error('Informe um preço válido com até duas casas decimais.');
    }
    if (!inteiro(minimo) || minimo > 1_000_000) throw new Error('Informe um estoque mínimo inteiro de até 1.000.000.');
    if (id === undefined && (!inteiro(quantidade) || quantidade > 1_000_000)) {
      throw new Error('Informe um estoque inicial inteiro de até 1.000.000.');
    }
    const produto = { nome: nomeLimpo, unidade: unidadeLimpa || null, precoCentavos: centavos, minimo };
    await this.enviar(id === undefined
      ? this.http.post('/api/estoque/produtos', { ...produto, quantidade })
      : this.http.put(`/api/estoque/produtos/${id}`, produto));
  }

  async registrarEntrada(produtoId: number | null, quantidade: number | null): Promise<void> {
    if (!inteiro(produtoId) || produtoId === 0) throw new Error('Selecione um produto.');
    if (!inteiro(quantidade) || quantidade === 0 || quantidade > 1_000_000) {
      throw new Error('Informe uma quantidade inteira entre 1 e 1.000.000.');
    }
    await this.enviar(this.http.post('/api/estoque/entradas', { produtoId, quantidade }));
  }

  async excluirProduto(id: number): Promise<void> {
    await this.enviar(this.http.delete(`/api/estoque/produtos/${id}`));
  }

  async restaurarProduto(id: number): Promise<void> {
    await this.enviar(this.http.post(`/api/estoque/produtos/${id}/restauracao`, {}));
  }

  async registrarVenda(carrinho: ItemCarrinho[], operacaoId: string): Promise<void> {
    if (!carrinho.length) throw new Error('Adicione ao menos um produto à venda.');
    await this.enviar(this.http.post('/api/estoque/vendas', { operacaoId, itens: carrinho }));
  }

  async cancelarVenda(id: number): Promise<void> {
    await this.enviar(this.http.post(`/api/estoque/vendas/${id}/cancelamento`, {}));
  }

  private async enviar(requisicao: Observable<unknown>): Promise<void> {
    try {
      await firstValueFrom(requisicao);
    } catch (erro) {
      this.auth.verificarExpiracao(erro);
      throw erro;
    }
  }
}
