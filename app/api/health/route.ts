import { SearchStore } from "../../lib/search-store";
import { searchEnvironment } from "../../lib/runtime";

export async function GET() {
  const storage = await new SearchStore(searchEnvironment().DB).health();
  return Response.json({ status: storage.sharedCacheAvailable ? "ready" : "degraded", ...storage, primarySource: "europepmc", fallbackSource: "pubmed", version: "stable-retrieval-v1" }, { headers: { "Cache-Control": "no-store" } });
}
