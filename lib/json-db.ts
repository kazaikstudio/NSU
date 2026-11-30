// A file-backed database for local/dev use when PostgreSQL is not configured.
//
// The JSON files in `db/` are the source of truth. Every query rebuilds a tiny
// in-memory SQLite database from those files (only when they change), runs the
// application's PostgreSQL-flavoured SQL through a small compatibility layer,
// and writes the tables back to disk after a mutation. PostgreSQL remains the
// database of choice in production; this adapter just makes the app work with
// nothing but the repository checked out.

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type * as NodeSqlite from 'node:sqlite';

export interface JsonColumnSchema {
  type: string;
  notNull?: boolean;
  unique?: boolean;
  default?: string | number | boolean | null;
}

export interface JsonTableSchema {
  primaryKey: string[];
  autoIncrement?: string;
  columns: Record<string, JsonColumnSchema>;
}

export interface JsonDatabaseSchema {
  version: number;
  description?: string;
  tables: Record<string, JsonTableSchema>;
}

export interface JsonQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number;
  command?: string;
  fields?: unknown[];
}

const dataDir = process.env.JSON_DB_DIR
  ? path.resolve(process.env.JSON_DB_DIR)
  : path.join(process.cwd(), 'db');
const schemaFile = path.join(dataDir, 'schema.json');

let schemaCache: JsonDatabaseSchema | null = null;
let active: { database: NodeSqlite.DatabaseSync; signature: string } | null = null;
let transactionSnapshot: Record<string, unknown[]> | null = null;

// `node:sqlite` is only needed when the JSON database is actually used, so a
// PostgreSQL deployment on an older Node.js runtime never loads the module.
let DatabaseSyncCtor: typeof NodeSqlite.DatabaseSync | null = null;

function getDatabaseSync() {
  if (!DatabaseSyncCtor) {
    try {
      const nodeRequire = createRequire(path.join(process.cwd(), 'noop.cjs'));
      const sqlite = nodeRequire('node:sqlite') as typeof NodeSqlite;
      DatabaseSyncCtor = sqlite.DatabaseSync;
    } catch (error) {
      throw new Error(
        'The JSON database needs Node.js 23.4+ (or Node.js 22.5+ with NODE_OPTIONS=--experimental-sqlite).',
        { cause: error },
      );
    }
  }
  return DatabaseSyncCtor;
}

function readSchema(): JsonDatabaseSchema {
  if (schemaCache) return schemaCache;

  const parsed = JSON.parse(fs.readFileSync(schemaFile, 'utf8')) as JsonDatabaseSchema;
  if (!parsed || typeof parsed !== 'object' || !parsed.tables || typeof parsed.tables !== 'object') {
    throw new Error(`Invalid JSON database schema: ${schemaFile}`);
  }

  schemaCache = parsed;
  return parsed;
}

function tableFile(table: string) {
  return path.join(dataDir, `${table}.json`);
}

function readRows(table: string): Record<string, unknown>[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(tableFile(table), 'utf8')) as { rows?: unknown };
    return Array.isArray(parsed?.rows)
      ? parsed.rows as Record<string, unknown>[]
      : Array.isArray(parsed)
        ? parsed as Record<string, unknown>[]
        : [];
  } catch {
    return [];
  }
}

function writeFileAtomic(file: string, contents: string) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, contents, 'utf8');
  fs.renameSync(temp, file);
}

function signature(): string {
  return Object.keys(readSchema().tables).map((table) => {
    try {
      const stat = fs.statSync(tableFile(table));
      return `${table}:${stat.mtimeMs}:${stat.size}`;
    } catch {
      return `${table}:missing`;
    }
  }).join('|');
}

function sqliteType(type: string) {
  const normalized = type.toUpperCase();
  if (/INT|SERIAL/.test(normalized)) return 'INTEGER';
  if (/BOOL/.test(normalized)) return 'INTEGER';
  if (/REAL|DOUBLE|FLOAT|NUMERIC|DECIMAL/.test(normalized)) return 'REAL';
  return 'TEXT';
}

function defaultSql(value: JsonColumnSchema['default']) {
  if (value === undefined || value === null) return '';
  if (value === 'NOW()' || value === 'CURRENT_TIMESTAMP') return 'DEFAULT (NOW())';
  if (typeof value === 'number') return `DEFAULT ${value}`;
  if (typeof value === 'boolean') return `DEFAULT ${value ? 1 : 0}`;
  return `DEFAULT '${String(value).replace(/'/g, "''")}'`;
}

