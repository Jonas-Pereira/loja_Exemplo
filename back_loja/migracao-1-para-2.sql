ALTER TABLE produtos ADD COLUMN unidade VARCHAR(20) NULL;
UPDATE loja_controle SET versao = 2 WHERE id = 1 AND versao = 1;
