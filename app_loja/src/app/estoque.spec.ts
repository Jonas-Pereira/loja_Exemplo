import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Auth } from './auth';
import { Estoque } from './estoque';

describe('Estoque', () => {
  let estoque: Estoque;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    estoque = TestBed.inject(Estoque);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('carrega o estoque e calcula os alertas a partir da API', async () => {
    const carregamento = estoque.carregar();
    http.expectOne('/api/estoque').flush({
      produtos: [
        { id: 1, nome: 'Camisa', unidade: 'UND', excluidoEm: null, precoCentavos: 1250, quantidade: 2, minimo: 2 },
        { id: 2, nome: 'Antigo', unidade: 'UND', excluidoEm: '2026-01-01T00:00:00.000Z', precoCentavos: 100, quantidade: 0, minimo: 1 },
      ],
      entradas: [], vendas: [],
    });
    await carregamento;
    expect(estoque.estoqueBaixo().map(p => p.nome)).toEqual(['Camisa']);
    expect(estoque.produtosExcluidos().map(p => p.nome)).toEqual(['Antigo']);
  });

  it('envia a unidade no cadastro e preserva unidade não informada na edição', async () => {
    const cadastro = estoque.salvarProduto(' Camisa ', ' KIT ', 12.5, 1, 2);
    const post = http.expectOne('/api/estoque/produtos');
    expect(post.request.body).toEqual({ nome: 'Camisa', unidade: 'KIT', precoCentavos: 1250, minimo: 1, quantidade: 2 });
    post.flush(null);
    await cadastro;

    const edicao = estoque.salvarProduto('Camisa', '', 12.5, 1, null, 1);
    const put = http.expectOne('/api/estoque/produtos/1');
    expect(put.request.body.unidade).toBeNull();
    put.flush(null);
    await edicao;
    await expect(estoque.salvarProduto('Camisa', '  ', 12.5, 1, 2)).rejects.toThrow('Informe uma unidade');
  });

  it('envia uma venda com vários produtos sem alterar o estado local antecipadamente', async () => {
    const itens = [{ produtoId: 1, quantidade: 2, precoCentavos: 1250 }, { produtoId: 2, quantidade: 1, precoCentavos: 2000 }];
    const venda = estoque.registrarVenda(itens, 'id-da-operacao');
    const request = http.expectOne('/api/estoque/vendas');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ operacaoId: 'id-da-operacao', itens });
    expect(estoque.vendas()).toHaveLength(0);
    request.flush(null);
    await venda;
  });

  it('expõe falhas de carregamento e encerra sessões expiradas', async () => {
    const auth = TestBed.inject(Auth);
    auth.usuario.set({ id: 1, usuario: 'teste', administrador: false });
    const carregamento = estoque.carregar();
    http.expectOne('/api/estoque').flush({ message: 'Sessão expirada.' }, { status: 401, statusText: 'Unauthorized' });
    await expect(carregamento).rejects.toBeTruthy();
    expect(auth.usuario()).toBeNull();
    expect(estoque.erroCarregamento()).toBe('Sessão expirada.');
  });

  it('não apaga dados anteriormente salvos no navegador', async () => {
    const chave = 'app-loja-estoque-v1';
    const anterior = localStorage.getItem(chave);
    try {
      localStorage.setItem(chave, 'dados antigos');
      const carregamento = estoque.carregar();
      http.expectOne('/api/estoque').flush({ produtos: [], vendas: [], entradas: [] });
      await carregamento;
      expect(localStorage.getItem(chave)).toBe('dados antigos');
    } finally {
      if (anterior === null) localStorage.removeItem(chave);
      else localStorage.setItem(chave, anterior);
    }
  });
});
