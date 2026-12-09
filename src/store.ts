// Local storage for the watchlist and preferences: one SQLite file (data/flipwise.db), bun:sqlite, no ORM.
// Each watched product is one JSON document, the same shape the browser builds.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config";

export const MAX_WATCH = 200;
export const ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;

let db: Database;

export function openStore(path = config.dbPath) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(`CREATE TABLE IF NOT EXISTS watch (
    id TEXT PRIMARY KEY,
    doc TEXT NOT NULL,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  db.run("CREATE TABLE IF NOT EXISTS prefs (id INTEGER PRIMARY KEY CHECK (id = 1), doc TEXT NOT NULL)");
  // finished scans, so "Recent scans" can reopen them without spending credits again
  db.run("CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, at TEXT NOT NULL, summary TEXT NOT NULL, results TEXT NOT NULL)");
  return db;
}

export const MAX_SCANS = 20;

export function addScan(summary: Record<string, unknown>, results: unknown[]) {
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  db.query("INSERT INTO scans (id, at, summary, results) VALUES (?, ?, ?, ?)").run(id, at, JSON.stringify(summary), JSON.stringify(results));
  db.query("DELETE FROM scans WHERE id NOT IN (SELECT id FROM scans ORDER BY at DESC LIMIT ?)").run(MAX_SCANS);
  return { id, at };
}

export function listScans() {
  const rows = db.query("SELECT id, at, summary FROM scans ORDER BY at DESC").all() as { id: string; at: string; summary: string }[];
  return rows.map((r) => ({ ...JSON.parse(r.summary), id: r.id, at: r.at }));
}

export function getScan(id: string) {
  const row = db.query("SELECT id, at, summary, results FROM scans WHERE id = ?").get(id) as { id: string; at: string; summary: string; results: string } | null;
  return row ? { ...JSON.parse(row.summary), id: row.id, at: row.at, results: JSON.parse(row.results) } : null;
}

export function deleteScan(id: string) {
  db.query("DELETE FROM scans WHERE id = ?").run(id);
}

const now = () => new Date().toISOString();

export function listWatch(): Record<string, unknown>[] {
  const rows = db.query("SELECT id, doc FROM watch ORDER BY added_at").all() as { id: string; doc: string }[];
  return rows.map((r) => ({ ...JSON.parse(r.doc), _id: r.id }));
}

export function getWatch(id: string): Record<string, unknown> | null {
  const row = db.query("SELECT doc FROM watch WHERE id = ?").get(id) as { doc: string } | null;
  return row ? JSON.parse(row.doc) : null;
}

export function setWatch(id: string, doc: Record<string, unknown>) {
  const exists = getWatch(id) !== null;
  if (!exists) {
    const n = (db.query("SELECT COUNT(*) AS n FROM watch").get() as { n: number }).n;
    if (n >= MAX_WATCH) return { ok: false as const, code: "quota_exceeded" };
  }
  const { _id, ...clean } = doc;
  db.query(`INSERT INTO watch (id, doc, added_at, updated_at) VALUES (?1, ?2, ?3, ?3)
            ON CONFLICT(id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at`).run(id, JSON.stringify(clean), now());
  return { ok: true as const };
}

// merge fields into an existing document (a re-check updates prices, notes and history)
export function patchWatch(id: string, fields: Record<string, unknown>) {
  const cur = getWatch(id);
  if (!cur) return { ok: false as const, code: "not_found" };
  const { _id, ...clean } = fields;
  db.query("UPDATE watch SET doc = ?, updated_at = ? WHERE id = ?").run(JSON.stringify({ ...cur, ...clean }), now(), id);
  return { ok: true as const };
}

export function deleteWatch(id: string) {
  db.query("DELETE FROM watch WHERE id = ?").run(id);
}

export function getPrefs(): Record<string, unknown> {
  const row = db.query("SELECT doc FROM prefs WHERE id = 1").get() as { doc: string } | null;
  return row ? JSON.parse(row.doc) : {};
}

export function setPrefs(doc: Record<string, unknown>) {
  db.query("INSERT INTO prefs (id, doc) VALUES (1, ?1) ON CONFLICT(id) DO UPDATE SET doc = excluded.doc").run(JSON.stringify(doc));
}
