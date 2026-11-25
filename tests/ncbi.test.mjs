import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../app/lib/ncbi.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { createNcbiClient } = await import(`data:text/javascript;base64,${Buffer.from(compiled.outputText).toString("base64")}`);

function fixture(responses, options = {}) {
  const calls = [];
  const delays = [];
  const client = createNcbiClient({
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), signal: init.signal });
      const value = responses.shift();
      if (value instanceof Error) throw value;
      return value ?? Response.json({ esearchresult: { idlist: ["12345"], count: "1" } });
    },
    sleep: async (ms) => { delays.push(ms); },
    minIntervalMs: 0,
    random: () => 0,
    ...options,
  });
  return { client, calls, delays };
}

test("retries upstream 500, records actual attempts, and returns the recovered response", async () => {
  const { client, calls } = fixture([new Response("NCBI error", { status: 500 })]);
  const value = await client.request("esearch.fcgi", new URLSearchParams({ db: "pubmed" }), "json", 1);
  assert.match(value, /12345/);
  assert.equal(calls.length, 2);
  assert.equal(client.metrics.apiCalls, 2);
  assert.equal(client.metrics.retries, 1);
});

test("429 observes bounded Retry-After and recovers", async () => {
  const { client, delays } = fixture([new Response("Rate limited", { status: 429, headers: { "Retry-After": "1" } })]);
  await client.request("esearch.fcgi", new URLSearchParams(), "json");
  assert.ok(delays.some((ms) => ms >= 1000));
  assert.equal(client.metrics.apiCalls, 2);
});

test("does not retry a permanent 400 error", async () => {
  const { client, calls } = fixture([new Response("Bad query", { status: 400 })]);
  await assert.rejects(client.request("esearch.fcgi", new URLSearchParams(), "json"), (error) => error.upstreamStatus === 400 && !error.retryable);
  assert.equal(calls.length, 1);
});

test("rejects an HTML error page returned as 200 instead of treating it as empty PubMed results", async () => {
  const { client, calls } = fixture([new Response("<html>Server Error</html>"), new Response("<html>Server Error</html>")]);
  await assert.rejects(client.request("esearch.fcgi", new URLSearchParams(), "json"), (error) => error.code === "NCBI_INVALID_RESPONSE");
  assert.equal(calls.length, 2);
});

test("reserves EFetch capacity and never exceeds the six-call budget", async () => {
  const { client, calls } = fixture([]);
  for (let i = 0; i < 5; i++) await client.request("esearch.fcgi", new URLSearchParams(), "json", 1);
  await assert.rejects(client.request("esearch.fcgi", new URLSearchParams(), "json", 1), (error) => error.code === "NCBI_BUDGET_EXHAUSTED");
  await client.request("efetch.fcgi", new URLSearchParams(), "json");
  assert.equal(calls.length, 6);
  assert.equal(client.metrics.apiCalls, 6);
});

test("honors the total deadline without issuing an outbound request", async () => {
  const { client, calls } = fixture([], { now: () => 1000, deadlineMs: 0 });
  await assert.rejects(client.request("esearch.fcgi", new URLSearchParams(), "json"), (error) => error.code === "NCBI_TIMEOUT");
  assert.equal(calls.length, 0);
});

test("aborts a stalled fetch and returns a bounded timeout", async () => {
  const { client } = fixture([], {
    requestTimeoutMs: 5,
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }),
  });
  await assert.rejects(client.request("esearch.fcgi", new URLSearchParams(), "json"), (error) => error.code === "NCBI_TIMEOUT");
  assert.equal(client.metrics.apiCalls, 2);
});
