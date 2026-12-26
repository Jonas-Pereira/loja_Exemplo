import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    TestBed.inject(HttpTestingController).expectOne('/api/auth/sessao')
      .flush({ message: 'Faça login' }, { status: 401, statusText: 'Unauthorized' });
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the router outlet', async () => {
    const fixture = TestBed.createComponent(App);
    TestBed.inject(HttpTestingController).expectOne('/api/auth/sessao')
      .flush({ id: 1, usuario: 'admin', administrador: true });
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('router-outlet')).toBeTruthy();
  });

  it('shows login errors and allows retrying', async () => {
    const fixture = TestBed.createComponent(App);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/auth/sessao')
      .flush({ message: 'Faça login' }, { status: 401, statusText: 'Unauthorized' });
    await fixture.whenStable();
    const app = fixture.componentInstance;
    app.usuario = 'teste';
    app.senha = 'senha-incorreta';
    const tentativa = app.entrar();
    http.expectOne('/api/auth/login')
      .flush({ message: 'Usuário ou senha inválidos.' }, { status: 401, statusText: 'Unauthorized' });
    await tentativa;
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Usuário ou senha inválidos.');
    expect((fixture.nativeElement.querySelector('button') as HTMLButtonElement).disabled).toBe(false);
  });
});
