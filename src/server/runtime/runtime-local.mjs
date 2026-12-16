import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
let database;
export function localEnvironment() {
  if (!database) {
    const filename = process.env.BLUEKING_DB_PATH || ".data/blueking.sqlite";
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    const db = new DatabaseSync(filename);
    db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS blueking_migrations (name TEXT PRIMARY KEY);",
    );
    for (const f of fs
      .readdirSync("drizzle")
      .filter((x) => x.endsWith(".sql"))
      .sort()) {
      if (
        db.prepare("SELECT name FROM blueking_migrations WHERE name=?").get(f)
      )
        continue;
      db.exec("BEGIN");
      try {
        db.exec(fs.readFileSync(path.join("drizzle", f), "utf8"));
        db.prepare("INSERT INTO blueking_migrations(name) VALUES (?)").run(f);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    database = {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...params) {
            return {
              first: async () => statement.get(...params),
              all: async () => ({ results: statement.all(...params) }),
              run: async () => ({
                meta: { changes: Number(statement.run(...params).changes) },
              }),
            };
          },
        };
      },
    };
  }
  return { ...process.env, DB: database };
}
