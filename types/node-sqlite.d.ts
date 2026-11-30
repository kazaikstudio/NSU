// Minimal typings for the built-in `node:sqlite` module (Node >= 22.5).
// The bundled @types/node version predates the module, so declare the small
// surface used by the JSON database adapter.
declare module 'node:sqlite' {
  export interface StatementSync {
    all(...params: unknown[]): Record<string, unknown>[];
    get(...params: unknown[]): Record<string, unknown> | undefined;
    run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  }

  export interface DatabaseSync {
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    function(name: string, fn: (...args: unknown[]) => unknown): void;
    close(): void;
  }

  export const DatabaseSync: new (path: string) => DatabaseSync;
}
