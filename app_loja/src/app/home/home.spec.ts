import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NavigationEnd, Router } from '@angular/router';
import { filter, firstValueFrom, timeout } from 'rxjs';
import { vi } from 'vitest';

import { appConfig } from '../app.config';
import { Auth } from '../auth';
import { Home } from './home';

describe('Home', () => {
  let component: Home;
  let fixture: ComponentFixture<Home>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [Home],
      providers: [...appConfig.providers, provideHttpClientTesting()],
    }).compileComponents();

    fixture = TestBed.createComponent(Home);
    component = fixture.componentInstance;
    TestBed.inject(HttpTestingController).expectOne('/api/estoque').flush({ produtos: [], vendas: [], entradas: [] });
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('exibe o código e a unidade e permite editar a unidade de um produto antigo', async () => {
    const http = TestBed.inject(HttpTestingController);
    const carregamento = component.estoque.carregar();
    http.expectOne('/api/estoque').flush({
      produtos: [{ id: 7, nome: 'Camisa', unidade: null, excluidoEm: null, precoCentavos: 1250, quantidade: 2, minimo: 1 }],
      vendas: [], entradas: [],
    });
    await carregamento;
    fixture.detectChanges();
    const tabela = fixture.nativeElement.querySelector('#produtos table') as HTMLTableElement;
    expect(tabela.textContent).toContain('7');
    expect(tabela.textContent).toContain('Não informada');
    (fixture.nativeElement.querySelector('#form-produto') as HTMLElement).scrollIntoView = () => {};
    component.editarProduto(component.estoque.produtos()[0]);
    component.unidade = 'CX';
    component.salvarProduto();
    const request = http.expectOne('/api/estoque/produtos/7');
    expect(request.request.body.unidade).toBe('CX');
    request.flush(null);
    await new Promise(resolve => setTimeout(resolve, 0));
    http.expectOne('/api/estoque').flush({ produtos: [], vendas: [], entradas: [] });
    await fixture.whenStable();
  });

  it('pesquisa, exclui e restaura produtos sem perder suas quantidades', async () => {
    const http = TestBed.inject(HttpTestingController);
    const auth = TestBed.inject(Auth);
    const produto = { id: 42, nome: 'Camisa', unidade: 'UND', excluidoEm: null, precoCentavos: 1250, quantidade: 3, minimo: 1 };
    const dados = { produtos: [produto], vendas: [], entradas: [] };
    const carregamento = component.estoque.carregar();
    http.expectOne('/api/estoque').flush(dados);
    await carregamento;
    component.buscaProduto.set('42');
    expect(component.produtosConsultados().map(p => p.nome)).toEqual(['Camisa']);
    component.buscaProduto.set('outro');
    expect(component.produtosConsultados()).toHaveLength(0);
    component.buscaProduto.set('cam');
    auth.usuario.set({ id: 2, usuario: 'operador', administrador: false });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#produtos').textContent).not.toContain('Excluir');
    component.excluirProduto(produto);
    http.expectNone('/api/estoque/produtos/42');

    auth.usuario.set({ id: 1, usuario: 'admin', administrador: true });
    const confirmacao = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      component.excluirProduto(produto);
      const exclusao = http.expectOne('/api/estoque/produtos/42');
      expect(exclusao.request.method).toBe('DELETE');
      exclusao.flush(null);
      await new Promise(resolve => setTimeout(resolve, 0));
      const excluido = { ...produto, excluidoEm: '2026-01-01T00:00:00.000Z' };
      http.expectOne('/api/estoque').flush({ ...dados, produtos: [excluido] });
      await new Promise(resolve => setTimeout(resolve, 0));
      await fixture.whenStable();
      expect(component.estoque.produtos()).toHaveLength(0);
      component.mostrarExcluidos.set(true);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#produtos').textContent).toContain('Restaurar');
      component.restaurarProduto(excluido);
      const restauracao = http.expectOne('/api/estoque/produtos/42/restauracao');
      expect(restauracao.request.method).toBe('POST');
      restauracao.flush(null);
      await new Promise(resolve => setTimeout(resolve, 0));
      http.expectOne('/api/estoque').flush(dados);
      await fixture.whenStable();
      expect(component.estoque.produtos()[0].quantidade).toBe(3);
    } finally {
      confirmacao.mockRestore();
    }
  });

  it('vira o faturamento à meia-noite de Brasília e permite consultar dias anteriores', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-04T02:59:59.000Z'));
    const novaFixture = TestBed.createComponent(Home);
    const home = novaFixture.componentInstance;
    try {
      const itens = [{ produtoId: 1, nome: 'Camisa', precoCentavos: 100, quantidade: 1 }];
      const vendas = [
        { id: 1, data: '2026-03-04T02:30:00.000Z', totalCentavos: 100, canceladaEm: null, itens },
        { id: 3, data: '2026-03-04T02:45:00.000Z', totalCentavos: 500, canceladaEm: '2026-03-04T03:10:00.000Z', itens },
      ];
      const http = TestBed.inject(HttpTestingController);
      http.expectOne('/api/estoque').flush({ produtos: [], entradas: [], vendas });
      await Promise.resolve();
      await Promise.resolve();
      expect(home.hoje()).toBe('2026-03-03');
      expect(home.faturamento()).toBe(100);
      expect(home.dataHora('2026-03-04T02:30:00.000Z')).toContain('03/03/2026');
      expect(home.dataHora('2026-03-04T02:30:00.000Z')).toContain('23:30');
      vi.advanceTimersByTime(1000);
      expect(home.hoje()).toBe('2026-03-04');
      expect(home.faturamento()).toBe(0);
      http.expectOne('/api/estoque').flush({
        produtos: [], entradas: [], vendas: [...vendas,
          { id: 2, data: '2026-03-04T03:00:00.000Z', totalCentavos: 200, canceladaEm: null, itens }],
      });
      await Promise.resolve();
      await Promise.resolve();
      expect(home.faturamento()).toBe(200);
      novaFixture.detectChanges();
      const campoData = novaFixture.nativeElement.querySelector('input[type="date"]') as HTMLInputElement;
      campoData.value = '2026-03-03';
      campoData.dispatchEvent(new Event('input'));
      novaFixture.detectChanges();
      expect(home.faturamentoConsultado()).toBe(100);
      expect(home.relatorio()[0].total).toBe(100);
    } finally {
      novaFixture.destroy();
      vi.useRealTimers();
    }
  });

  it('limpa o carrinho somente após confirmação de um administrador', () => {
    const confirmacao = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try {
      component.carrinho = [{ produtoId: 1, quantidade: 2, precoCentavos: 100 }];
      TestBed.inject(Auth).usuario.set({ id: 2, usuario: 'operador', administrador: false });
      component.cancelarCarrinho();
      expect(confirmacao).not.toHaveBeenCalled();
      expect(component.carrinho).toHaveLength(1);

      TestBed.inject(Auth).usuario.set({ id: 1, usuario: 'admin', administrador: true });
      component.cancelarCarrinho();
      expect(component.carrinho).toHaveLength(1);
      confirmacao.mockReturnValue(true);
      component.cancelarCarrinho();
      expect(component.carrinho).toHaveLength(0);
    } finally {
      confirmacao.mockRestore();
    }
  });

  it('cancela venda por administrador e exclui vendas canceladas dos totais', async () => {
    const http = TestBed.inject(HttpTestingController);
    const auth = TestBed.inject(Auth);
    const produto = { id: 1, nome: 'Camisa', unidade: 'UND', excluidoEm: null, precoCentavos: 100, quantidade: 3, minimo: 1 };
    const venda = { id: 5, data: '2026-01-01T10:00:00.000Z', canceladaEm: null, totalCentavos: 200,
      itens: [{ produtoId: 1, nome: 'Camisa', precoCentavos: 100, quantidade: 2 }] };
    const dados = { produtos: [produto], vendas: [venda], entradas: [] };
    const carregamento = component.estoque.carregar();
    http.expectOne('/api/estoque').flush(dados);
    await carregamento;
    auth.usuario.set({ id: 2, usuario: 'operador', administrador: false });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Cancelar venda');
    component.cancelarVenda(5);
    http.expectNone('/api/estoque/vendas/5/cancelamento');

    auth.usuario.set({ id: 1, usuario: 'admin', administrador: true });
    fixture.detectChanges();
    const confirmacao = vi.spyOn(window, 'confirm').mockReturnValue(true);
    try {
      const botao = [...fixture.nativeElement.querySelectorAll('#historico button') as NodeListOf<HTMLButtonElement>]
        .find(item => item.textContent?.includes('Cancelar venda'));
      expect(botao).toBeTruthy();
      botao!.click();
      const cancelamento = http.expectOne('/api/estoque/vendas/5/cancelamento');
      expect(cancelamento.request.method).toBe('POST');
      cancelamento.flush(null);
      await new Promise(resolve => setTimeout(resolve, 0));
      http.expectOne('/api/estoque').flush({
        ...dados, produtos: [{ ...produto, quantidade: 5 }],
        vendas: [{ ...venda, canceladaEm: '2026-01-02T10:00:00.000Z' }],
      });
      await fixture.whenStable();
      fixture.detectChanges();
      expect(component.faturamento()).toBe(0);
      expect(component.relatorio()).toHaveLength(0);
      expect(fixture.nativeElement.querySelector('#historico').textContent).toContain('Cancelada em');
      expect(fixture.nativeElement.querySelector('#historico').textContent).toContain('Venda #5');
      expect(fixture.nativeElement.querySelector('#historico').textContent).not.toContain('Cancelar venda');
    } finally {
      confirmacao.mockRestore();
    }
  });

  it('updates the interface after creating a user', async () => {
    TestBed.inject(Auth).usuario.set({ id: 1, usuario: 'admin', administrador: true });
    component.novoUsuario = 'operador';
    component.novaSenha = 'senha-segura-123';
    fixture.detectChanges();

    const form = fixture.nativeElement.querySelector('#usuarios form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    const botao = form.querySelector('button') as HTMLButtonElement;
    expect(botao.disabled).toBe(true);

    TestBed.inject(HttpTestingController).expectOne('/api/auth/usuarios').flush({
      id: 2, usuario: 'operador', administrador: false,
    });
    await new Promise(resolve => setTimeout(resolve, 0));
    await fixture.whenStable();
    expect(botao.disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Usuário criado com sucesso.');
  });

  it('navigates to each menu section', async () => {
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/home');
    fixture.detectChanges();

    const links = fixture.nativeElement.querySelectorAll('nav a') as NodeListOf<HTMLAnchorElement>;
    const fragments = ['inicio', 'produtos', 'vendas', 'historico'];
    expect(links.length).toBe(fragments.length);

    for (const [index, fragment] of fragments.entries()) {
      expect(links[index].getAttribute('href')).toBe(`/home#${fragment}`);
      expect(fixture.nativeElement.querySelector(`#${fragment}`)).toBeTruthy();
      const navigation = firstValueFrom(router.events.pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        timeout(2000),
      ));
      links[index].click();
      await navigation;
      expect(router.url).toBe(`/home#${fragment}`);
    }

    const navigation = firstValueFrom(router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      timeout(2000),
    ));
    links[links.length - 1].click();
    await navigation;
    expect(router.url).toBe('/home#historico');
  });
});
