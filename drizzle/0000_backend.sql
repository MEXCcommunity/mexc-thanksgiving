CREATE TABLE participants (id TEXT PRIMARY KEY, session_hash TEXT NOT NULL UNIQUE, locale TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, engaged_at TEXT);
--> statement-breakpoint
CREATE TABLE letter_receipts (id TEXT PRIMARY KEY, participant_id TEXT REFERENCES participants(id), product_id TEXT NOT NULL, nickname TEXT NOT NULL, locale TEXT NOT NULL, copy_version TEXT NOT NULL, headline TEXT NOT NULL, body_json TEXT NOT NULL, team TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE bottles (id TEXT PRIMARY KEY, participant_id TEXT REFERENCES participants(id), text TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL, locale TEXT NOT NULL, consent_version TEXT NOT NULL, consented_at TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT);
--> statement-breakpoint
CREATE TABLE events (id TEXT PRIMARY KEY, participant_id TEXT REFERENCES participants(id), type TEXT NOT NULL, entity_id TEXT, product_id TEXT, locale TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE admin_audit (id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, actor_email TEXT NOT NULL, action TEXT NOT NULL, dataset TEXT, record_id TEXT, details_json TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE rate_limits (scope TEXT PRIMARY KEY, window_at INTEGER NOT NULL, n INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX letters_participant ON letter_receipts(participant_id,created_at);
--> statement-breakpoint
CREATE INDEX letters_product ON letter_receipts(product_id,created_at);
--> statement-breakpoint
CREATE INDEX bottles_public ON bottles(status,created_at);
--> statement-breakpoint
CREATE INDEX bottles_participant ON bottles(participant_id,created_at);
--> statement-breakpoint
CREATE INDEX events_type ON events(type,created_at);
--> statement-breakpoint
CREATE INDEX events_participant ON events(participant_id,created_at);