function normalizeValue(value: unknown) {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (Array.isArray(value) || (value !== null && typeof value === 'object')) return JSON.stringify(value);
  return value;
}

function booleanColumns(): Set<string> {
  const names = new Set<string>();
  for (const table of Object.values(readSchema().tables)) {
    for (const [column, definition] of Object.entries(table.columns)) {
      if (/BOOL/i.test(definition.type)) names.add(column);
    }
  }
  return names;
}

function buildDatabase(): NodeSqlite.DatabaseSync {
  const schema = readSchema();
  const database = new (getDatabaseSync())(':memory:');
  database.function('NOW', () => new Date().toISOString());

  for (const [tableName, table] of Object.entries(schema.tables)) {
    const definitions = Object.entries(table.columns).map(([column, definition]) => {
      const isAutoIncrement = column === table.autoIncrement;
      const isPrimaryKey = table.primaryKey.length === 1 && table.primaryKey[0] === column;
      let sql = `"${column}" ${sqliteType(definition.type)}`;

      if (isAutoIncrement) sql += ' PRIMARY KEY AUTOINCREMENT';
      else if (isPrimaryKey) sql += ' PRIMARY KEY';
      if (definition.notNull) sql += ' NOT NULL';
      if (definition.unique) sql += ' UNIQUE';

      const fallback = defaultSql(definition.default);
      if (fallback) sql += ` ${fallback}`;
      return sql;
    });

    if (table.primaryKey.length > 1) {
      definitions.push(`PRIMARY KEY (${table.primaryKey.map((column) => `"${column}"`).join(', ')})`);
    }

    database.exec(`CREATE TABLE "${tableName}" (${definitions.join(', ')})`);

    const columns = Object.keys(table.columns);
    const insert = database.prepare(
      `INSERT INTO "${tableName}" (${columns.map((column) => `"${column}"`).join(', ')}) `
      + `VALUES (${columns.map(() => '?').join(', ')})`,
    );

    for (const row of readRows(tableName)) {
      insert.run(...columns.map((column) => normalizeValue(row[column])));
    }
  }

  return database;
}

function getDatabase(): NodeSqlite.DatabaseSync {
  const current = signature();
  if (!active || active.signature !== current) {
    active?.database.close();
    active = { database: buildDatabase(), signature: current };
  }
  return active.database;
}

let booleanColumnCache: Set<string> | null = null;

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  booleanColumnCache ??= booleanColumns();
  const result: Record<string, unknown> = {};
  for (const [column, value] of Object.entries(row)) {
    result[column] = booleanColumnCache.has(column) && value !== null ? Boolean(value) : value;
  }
  return result;
}

function persist(database: NodeSqlite.DatabaseSync) {
  for (const table of Object.keys(readSchema().tables)) {
    const rows = database.prepare(`SELECT * FROM "${table}"`).all().map(normalizeRow);
    writeFileAtomic(tableFile(table), `${JSON.stringify({ rows }, null, 2)}\n`);
  }
  if (active) active.signature = signature();
}

// Translate the handful of PostgreSQL constructs used by the app into SQLite.
function translate(sql: string, params: unknown[]) {
  let text = sql.trim();

  // pg positional parameters -> SQLite numbered parameters.
  text = text.replace(/\$(\d+)/g, '?$1');

  // `= ANY($1::text[])` -> `IN (SELECT value FROM json_each(?1))`.
  text = text.replace(
    /=\s*ANY\(\?(\d+)(?:::\w+(?:\[\])?)?\)/gi,
    '= (SELECT value FROM json_each(?$1))',
  );

  // SQLite does not need the casts used throughout the queries.
  text = text.replace(
    /::(?:text(?:\[\])?|int(?:eger)?|bigint|numeric|boolean|double precision|timestamp|date|bytea)/gi,
    '',
  );

  // SQLite's LIKE is case-insensitive for ASCII already, and accepts an
  // explicit escape character just like PostgreSQL's default backslash.
  text = text.replace(/\bILIKE\b/gi, 'LIKE');
  text = text.replace(
    /(\bLIKE\s+(?:\?\d+|'(?:[^']|'')*'))/gi,
    "$1 ESCAPE '\\'",
  );

  text = text.replace(
    /\bTRUNCATE\s+TABLE\s+([A-Za-z_][\w]*)(?:\s+RESTART\s+IDENTITY)?/gi,
    'DELETE FROM $1',
  );
  text = text.replace(/\bCURRENT_TIMESTAMP\b/gi, 'NOW()');

  return { text, values: params.map(normalizeValue) };
}

