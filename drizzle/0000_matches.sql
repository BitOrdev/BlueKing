CREATE TABLE rooms (
  id TEXT PRIMARY KEY NOT NULL,
  size INTEGER NOT NULL,
  private INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL,
  state TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX rooms_matchmaking ON rooms (status, size, private, updated);
