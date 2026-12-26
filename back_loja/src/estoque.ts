import { BadRequestException, Body, Controller, Delete, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { Database, erroMysql } from './database';
import { EntradaDto, NovoProdutoDto, ProdutoDto, VendaDto } from './dtos';
import { AdminGuard, SessionGuard } from './auth';

interface Produto extends RowDataPacket {
  id: number;
  nome: string;
  unidade: string | null;
  excluidoEm: string | null;
  precoCentavos: number;
  quantidade: number;
  minimo: number;
}

interface ItemAnterior extends RowDataPacket {
  produtoId: number;
  quantidade: number;
  precoCentavos: number;
}

interface VendaParaCancelamento extends RowDataPacket {
  canceladaEm: string | null;
}

interface ItemParaCancelamento extends RowDataPacket {
  produtoId: number;
  quantidade: number;
}

@Injectable()
export class EstoqueService {
  constructor(private readonly database: Database) {}

  private async produto(conexao: PoolConnection, id: number, incluirExcluido = false): Promise<Produto> {
    const [linhas] = await conexao.execute<Produto[]>(`
      SELECT id, nome, unidade, excluido_em AS excluidoEm, preco_centavos AS precoCentavos, quantidade, minimo
      FROM produtos WHERE id = ? FOR UPDATE
    `, [id]);
    if (!linhas[0] || (!incluirExcluido && linhas[0].excluidoEm !== null)) {
      throw new NotFoundException('Produto não encontrado ou excluído.');
    }
    return linhas[0];
  }

  async dados(): Promise<object> {
    return this.database.transaction(async conexao => {
      const [produtos] = await conexao.query<RowDataPacket[]>(`
        SELECT id, nome, unidade, excluido_em AS excluidoEm, preco_centavos AS precoCentavos, quantidade, minimo FROM produtos ORDER BY id
      `);
      const [entradas] = await conexao.query<RowDataPacket[]>(`
        SELECT id, data, produto_id AS produtoId, nome, quantidade FROM entradas ORDER BY id
      `);
      const [vendas] = await conexao.query<RowDataPacket[]>(`
        SELECT id, data, total_centavos AS totalCentavos, cancelada_em AS canceladaEm FROM vendas ORDER BY id
      `);
      const [itens] = await conexao.query<RowDataPacket[]>(`
        SELECT venda_id AS vendaId, produto_id AS produtoId, nome, preco_centavos AS precoCentavos, quantidade
        FROM itens_venda ORDER BY venda_id, produto_id
      `);
      const itensPorVenda = new Map<number, object[]>();
      for (const { vendaId, ...item } of itens) {
        const lista = itensPorVenda.get(vendaId) ?? [];
        lista.push(item);
        itensPorVenda.set(vendaId, lista);
      }
      return { produtos, entradas, vendas: vendas.map(v => ({ ...v, itens: itensPorVenda.get(v['id']) ?? [] })) };
    });
  }

  async salvarProduto(dto: NovoProdutoDto | ProdutoDto, id?: number): Promise<void> {
    const nome = dto.nome.trim();
    if (!nome) throw new BadRequestException('Informe o nome do produto.');
    const unidade = dto.unidade === null ? null : dto.unidade.trim();
    if (unidade === '' || (id === undefined && unidade === null)) {
      throw new BadRequestException('Informe a unidade do produto.');
    }
    const chave = nome.toLocaleLowerCase('pt-BR');
    try {
      await this.database.transaction(async conexao => {
        if (id !== undefined) {
          await this.produto(conexao, id);
          await conexao.execute('UPDATE produtos SET nome = ?, nome_chave = ?, unidade = ?, preco_centavos = ?, minimo = ? WHERE id = ?',
            [nome, chave, unidade, dto.precoCentavos, dto.minimo, id]);
        } else {
          if (!('quantidade' in dto)) throw new BadRequestException('Informe o estoque inicial.');
          const [resultado] = await conexao.execute<ResultSetHeader>(`
            INSERT INTO produtos(nome, nome_chave, unidade, preco_centavos, quantidade, minimo) VALUES (?, ?, ?, ?, ?, ?)
          `, [nome, chave, unidade, dto.precoCentavos, dto.quantidade, dto.minimo]);
          if (dto.quantidade > 0) await this.inserirEntrada(conexao, resultado.insertId, nome, dto.quantidade);
        }
      });
    } catch (error) {
      if (erroMysql(error, 'ER_DUP_ENTRY')) throw new BadRequestException('Já existe um produto com esse nome, inclusive entre os excluídos.');
      throw error;
    }
  }

  async alterarExclusao(id: number, excluir: boolean): Promise<void> {
    await this.database.transaction(async conexao => {
      const produto = await this.produto(conexao, id, true);
      if (excluir === (produto.excluidoEm !== null)) return;
      await conexao.execute('UPDATE produtos SET excluido_em = ? WHERE id = ?',
        [excluir ? new Date().toISOString() : null, id]);
    });
  }

  async registrarEntrada(dto: EntradaDto): Promise<void> {
    await this.database.transaction(async conexao => {
      const produto = await this.produto(conexao, dto.produtoId);
      if (produto.quantidade + dto.quantidade > 1_000_000) throw new BadRequestException('Quantidade de estoque excede o limite.');
      await conexao.execute('UPDATE produtos SET quantidade = quantidade + ? WHERE id = ?', [dto.quantidade, produto.id]);
      await this.inserirEntrada(conexao, produto.id, produto.nome, dto.quantidade);
    });
  }

  async registrarVenda(dto: VendaDto): Promise<void> {
    const quantidades = new Map<number, { quantidade: number; precoCentavos: number }>();
    for (const item of dto.itens) {
      const anterior = quantidades.get(item.produtoId);
      if (anterior && anterior.precoCentavos !== item.precoCentavos) {
        throw new BadRequestException('Preços inconsistentes para o mesmo produto.');
      }
      const quantidade = (anterior?.quantidade ?? 0) + item.quantidade;
      if (quantidade > 1_000_000) throw new BadRequestException('Quantidade da venda excede o limite.');
      quantidades.set(item.produtoId, { quantidade, precoCentavos: item.precoCentavos });
    }
    await this.database.transaction(async conexao => {
      let vendaId: number;
      try {
        const [venda] = await conexao.execute<ResultSetHeader>(
          'INSERT INTO vendas(operacao_id, data, total_centavos) VALUES (?, ?, 0)',
          [dto.operacaoId, new Date().toISOString()],
        );
        vendaId = venda.insertId;
      } catch (error) {
        if (!erroMysql(error, 'ER_DUP_ENTRY')) throw error;
        const [existentes] = await conexao.execute<RowDataPacket[]>(
          'SELECT id FROM vendas WHERE operacao_id = ? FOR UPDATE', [dto.operacaoId],
        );
        if (!existentes[0]) throw new Error('Venda existente não encontrada.');
        const [anteriores] = await conexao.execute<ItemAnterior[]>(`
          SELECT produto_id AS produtoId, quantidade, preco_centavos AS precoCentavos
          FROM itens_venda WHERE venda_id = ? FOR UPDATE
        `, [existentes[0]['id']]);
        if (anteriores.length !== quantidades.size || anteriores.some(item => {
          const atual = quantidades.get(item.produtoId);
          return !atual || atual.quantidade !== item.quantidade || atual.precoCentavos !== item.precoCentavos;
        })) throw new BadRequestException('Esta operação já foi usada para outra venda.');
        return;
      }
      const itens: { produto: Produto; quantidade: number }[] = [];
      for (const [id, dados] of [...quantidades].sort(([a], [b]) => a - b)) {
        const produto = await this.produto(conexao, id);
        if (produto.precoCentavos !== dados.precoCentavos) throw new BadRequestException(`O preço de ${produto.nome} foi alterado. Remova e adicione o item novamente.`);
        if (produto.quantidade < dados.quantidade) throw new BadRequestException(`Estoque insuficiente para ${produto.nome}.`);
        itens.push({ produto, quantidade: dados.quantidade });
      }
      const total = itens.reduce((soma, item) => soma + item.produto.precoCentavos * item.quantidade, 0);
      if (!Number.isSafeInteger(total)) throw new BadRequestException('Valor total da venda muito grande.');
      await conexao.execute('UPDATE vendas SET total_centavos = ? WHERE id = ?', [total, vendaId]);
      for (const { produto, quantidade } of itens) {
        await conexao.execute(`
          INSERT INTO itens_venda(venda_id, produto_id, nome, preco_centavos, quantidade) VALUES (?, ?, ?, ?, ?)
        `, [vendaId, produto.id, produto.nome, produto.precoCentavos, quantidade]);
        await conexao.execute('UPDATE produtos SET quantidade = quantidade - ? WHERE id = ?', [quantidade, produto.id]);
      }
    });
  }

  async cancelarVenda(id: number): Promise<void> {
    await this.database.transaction(async conexao => {
      const [vendas] = await conexao.execute<VendaParaCancelamento[]>(
        'SELECT id, cancelada_em AS canceladaEm FROM vendas WHERE id = ? FOR UPDATE', [id],
      );
      if (!vendas[0]) throw new NotFoundException('Venda não encontrada.');
      if (vendas[0].canceladaEm !== null) return;

      const [itens] = await conexao.execute<ItemParaCancelamento[]>(
        'SELECT produto_id AS produtoId, quantidade FROM itens_venda WHERE venda_id = ? ORDER BY produto_id', [id],
      );
      if (!itens.length) throw new Error('Venda sem itens não pode ser cancelada.');
      for (const item of itens) {
        const produto = await this.produto(conexao, item.produtoId, true);
        if (produto.quantidade + item.quantidade > 1_000_000) {
          throw new BadRequestException(`A devolução de ${produto.nome} excederia o limite de estoque.`);
        }
        await conexao.execute('UPDATE produtos SET quantidade = quantidade + ?, excluido_em = NULL WHERE id = ?',
          [item.quantidade, produto.id]);
      }
      await conexao.execute('UPDATE vendas SET cancelada_em = ? WHERE id = ?', [new Date().toISOString(), id]);
    });
  }

  private async inserirEntrada(conexao: PoolConnection, id: number, nome: string, quantidade: number): Promise<void> {
    await conexao.execute('INSERT INTO entradas(data, produto_id, nome, quantidade) VALUES (?, ?, ?, ?)',
      [new Date().toISOString(), id, nome, quantidade]);
  }
}

@Controller('estoque')
@UseGuards(SessionGuard)
export class EstoqueController {
  constructor(private readonly estoque: EstoqueService) {}

  @Get()
  dados(): Promise<object> {
    return this.estoque.dados();
  }

  @Post('produtos')
  criar(@Body() dto: NovoProdutoDto): Promise<void> {
    return this.estoque.salvarProduto(dto);
  }

  @Put('produtos/:id')
  editar(@Param('id', ParseIntPipe) id: number, @Body() dto: ProdutoDto): Promise<void> {
    return this.estoque.salvarProduto(dto, id);
  }

  @Delete('produtos/:id')
  @UseGuards(AdminGuard)
  excluir(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.estoque.alterarExclusao(id, true);
  }

  @Post('produtos/:id/restauracao')
  @UseGuards(AdminGuard)
  restaurar(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.estoque.alterarExclusao(id, false);
  }

  @Post('entradas')
  entrada(@Body() dto: EntradaDto): Promise<void> {
    return this.estoque.registrarEntrada(dto);
  }

  @Post('vendas')
  venda(@Body() dto: VendaDto): Promise<void> {
    return this.estoque.registrarVenda(dto);
  }

  @Post('vendas/:id/cancelamento')
  @UseGuards(AdminGuard)
  cancelar(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.estoque.cancelarVenda(id);
  }
}
