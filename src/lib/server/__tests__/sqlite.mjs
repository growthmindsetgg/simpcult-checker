import { DatabaseSync } from "node:sqlite";

/** Node's own SQLite as the engine's `sql` (plain JS: this project's Node typings predate the module) */
export function openSql() {
  const db = new DatabaseSync(":memory:");
  const ready = new Map();
  return (q, ...p) => {
    let s = ready.get(q);
    if (!s) ready.set(q, (s = db.prepare(q)));
    return s.all(...p);
  };
}
