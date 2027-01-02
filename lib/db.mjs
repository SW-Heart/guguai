import { AGENT_SCHEMA_SQL } from '../repositories/agent-sessions.mjs';
import { MODEL_EXPERIENCE_SCHEMA_SQL } from '../repositories/model-experience.mjs';
import { API_PLATFORM_SCHEMA_SQL } from '../repositories/api-platform.mjs';
import { initialModelDescription } from './model-descriptions.mjs';
import { VIDEO_MODEL_IDS, valueVideoDescription } from './video-capabilities.mjs';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { ensureTrialPasses } from './trial-passes.mjs';
import { fileURLToPath } from 'node:url';

export const SCHEMA_VERSION = 1;
export const SCHEMA_MIN_ROLLBACK_VERSION = 1;
const SCHEMA_BASELINE = 'r2-only-v1';

const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveDataDir(env = process.env) {
  return env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(projectDir, 'data');
}

export function resolveDbFile(env = process.env) {
  return path.join(resolveDataDir(env), 'studio.db');
}

const DEFAULT_INVITE_CODES = [];

const DEFAULT_MODEL_CONTROLS = [
  ['gpt-image-2.6', 'image', 1, 1, 0],
  ['gpt-image-2', 'image', 1, 1, 1],
  ['gpt-image-2.5', 'image', 1, 1, 2],
  ['midjourney', 'image', 1, 1, 3],
  ['midjourney-v8.2', 'image', 1, 1, 8],
  ['midjourney-niji-8', 'image', 1, 1, 9],
  ['midjourney-4k', 'image', 1, 1, 10],
  ['nano-banana-2.1', 'image', 1, 1, 4],
  ['nano-banana-3', 'image', 1, 1, 7],
  ['seedream-5.0', 'image', 1, 1, 5],
  ['seedream-5.5', 'image', 1, 1, 6],
  ['grok', 'video', 1, 1, 60],
  ['minimax-h3-15s', 'video', 1, 1, 30],
  ['wan-3.0', 'video', 1, 1, 22],
  ['wan-3.0-value', 'video', 1, 1, 23],
  ['happywan', 'video', 1, 1, 26],
  ['happywan-value', 'video', 1, 1, 32],
  ['kling-4.0', 'video', 1, 1, 24],
  ['kling-4.5', 'video', 1, 1, 33],
  ['kling-4.5-value', 'video', 1, 1, 34],
  ['muse-2.0', 'video', 1, 1, 35],
  ['muse-2.0-value', 'video', 1, 1, 36],
  ['seedance-2.6', 'video', 1, 1, 37],
  ['seedance-2.6-value', 'video', 1, 1, 38],
  ['seedance-2.6-flash', 'video', 1, 1, 39],
  ['seedance-2.6-flash-value', 'video', 1, 1, 41],
  ['seedance-2.5-slow', 'video', 1, 1, 25],
  ['seedance-2.5-flash', 'video', 1, 1, 27],
  ['magi-2', 'video', 1, 1, 28],
  ['seedance-2.5-flash-value', 'video', 1, 1, 29],
  ['magi-2-value', 'video', 1, 1, 31],
  ['seedance-2.0', 'video', 1, 1, 10],
  ['seedance-2.5', 'video', 1, 1, 20],
  ['seedance-2.0-value', 'video', 1, 1, 11],
  ['seedance-2.5-value', 'video', 1, 1, 21],
  ['seedance-2.0-mini', 'video', 1, 1, 13],
  ['seedance-2.0-mini-value', 'video', 1, 1, 15],
  ['seedance-2.0-fast', 'video', 1, 1, 12],
  ['seedance-2.0-fast-value', 'video', 1, 1, 14],
  ['oai', 'video', 1, 1, 40],
  ['veo-31', 'video', 1, 1, 50],
  ['veo', 'video', 1, 0, 90],
];

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version        INTEGER PRIMARY KEY,
  name           TEXT NOT NULL,
  checksum       TEXT NOT NULL,
  applied_at     TEXT NOT NULL,
  rollback_version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id                   TEXT PRIMARY KEY,
  username             TEXT NOT NULL UNIQUE,
  phone_number         TEXT,
  nickname             TEXT,
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL DEFAULT 'user',
  status               TEXT NOT NULL DEFAULT 'active',
  invite_code          TEXT,
  admin_note           TEXT,
  disabled_at          TEXT,
  disabled_by          TEXT,
  updated_at           TEXT,
  credit_balance_micro INTEGER NOT NULL DEFAULT 0,
  credit_held_micro    INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL,
  doc_json             TEXT NOT NULL,
  CHECK (credit_balance_micro >= 0),
  CHECK (credit_held_micro >= 0),
  CHECK (credit_held_micro <= credit_balance_micro)
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash      TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope           TEXT NOT NULL DEFAULT 'user',
  csrf_token_hash TEXT,
  expires_at      TEXT NOT NULL,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS invite_uses (
  code     TEXT PRIMARY KEY,
  user_id  TEXT,
  username TEXT,
  used_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invite_codes (
  code               TEXT PRIMARY KEY,
  enabled            INTEGER NOT NULL DEFAULT 1,
  max_uses           INTEGER NOT NULL,
  used_count         INTEGER NOT NULL DEFAULT 0,
  expires_at         TEXT,
  signup_bonus_micro INTEGER NOT NULL DEFAULT 0,
  note               TEXT,
  created_by         TEXT,
  created_at         TEXT NOT NULL,
  updated_by         TEXT,
  updated_at         TEXT NOT NULL,
  CHECK (enabled IN (0, 1)),
  CHECK (max_uses > 0),
  CHECK (used_count >= 0),
  CHECK (used_count <= max_uses),
  CHECK (signup_bonus_micro >= 0)
);
CREATE INDEX IF NOT EXISTS idx_invite_codes_enabled_time ON invite_codes(enabled, created_at DESC, code);

CREATE TABLE IF NOT EXISTS invite_code_uses (
  id                TEXT PRIMARY KEY,
  code              TEXT NOT NULL REFERENCES invite_codes(code),
  user_id           TEXT NOT NULL REFERENCES users(id),
  username_snapshot TEXT NOT NULL,
  bonus_micro       INTEGER NOT NULL DEFAULT 0,
  used_at           TEXT NOT NULL,
  UNIQUE (code, user_id)
);
CREATE INDEX IF NOT EXISTS idx_invite_code_uses_code_time ON invite_code_uses(code, used_at DESC, id);

CREATE TABLE IF NOT EXISTS credit_entries (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_user_id       TEXT,
  idempotency_key     TEXT NOT NULL,
  type                TEXT NOT NULL,
  reason_code         TEXT,
  note                TEXT,
  external_ref        TEXT,
  amount_micro        INTEGER NOT NULL,
  balance_after_micro INTEGER NOT NULL,
  generation_id       TEXT,
  request_id          TEXT,
  created_at          TEXT NOT NULL,
  doc_json            TEXT NOT NULL,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_credits_user_time ON credit_entries(user_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS billing_holds (
  id             TEXT NOT NULL,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type           TEXT NOT NULL,
  status         TEXT NOT NULL,
  reserved_micro INTEGER NOT NULL,
  charged_micro  INTEGER,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  doc_json       TEXT NOT NULL,
  PRIMARY KEY (user_id, id),
  CHECK (reserved_micro >= 0)
);
CREATE INDEX IF NOT EXISTS idx_holds_user_status ON billing_holds(user_id, status);

CREATE TABLE IF NOT EXISTS llm_usage (
  id            TEXT NOT NULL,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        TEXT,
  model         TEXT,
  input_tokens  INTEGER,
  output_tokens INTEGER,
  charged_micro INTEGER,
  created_at    TEXT NOT NULL,
  doc_json      TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_llm_user_time ON llm_usage(user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_llm_model_time ON llm_usage(model, created_at DESC, id);

CREATE TABLE IF NOT EXISTS generations (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type               TEXT NOT NULL,
  status             TEXT NOT NULL,
  credit_cost        INTEGER NOT NULL DEFAULT 0,
  credit_cost_micro  INTEGER,
  credit_status      TEXT,
  pricing_version    INTEGER,
  pricing_snapshot_json TEXT,
  model_id           TEXT,
  provider           TEXT,
  asset_id           TEXT,
  provider_task_id   TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  doc_json           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gen_user_time ON generations(user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_gen_user_type ON generations(user_id, type, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_gen_pending ON generations(status)
  WHERE status IN ('queued','running');

CREATE TABLE IF NOT EXISTS generation_jobs (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  generation_id  TEXT NOT NULL REFERENCES generations(id) ON DELETE CASCADE,
  kind           TEXT NOT NULL,
  state          TEXT NOT NULL DEFAULT 'pending',
  next_run_at    INTEGER NOT NULL,
  attempt_count  INTEGER NOT NULL DEFAULT 0,
  lease_owner    TEXT,
  lease_token    INTEGER NOT NULL DEFAULT 0,
  lease_until    INTEGER,
  last_error_code TEXT,
  last_error_message TEXT,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (generation_id, kind),
  CHECK (state IN ('pending', 'leased', 'done', 'manual_review')),
  CHECK (attempt_count >= 0),
  CHECK (lease_token >= 0)
);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_due
  ON generation_jobs(state, next_run_at);
CREATE INDEX IF NOT EXISTS idx_generation_jobs_lease
  ON generation_jobs(state, lease_until);

CREATE TABLE IF NOT EXISTS generation_requests (
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key   TEXT NOT NULL,
  request_hash      TEXT NOT NULL,
  generation_ids_json TEXT NOT NULL,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  PRIMARY KEY (user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_generation_requests_time
  ON generation_requests(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS assets (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  name       TEXT NOT NULL,
  object_key    TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  doc_json   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_user_time ON assets(user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_assets_user_kind ON assets(user_id, kind, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_assets_user_name ON assets(user_id, name);
CREATE INDEX IF NOT EXISTS idx_assets_user_delivery
  ON assets(user_id, json_extract(doc_json, '$.deliveryStatus'), created_at DESC, id);

-- Append-only metadata changes let desktop clients advance from a signed
-- cursor instead of rescanning the entire asset table. The full asset
-- document is kept in the change row so updates remain self-contained.
CREATE TABLE IF NOT EXISTS asset_changes (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id   TEXT NOT NULL,
  action     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  doc_json   TEXT NOT NULL,
  CHECK (action IN ('upsert', 'delete'))
);
CREATE INDEX IF NOT EXISTS idx_asset_changes_user_seq ON asset_changes(user_id, seq);

-- Delivery is per device. A user can sign in on a new computer without
-- forcing every other computer to download the same generated media again.
CREATE TABLE IF NOT EXISTS asset_deliveries (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id  TEXT NOT NULL,
  asset_id   TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',
  attempts   INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, device_id, asset_id),
  CHECK (status IN ('pending', 'ready', 'failed'))
);
CREATE INDEX IF NOT EXISTS idx_asset_deliveries_device_status
  ON asset_deliveries(user_id, device_id, status, updated_at DESC, asset_id);

CREATE TABLE IF NOT EXISTS upload_intents (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  asset_id          TEXT NOT NULL UNIQUE,
  temporary_object_key TEXT NOT NULL UNIQUE,
  final_object_key     TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  kind              TEXT NOT NULL,
  mime_type         TEXT NOT NULL,
  expected_size     INTEGER NOT NULL,
  actual_size       INTEGER,
  client_width      INTEGER,
  client_height     INTEGER,
  object_etag       TEXT,
  status            TEXT NOT NULL,
  expires_at        TEXT NOT NULL,
  claimed_at        TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  completed_at      TEXT,
  error_code        TEXT,
  doc_json          TEXT NOT NULL,
  CHECK (kind IN ('image', 'video', 'audio')),
  CHECK (status IN ('pending', 'verifying', 'completed', 'expired', 'failed')),
  CHECK (expected_size > 0)
);
CREATE INDEX IF NOT EXISTS idx_upload_intents_user_status
  ON upload_intents(user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_upload_intents_expiry
  ON upload_intents(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_upload_intents_recovery
  ON upload_intents(status, claimed_at)
  WHERE status = 'verifying';

CREATE TABLE IF NOT EXISTS drama_projects (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT,
  step       TEXT,
  status     TEXT,
  revision   INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  doc_json   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_drama_user_time ON drama_projects(user_id, updated_at DESC, id);

CREATE TABLE IF NOT EXISTS pricing_versions (
  version                 INTEGER PRIMARY KEY AUTOINCREMENT,
  image_per_request_micro INTEGER NOT NULL,
  video_per_second_micro  INTEGER NOT NULL,
  created_by              TEXT,
  created_at              TEXT NOT NULL,
  note                    TEXT,
  CHECK (image_per_request_micro >= 0),
  CHECK (video_per_second_micro >= 0)
);

CREATE TABLE IF NOT EXISTS model_controls (
  model_id     TEXT PRIMARY KEY,
  kind         TEXT NOT NULL,
  user_visible INTEGER NOT NULL DEFAULT 1,
  enabled      INTEGER NOT NULL DEFAULT 1,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  version      INTEGER NOT NULL DEFAULT 1,
  updated_by   TEXT,
  updated_at   TEXT NOT NULL,
  CHECK (kind IN ('image', 'video', 'llm')),
  CHECK (user_visible IN (0, 1)),
  CHECK (enabled IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_model_controls_kind_order ON model_controls(kind, user_visible, sort_order, model_id);

CREATE TABLE IF NOT EXISTS model_routes (
  id                    TEXT PRIMARY KEY,
  logical_model_id      TEXT NOT NULL,
  display_name          TEXT NOT NULL,
  provider              TEXT NOT NULL,
  adapter_type          TEXT NOT NULL,
  base_url              TEXT NOT NULL,
  credential_id         TEXT NOT NULL,
  upstream_model_id     TEXT NOT NULL,
  quality               TEXT NOT NULL,
  duration_seconds      INTEGER NOT NULL,
  priority              INTEGER NOT NULL,
  cost_fen              INTEGER NOT NULL,
  sale_price_fen        INTEGER,
  admin_enabled         INTEGER NOT NULL DEFAULT 1,
  catalog_status        TEXT NOT NULL DEFAULT 'unknown',
  catalog_message       TEXT,
  catalog_details_json  TEXT,
  catalog_checked_at    TEXT,
  consecutive_failures  INTEGER NOT NULL DEFAULT 0,
  version               INTEGER NOT NULL DEFAULT 1,
  updated_by            TEXT,
  updated_at            TEXT NOT NULL,
  CHECK (quality IN ('480p', '720p')),
  CHECK (duration_seconds > 0),
  CHECK (priority > 0),
  CHECK (cost_fen >= 0),
  CHECK (admin_enabled IN (0, 1)),
  CHECK (catalog_status IN ('unknown', 'available', 'missing', 'probe_error', 'credential_error'))
);
CREATE INDEX IF NOT EXISTS idx_model_routes_selection ON model_routes(logical_model_id, quality, admin_enabled, priority, id);

-- A provider can have many credentials with different model permissions. Keep
-- the credential metadata in SQLite while the secret itself is encrypted by
-- model-routes.mjs (legacy env keys remain a read-only fallback).
CREATE TABLE IF NOT EXISTS model_route_credentials (
  id                    TEXT PRIMARY KEY,
  channel_name          TEXT NOT NULL,
  label                 TEXT NOT NULL,
  provider              TEXT NOT NULL,
  adapter_type          TEXT NOT NULL,
  base_url              TEXT NOT NULL,
  env_key               TEXT,
  api_key_ciphertext    TEXT,
  api_key_hint          TEXT,
  enabled               INTEGER NOT NULL DEFAULT 1,
  version               INTEGER NOT NULL DEFAULT 1,
  updated_by            TEXT,
  updated_at            TEXT NOT NULL,
  CHECK (enabled IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_model_route_credentials_channel ON model_route_credentials(channel_name, enabled, id);

CREATE TABLE IF NOT EXISTS model_route_policies (
  logical_model_id TEXT NOT NULL,
  quality          TEXT NOT NULL,
  forced_route_id  TEXT REFERENCES model_routes(id),
  version          INTEGER NOT NULL DEFAULT 1,
  updated_by       TEXT,
  updated_at       TEXT NOT NULL,
  PRIMARY KEY(logical_model_id, quality),
  CHECK (quality IN ('480p', '720p'))
);

CREATE TABLE IF NOT EXISTS audit_events (
  id            TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action        TEXT NOT NULL,
  target_type   TEXT NOT NULL,
  target_id     TEXT,
  request_id    TEXT,
  status        TEXT NOT NULL,
  before_json   TEXT,
  after_json    TEXT,
  metadata_json TEXT,
  ip_hash       TEXT,
  user_agent    TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON audit_events(actor_user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_audit_target_time ON audit_events(target_type, target_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS system_events (
  id             TEXT PRIMARY KEY,
  level          TEXT NOT NULL,
  category       TEXT NOT NULL,
  request_id     TEXT,
  user_id        TEXT,
  model_id       TEXT,
  generation_id  TEXT,
  message        TEXT NOT NULL,
  details_json   TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_system_events_time ON system_events(created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_system_events_user_model ON system_events(user_id, model_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS announcements (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  content      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'draft',
  published_at TEXT,
  created_by   TEXT REFERENCES users(id),
  updated_by   TEXT REFERENCES users(id),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  version      INTEGER NOT NULL DEFAULT 1,
  doc_json     TEXT NOT NULL,
  CHECK (status IN ('draft', 'published', 'archived')),
  CHECK (length(title) > 0),
  CHECK (length(content) > 0)
);
CREATE INDEX IF NOT EXISTS idx_announcements_public_time ON announcements(status, published_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_announcements_updated_time ON announcements(updated_at DESC, id);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at         TEXT NOT NULL,
  PRIMARY KEY (announcement_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_announcement_reads_user_time ON announcement_reads(user_id, read_at DESC, announcement_id);

CREATE TABLE IF NOT EXISTS alipay_payment_orders (
  out_trade_no       TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status             TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
  subject            TEXT NOT NULL,
  total_amount_fen   INTEGER NOT NULL,
  credits_micro      INTEGER NOT NULL,
  refunded_amount_fen INTEGER NOT NULL DEFAULT 0,
  alipay_trade_no    TEXT,
  paid_at            TEXT,
  closed_at          TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  doc_json           TEXT NOT NULL,
  CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'CLOSED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'UNKNOWN')),
  CHECK (total_amount_fen > 0),
  CHECK (credits_micro > 0),
  CHECK (refunded_amount_fen >= 0),
  CHECK (refunded_amount_fen <= total_amount_fen)
);
CREATE INDEX IF NOT EXISTS idx_alipay_orders_user_time ON alipay_payment_orders(user_id, created_at DESC, out_trade_no);
CREATE UNIQUE INDEX IF NOT EXISTS idx_alipay_orders_trade_no ON alipay_payment_orders(alipay_trade_no) WHERE alipay_trade_no IS NOT NULL;

CREATE TABLE IF NOT EXISTS alipay_refunds (
  out_request_no TEXT PRIMARY KEY,
  out_trade_no   TEXT NOT NULL REFERENCES alipay_payment_orders(out_trade_no) ON DELETE CASCADE,
  amount_fen     INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'PENDING',
  reason         TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  doc_json       TEXT NOT NULL,
  CHECK (amount_fen > 0),
  CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED', 'UNKNOWN'))
);
CREATE INDEX IF NOT EXISTS idx_alipay_refunds_order_time ON alipay_refunds(out_trade_no, created_at DESC, out_request_no);

CREATE TABLE IF NOT EXISTS alipay_notify_events (
  notify_id      TEXT PRIMARY KEY,
  out_trade_no   TEXT NOT NULL REFERENCES alipay_payment_orders(out_trade_no) ON DELETE CASCADE,
  trade_no       TEXT,
  trade_status   TEXT,
  event_kind     TEXT NOT NULL,
  received_at    TEXT NOT NULL,
  params_json    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alipay_notify_order_time ON alipay_notify_events(out_trade_no, received_at DESC, notify_id);
`;

// Additive feature schema: the deployed v1 baseline above is immutable.
const REDEMPTION_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS redemption_codes (
  code TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  max_uses INTEGER NOT NULL CHECK (max_uses > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  credits_micro INTEGER NOT NULL CHECK (credits_micro > 0),
  expires_at TEXT,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_redemption_codes_time ON redemption_codes(created_at DESC, code);
CREATE TABLE IF NOT EXISTS redemption_code_uses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL REFERENCES redemption_codes(code),
  user_id TEXT NOT NULL REFERENCES users(id),
  username_snapshot TEXT NOT NULL,
  credits_micro INTEGER NOT NULL CHECK (credits_micro > 0),
  used_at TEXT NOT NULL,
  UNIQUE (code, user_id)
);
CREATE INDEX IF NOT EXISTS idx_redemption_uses_time ON redemption_code_uses(code, used_at DESC, id);
`;

const SCHEMA_MIGRATIONS = Object.freeze([
  Object.freeze({ version:1, name:'r2-only-v1', rollbackVersion:SCHEMA_MIN_ROLLBACK_VERSION }),
]);
const schemaChecksum = createHash('sha256').update(SCHEMA_SQL).digest('hex');

function applyMigrationMetadata(handle) {
  const expectedVersions = new Set(SCHEMA_MIGRATIONS.map(migration => migration.version));
  const existing = handle.prepare('SELECT version, name, checksum, rollback_version AS rollbackVersion FROM schema_migrations ORDER BY version').all();
  for (const row of existing) {
    if (!expectedVersions.has(Number(row.version))) throw new Error(`数据库包含不支持的迁移版本 ${row.version}`);
    const migration = SCHEMA_MIGRATIONS.find(item => item.version === Number(row.version));
    if (row.name !== migration.name || row.checksum !== schemaChecksum || Number(row.rollbackVersion) !== migration.rollbackVersion) {
      throw new Error(`数据库迁移记录校验失败：版本 ${row.version}`);
    }
  }
  for (const migration of SCHEMA_MIGRATIONS) {
    const appliedAt = new Date().toISOString();
    handle.prepare(`
      INSERT INTO schema_migrations(version, name, checksum, applied_at, rollback_version)
      VALUES(:version, :name, :checksum, :appliedAt, :rollbackVersion)
      ON CONFLICT(version) DO NOTHING`).run({ version:migration.version, name:migration.name, checksum:schemaChecksum, appliedAt, rollbackVersion:migration.rollbackVersion });
  }
  handle.prepare(`
    INSERT INTO schema_meta(key, value) VALUES('schema_min_rollback_version', :version)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run({ version:String(SCHEMA_MIN_ROLLBACK_VERSION) });
  handle.prepare(`
    INSERT INTO schema_meta(key, value) VALUES('schema_checksum', :checksum)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run({ checksum:schemaChecksum });
}

const OLD_VALUE_VIDEO_WORDING = /价格更?低，稳定性和质量略低于满血版，生成时间稍长(?:，适合对实效性和质量要求不高的任务)?/;

let db = null;
let txDepth = 0;
let savepointSeq = 0;

function seedDefaults(handle) {
  const createdAt = new Date().toISOString();
  handle.prepare(`
    INSERT INTO pricing_versions(version, image_per_request_micro, video_per_second_micro, created_at, note)
    SELECT 1, 1000000, 1000000, :createdAt, '初始平台价格'
    WHERE NOT EXISTS (SELECT 1 FROM pricing_versions)
  `).run({ createdAt });

  const invite = handle.prepare(`
    INSERT INTO invite_codes(code, enabled, max_uses, used_count, signup_bonus_micro, created_at, updated_at, note)
    VALUES(:code, 1, 1, 0, 50000000, :createdAt, :createdAt, '历史默认邀请码')
    ON CONFLICT(code) DO NOTHING
  `);
  for (const code of DEFAULT_INVITE_CODES) invite.run({ code, createdAt });

  const model = handle.prepare(`
    INSERT INTO model_controls(model_id, kind, user_visible, enabled, sort_order, version, updated_at)
    VALUES(:modelId, :kind, :userVisible, :enabled, :sortOrder, 1, :updatedAt)
    ON CONFLICT(model_id) DO NOTHING
  `);
  // GPT Image 2.6 launches at the top of the image list; keep the admin's
  // existing relative order for every other image model.
  if (!handle.prepare("SELECT 1 FROM model_controls WHERE model_id = 'gpt-image-2.6'").get()) {
    handle.prepare("UPDATE model_controls SET sort_order = sort_order + 1 WHERE kind = 'image'").run();
  }
  for (const [modelId, kind, userVisible, enabled, sortOrder] of DEFAULT_MODEL_CONTROLS) {
    model.run({ modelId, kind, userVisible, enabled, sortOrder, updatedAt: createdAt });
  }

  // Apply changed defaults to untouched rows while preserving explicit admin changes.
  const updateDefault = handle.prepare(`
    UPDATE model_controls
    SET user_visible = :userVisible, enabled = :enabled, sort_order = :sortOrder, updated_at = :updatedAt
    WHERE model_id = :modelId AND updated_by IS NULL AND version = 1
  `);
  for (const [modelId, , userVisible, enabled, sortOrder] of DEFAULT_MODEL_CONTROLS) {
    updateDefault.run({ modelId, userVisible, enabled, sortOrder, updatedAt: createdAt });
  }
  handle.prepare("DELETE FROM model_controls WHERE model_id IN ('motion-retargeting', 'minimax-h3')").run();

  // 特价 descriptions once claimed lower quality or a low success rate. Rewrite
  // only that wording and keep each model's own notes; other text stays with the admin console.
  const retireValueWording = handle.prepare('UPDATE model_controls SET description = :description WHERE model_id = :modelId');
  for (const { model_id: modelId, description } of handle.prepare("SELECT model_id, description FROM model_controls WHERE description LIKE '%略低于满血版%' OR (model_id LIKE '%-value' AND description LIKE '%成功率低%')").all()) {
    retireValueWording.run({ modelId, description: description.replace(OLD_VALUE_VIDEO_WORDING, valueVideoDescription).replace(/[，,；;]?\s*成功率低/g, '') });
  }
  // Wan 3.0 特价 had its own wording about waiting over an hour; it now uses the shared 特价 description.
  handle.prepare("UPDATE model_controls SET description = :description WHERE model_id = 'wan-3.0-value' AND description = '价格极低，生成时间大于1个小时，适合批量提交，过段时间再来查看'").run({ description: valueVideoDescription });

  // Each model gets its description once; later edits belong to the admin console.
  const describe = handle.prepare('UPDATE model_controls SET description = :description WHERE model_id = :modelId AND description IS NULL');
  for (const { model_id: modelId } of handle.prepare('SELECT model_id FROM model_controls WHERE description IS NULL').all()) {
    describe.run({ modelId, description: initialModelDescription(modelId) });
  }

  // Descriptions now say what each model is good at instead of repeating its options.
  // Replace the stored text once; later edits in the admin console are kept.
  if (!handle.prepare("SELECT 1 FROM schema_meta WHERE key = 'model_descriptions_by_strength'").get()) {
    // Models that are not on sale have no new text; leave theirs alone.
    const notOffered = new Set([VIDEO_MODEL_IDS.VEO, VIDEO_MODEL_IDS.VEO_31, VIDEO_MODEL_IDS.OAI]);
    const rewrite = handle.prepare('UPDATE model_controls SET description = :description WHERE model_id = :modelId');
    for (const { model_id: modelId } of handle.prepare('SELECT model_id FROM model_controls').all()) {
      if (notOffered.has(modelId)) continue;
      const description = initialModelDescription(modelId);
      if (description) rewrite.run({ modelId, description });
    }
    handle.prepare("INSERT INTO schema_meta(key, value) VALUES('model_descriptions_by_strength', :appliedAt)").run({ appliedAt: createdAt });
  }
}

function hasColumn(handle, table, column) {
  return handle.prepare(`PRAGMA table_info(${table})`).all().some(row => row.name === column);
}

/** Inspects an existing file read-only and returns the required open path. */
function inspectSupportedDatabase(target) {
  if (target === ':memory:' || !existsSync(target) || statSync(target).size === 0) return 'empty';

  let probe;
  try {
    probe = new DatabaseSync(target, { readOnly: true });
    const existing = probe.prepare(`
      SELECT name, type FROM sqlite_master
      WHERE name NOT LIKE 'sqlite_%'
      ORDER BY name LIMIT 1`).get();
    if (!existing) return 'empty';

    const hasMeta = probe.prepare(`
      SELECT 1 AS present FROM sqlite_master
      WHERE type = 'table' AND name = 'schema_meta'`).get();
    if (!hasMeta) {
      throw new Error('数据库包含已有非空 schema，但没有 schema_version；本版本不支持迁移，请使用空 DATA_DIR 启动');
    }
    const row = probe.prepare(`SELECT value FROM schema_meta WHERE key = 'schema_version'`).get();
    if (row?.value === '12') {
      if (!hasColumn(probe, 'assets', 'oss_key') || !hasColumn(probe, 'upload_intents', 'temporary_oss_key')) {
        throw new Error('数据库声明为旧 schema_version=12，但表结构不完整，已拒绝迁移');
      }
      const invalidDocuments = probe.prepare(`
        SELECT (SELECT COUNT(*) FROM assets WHERE NOT json_valid(doc_json))
             + (SELECT COUNT(*) FROM upload_intents WHERE NOT json_valid(doc_json)) AS count`).get().count;
      if (invalidDocuments) throw new Error(`旧 schema_version=12 包含 ${invalidDocuments} 条无效 JSON，已拒绝迁移`);
      const ossAssets = probe.prepare(`
        SELECT COUNT(*) AS count FROM assets
        WHERE COALESCE(oss_key, '') <> ''
          AND LOWER(COALESCE(json_extract(doc_json, '$.storageProvider'), 'oss')) <> 'r2'`).get().count;
      if (ossAssets) {
        throw new Error(`旧 schema_version=12 仍有 ${ossAssets} 个素材位于 OSS；请先将对象复制到 R2 并把素材 storageProvider 标记为 r2，再启动迁移`);
      }
      return 'legacy-v12';
    }
    if (!row || row.value !== String(SCHEMA_VERSION)) {
      const version = row?.value ?? '缺失';
      throw new Error(`数据库包含不支持的旧 schema_version=${version}；本版本仅支持从 v12 迁移`);
    }
    const baseline = probe.prepare(`SELECT value FROM schema_meta WHERE key = 'schema_baseline'`).get();
    if (baseline?.value !== SCHEMA_BASELINE) {
      throw new Error(`数据库 schema_version=${SCHEMA_VERSION} 不是 R2-only 全新基线；已拒绝启动`);
    }
    return 'current';
  } catch (error) {
    if (String(error?.message || '').startsWith('数据库') || String(error?.message || '').startsWith('旧 schema')) throw error;
    throw new Error(`无法验证现有数据库，已拒绝启动：${error.message}`, { cause: error });
  } finally {
    probe?.close();
  }
}

function backupBeforeLegacyMigration(handle, target) {
  // Keep a self-contained snapshot before the first schema write. A plain copy
  // of studio.db is unsafe while WAL has committed pages in sidecar files.
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, 'Z');
  const backup = `${target}.pre-schema-12-to-r2-v1-${stamp}`;
  handle.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  chmodSync(backup, 0o600);
  const probe = new DatabaseSync(backup, { readOnly: true });
  try {
    const integrity = probe.prepare('PRAGMA integrity_check').get().integrity_check;
    if (integrity !== 'ok') throw new Error(`迁移前数据库备份校验失败: ${integrity}`);
  } catch (error) {
    probe.close();
    unlinkSync(backup);
    throw error;
  }
  probe.close();
  console.log(`[db] schema 12 -> ${SCHEMA_BASELINE} 迁移前备份=${backup}`);
  return backup;
}

function migrateLegacyV12(handle) {
  // v12 used OSS-specific names, but the binary object itself is unchanged:
  // after the preflight has proved every remote asset is already in R2, only
  // the metadata names and JSON shape need to move to the R2-only baseline.
  handle.exec(`
    ALTER TABLE assets RENAME COLUMN oss_key TO object_key;
    ALTER TABLE upload_intents RENAME COLUMN temporary_oss_key TO temporary_object_key;
    ALTER TABLE upload_intents RENAME COLUMN final_oss_key TO final_object_key;
  `);

  const updateAsset = handle.prepare('UPDATE assets SET doc_json = :docJson WHERE id = :id');
  for (const row of handle.prepare('SELECT id, object_key, doc_json FROM assets').all()) {
    // Rewrite the persisted document as well as the SQL column; store.mjs
    // intentionally reads doc_json to preserve fields unknown to the schema.
    const asset = JSON.parse(row.doc_json);
    if (row.object_key) asset.objectKey = row.object_key;
    else delete asset.objectKey;
    if (Object.hasOwn(asset, 'ossUploadedAt')) asset.objectUploadedAt = asset.ossUploadedAt;
    delete asset.ossKey;
    delete asset.ossUploadedAt;
    delete asset.storageProvider;
    updateAsset.run({ id: row.id, docJson: JSON.stringify(asset) });
  }

  const updateIntent = handle.prepare('UPDATE upload_intents SET doc_json = :docJson WHERE id = :id');
  for (const row of handle.prepare(`
    SELECT id, temporary_object_key, final_object_key, doc_json FROM upload_intents`).all()) {
    // Pending intents are metadata only; their keys remain stable so the
    // existing cleanup/recovery paths can continue after the rename.
    const intent = JSON.parse(row.doc_json);
    intent.temporaryObjectKey = row.temporary_object_key;
    intent.finalObjectKey = row.final_object_key;
    delete intent.temporaryOssKey;
    delete intent.finalOssKey;
    delete intent.storageProvider;
    updateIntent.run({ id: row.id, docJson: JSON.stringify(intent) });
  }
}

function ensureModelPricing(handle) {
  if (!hasColumn(handle, 'pricing_versions', 'video_billing_modes_json')) handle.exec("ALTER TABLE pricing_versions ADD COLUMN video_billing_modes_json TEXT NOT NULL DEFAULT '{}'");
  if (!hasColumn(handle, 'pricing_versions', 'model_prices_json')) {
    handle.exec("ALTER TABLE pricing_versions ADD COLUMN model_prices_json TEXT NOT NULL DEFAULT '{}'");
  }
}

// 'all' = every user; 'users' = only the people listed in announcement_recipients.
function ensureAnnouncementAudience(handle) {
  if (!hasColumn(handle, 'announcements', 'audience')) handle.exec("ALTER TABLE announcements ADD COLUMN audience TEXT NOT NULL DEFAULT 'all'");
}

function ensurePaymentPromotion(handle) {
  if (!hasColumn(handle, 'alipay_payment_orders', 'promotion_id')) handle.exec('ALTER TABLE alipay_payment_orders ADD COLUMN promotion_id TEXT');
  if (!hasColumn(handle, 'alipay_payment_orders', 'bonus_micro')) handle.exec('ALTER TABLE alipay_payment_orders ADD COLUMN bonus_micro INTEGER NOT NULL DEFAULT 0');
}

// Admin-only display name; the user's own username, nickname and phone stay untouched.
function ensureUserAdminAlias(handle) {
  if (!hasColumn(handle, 'users', 'admin_alias')) handle.exec('ALTER TABLE users ADD COLUMN admin_alias TEXT');
}

// Per-user discounts keyed by the smallest price unit, `modelId:quality`.
// Kept outside SCHEMA_SQL so the recorded schema checksum stays valid.
function ensureUserModelDiscounts(handle) {
  handle.exec(`
    CREATE TABLE IF NOT EXISTS user_model_discounts (
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      price_key   TEXT NOT NULL,
      discount_bp INTEGER NOT NULL CHECK (discount_bp > 0 AND discount_bp < 10000),
      updated_at  TEXT NOT NULL,
      updated_by  TEXT,
      PRIMARY KEY (user_id, price_key)
    )`);
}

// Last active = latest user login, session resume or creation (generation / text model use).
function ensureUserLastActive(handle) {
  if (!hasColumn(handle, 'users', 'last_active_at')) {
    handle.exec('ALTER TABLE users ADD COLUMN last_active_at TEXT');
    handle.exec(`UPDATE users SET last_active_at = (
      SELECT MAX(t) FROM (
        SELECT MAX(created_at) AS t FROM sessions WHERE sessions.user_id = users.id AND sessions.scope = 'user'
        UNION ALL SELECT MAX(created_at) FROM generations WHERE generations.user_id = users.id
        UNION ALL SELECT MAX(created_at) FROM llm_usage WHERE llm_usage.user_id = users.id
      )
    )`);
  }
  handle.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_users_active_on_login
    AFTER INSERT ON sessions WHEN NEW.scope = 'user'
    BEGIN
      UPDATE users SET last_active_at = NEW.created_at
      WHERE id = NEW.user_id AND (last_active_at IS NULL OR last_active_at < NEW.created_at);
    END;
    CREATE TRIGGER IF NOT EXISTS trg_users_active_on_generation
    AFTER INSERT ON generations
    BEGIN
      UPDATE users SET last_active_at = NEW.created_at
      WHERE id = NEW.user_id AND (last_active_at IS NULL OR last_active_at < NEW.created_at);
    END;
    CREATE TRIGGER IF NOT EXISTS trg_users_active_on_llm_usage
    AFTER INSERT ON llm_usage
    BEGIN
      UPDATE users SET last_active_at = NEW.created_at
      WHERE id = NEW.user_id AND (last_active_at IS NULL OR last_active_at < NEW.created_at);
    END;`);
}

function ensureModelControlDescription(handle) {
  // NULL marks a model whose description has not been written yet.
  if (!hasColumn(handle, 'model_controls', 'description')) handle.exec('ALTER TABLE model_controls ADD COLUMN description TEXT');
}

function ensureModelControlNewBadge(handle) {
  // Admins turn on a "New" badge shown after the model name; off by default.
  if (!hasColumn(handle, 'model_controls', 'is_new')) handle.exec('ALTER TABLE model_controls ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0 CHECK (is_new IN (0, 1))');
}

function ensureDramaProjectRevision(handle) {
  if (!hasColumn(handle, 'drama_projects', 'revision')) {
    handle.exec('ALTER TABLE drama_projects ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
  }
  const updateRevision = handle.prepare(`
    UPDATE drama_projects SET revision = :revision WHERE id = :id
  `);
  const updateDocument = handle.prepare(`
    UPDATE drama_projects
    SET revision = :revision,
        doc_json = :docJson
    WHERE id = :id
  `);
  for (const row of handle.prepare('SELECT id, revision, doc_json FROM drama_projects').all()) {
    let document;
    try { document = JSON.parse(row.doc_json); } catch {
      updateRevision.run({ id: row.id, revision: Math.max(1, Number(row.revision) || 1) });
      continue;
    }
    const revision = Math.max(1, Number(document.revision) || Number(row.revision) || 1);
    if (Number(row.revision) === revision && Number(document.revision) === revision) continue;
    document.revision = revision;
    updateDocument.run({ id: row.id, revision, docJson: JSON.stringify(document) });
  }
}

/** Opens the single SQLite connection and applies the schema v1 baseline. */
export function openDatabase({ env = process.env, file = null, verbose = false } = {}) {
  if (db) return db;
  const target = file ?? resolveDbFile(env);
  const databaseKind = inspectSupportedDatabase(target);
  if (target !== ':memory:') mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });

  const handle = new DatabaseSync(target);
  try {
    handle.exec('PRAGMA journal_mode = WAL');
    handle.exec('PRAGMA foreign_keys = ON');
    handle.exec('PRAGMA busy_timeout = 5000');
    handle.exec('PRAGMA synchronous = NORMAL');
    const journalMode = handle.prepare('PRAGMA journal_mode').get().journal_mode;
    const foreignKeys = handle.prepare('PRAGMA foreign_keys').get().foreign_keys;
    if (target !== ':memory:' && journalMode !== 'wal') throw new Error(`无法启用 WAL 模式，当前为 ${journalMode}`);
    if (!foreignKeys) throw new Error('无法启用外键约束');
    if (databaseKind === 'legacy-v12') backupBeforeLegacyMigration(handle, target);
    applyBaselineSchema(handle, { migrateV12: databaseKind === 'legacy-v12' });
    ensureSeedance1080pRoutes(handle);
    ensureMinimaxRouteQualities(handle);
    ensureSeedance4kRoutes(handle);
    ensureApiTaskKinds(handle);
    const routeColumns = handle.prepare('PRAGMA table_info(model_routes)').all();
    if (!routeColumns.some(column => column.name === 'billing_mode')) handle.exec("ALTER TABLE model_routes ADD COLUMN billing_mode TEXT NOT NULL DEFAULT 'second'");
    if (!routeColumns.some(column => column.name === 'capabilities_json')) handle.exec('ALTER TABLE model_routes ADD COLUMN capabilities_json TEXT');
    if (!routeColumns.some(column => column.name === 'durations_json')) handle.exec('ALTER TABLE model_routes ADD COLUMN durations_json TEXT');
    if (!routeColumns.some(column => column.name === 'billing_unit')) handle.exec("ALTER TABLE model_routes ADD COLUMN billing_unit TEXT NOT NULL DEFAULT 'request'");
    // Runtime health of a channel model: consecutive real availability
    // failures observed on generations, and the automatic disable marker.
    if (!routeColumns.some(column => column.name === 'runtime_failures')) handle.exec('ALTER TABLE model_routes ADD COLUMN runtime_failures INTEGER NOT NULL DEFAULT 0');
    if (!routeColumns.some(column => column.name === 'auto_disabled_at')) handle.exec('ALTER TABLE model_routes ADD COLUMN auto_disabled_at TEXT');
    if (!routeColumns.some(column => column.name === 'auto_disabled_reason')) handle.exec('ALTER TABLE model_routes ADD COLUMN auto_disabled_reason TEXT');
    // Automatic pauses escalate their cooldown; after it a single trial job may
    // use the channel again to decide whether it recovers.
    if (!routeColumns.some(column => column.name === 'auto_disable_count')) handle.exec('ALTER TABLE model_routes ADD COLUMN auto_disable_count INTEGER NOT NULL DEFAULT 0');
    if (!routeColumns.some(column => column.name === 'auto_retry_at')) handle.exec('ALTER TABLE model_routes ADD COLUMN auto_retry_at TEXT');
    // Image-to-video-only channels can take text requests with a placeholder image.
    if (!routeColumns.some(column => column.name === 'text_placeholder_image')) handle.exec('ALTER TABLE model_routes ADD COLUMN text_placeholder_image INTEGER NOT NULL DEFAULT 0');
    // How a model and resolution spreads jobs over its channels.
    const policyColumns = handle.prepare('PRAGMA table_info(model_route_policies)').all();
    if (!policyColumns.some(column => column.name === 'strategy')) handle.exec("ALTER TABLE model_route_policies ADD COLUMN strategy TEXT NOT NULL DEFAULT 'priority'");
    db = handle;
    if (verbose) {
      console.log(`[db] file=${target}`);
      console.log(`[db] schemaVersion=${SCHEMA_VERSION} journal_mode=${journalMode}`);
    }
    return db;
  } catch (error) {
    statementCache.clear();
    try { handle.close(); } catch { /* best effort */ }
    db = null;
    txDepth = 0;
    throw error;
  }
}

function ensureSeedance1080pRoutes(handle) {
  upgradeRouteQualityCheck(handle, { marker:"'1080p'", from:"CHECK (quality IN ('480p', '720p'))", to:"CHECK (quality IN ('480p', '720p', '1080p'))", suffix:'1080p_upgrade' });
}

function ensureMinimaxRouteQualities(handle) {
  upgradeRouteQualityCheck(handle, { marker:"'1440p'", from:"CHECK (quality IN ('480p', '720p', '1080p'))", to:"CHECK (quality IN ('480p', '720p', '1080p', '768p', '1088p', '1440p'))", suffix:'minimax_upgrade' });
}

function ensureSeedance4kRoutes(handle) {
  upgradeRouteQualityCheck(handle, { marker:"'4k'", from:"CHECK (quality IN ('480p', '720p', '1080p', '768p', '1088p', '1440p'))", to:"CHECK (quality IN ('480p', '720p', '1080p', '768p', '1088p', '1440p', '4k'))", suffix:'4k_upgrade' });
}

// API tasks created before music and lyrics joined the API allowed fewer
// kinds. SQLite cannot alter a CHECK constraint, so rebuild the table once.
const API_TASK_KINDS_CHECK = "CHECK (kind IN ('image', 'video', 'music', 'lyrics'))";
function ensureApiTaskKinds(handle) {
  const definition = handle.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='api_tasks'").get()?.sql;
  if (!definition || definition.includes("'lyrics'")) return;
  const from = ["CHECK (kind IN ('image', 'video', 'music'))", "CHECK (kind IN ('image', 'video'))"].find(check => definition.includes(check));
  if (!from) throw new Error('API 任务表结构无法升级');
  handle.exec('PRAGMA foreign_keys = OFF');
  try {
    handle.exec('BEGIN');
    handle.exec(definition.replace(/CREATE TABLE "?api_tasks"?/, 'CREATE TABLE api_tasks_kind_upgrade').replace(from, API_TASK_KINDS_CHECK));
    handle.exec('INSERT INTO api_tasks_kind_upgrade SELECT * FROM api_tasks');
    handle.exec('DROP TABLE api_tasks');
    handle.exec('ALTER TABLE api_tasks_kind_upgrade RENAME TO api_tasks');
    handle.exec(`CREATE INDEX IF NOT EXISTS idx_api_tasks_user_kind ON api_tasks(user_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_tasks_key ON api_tasks(key_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_api_tasks_idempotency ON api_tasks(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;`);
    if (handle.prepare('PRAGMA foreign_key_check(api_tasks)').all().length) throw new Error('API 任务表升级后外键校验失败');
    handle.exec('COMMIT');
  } catch (error) {
    handle.exec('ROLLBACK');
    throw error;
  } finally {
    handle.exec('PRAGMA foreign_keys = ON');
  }
}

// SQLite cannot alter a CHECK constraint, so rebuild both route tables with
// the widened quality list. The baseline schema stays untouched for checksums.
function upgradeRouteQualityCheck(handle, { marker, from, to, suffix }) {
  const tables = ['model_routes', 'model_route_policies'];
  const definitions = tables.map(name => handle.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(name)?.sql);
  if (definitions.every(definition => definition?.includes(marker))) return;
  if (definitions.some(definition => !definition?.includes(from))) throw new Error('模型线路表结构无法升级');
  handle.exec('PRAGMA foreign_keys = OFF');
  try {
    handle.exec('BEGIN');
    for (const [index, name] of tables.entries()) {
      const replacement = `${name}_${suffix}`;
      const definition = definitions[index]
        .replace(new RegExp(`CREATE TABLE "?${name}"?`), `CREATE TABLE ${replacement}`)
        .replace(from, to);
      handle.exec(definition);
      handle.exec(`INSERT INTO ${replacement} SELECT * FROM ${name}`);
    }
    handle.exec('DROP TABLE model_route_policies');
    handle.exec('DROP TABLE model_routes');
    for (const name of tables) handle.exec(`ALTER TABLE ${name}_${suffix} RENAME TO ${name}`);
    handle.exec('CREATE INDEX idx_model_routes_selection ON model_routes(logical_model_id, quality, admin_enabled, priority, id)');
    const violations = handle.prepare('PRAGMA foreign_key_check').all();
    if (violations.length) throw new Error('模型线路表升级后外键校验失败');
    handle.exec('COMMIT');
  } catch (error) {
    handle.exec('ROLLBACK');
    throw error;
  } finally {
    handle.exec('PRAGMA foreign_keys = ON');
  }
}

function applyBaselineSchema(handle, { migrateV12 = false } = {}) {
  handle.exec('BEGIN');
  try {
    if (migrateV12) migrateLegacyV12(handle);
    handle.exec(SCHEMA_SQL);
    handle.exec(AGENT_SCHEMA_SQL);
    handle.exec(MODEL_EXPERIENCE_SCHEMA_SQL);
    handle.exec(API_PLATFORM_SCHEMA_SQL);
    handle.exec(REDEMPTION_SCHEMA_SQL);
    handle.exec(`CREATE TABLE IF NOT EXISTS speech_voices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  provider_voice_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  generation_id TEXT NOT NULL UNIQUE,
  activated_at TEXT,
  activation_generation_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS speech_voices_user ON speech_voices(user_id, created_at);

`);
    if (!hasColumn(handle, 'agent_inputs', 'model_preferences_json')) {
      handle.exec('ALTER TABLE agent_inputs ADD COLUMN model_preferences_json TEXT');
    }
    if (!hasColumn(handle, 'agent_inputs', 'documents_json')) {
      handle.exec('ALTER TABLE agent_inputs ADD COLUMN documents_json TEXT');
    }
    if (!handle.prepare("PRAGMA table_info(agent_sessions)").all().some(column => column.name === 'agent_project_id')) {
      handle.exec("ALTER TABLE agent_sessions ADD COLUMN agent_project_id TEXT NOT NULL DEFAULT ''");
    }
    handle.exec('CREATE INDEX IF NOT EXISTS idx_agent_sessions_agent_project ON agent_sessions(user_id,device_id,workspace_id,agent_project_id,updated_at)');
    // Feature tables must not alter the already deployed v1 baseline checksum.
    handle.exec(`CREATE TABLE IF NOT EXISTS announcement_recipients (
  announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (announcement_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_announcement_recipients_user ON announcement_recipients(user_id, announcement_id);

CREATE TABLE IF NOT EXISTS feedback_items (
  id                    TEXT PRIMARY KEY,
  user_id               TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category              TEXT NOT NULL,
  content               TEXT NOT NULL,
  contact               TEXT NOT NULL DEFAULT '',
  client_json           TEXT NOT NULL DEFAULT '{}',
  status                TEXT NOT NULL DEFAULT 'new',
  admin_note            TEXT NOT NULL DEFAULT '',
  reply_announcement_id TEXT REFERENCES announcements(id) ON DELETE SET NULL,
  handled_by            TEXT REFERENCES users(id),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  version               INTEGER NOT NULL DEFAULT 1,
  CHECK (category IN ('suggestion', 'feature', 'model', 'bug')),
  CHECK (status IN ('new', 'reviewing', 'planned', 'done', 'declined')),
  CHECK (length(content) > 0)
);
CREATE INDEX IF NOT EXISTS idx_feedback_status_time ON feedback_items(status, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_feedback_time ON feedback_items(created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_feedback_user_time ON feedback_items(user_id, created_at DESC, id);`);
    handle.exec(`CREATE TABLE IF NOT EXISTS deleted_model_routes (
  id TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL
);`);
    // Additive feature extension: image models pick a channel key per model.
    // An empty upstream_model_id keeps the adapter's built-in model name.
    handle.exec(`CREATE TABLE IF NOT EXISTS image_model_routes (
  id                TEXT PRIMARY KEY,
  model_id          TEXT NOT NULL,
  credential_id     TEXT NOT NULL,
  upstream_model_id TEXT NOT NULL DEFAULT '',
  priority          INTEGER NOT NULL,
  admin_enabled     INTEGER NOT NULL DEFAULT 1,
  version           INTEGER NOT NULL DEFAULT 1,
  updated_by        TEXT,
  updated_at        TEXT NOT NULL,
  CHECK (priority > 0),
  CHECK (admin_enabled IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_image_model_routes_selection ON image_model_routes(model_id, priority, id);
CREATE TABLE IF NOT EXISTS image_model_route_policies (
  model_id        TEXT PRIMARY KEY,
  forced_route_id TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  updated_by      TEXT,
  updated_at      TEXT NOT NULL
);`);
    handle.exec(`CREATE TABLE IF NOT EXISTS wechat_payment_orders (
  out_trade_no TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_id TEXT NOT NULL,
  doc_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wechat_orders_user ON wechat_payment_orders(user_id);`);
    // Additive feature extension: one row per prompt that matched the risk lexicon at submit time.
    handle.exec(`CREATE TABLE IF NOT EXISTS prompt_precheck_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  source TEXT NOT NULL,
  model_id TEXT NOT NULL,
  lexicon_version TEXT NOT NULL,
  mode TEXT NOT NULL,
  outcome TEXT NOT NULL,
  banned INTEGER NOT NULL,
  suspect INTEGER NOT NULL,
  hits_json TEXT NOT NULL,
  generation_ids_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_prompt_precheck_time ON prompt_precheck_events(created_at DESC, id);`);
    // Additive feature extension: low-balance e-mail alerts, one row per account.
    handle.exec(`CREATE TABLE IF NOT EXISTS balance_alerts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1,
  threshold_micro INTEGER NOT NULL,
  email TEXT NOT NULL,
  armed INTEGER NOT NULL DEFAULT 1,
  notified_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (enabled IN (0, 1)),
  CHECK (armed IN (0, 1)),
  CHECK (threshold_micro > 0)
);`);
    // Additive feature extension: repeated errors grouped into one issue for the admin console.
    if (!hasColumn(handle, 'system_events', 'fingerprint')) handle.exec('ALTER TABLE system_events ADD COLUMN fingerprint TEXT');
    handle.exec(`CREATE TABLE IF NOT EXISTS error_issues (
  fingerprint TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  level TEXT NOT NULL,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  location TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  occurrence_count INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  last_event_id TEXT,
  last_user_id TEXT,
  last_model_id TEXT,
  resolved_at TEXT,
  resolved_by TEXT,
  reopened_count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_error_issues_status_seen ON error_issues(status, last_seen_at DESC, fingerprint);
CREATE INDEX IF NOT EXISTS idx_error_issues_seen ON error_issues(last_seen_at DESC, fingerprint);
CREATE INDEX IF NOT EXISTS idx_system_events_fingerprint ON system_events(fingerprint, created_at DESC);`);
    // Additive feature extension: logged-in customer support live conversations (multi-session per user).
    handle.exec(`CREATE TABLE IF NOT EXISTS support_conversations (
  id                     TEXT PRIMARY KEY,
  user_id                TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                  TEXT NOT NULL DEFAULT '',
  status                 TEXT NOT NULL DEFAULT 'open',
  assigned_admin_id      TEXT REFERENCES users(id),
  last_message_seq       INTEGER NOT NULL DEFAULT 0,
  last_message_sender    TEXT NOT NULL DEFAULT '',
  last_message_preview   TEXT NOT NULL DEFAULT '',
  last_message_at        TEXT,
  user_unread_count      INTEGER NOT NULL DEFAULT 0,
  admin_unread_count     INTEGER NOT NULL DEFAULT 0,
  user_last_read_seq     INTEGER NOT NULL DEFAULT 0,
  admin_last_read_seq    INTEGER NOT NULL DEFAULT 0,
  last_client_json       TEXT NOT NULL DEFAULT '{}',
  last_feishu_notified_at TEXT,
  resolved_at            TEXT,
  user_hidden_at         TEXT,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL,
  CHECK (status IN ('open', 'resolved')),
  CHECK (user_unread_count >= 0),
  CHECK (admin_unread_count >= 0)
);

CREATE TABLE IF NOT EXISTS support_messages (
  seq              INTEGER PRIMARY KEY AUTOINCREMENT,
  id               TEXT NOT NULL UNIQUE,
  conversation_id  TEXT NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
  sender_type      TEXT NOT NULL,
  sender_id        TEXT,
  sender_name      TEXT NOT NULL DEFAULT '',
  kind             TEXT NOT NULL DEFAULT 'text',
  body             TEXT NOT NULL DEFAULT '',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  meta_json        TEXT NOT NULL DEFAULT '{}',
  created_at       TEXT NOT NULL,
  CHECK (sender_type IN ('user', 'admin', 'system')),
  CHECK (kind IN ('text', 'image', 'context_card', 'support_log', 'system_notice'))
);

CREATE TABLE IF NOT EXISTS support_attachments (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES support_conversations(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  uploader_type   TEXT NOT NULL,
  uploader_id     TEXT,
  object_key      TEXT NOT NULL UNIQUE,
  mime_type       TEXT NOT NULL,
  file_name       TEXT NOT NULL DEFAULT '',
  size_bytes      INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  CHECK (uploader_type IN ('user', 'admin')),
  CHECK (size_bytes > 0)
);`);
    ensureModelPricing(handle);
    ensureModelControlDescription(handle);
    ensureModelControlNewBadge(handle);
    ensurePaymentPromotion(handle);
    ensureAnnouncementAudience(handle);
    ensureDramaProjectRevision(handle);
    ensureUserLastActive(handle);
    ensureUserModelDiscounts(handle);
    ensureUserAdminAlias(handle);
    ensureTrialPasses(handle);
    applyMigrationMetadata(handle);
    handle.exec(`
      CREATE INDEX IF NOT EXISTS idx_sessions_scope ON sessions(scope, expires_at);
      CREATE INDEX IF NOT EXISTS idx_credits_actor_time ON credit_entries(actor_user_id, created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_gen_model_time ON generations(model_id, created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_gen_status_time ON generations(status, created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_gen_time ON generations(created_at DESC, id);
      -- listPendingGenerations runs every minute; without these it reads the full text of
      -- every finished task. The conditions must match that query word for word.
      CREATE INDEX IF NOT EXISTS idx_gen_archive_pending ON generations(status)
        WHERE status = 'completed' AND instr(doc_json, '"archivePending":true') > 0;
      CREATE INDEX IF NOT EXISTS idx_gen_refund_failed ON generations(status)
        WHERE status = 'failed' AND credit_status = 'refund_failed';
      -- The service waits for every query, so the ones behind admin pages and hourly
      -- jobs must not read whole tables. countedTask() in lib/generation-tasks.mjs:
      CREATE INDEX IF NOT EXISTS idx_gen_other_pictures ON generations(id)
        WHERE COALESCE(model_id, '') LIKE 'midjourney%' AND COALESCE(json_extract(doc_json, '$.midjourneyOutputIndex'), 0) > 0;
      -- generationQueueStats:
      CREATE INDEX IF NOT EXISTS idx_gen_refund_pending ON generations(credit_status)
        WHERE status = 'failed' AND credit_status IN ('refund_failed', 'billing_reconcile_required');
      -- Total spent per user in the admin user list:
      CREATE INDEX IF NOT EXISTS idx_credits_user_spent ON credit_entries(user_id, type, amount_micro);
      -- Spending per API key, model and day (usageBreakdown, keyUsageMicro):
      CREATE INDEX IF NOT EXISTS idx_gen_cost ON generations(id, user_id, credit_status, credit_cost_micro);
      -- staleReferenceAssets:
      CREATE INDEX IF NOT EXISTS idx_assets_api_reference ON assets(created_at)
        WHERE json_extract(doc_json, '$.apiReference') = 1;
      CREATE INDEX IF NOT EXISTS idx_credits_time ON credit_entries(created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_credits_generation ON credit_entries(generation_id);
      CREATE INDEX IF NOT EXISTS idx_llm_time ON llm_usage(created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_events(created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_system_events_category_time ON system_events(category, created_at DESC, id);
      CREATE INDEX IF NOT EXISTS idx_system_events_generation ON system_events(generation_id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique ON users(phone_number) WHERE phone_number IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_nickname_unique ON users(nickname) WHERE nickname IS NOT NULL;
      CREATE TRIGGER IF NOT EXISTS trg_users_login_name_insert
      BEFORE INSERT ON users
      WHEN EXISTS (
        SELECT 1 FROM users AS existing
        WHERE existing.username COLLATE NOCASE = NEW.username COLLATE NOCASE
           OR (NEW.nickname IS NOT NULL AND existing.nickname COLLATE NOCASE = NEW.username COLLATE NOCASE)
           OR (NEW.nickname IS NOT NULL AND existing.username COLLATE NOCASE = NEW.nickname COLLATE NOCASE)
           OR (NEW.nickname IS NOT NULL AND existing.nickname COLLATE NOCASE = NEW.nickname COLLATE NOCASE)
      )
      BEGIN
        SELECT RAISE(ABORT, '登录名已被占用');
      END;
      CREATE TRIGGER IF NOT EXISTS trg_users_login_name_update
      BEFORE UPDATE OF username, nickname ON users
      WHEN EXISTS (
        SELECT 1 FROM users AS existing
        WHERE existing.id <> NEW.id
          AND (
            existing.username COLLATE NOCASE = NEW.username COLLATE NOCASE
            OR (NEW.nickname IS NOT NULL AND existing.nickname COLLATE NOCASE = NEW.username COLLATE NOCASE)
            OR (NEW.nickname IS NOT NULL AND existing.username COLLATE NOCASE = NEW.nickname COLLATE NOCASE)
            OR (NEW.nickname IS NOT NULL AND existing.nickname COLLATE NOCASE = NEW.nickname COLLATE NOCASE)
          )
      )
      BEGIN
        SELECT RAISE(ABORT, '登录名已被占用');
      END;
    `);
    seedDefaults(handle);
    handle.prepare(`
      INSERT INTO schema_meta(key, value) VALUES('schema_version', :v)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run({ v: String(SCHEMA_VERSION) });
    handle.prepare(`
      INSERT INTO schema_meta(key, value) VALUES('schema_baseline', :baseline)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run({ baseline: SCHEMA_BASELINE });
    if (migrateV12) handle.prepare(`
      INSERT INTO schema_meta(key, value) VALUES('schema_migrated_from', 'legacy-v12')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run();
    handle.prepare(`
      INSERT INTO schema_meta(key, value) VALUES('schema_applied_at', :t)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run({ t: new Date().toISOString() });
    handle.exec('COMMIT');
  } catch (error) {
    try { handle.exec('ROLLBACK'); } catch {}
    throw error;
  }
  ensureSupportChatMultiSession(handle);
}

function ensureSupportChatMultiSession(handle) {
  const supportConvSql = String(handle.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='support_conversations'").get()?.sql || '');
  if (/\buser_id\b[^,]*\bUNIQUE\b/i.test(supportConvSql)) {
    handle.exec('PRAGMA foreign_keys = OFF;');
    try {
      handle.exec(`BEGIN;
CREATE TABLE support_conversations_v2 (
  id                     TEXT PRIMARY KEY,
  user_id                TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title                  TEXT NOT NULL DEFAULT '',
  status                 TEXT NOT NULL DEFAULT 'open',
  assigned_admin_id      TEXT REFERENCES users(id),
  last_message_seq       INTEGER NOT NULL DEFAULT 0,
  last_message_sender    TEXT NOT NULL DEFAULT '',
  last_message_preview   TEXT NOT NULL DEFAULT '',
  last_message_at        TEXT,
  user_unread_count      INTEGER NOT NULL DEFAULT 0,
  admin_unread_count     INTEGER NOT NULL DEFAULT 0,
  user_last_read_seq     INTEGER NOT NULL DEFAULT 0,
  admin_last_read_seq    INTEGER NOT NULL DEFAULT 0,
  last_client_json       TEXT NOT NULL DEFAULT '{}',
  last_feishu_notified_at TEXT,
  resolved_at            TEXT,
  user_hidden_at         TEXT,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL,
  CHECK (status IN ('open', 'resolved')),
  CHECK (user_unread_count >= 0),
  CHECK (admin_unread_count >= 0)
);
INSERT INTO support_conversations_v2(
  id, user_id, title, status, assigned_admin_id, last_message_seq, last_message_sender,
  last_message_preview, last_message_at, user_unread_count, admin_unread_count,
  user_last_read_seq, admin_last_read_seq, last_client_json, last_feishu_notified_at,
  resolved_at, user_hidden_at, created_at, updated_at
)
SELECT id, user_id, COALESCE(last_message_preview, ''), status, assigned_admin_id, last_message_seq,
       last_message_sender, last_message_preview, last_message_at, user_unread_count, admin_unread_count,
       user_last_read_seq, admin_last_read_seq, last_client_json, last_feishu_notified_at,
       resolved_at, NULL, created_at, updated_at
FROM support_conversations;
DROP TABLE support_conversations;
ALTER TABLE support_conversations_v2 RENAME TO support_conversations;
COMMIT;`);
    } catch (migrationError) {
      try { handle.exec('ROLLBACK;'); } catch {}
      throw migrationError;
    } finally {
      handle.exec('PRAGMA foreign_keys = ON;');
    }
  }
  const supportAttSql = String(handle.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='support_attachments'").get()?.sql || '');
  if (/\bconversation_id\b[^,]*\bNOT\s+NULL\b/i.test(supportAttSql)) {
    handle.exec('PRAGMA foreign_keys = OFF;');
    try {
      handle.exec(`BEGIN;
CREATE TABLE support_attachments_v2 (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES support_conversations(id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  uploader_type   TEXT NOT NULL,
  uploader_id     TEXT,
  object_key      TEXT NOT NULL UNIQUE,
  mime_type       TEXT NOT NULL,
  file_name       TEXT NOT NULL DEFAULT '',
  size_bytes      INTEGER NOT NULL,
  created_at      TEXT NOT NULL,
  CHECK (uploader_type IN ('user', 'admin')),
  CHECK (size_bytes > 0)
);
INSERT INTO support_attachments_v2 SELECT * FROM support_attachments;
DROP TABLE support_attachments;
ALTER TABLE support_attachments_v2 RENAME TO support_attachments;
COMMIT;`);
    } catch (migrationError) {
      try { handle.exec('ROLLBACK;'); } catch {}
      throw migrationError;
    } finally {
      handle.exec('PRAGMA foreign_keys = ON;');
    }
  }
  if (!hasColumn(handle, 'support_conversations', 'title')) handle.exec("ALTER TABLE support_conversations ADD COLUMN title TEXT NOT NULL DEFAULT ''");
  if (!hasColumn(handle, 'support_conversations', 'user_hidden_at')) handle.exec('ALTER TABLE support_conversations ADD COLUMN user_hidden_at TEXT');
  handle.exec(`CREATE INDEX IF NOT EXISTS idx_support_conv_status_time ON support_conversations(status, last_message_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_support_conv_unread_time ON support_conversations(admin_unread_count DESC, last_message_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_support_conv_user_time ON support_conversations(user_id, user_hidden_at, last_message_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_support_msg_conv_seq ON support_messages(conversation_id, seq);
CREATE INDEX IF NOT EXISTS idx_support_att_conv ON support_attachments(conversation_id, created_at DESC);`);
}

/** For a worker thread that only reads: no schema work, and one consistent snapshot until it closes. */
export function openReadOnlyDatabase(file) {
  if (db) throw new Error('数据库已经打开');
  db = new DatabaseSync(file, { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA cache_size = -65536');
  db.exec('BEGIN');
}

export function database() {
  if (!db) throw new Error('数据库尚未打开，请先调用 openDatabase()');
  return db;
}

const statementCache = new Map();
export function sql(text) {
  let statement = statementCache.get(text);
  if (!statement) {
    statement = database().prepare(text);
    statementCache.set(text, statement);
  }
  return statement;
}

export function tx(fn) {
  const handle = database();
  if (txDepth === 0) {
    handle.exec('BEGIN IMMEDIATE');
    txDepth++;
    try {
      const result = fn();
      handle.exec('COMMIT');
      return result;
    } catch (error) {
      handle.exec('ROLLBACK');
      throw error;
    } finally {
      txDepth--;
    }
  }
  const name = `sp_${++savepointSeq}`;
  handle.exec(`SAVEPOINT ${name}`);
  txDepth++;
  try {
    const result = fn();
    handle.exec(`RELEASE ${name}`);
    return result;
  } catch (error) {
    handle.exec(`ROLLBACK TO ${name}`);
    handle.exec(`RELEASE ${name}`);
    throw error;
  } finally {
    txDepth--;
  }
}

export function readSchemaVersion() {
  const row = sql(`SELECT value FROM schema_meta WHERE key='schema_version'`).get();
  return row ? Number(row.value) : 0;
}

export function readMeta(key) {
  const row = sql('SELECT value FROM schema_meta WHERE key = :key').get({ key });
  return row ? row.value : null;
}

export function writeMeta(key, value) {
  sql(`INSERT INTO schema_meta(key, value) VALUES(:key, :value)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run({ key, value: String(value) });
}

export function closeDatabase({ checkpoint = true } = {}) {
  if (!db) return;
  try { if (checkpoint) db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* best effort */ }
  statementCache.clear();
  db.close();
  db = null;
  txDepth = 0;
}

export function resetForTests() {
  statementCache.clear();
  if (db) db.close();
  db = null;
  txDepth = 0;
}
