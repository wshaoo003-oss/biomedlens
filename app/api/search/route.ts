import { searchLiterature, UnsupportedQuery } from "../../lib/retrieval";
import { SearchStore } from "../../lib/search-store";
import { searchEnvironment } from "../../lib/runtime";

export const runtime = "edge";

async function keyFor(query: string, limit: number) {
  const bytes = new TextEncoder().encode(`epmc-v1|${limit}|${query}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function POST(request: Request) {
  const started = Date.now();
  const deadline = started + 26_000;
  let input: any;
  try { input = await request.json(); } catch {
    return Response.json({ error: "Invalid JSON request.", code: "INVALID_REQUEST" }, { status: 400 });
  }
  if (!input || typeof input !== "object" || typeof input.query !== "string") return Response.json({ error: "A biomedical query is required.", code: "INVALID_REQUEST" }, { status: 400 });
  const query = input.query.replace(/\s+/g, " ").trim().slice(0, 600);
  if (query.length < 2) return Response.json({ error: "A biomedical query is required.", code: "INVALID_REQUEST" }, { status: 400 });
  const count = Number(input.limit ?? 12);
  const limit = Number.isFinite(count) ? Math.max(1, Math.min(20, Math.floor(count))) : 12;
  const store = new SearchStore(searchEnvironment().DB);
  const key = await keyFor(query, limit);
  const cached = await store.get(key);
  const result = (body: any, cacheState: string, createdAt = Date.now()) => Response.json({
    ...body, query,
    metrics: { ...body.metrics, ...(cacheState !== "miss" ? { originalApiCalls: body.metrics.apiCalls, apiCalls: 0, retries: 0 } : {}), latencyMs: Date.now() - started, cache: cacheState, cacheAgeSeconds: Math.max(0, Math.round((Date.now() - createdAt) / 1000)), storage: store.mode },
  }, { headers: { "Cache-Control": "no-store", "X-BioMedLens-Cache": cacheState } });
  if (cached && cached.expires_at > started) return result(JSON.parse(cached.payload), "hit", cached.created_at);

  async function execute() {
    const owner = crypto.randomUUID();
    if (!await store.acquire(key, owner)) {
      if (cached) throw new Error("Refreshing the saved search");
      const waitUntil = Math.min(deadline, Date.now() + 15_000);
      while (Date.now() < waitUntil) {
        await new Promise((resolve) => setTimeout(resolve, 650));
        const completed = await store.get(key);
        if (completed && completed.expires_at > Date.now()) return { body: JSON.parse(completed.payload), cacheState: "coalesced", createdAt: completed.created_at };
      }
      throw new Error("An identical search is still running; retry shortly.");
    }
    try {
      const existing = await store.get(key);
      if (existing && existing.expires_at > Date.now()) return { body: JSON.parse(existing.payload), cacheState: "coalesced", createdAt: existing.created_at };
      const body = await searchLiterature(query, limit, store, deadline);
      await store.put(key, body, { empty: !body.papers.length, partial: !!body.warnings?.length });
      return { body, cacheState: "miss", createdAt: Date.now() };
    } finally { await store.release(key, owner); }
  }

  try {
    const completed = await execute();
    return result(completed.body, completed.cacheState, completed.createdAt);
  } catch (error) {
    if (error instanceof UnsupportedQuery) {
      return Response.json({ error: error.message, code: "UNSUPPORTED_QUERY", messages: {
        zh: "暂未识别出可检索的医学术语。请补充具体疾病、干预或结局，或使用英文术语。",
        en: "No searchable biomedical terms were identified. Add a specific condition, intervention, or outcome.",
      } }, { status: 400 });
    }
    if (cached && cached.stale_until > Date.now()) {
      const body = JSON.parse(cached.payload);
      body.warnings = [{ strategy: "cache", error: "Showing earlier retrieved results while a fresh search is unavailable or pending." }, ...(body.warnings ?? [])];
      return result(body, "stale", cached.created_at);
    }
    console.error(JSON.stringify({ event: "literature_search_unavailable", latencyMs: Date.now() - started }));
    return Response.json({ error: error instanceof Error ? error.message : "Literature sources unavailable", code: "SOURCES_UNAVAILABLE", retryable: true,
      messages: { zh: "文献服务暂时繁忙。查询已保留，请稍后重试；这不代表没有相关论文。", en: "Literature sources are temporarily busy. Your query is preserved. Please retry shortly; this does not mean no papers match." },
    }, { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
  }
}
