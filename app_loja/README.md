# AppLoja

## Controle de estoque e vendas

A página inicial permite cadastrar e editar produtos, registrar entradas de estoque e
vendas com vários itens, consultar o histórico e acompanhar alertas e relatórios.
O estoque é reduzido ao finalizar a venda; não é possível vender uma quantidade
maior que a disponível. O estoque baixo é calculado pelo mínimo de cada produto.
O código do produto é gerado automaticamente. A unidade aceita sugestões como
UND, CX e KIT ou outro valor; alterar a unidade não converte as quantidades.
Administradores podem cancelar vendas: as vendas finalizadas permanecem no
histórico, têm seus itens devolvidos ao estoque e saem dos totais e relatórios.
Administradores também podem excluir e restaurar produtos sem apagar seu
histórico. O faturamento diário segue o horário de Brasília e permite consultar
datas anteriores.

O frontend usa a API em `../back_loja`, que armazena os dados no servidor e
exige login. Os dados antigos do armazenamento local não são apagados nem
importados automaticamente. Consulte o [guia da API](../back_loja/README.md)
para configurar o banco, criar o primeiro administrador e iniciar o projeto.

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.2.1.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
