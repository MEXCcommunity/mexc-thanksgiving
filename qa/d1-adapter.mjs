import { DatabaseSync } from 'node:sqlite';

/** A local SQLite implementation of the D1 methods used by this campaign.
 * It is test/preview infrastructure, never part of the deployed Worker.
 */
export function createD1({ filename = ':memory:', sql = '' } = {}) {
  const database = new DatabaseSync(filename);
  database.exec('PRAGMA foreign_keys = ON');
  if (sql) database.exec(sql);

  const toJSON = row => row == null ? row : Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value])
  );
  const binding = value => {
    if (value === undefined) throw new TypeError('D1 bindings cannot be undefined');
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return value;
  };
  const meta = (started, changes = 0, lastRowId = 0) => ({
    duration: performance.now() - started,
    changes: Number(changes),
    last_row_id: Number(lastRowId),
    changed_db: Number(changes) > 0,
    rows_written: Number(changes),
    rows_read: 0,
  });

  class Prepared {
    constructor(query, values = []) { this.query = query; this.values = values; this.owner = database; }
    bind(...values) { return new Prepared(this.query, values.map(binding)); }
    statement() { return database.prepare(this.query); }
    execute() {
      const started = performance.now(), statement = this.statement();
      // D1 .run() can return rows for RETURNING statements, so preserve those.
      if (statement.columns().length) {
        const rows = statement.all(...this.values).map(toJSON);
        const info = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(this.query)
          ? database.prepare('SELECT changes() AS changes, last_insert_rowid() AS row_id').get()
          : { changes: 0, row_id: 0 };
        return { success: true, results: rows, meta: { ...meta(started, info.changes, info.row_id), rows_read: rows.length } };
      }
      const info = statement.run(...this.values);
      return { success: true, results: [], meta: meta(started, info.changes, info.lastInsertRowid) };
    }
    async run() { return this.execute(); }
    async all() {
      const started = performance.now(), rows = this.statement().all(...this.values).map(toJSON);
      return { success: true, results: rows, meta: { ...meta(started), rows_read: rows.length } };
    }
    async first(column) {
      const row = toJSON(this.statement().get(...this.values));
      if (!row) return null;
      return column === undefined ? row : row[column] ?? null;
    }
    async raw({ columnNames = false } = {}) {
      const statement = this.statement(), columns = statement.columns().map(column => column.name);
      statement.setReturnArrays(true);
      const rows = statement.all(...this.values).map(row => row.map(value => typeof value === 'bigint' ? Number(value) : value));
      return columnNames ? [columns, ...rows] : rows;
    }
  }

  return {
    prepare(query) {
      if (typeof query !== 'string' || !query.trim()) throw new TypeError('A SQL statement is required');
      return new Prepared(query);
    },
    async batch(statements) {
      if (!Array.isArray(statements) || !statements.every(statement => statement instanceof Prepared && statement.owner === database)) {
        throw new TypeError('D1 batch requires statements from this database');
      }
      database.exec('BEGIN IMMEDIATE');
      try {
        const result = statements.map(statement => statement.execute());
        database.exec('COMMIT');
        return result;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    async exec(query) {
      const started = performance.now();
      database.exec(query);
      return { count: 1, duration: performance.now() - started };
    },
    close() { database.close(); },
  };
}

export default createD1;
