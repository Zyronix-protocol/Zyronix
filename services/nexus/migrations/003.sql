ALTER TABLE deployment ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 1 CHECK (auth_epoch >= 1);
ALTER TABLE challenges ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 1 CHECK (auth_epoch >= 1);
ALTER TABLE sessions ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 1 CHECK (auth_epoch >= 1);
