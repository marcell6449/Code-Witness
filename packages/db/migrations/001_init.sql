DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'code_witness_app') THEN
    CREATE ROLE code_witness_app LOGIN PASSWORD 'code_witness_app_dev';
  END IF;
END $$;

CREATE SEQUENCE IF NOT EXISTS witness_leaf_seq;

CREATE TABLE IF NOT EXISTS anchor_batches (
  id BIGSERIAL PRIMARY KEY,
  tree_size INTEGER NOT NULL CHECK (tree_size > 0),
  merkle_root BYTEA NOT NULL CHECK (octet_length(merkle_root) = 32),
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed')),
  tx_hash TEXT, envelope_xdr TEXT, ledger INTEGER, last_error TEXT,  -- guardar el XDR: el RPC de testnet retiene 120960 ledgers (~7 días)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS anchor_batch_leaves (
  batch_id BIGINT NOT NULL REFERENCES anchor_batches(id),
  leaf_index INTEGER NOT NULL CHECK (leaf_index >= 0),
  global_seq BIGINT NOT NULL UNIQUE,
  source_table TEXT NOT NULL CHECK (source_table IN ('memory_entries','execution_receipts')),
  row_id BIGINT NOT NULL,
  leaf_hash BYTEA NOT NULL CHECK (octet_length(leaf_hash) = 32),
  PRIMARY KEY (batch_id, leaf_index)
);

CREATE TABLE IF NOT EXISTS skill_policies (
  id BIGSERIAL PRIMARY KEY,
  escrow_id TEXT NOT NULL, skill_id TEXT NOT NULL, skill_markdown TEXT NOT NULL,
  policy_yaml JSONB NOT NULL,
  skill_policy_hash BYTEA NOT NULL CHECK (octet_length(skill_policy_hash) = 32),
  signed_payload BYTEA NOT NULL,
  treasury_account TEXT NOT NULL, control_pubkey TEXT NOT NULL,
  signature BYTEA NOT NULL CHECK (octet_length(signature) = 64),
  issued_at TIMESTAMPTZ NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_active ON skill_policies (escrow_id) WHERE active;

CREATE TABLE IF NOT EXISTS memory_entries (
  id BIGSERIAL PRIMARY KEY,
  stream_id TEXT NOT NULL, seq BIGINT NOT NULL,
  global_seq BIGINT UNIQUE NOT NULL DEFAULT nextval('witness_leaf_seq'),
  escrow_id TEXT NOT NULL, milestone_index INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('intent','tool_call','tool_output','decision','evidence')),
  payload JSONB NOT NULL, canonical_payload BYTEA NOT NULL,
  salt BYTEA NOT NULL CHECK (octet_length(salt) = 32),
  prev_hash BYTEA NOT NULL CHECK (octet_length(prev_hash) = 32),
  entry_hash BYTEA UNIQUE NOT NULL CHECK (octet_length(entry_hash) = 32),
  signature BYTEA NOT NULL CHECK (octet_length(signature) = 64),
  signer_pubkey TEXT NOT NULL,
  batch_id BIGINT REFERENCES anchor_batches(id), leaf_index INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (stream_id, seq)
);

CREATE TABLE IF NOT EXISTS execution_receipts (
  id BIGSERIAL PRIMARY KEY,
  global_seq BIGINT UNIQUE NOT NULL DEFAULT nextval('witness_leaf_seq'),
  kind TEXT NOT NULL CHECK (kind IN ('antifraud','human_approval')),
  escrow_id TEXT NOT NULL, milestone_index INTEGER NOT NULL,
  receiver TEXT NOT NULL, amount TEXT NOT NULL,
  invoice_hash BYTEA NOT NULL CHECK (octet_length(invoice_hash) = 32),
  milestone_nonce BYTEA NOT NULL CHECK (octet_length(milestone_nonce) = 32),
  skill_policy_hash BYTEA NOT NULL CHECK (octet_length(skill_policy_hash) = 32),
  result TEXT NOT NULL CHECK (result IN ('approved','rejected')),
  payload JSONB NOT NULL, canonical_payload BYTEA NOT NULL,
  salt BYTEA NOT NULL CHECK (octet_length(salt) = 32),
  receipt_hash BYTEA UNIQUE NOT NULL CHECK (octet_length(receipt_hash) = 32),
  issuer_pubkey TEXT NOT NULL,
  signature BYTEA NOT NULL CHECK (octet_length(signature) = 64),
  issued_at TIMESTAMPTZ NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
  reserved_at TIMESTAMPTZ, consumed_at TIMESTAMPTZ,
  batch_id BIGINT REFERENCES anchor_batches(id), leaf_index INTEGER
);

CREATE TABLE IF NOT EXISTS milestone_nonces (
  escrow_id TEXT NOT NULL, milestone_index INTEGER NOT NULL,
  nonce BYTEA NOT NULL UNIQUE CHECK (octet_length(nonce) = 32),
  invoice_hash BYTEA NOT NULL CHECK (octet_length(invoice_hash) = 32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reserved_at TIMESTAMPTZ, consumed_at TIMESTAMPTZ,
  PRIMARY KEY (escrow_id, milestone_index)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  action TEXT NOT NULL, entry_ids BIGINT[] NOT NULL,   -- insertar con $n::bigint[]
  result TEXT NOT NULL CHECK (result IN ('approved','blocked')),
  failures JSONB NOT NULL DEFAULT '[]',
  escrow_id TEXT NOT NULL, milestone_index INTEGER NOT NULL,
  merkle_root BYTEA
);

CREATE TABLE IF NOT EXISTS escrow_actions (
  id BIGSERIAL PRIMARY KEY,
  escrow_id TEXT NOT NULL, milestone_index INTEGER NOT NULL,
  action TEXT NOT NULL, unsigned_xdr TEXT, signed_xdr TEXT, tx_hash TEXT,
  status TEXT NOT NULL, gate_audit_id BIGINT REFERENCES audit_logs(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chain_head (
  stream_id TEXT PRIMARY KEY,
  last_seq BIGINT NOT NULL DEFAULT 0,
  last_hash BYTEA NOT NULL DEFAULT decode(repeat('00', 32), 'hex') CHECK (octet_length(last_hash) = 32)
);

-- Append-only: los argumentos del trigger son las únicas columnas modificables
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_NARGS > 0 THEN
    IF (to_jsonb(NEW) - TG_ARGV) = (to_jsonb(OLD) - TG_ARGV) THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'append-only: % en %', TG_OP, TG_TABLE_NAME;
END $$;

CREATE OR REPLACE TRIGGER trg_memory_append BEFORE UPDATE OR DELETE ON memory_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation('batch_id', 'leaf_index');
CREATE OR REPLACE TRIGGER trg_receipts_append BEFORE UPDATE OR DELETE ON execution_receipts
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation('reserved_at', 'consumed_at', 'batch_id', 'leaf_index');
CREATE OR REPLACE TRIGGER trg_audit_append BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE OR REPLACE TRIGGER trg_leaves_append BEFORE UPDATE OR DELETE ON anchor_batch_leaves
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Marcas de una sola vez: lo ya asignado no se revierte ni cambia
CREATE OR REPLACE FUNCTION forbid_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); c text;
BEGIN
  FOREACH c IN ARRAY ARRAY['batch_id', 'leaf_index', 'consumed_at'] LOOP
    IF o ->> c IS NOT NULL AND (n -> c) IS DISTINCT FROM (o -> c) THEN
      RAISE EXCEPTION 'no reversible: % en %', c, TG_TABLE_NAME;
    END IF;
  END LOOP;
  IF o ->> 'consumed_at' IS NOT NULL AND (n -> 'reserved_at') IS DISTINCT FROM (o -> 'reserved_at') THEN
    RAISE EXCEPTION 'reserved_at fijo tras consumir en %', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE TRIGGER trg_memory_once BEFORE UPDATE ON memory_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_rewrite();
CREATE OR REPLACE TRIGGER trg_receipts_once BEFORE UPDATE ON execution_receipts
  FOR EACH ROW EXECUTE FUNCTION forbid_rewrite();
CREATE OR REPLACE TRIGGER trg_nonces_once BEFORE UPDATE ON milestone_nonces
  FOR EACH ROW EXECUTE FUNCTION forbid_rewrite();

-- payload y kind frente a canonical_payload se comprueban en G3 (requiere RFC 8785)
CREATE OR REPLACE VIEW v_chain_audit AS
WITH m AS (
  SELECT id, stream_id, seq, batch_id, entry_hash,
    seq = row_number() OVER w AS seq_ok,
    prev_hash = COALESCE(lag(entry_hash) OVER w, decode(repeat('00', 32), 'hex')) AS link_ok,
    entry_hash = sha256(prev_hash || salt || canonical_payload) AS hash_ok,
    stream_id = escrow_id || ':m' || milestone_index::text AS context_ok,
    lead(id) OVER w IS NULL AS is_last
  FROM memory_entries
  WINDOW w AS (PARTITION BY stream_id ORDER BY seq)
)
SELECT m.id, m.stream_id, m.seq, m.batch_id, m.seq_ok, m.link_ok, m.hash_ok, m.context_ok,
  CASE WHEN m.is_last THEN COALESCE(h.last_seq = m.seq AND h.last_hash = m.entry_hash, false) ELSE true END AS head_ok
FROM m LEFT JOIN chain_head h ON h.stream_id = m.stream_id
UNION ALL
SELECT NULL, h.stream_id, NULL, NULL, true, true, true, true, false  -- stream vaciado
FROM chain_head h
WHERE h.last_seq > 0 AND NOT EXISTS (SELECT 1 FROM memory_entries e WHERE e.stream_id = h.stream_id);

GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO code_witness_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO code_witness_app;
DO $$ BEGIN
  IF to_regclass('public._schema_migrations') IS NOT NULL THEN
    REVOKE INSERT, UPDATE ON public._schema_migrations FROM code_witness_app;
  END IF;
END $$;
