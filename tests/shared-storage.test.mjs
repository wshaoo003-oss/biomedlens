import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../app/lib/search-store.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { SearchStore } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);
const migration = await readFile(new URL("../drizzle/0000_bouncy_kinsey_walden.sql", import.meta.url), "utf8");
function database() {
  const sqlite = new DatabaseSync(":memory:"); sqlite.exec(migration);
  return { sqlite, prepare(sql) { return { bind(...values) { return {
    async first() { return sqlite.prepare(sql).get(...values) ?? null; },
    async run() { return sqlite.prepare(sql).run(...values); },
  }; } }; } };
}

test("independent instances share cached results through SQL", async () => {
  const db = database(); const first = new SearchStore(db); const second = new SearchStore(db);
  await first.put("shared-key", { papers: [{ pmid: "12345" }] });
  assert.equal(JSON.parse((await second.get("shared-key")).payload).papers[0].pmid, "12345");
  assert.equal((await second.health()).sharedCacheAvailable, true);
});

test("independent instances cannot both own the same running search", async () => {
  const db = database(); const first = new SearchStore(db); const second = new SearchStore(db);
  const acquired = await Promise.all([first.acquire("same", "one"), second.acquire("same", "two")]);
  assert.equal(acquired.filter(Boolean).length, 1);
  await second.release("same", "two");
  assert.equal(await second.acquire("same", "three"), false);
  await first.release("same", "one");
  assert.equal(await second.acquire("same", "three"), true);
});

test("expired search locks recover without a process restart", async () => {
  const db = database(); const first = new SearchStore(db); const second = new SearchStore(db);
  await first.acquire("expired", "old");
  db.sqlite.exec("UPDATE search_locks SET expires_at=0");
  assert.equal(await second.acquire("expired", "new"), true);
  await first.release("expired", "old");
  assert.equal(await first.acquire("expired", "other"), false);
});

test("rate reservations across instances are spaced on the shared provider clock", async () => {
  const db = database(); const first = new SearchStore(db); const second = new SearchStore(db);
  const deadline = Date.now() + 3000;
  await Promise.all([first.reserve("europepmc", deadline), second.reserve("europepmc", deadline)]);
  const state = db.sqlite.prepare("SELECT next_at FROM provider_state WHERE provider='europepmc'").get();
  assert.ok(state.next_at >= Date.now());
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM provider_state").get().n, 1);
});

test("429 cooldown is visible to other instances and rejects immediately", async () => {
  const db = database(); const first = new SearchStore(db); const second = new SearchStore(db);
  await first.failure("ncbi", 429, 120_000);
  await second.success("ncbi");
  const before = Date.now();
  await assert.rejects(second.reserve("ncbi", before + 1000), (error) => error.retryAt >= before + 119_000);
  assert.ok(Date.now() - before < 200);
});

test("an overfull queue does not keep extending provider reservations", async () => {
  const db = database(); const store = new SearchStore(db);
  const nextAt = Date.now() + 10_000;
  db.sqlite.prepare("INSERT INTO provider_state (provider,next_at) VALUES (?,?)").run("ncbi", nextAt);
  await assert.rejects(store.reserve("ncbi", Date.now() + 5000));
  assert.equal(db.sqlite.prepare("SELECT next_at FROM provider_state WHERE provider='ncbi'").get().next_at, nextAt);
});

test("stale content expires at the retention limit and zero results have a short TTL", async () => {
  const db = database(); const store = new SearchStore(db);
  await store.put("empty", { papers: [] }, { empty: true });
  const row = await store.get("empty");
  assert.equal(row.expires_at, row.stale_until);
  assert.equal(row.expires_at - row.created_at, 60_000);
  db.sqlite.exec("UPDATE search_cache SET stale_until=0");
  assert.equal(await store.get("empty"), null);
});