function isNoOp(sql: string) {
  return /^(?:CREATE|ALTER|DROP)\b/i.test(sql)
    || /^(?:SAVEPOINT|RELEASE)\b/i.test(sql);
}

function emptyResult<T>(): JsonQueryResult<T> {
  return { rows: [], rowCount: 0, fields: [] };
}

function takeTransactionSnapshot() {
  const database = getDatabase();
  transactionSnapshot = {};
  for (const table of Object.keys(readSchema().tables)) {
    transactionSnapshot[table] = database.prepare(`SELECT * FROM "${table}"`).all()
      .map((row: Record<string, unknown>) => ({ ...row }));
  }
}

function rollbackTransaction() {
  if (!transactionSnapshot) return;
  for (const [table, rows] of Object.entries(transactionSnapshot)) {
    writeFileAtomic(tableFile(table), `${JSON.stringify({ rows }, null, 2)}\n`);
  }
  transactionSnapshot = null;
  active = null;
}

function execute<T>(sqlOrConfig: string | { text: string; values?: unknown[] }, values: unknown[] = []): JsonQueryResult<T> {
  const sql = typeof sqlOrConfig === 'string' ? sqlOrConfig : sqlOrConfig.text;
  const params = typeof sqlOrConfig === 'string'
    ? values
    : (sqlOrConfig.values ?? values);

  const trimmed = sql.trim();

  if (/^BEGIN\b/i.test(trimmed)) {
    takeTransactionSnapshot();
    return emptyResult<T>();
  }
  if (/^(?:COMMIT|END)\b/i.test(trimmed)) {
    transactionSnapshot = null;
    return emptyResult<T>();
  }
  if (/^ROLLBACK\b/i.test(trimmed)) {
    rollbackTransaction();
    return emptyResult<T>();
  }
  if (isNoOp(trimmed)) {
    return emptyResult<T>();
  }

  const database = getDatabase();
  const truncateTable = trimmed.match(/^TRUNCATE\s+TABLE\s+([A-Za-z_][\w]*)/i)?.[1];
  const { text, values: bound } = translate(sql, params);
  const command = (text.match(/^[A-Z]+/) ?? ['SELECT'])[0];

  // A few legacy call sites send several statements in a single string.
  if (!bound.length && text.replace(/;\s*$/, '').includes(';')) {
    database.exec(text);
    persist(database);
    return { rows: [], rowCount: 0, command, fields: [] };
  }

  const statement = database.prepare(text);
  const isWrite = /^(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(text);

  if (isWrite) {
    if (/\bRETURNING\b/i.test(text)) {
      const rows = statement.all(...bound).map(normalizeRow);
      persist(database);
      return { rows: rows as T[], rowCount: rows.length, command, fields: [] };
    }

    const { changes } = statement.run(...bound);
    if (truncateTable) {
      try {
        database.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(truncateTable);
      } catch {
        // sqlite_sequence only exists when an AUTOINCREMENT table is present.
      }
    }
    persist(database);
    return { rows: [], rowCount: changes, command, fields: [] };
  }

  const rows = statement.all(...bound).map(normalizeRow);
  return { rows: rows as T[], rowCount: rows.length, command, fields: [] };
}

export interface JsonPoolClient {
  query<T = Record<string, unknown>>(
    sqlOrConfig: string | { text: string; values?: unknown[] },
    values?: unknown[],
  ): Promise<JsonQueryResult<T>>;
  release(): void;
}

export interface JsonPool {
  query<T = Record<string, unknown>>(
    sqlOrConfig: string | { text: string; values?: unknown[] },
    values?: unknown[],
  ): Promise<JsonQueryResult<T>>;
  connect(): Promise<JsonPoolClient>;
  on(event: string, listener: (...args: unknown[]) => void): JsonPool;
  end(): Promise<void>;
}

export const jsonPool: JsonPool = {
  async query<T = Record<string, unknown>>(
    sqlOrConfig: string | { text: string; values?: unknown[] },
    values?: unknown[],
  ) {
    return execute<T>(sqlOrConfig, values);
  },

  async connect() {
    return {
      async query<T = Record<string, unknown>>(
        sqlOrConfig: string | { text: string; values?: unknown[] },
        values?: unknown[],
      ) {
        return execute<T>(sqlOrConfig, values);
      },
      release: () => {},
    };
  },

  on() {
    return jsonPool;
  },

  async end() {
    active?.database.close();
    active = null;
  },
};
