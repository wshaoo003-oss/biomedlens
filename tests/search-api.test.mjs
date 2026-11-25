import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";

const originalFetch = globalThis.fetch;
let activeTransport;
let activeCalls;
globalThis.fetch = async (url, init) => {
  assert.ok(activeTransport, "Unexpected external network call");
  activeCalls.push(String(url));
  return activeTransport(new URL(url), init);
};
const { default: worker } = await import("../dist/server/index.js");
after(() => { globalThis.fetch = originalFetch; });

const migration = await readFile(new URL("../drizzle/0000_bouncy_kinsey_walden.sql", import.meta.url), "utf8");
function database() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(migration);
  return { sqlite, prepare(sql) { return { bind(...values) { return {
    async first() { return sqlite.prepare(sql).get(...values) ?? null; },
    async run() { return sqlite.prepare(sql).run(...values); },
  }; } }; } };
}

const record = { id: "999007", pmid: "999007", source: "MED", pmcid: "PMC999007", doi: "10.0000/fixture", title: "Fixture skeletal muscle exercise study", abstractText: "<p>Exercise and muscle outcomes.</p>", pubYear: "2025", journalInfo: { journal: { title: "Fixture journal" } }, authorList: { author: [{ fullName: "Fixture Author" }] }, meshHeadingList: { meshHeading: [{ descriptorName: "Muscle" }] } };
const xml = `<?xml version="1.0"?><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>999008</PMID><Article><ArticleTitle>Fixture PubMed study</ArticleTitle><Abstract><AbstractText>Exercise outcomes.</AbstractText></Abstract></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>`;
function success(url) {
  if (url.hostname === "www.ebi.ac.uk") return Response.json({ hitCount: 1, resultList: { result: [record] } });
  return url.pathname.endsWith("efetch.fcgi") ? new Response(xml) : Response.json({ esearchresult: { idlist: ["999008"], count: "1" } });
}

async function invoke(db, body = JSON.stringify({ query: "skeletal muscle exercise", limit: 5 })) {
  const response = await worker.fetch(new Request("http://localhost/api/search", { method: "POST", headers: { "content-type": "application/json", host: "localhost" }, body }), { DB: db, ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} });
  return { response, data: await response.json() };
}

test("Europe PMC returns complete records without making an NCBI call", async () => {
  activeCalls = []; activeTransport = success;
  const { response, data } = await invoke(database());
  assert.equal(response.status, 200);
  assert.equal(data.papers[0].pmid, "999007");
  assert.equal(data.papers[0].doi, record.doi);
  assert.equal(data.papers[0].abstract, "Exercise and muscle outcomes.");
  assert.deepEqual(data.papers[0].mesh, ["Muscle"]);
  assert.equal(data.metrics.storage, "shared");
  assert.equal(data.metrics.apiCalls, 3);
  assert.equal(activeCalls.length, 3);
  assert.ok(activeCalls.every((url) => url.includes("ebi.ac.uk")));
});

test("shared cache serves the same query without additional external calls", async () => {
  const db = database(); activeCalls = []; activeTransport = success;
  await invoke(db);
  const { response, data } = await invoke(db);
  assert.equal(response.status, 200);
  assert.equal(data.metrics.cache, "hit");
  assert.equal(data.metrics.apiCalls, 0);
  assert.equal(activeCalls.length, 3);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM search_cache").get().n, 1);
});

test("three simultaneous identical searches share a single retrieval", async () => {
  const db = database(); activeCalls = []; activeTransport = success;
  const results = await Promise.all([invoke(db), invoke(db), invoke(db)]);
  assert.ok(results.every(({ response }) => response.status === 200));
  assert.equal(results.filter(({ data }) => data.metrics.cache === "miss").length, 1);
  assert.equal(activeCalls.length, 3);
});

test("a failed Europe PMC route preserves successful routes", async () => {
  activeCalls = []; activeTransport = (url) => url.searchParams.get("query")?.includes("PUB_TYPE") ? new Response("Unavailable", { status: 500 }) : success(url);
  const { response, data } = await invoke(database());
  assert.equal(response.status, 200);
  assert.equal(data.papers.length, 1);
  assert.ok(data.warnings.length >= 1);
  assert.ok(activeCalls.every((url) => url.includes("ebi.ac.uk")));
});

test("Europe PMC 429 switches to PubMed instead of failing the whole search", async () => {
  activeCalls = []; activeTransport = (url) => url.hostname === "www.ebi.ac.uk" ? new Response("Rate limited", { status: 429 }) : success(url);
  const { response, data } = await invoke(database());
  assert.equal(response.status, 200);
  assert.equal(data.papers[0].pmid, "999008");
  assert.equal(data.metrics.provider, "ncbi");
  assert.equal(data.metrics.apiCalls, activeCalls.length);
});

test("unavailable providers open shared circuits and subsequent searches avoid hammering them", async () => {
  const db = database(); activeCalls = []; activeTransport = () => new Response("Unavailable", { status: 429 });
  const first = await invoke(db);
  assert.equal(first.response.status, 503);
  activeCalls = [];
  const second = await invoke(db, JSON.stringify({ query: "different muscle search", limit: 5 }));
  assert.equal(second.response.status, 503);
  assert.equal(activeCalls.length, 0);
});

test("upstream outage uses stale results with an explicit stale label and original date", async () => {
  const db = database(); activeCalls = []; activeTransport = success;
  const first = await invoke(db);
  db.sqlite.exec("UPDATE search_cache SET expires_at=0");
  activeTransport = () => new Response("Unavailable", { status: 429 });
  const second = await invoke(db);
  assert.equal(second.response.status, 200);
  assert.equal(second.data.metrics.cache, "stale");
  assert.equal(second.data.retrievedAt, first.data.retrievedAt);
  assert.equal(second.data.papers[0].pmid, "999007");
});

test("genuinely empty successful searches stay empty and avoid NCBI fallback", async () => {
  activeCalls = []; activeTransport = () => Response.json({ hitCount: 0, resultList: { result: [] } });
  const { response, data } = await invoke(database());
  assert.equal(response.status, 200);
  assert.deepEqual(data.papers, []);
  assert.equal(activeCalls.length, 3);
});

test("Chinese biomedical terms are normalized before Europe PMC retrieval", async () => {
  activeCalls = []; activeTransport = success;
  const { response } = await invoke(database(), JSON.stringify({ query: "衰老骨骼肌相关研究", limit: 5 }));
  assert.equal(response.status, 200);
  assert.ok(activeCalls.every((url) => new URL(url).searchParams.get("query").includes('"skeletal muscle"')));
});

test("invalid JSON and missing query make no external requests", async () => {
  activeCalls = []; activeTransport = success;
  assert.equal((await invoke(database(), "{")).response.status, 400);
  assert.equal((await invoke(database(), "null")).response.status, 400);
  assert.equal(activeCalls.length, 0);
});
