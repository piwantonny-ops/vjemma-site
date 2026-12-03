import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

export interface SqlResult<T = Record<string, unknown>> {
  results: T[];
  meta: {
    changes?: number;
    last_row_id?: number;
  };
}

export interface SqlPrepared {
  bind: (...values: unknown[]) => SqlPrepared;
  first: <T = Record<string, unknown>>(colName?: string) => Promise<T | null>;
  run: <T = Record<string, unknown>>() => Promise<SqlResult<T>>;
  all: <T = Record<string, unknown>>() => Promise<SqlResult<T>>;
}

export interface SqlStore {
  prepare: (query: string) => SqlPrepared;
  exec: (query: string) => Promise<void>;
}

function resolveSqlitePath(): string {
  if (process.env.SQLITE_DB_PATH && process.env.SQLITE_DB_PATH.trim()) {
    return path.resolve(process.env.SQLITE_DB_PATH.trim());
  }
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    return '/tmp/vjemma.sqlite';
  }
  return path.resolve(process.cwd(), '.data', 'vjemma.sqlite');
}

let cachedStore: SqlStore | null = null;

export function getSqlStore(): SqlStore {
  if (cachedStore) return cachedStore;

  const dbFilePath = resolveSqlitePath();
  const dir = path.dirname(dbFilePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const req = createRequire(import.meta.url);
  const { DatabaseSync } = req('node:sqlite') as {
    DatabaseSync: new (filePath: string) => {
      exec: (sql: string) => void;
      prepare: (sql: string) => {
        get: (...params: unknown[]) => Record<string, unknown> | undefined;
        run: (...params: unknown[]) => { changes?: number | bigint; lastInsertRowid?: number | bigint };
        all: (...params: unknown[]) => Record<string, unknown>[];
      };
    };
  };

  const sqlite = new DatabaseSync(dbFilePath);
  sqlite.exec('PRAGMA journal_mode = WAL;');

  const buildStatement = (query: string, boundValues: unknown[] = []): SqlPrepared => {
    const cleanParams = boundValues.map((v) =>
      v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v
    );

    return {
      bind(...values: unknown[]) {
        return buildStatement(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...cleanParams);
        if (!row) return null;
        if (colName) {
          return (row[colName] as T) ?? null;
        }
        return { ...row } as T;
      },
      async run<T = Record<string, unknown>>(): Promise<SqlResult<T>> {
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...cleanParams);
        return {
          results: [],
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<SqlResult<T>> {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...cleanParams);
        return {
          results: rows.map((r) => ({ ...r }) as T),
          meta: {},
        };
      },
    };
  };

  cachedStore = {
    prepare(query: string) {
      return buildStatement(query);
    },
    async exec(query: string) {
      sqlite.exec(query);
    },
  };

  return cachedStore;
}
