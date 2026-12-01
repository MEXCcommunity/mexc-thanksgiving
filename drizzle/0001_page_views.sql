CREATE TABLE page_views (id TEXT PRIMARY KEY, visitor_hash TEXT NOT NULL, path TEXT NOT NULL, created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX page_views_created_at ON page_views(created_at);
--> statement-breakpoint
CREATE INDEX page_views_visitor ON page_views(visitor_hash,created_at);
