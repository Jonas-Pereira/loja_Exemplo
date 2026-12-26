ALTER TABLE produtos ADD COLUMN excluido_em VARCHAR(24) CHARACTER SET ascii NULL;
UPDATE loja_controle SET versao = 4 WHERE id = 1 AND versao = 3;
