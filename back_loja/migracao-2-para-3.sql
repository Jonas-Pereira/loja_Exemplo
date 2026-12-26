ALTER TABLE vendas ADD COLUMN cancelada_em VARCHAR(24) CHARACTER SET ascii NULL;
UPDATE loja_controle SET versao = 3 WHERE id = 1 AND versao = 2;
