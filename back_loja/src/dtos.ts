import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

export class CredenciaisDto {
  @IsString() @Matches(/^[a-zA-Z0-9._-]{3,50}$/)
  usuario!: string;

  @IsString() @MinLength(12) @MaxLength(72)
  senha!: string;
}

export class NovoUsuarioDto extends CredenciaisDto {
  @IsBoolean()
  administrador!: boolean;
}

export class ProdutoDto {
  @IsString() @MinLength(1) @MaxLength(100)
  nome!: string;

  @ValidateIf((_objeto, valor: unknown) => valor !== null)
  @IsString() @MinLength(1) @MaxLength(20)
  unidade!: string | null;

  @IsInt() @Min(0) @Max(1_000_000_000)
  precoCentavos!: number;

  @IsInt() @Min(0) @Max(1_000_000)
  minimo!: number;
}

export class NovoProdutoDto extends ProdutoDto {
  @IsInt() @Min(0) @Max(1_000_000)
  quantidade!: number;
}

export class EntradaDto {
  @IsInt() @Min(1) @Max(4_294_967_295)
  produtoId!: number;

  @IsInt() @Min(1) @Max(1_000_000)
  quantidade!: number;
}

export class ItemVendaDto extends EntradaDto {
  @IsInt() @Min(0) @Max(1_000_000_000)
  precoCentavos!: number;
}

export class VendaDto {
  @IsUUID('4')
  operacaoId!: string;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => ItemVendaDto)
  itens!: ItemVendaDto[];
}
