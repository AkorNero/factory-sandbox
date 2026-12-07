import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR } from '../src/migrate.ts';

/**
 * The rules every migration file follows, checked on the SQL text. A database made before migrations existed (the #28
 * volume) is adopted by running them all over tables that are already there, so each one is re-runnable (IF NOT
 * EXISTS); and later migrations only add, never touching the rows (0001_baseline.sql).
 */
const files = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

/** The SQL with its `--` comments taken out, so a comment can mention any word. */
const sqlOf = (file: string) => readFileSync(join(MIGRATIONS_DIR, file), 'utf8').replace(/--.*$/gm, '');

describe('migration files', () => {
  it('are numbered 0001, 0002, … with no gaps, and named in snake_case', () => {
    files.forEach((file, i) => {
      expect(file).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
      expect(file.slice(0, 4), file).toBe(String(i + 1).padStart(4, '0'));
    });
  });

  it('create tables, indexes and columns only IF NOT EXISTS, so running one again changes nothing', () => {
    for (const file of files) {
      const sql = sqlOf(file);
      expect(sql, file).not.toMatch(/\bCREATE\s+(TABLE|(UNIQUE\s+)?INDEX)\s+(?!IF\s+NOT\s+EXISTS\b)/i);
      expect(sql, file).not.toMatch(/\bADD\s+(?!COLUMN\s+IF\s+NOT\s+EXISTS\b)/i);
    }
  });

  it('only add: nothing is dropped, renamed, retyped, or rewritten row by row', () => {
    for (const file of files) {
      const sql = sqlOf(file);
      expect(sql, file).not.toMatch(/\b(DROP|RENAME|TRUNCATE)\b/i);
      expect(sql, file).not.toMatch(/\bALTER\s+COLUMN\b/i);
      expect(sql, file).not.toMatch(/\bUPDATE\s+\w+\s+SET\b|\bDELETE\s+FROM\b/i);
    }
  });
});
