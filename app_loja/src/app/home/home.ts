import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Estoque, ItemCarrinho, Produto } from '../estoque';
import { Auth, mensagemErro } from '../auth';

const formatoDataBrasilia = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
const formatoDataHoraBrasilia = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
});

function dataBrasilia(data: Date): string {
  const partes = formatoDataBrasilia.formatToParts(data);
  return ['year', 'month', 'day'].map(tipo => {
    const parte = partes.find(item => item.type === tipo);
    if (!parte) throw new Error('Não foi possível determinar a data em Brasília.');
    return parte.value;
  }).join('-');
}

@Component({
  selector: 'app-home',
  imports: [FormsModule, RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class Home {
  readonly estoque = inject(Estoque);
  readonly auth = inject(Auth);
  readonly buscaProduto = signal('');
  readonly mostrarExcluidos = signal(false);
  readonly produtosConsultados = computed(() => {
    const busca = this.buscaProduto().trim().toLocaleLowerCase('pt-BR');
    const produtos = this.mostrarExcluidos() && this.auth.usuario()?.administrador
      ? this.estoque.produtosExcluidos() : this.estoque.produtos();
    return produtos.filter(p => p.nome.toLocaleLowerCase('pt-BR').includes(busca) || String(p.id).includes(busca));
  });
  readonly hoje = signal(dataBrasilia(new Date()));
  readonly dataConsulta = signal('');
  readonly dataRelatorio = computed(() => this.dataConsulta() || this.hoje());
  readonly vendasRecentes = computed(() => [...this.estoque.vendas()].reverse());
  readonly vendasAtivas = computed(() => this.estoque.vendas().filter(v => !v.canceladaEm));
  readonly vendasHoje = computed(() => this.vendasAtivas().filter(v => dataBrasilia(new Date(v.data)) === this.hoje()));
  readonly vendasConsultadas = computed(() => this.vendasAtivas().filter(v => dataBrasilia(new Date(v.data)) === this.dataRelatorio()));
  readonly entradasRecentes = computed(() => [...this.estoque.entradas()].reverse());
  readonly unidades = computed(() => this.estoque.produtos().reduce((total, p) => total + p.quantidade, 0));
  readonly faturamento = computed(() => this.vendasHoje().reduce((total, v) => total + v.totalCentavos, 0));
  readonly faturamentoConsultado = computed(() => this.vendasConsultadas().reduce((total, v) => total + v.totalCentavos, 0));
  readonly relatorio = computed(() => {
    const resumo = new Map<number, { produtoId: number; nome: string; quantidade: number; total: number }>();
    for (const venda of this.vendasConsultadas()) {
      for (const item of venda.itens) {
        const linha = resumo.get(item.produtoId) ?? { produtoId: item.produtoId, nome: item.nome, quantidade: 0, total: 0 };
        linha.nome = item.nome;
        linha.quantidade += item.quantidade;
        linha.total += item.quantidade * item.precoCentavos;
        resumo.set(item.produtoId, linha);
      }
    }
    return [...resumo.values()].sort((a, b) => b.total - a.total);
  });

  nome = '';
  unidade = '';
  preco: number | null = null;
  minimo: number | null = 0;
  quantidadeInicial: number | null = 0;
  editandoId: number | undefined;
  entradaProdutoId: number | null = null;
  entradaQuantidade: number | null = null;
  vendaProdutoId: number | null = null;
  vendaQuantidade: number | null = 1;
  carrinho: ItemCarrinho[] = [];
  private vendaId = crypto.randomUUID();
  private atualizacaoDoDiaPendente = false;
  readonly mensagem = signal('');
  readonly erro = signal(false);
  readonly operando = signal(false);
  novoUsuario = '';
  novaSenha = '';
  novoAdministrador = false;

  constructor() {
    const atualizacaoDia = setInterval(() => {
      const dia = dataBrasilia(new Date());
      if (dia !== this.hoje()) {
        this.hoje.set(dia);
        this.atualizacaoDoDiaPendente = true;
      }
      if (this.atualizacaoDoDiaPendente && !this.operando() && !this.estoque.carregando()) {
        this.atualizacaoDoDiaPendente = false;
        void this.atualizarDados();
      }
    }, 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(atualizacaoDia));
    void this.atualizarDados(true);
  }

  async atualizarDados(limpar = false): Promise<void> {
    try {
      await this.estoque.carregar(limpar);
    } catch (erro) {
      this.erro.set(true);
      this.mensagem.set(mensagemErro(erro));
    }
  }

  dinheiro(centavos: number): string {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(centavos / 100);
  }

  dataHora(data: string): string {
    return formatoDataHoraBrasilia.format(new Date(data));
  }

  produto(id: number): Produto | undefined {
    return this.estoque.produtos().find(p => p.id === id);
  }

  totalCarrinho(): number {
    return this.carrinho.reduce((total, item) => total + item.precoCentavos * item.quantidade, 0);
  }

  salvarProduto(): void {
    void this.executar(async () => {
      await this.estoque.salvarProduto(this.nome, this.unidade, this.preco, this.minimo, this.quantidadeInicial, this.editandoId);
      this.limparProduto();
    }, 'Produto salvo com sucesso.', true);
  }

  editarProduto(produto: Produto): void {
    this.editandoId = produto.id;
    this.nome = produto.nome;
    this.unidade = produto.unidade ?? '';
    this.preco = produto.precoCentavos / 100;
    this.minimo = produto.minimo;
    document.getElementById('form-produto')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  limparProduto(): void {
    this.editandoId = undefined;
    this.nome = '';
    this.unidade = '';
    this.preco = null;
    this.minimo = 0;
    this.quantidadeInicial = 0;
  }

  excluirProduto(produto: Produto): void {
    if (!this.auth.usuario()?.administrador || this.operando() || this.estoque.carregando() || this.estoque.erroCarregamento()) return;
    if (!window.confirm(`Excluir ${produto.nome} do catálogo? O histórico e o estoque serão preservados.`)) return;
    void this.executar(async () => {
      await this.estoque.excluirProduto(produto.id);
      if (this.editandoId === produto.id) this.limparProduto();
      if (this.carrinho.some(item => item.produtoId === produto.id)) {
        this.carrinho = this.carrinho.filter(item => item.produtoId !== produto.id);
        this.vendaId = crypto.randomUUID();
      }
      if (this.entradaProdutoId === produto.id) this.entradaProdutoId = null;
      if (this.vendaProdutoId === produto.id) this.vendaProdutoId = null;
    }, 'Produto excluído do catálogo.', true);
  }

  restaurarProduto(produto: Produto): void {
    if (!this.auth.usuario()?.administrador || this.operando() || this.estoque.carregando() || this.estoque.erroCarregamento()) return;
    if (!window.confirm(`Restaurar ${produto.nome} no catálogo?`)) return;
    void this.executar(() => this.estoque.restaurarProduto(produto.id), 'Produto restaurado.', true);
  }

  registrarEntrada(): void {
    void this.executar(async () => {
      await this.estoque.registrarEntrada(this.entradaProdutoId, this.entradaQuantidade);
      this.entradaProdutoId = null;
      this.entradaQuantidade = null;
    }, 'Entrada de estoque registrada.', true);
  }

  adicionarItem(): void {
    void this.executar(() => {
      const produto = this.estoque.produtos().find(p => p.id === this.vendaProdutoId);
      if (!produto) throw new Error('Selecione um produto para a venda.');
      const quantidade = this.vendaQuantidade;
      if (quantidade === null || !Number.isSafeInteger(quantidade) || quantidade <= 0) {
        throw new Error('Informe uma quantidade inteira maior que zero.');
      }
      const existente = this.carrinho.find(i => i.produtoId === produto.id);
      if (existente && existente.precoCentavos !== produto.precoCentavos) {
        throw new Error('O preço mudou. Remova e adicione o produto novamente.');
      }
      const total = (existente?.quantidade ?? 0) + quantidade;
      if (!Number.isSafeInteger(total) || total > produto.quantidade) {
        throw new Error(`Estoque insuficiente para ${produto.nome}.`);
      }
      this.carrinho = existente
        ? this.carrinho.map(i => i.produtoId === produto.id ? { ...i, quantidade: total } : i)
        : [...this.carrinho, { produtoId: produto.id, quantidade, precoCentavos: produto.precoCentavos }];
      this.vendaId = crypto.randomUUID();
      this.vendaProdutoId = null;
      this.vendaQuantidade = 1;
    }, 'Produto adicionado à venda.');
  }

  removerItem(produtoId: number): void {
    this.carrinho = this.carrinho.filter(i => i.produtoId !== produtoId);
    this.vendaId = crypto.randomUUID();
  }

  cancelarCarrinho(): void {
    if (!this.auth.usuario()?.administrador || !this.carrinho.length || this.operando() ||
        this.estoque.carregando() || this.estoque.erroCarregamento()) return;
    if (!window.confirm('Cancelar a venda em andamento? Os itens serão removidos do resumo.')) return;
    this.carrinho = [];
    this.vendaId = crypto.randomUUID();
    this.vendaProdutoId = null;
    this.vendaQuantidade = 1;
    this.erro.set(false);
    this.mensagem.set('Venda em andamento cancelada.');
  }

  finalizarVenda(): void {
    void this.executar(async () => {
      await this.estoque.registrarVenda(this.carrinho, this.vendaId);
      this.carrinho = [];
      this.vendaId = crypto.randomUUID();
    }, 'Venda registrada e estoque atualizado.', true);
  }

  cancelarVenda(id: number): void {
    if (!this.auth.usuario()?.administrador || this.operando() || this.estoque.carregando() || this.estoque.erroCarregamento()) return;
    if (!window.confirm(`Cancelar a venda #${id} e devolver os itens ao estoque?`)) return;
    void this.executar(() => this.estoque.cancelarVenda(id), 'Venda cancelada e estoque atualizado.', true);
  }

  criarUsuario(): void {
    void this.executar(async () => {
      await this.auth.criarUsuario(this.novoUsuario, this.novaSenha, this.novoAdministrador);
      this.novoUsuario = '';
      this.novaSenha = '';
      this.novoAdministrador = false;
    }, 'Usuário criado com sucesso.');
  }

  sair(): void {
    void this.executar(() => this.auth.sair(), 'Sessão encerrada.');
  }

  private async executar(acao: () => void | Promise<void>, sucesso: string, atualizar = false): Promise<void> {
    if (this.operando()) return;
    this.operando.set(true);
    try {
      await acao();
      this.erro.set(false);
      this.mensagem.set(sucesso);
      if (atualizar) {
        try {
          await this.estoque.carregar();
        } catch {
          this.erro.set(true);
          this.mensagem.set('Operação salva, mas não foi possível atualizar os dados. Tente atualizar antes de continuar.');
        }
      }
    } catch (erro) {
      this.erro.set(true);
      this.mensagem.set(mensagemErro(erro));
      if (atualizar && erro instanceof HttpErrorResponse && (erro.status === 0 || erro.status >= 500)) {
        this.estoque.erroCarregamento.set('Não foi possível confirmar a operação. Atualize os dados e verifique o histórico antes de tentar novamente.');
        this.mensagem.set(this.estoque.erroCarregamento());
      } else if (atualizar && erro instanceof HttpErrorResponse && (erro.status === 400 || erro.status === 404)) {
        try {
          await this.estoque.carregar();
        } catch {
          this.mensagem.update(mensagem => mensagem + ' Não foi possível atualizar os dados.');
        }
      }
    } finally {
      this.operando.set(false);
    }
  }
}
