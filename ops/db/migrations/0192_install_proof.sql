-- One secret per installation, made and kept on the person's computer (shared/install-proof.js). Only its hash is here, never the secret.
CREATE TABLE IF NOT EXISTS install_proof (
  install TEXT PRIMARY KEY,
  hash TEXT NOT NULL,        -- sha-256 of the secret
  at TEXT NOT NULL);
