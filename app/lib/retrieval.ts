import { XMLParser } from "fast-xml-parser";
import { createNcbiClient, NcbiError } from "./ncbi";
import { SearchStore, ProviderUnavailable } from "./search-store";

export const runtime = "edge";

type StrategyResult = {
  id: string;
  label: string;
  query: string;
  pmids: string[];
  count: number;
  translation: string;
  status: "completed" | "unavailable";
  error?: string;
  provider?: string;
};

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "between", "by", "compare",
  "compared", "does", "effect", "effects", "evaluate", "for", "from", "how",
  "in", "is", "of", "on", "or", "since", "study", "the", "to", "versus",
  "vs", "what", "which", "with",
]);

const CN_TERMS: Record<string, string> = {
  "骨骼肌": "skeletal muscle", "肌少症": "sarcopenia", "阻力训练": "resistance training",
  "力量训练": "resistance training", "肌力": "muscle strength", "生活质量": "quality of life",
  "相关研究": "research", "干预": "intervention", "再生": "regeneration", "运动": "exercise",
  "糖尿病": "diabetes", "乳腺癌": "breast cancer", "肺癌": "lung cancer", "癌症": "cancer",
  "老年": "older adults", "肌肉": "skeletal muscle", "衰老": "aging",
  "复发": "relapsed", "淋巴瘤": "lymphoma", "双特异性抗体": "bispecific antibody",
  "细胞治疗": "cell therapy", "毒性": "toxicity", "疗效": "response",
  "结核": "tuberculosis", "疟疾": "malaria", "营养": "nutrition",
  "抗菌药物耐药": "antimicrobial resistance", "数字健康": "digital health",
};

function normalizeQuery(input: string) {
  let value = input.trim();
  for (const [source, target] of Object.entries(CN_TERMS).sort((a, b) => b[0].length - a[0].length)) {
    value = value.replaceAll(source, target);
  }
  return value.replace(/\s+/g, " ");
}

function keywords(input: string) {
  return Array.from(
    new Set(
      input
        .toLowerCase()
        .match(/[a-z][a-z0-9-]{2,}/g)
        ?.filter((token) => !STOPWORDS.has(token)) ?? [],
    ),
  ).slice(0, 10);
}

function buildStrategies(query: string) {
  const normalized = normalizeQuery(query);
  const terms = keywords(normalized);
  const year = normalized.match(/(?:since|after|from)\s+(19|20)\d{2}/i)?.[0].match(/\d{4}/)?.[0];
  const yearFilter = year ? ` AND ${year}:3000[dp]` : "";
  const preciseTerms = terms.slice(0, 6).map((term) => `${term}[Title/Abstract]`).join(" AND ");
  return [
    { id: "broad", label: "Broad recall", query: `${normalized}${yearFilter}` },
    { id: "precision", label: "Title / abstract precision", query: `${preciseTerms || normalized}${yearFilter}` },
    {
      id: "clinical",
      label: "Clinical evidence",
      query: `(${normalized}) AND (clinical trial[pt] OR systematic review[pt] OR meta-analysis[pt] OR observational study[pt])${yearFilter}`,
    },
  ];
}

async function searchStrategy(strategy: { id: string; label: string; query: string }, client: ReturnType<typeof createNcbiClient>): Promise<StrategyResult> {
  const params = new URLSearchParams({
    db: "pubmed",
    term: strategy.query,
    retmode: "json",
    retmax: "18",
    sort: "relevance",
    tool: "biomedlens_site",
  });
  const body = JSON.parse(await client.request("esearch.fcgi", params, "json", 1)) as { error?: string; esearchresult?: { idlist?: string[]; count?: string; querytranslation?: string; ERROR?: string; errorlist?: { phrasesnotfound?: string[] } } };
  const result = body.esearchresult;
  if (!result || body.error || result.ERROR || !Array.isArray(result.idlist) || !Number.isFinite(Number(result.count))) {
    throw new NcbiError("NCBI returned an invalid ESearch result.", "NCBI_INVALID_RESPONSE", true);
  }
  return {
    ...strategy,
    pmids: result.idlist ?? [],
    count: Number(result.count ?? 0),
    translation: result.querytranslation ?? strategy.query,
    status: "completed",
  };
}

const asArray = <T,>(value: T | T[] | undefined): T[] => value === undefined ? [] : Array.isArray(value) ? value : [value];

function plainText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(plainText).filter(Boolean).join(" ");
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !key.startsWith("@"))
      .map(([, child]) => plainText(child))
      .filter(Boolean)
      .join(" ");
  }
  return "";
}

function parseArticle(raw: any, strategyRanks: Map<string, Record<string, number>>, terms: string[]) {
  const citation = raw?.MedlineCitation ?? {};
  const article = citation?.Article ?? {};
  const pmid = plainText(citation?.PMID);
  const title = plainText(article?.ArticleTitle).replace(/\s+/g, " ").trim();
  const abstractParts = asArray(article?.Abstract?.AbstractText).map((part: any) => {
    const label = part?.["@Label"] ? `${part["@Label"]}: ` : "";
    return `${label}${plainText(part)}`.trim();
  });
  const abstract = abstractParts.join(" ").replace(/\s+/g, " ").trim();
  const pubDate = article?.Journal?.JournalIssue?.PubDate ?? {};
  const yearText = plainText(pubDate?.Year || pubDate?.MedlineDate);
  const year = Number(yearText.match(/(19|20)\d{2}/)?.[0] ?? 0) || null;
  const ids = asArray(raw?.PubmedData?.ArticleIdList?.ArticleId);
  let doi = "";
  let pmcid = "";
  for (const id of ids as any[]) {
    const type = id?.["@IdType"] ?? "";
    if (type === "doi") doi = plainText(id);
    if (type === "pmc") pmcid = plainText(id);
  }
  const authors = asArray(article?.AuthorList?.Author)
    .slice(0, 5)
    .map((author: any) => [plainText(author?.LastName), plainText(author?.Initials)].filter(Boolean).join(" "))
    .filter(Boolean);
  const types = asArray(article?.PublicationTypeList?.PublicationType).map(plainText).filter(Boolean);
  const mesh = asArray(citation?.MeshHeadingList?.MeshHeading)
    .map((heading: any) => plainText(heading?.DescriptorName))
    .filter(Boolean)
    .slice(0, 8);
  const ranks = strategyRanks.get(pmid) ?? {};
  const hayTitle = title.toLowerCase();
  const hayAbstract = abstract.toLowerCase();
  const titleCoverage = terms.length ? terms.filter((term) => hayTitle.includes(term)).length / terms.length : 0;
  const abstractCoverage = terms.length ? terms.filter((term) => hayAbstract.includes(term)).length / terms.length : 0;
  const consensus = Object.keys(ranks).length / 3;
  const reciprocal = Math.max(0, ...Object.values(ranks).map((rank) => 1 / Math.max(rank, 1)));
  const recency = year ? Math.max(0, Math.min(1, (year - 2000) / 26)) : 0.25;
  const completeness = [title, abstract, year, article?.Journal?.Title, doi].filter(Boolean).length / 5;
  const score = Math.min(0.99, 0.3 * titleCoverage + 0.32 * abstractCoverage + 0.16 * consensus + 0.12 * reciprocal + 0.06 * recency + 0.04 * completeness);
  return {
    pmid,
    title: title || "Untitled PubMed record",
    abstract,
    year,
    journal: plainText(article?.Journal?.Title || article?.Journal?.ISOAbbreviation),
    authors,
    publicationTypes: types,
    mesh,
    doi,
    pmcid,
    fullTextStatus: pmcid ? "pmc_candidate" : "abstract_only",
    strategyRanks: ranks,
    score: Number(score.toFixed(4)),
    explanation: {
      titleCoverage: Number(titleCoverage.toFixed(3)),
      abstractCoverage: Number(abstractCoverage.toFixed(3)),
      strategyConsensus: Object.keys(ranks).length,
      recency: Number(recency.toFixed(3)),
      metadataCompleteness: Number(completeness.toFixed(3)),
    },
  };
}

export async function searchPubmed(query: string, limit: number, store: SearchStore, deadline: number) {
  const started = Date.now();
  const client = createNcbiClient({ minIntervalMs: 0, deadlineMs: Math.max(1, deadline - started), requestTimeoutMs: 4000, beforeRequest: () => store.reserve("ncbi", deadline), onFailure: (status, retryAfterMs) => store.failure("ncbi", status, retryAfterMs) });
  const strategies: StrategyResult[] = [];
  try {
    const planned = buildStrategies(query);
    let failure: unknown;
    for (const strategy of planned) {
      try {
        strategies.push(await searchStrategy(strategy, client));
      } catch (error) {
        failure = error;
        strategies.push({ ...strategy, pmids: [], count: 0, translation: strategy.query, status: "unavailable", error: error instanceof Error ? error.message : "NCBI strategy unavailable." });
      }
    }
    const rankMap = new Map<string, Record<string, number>>();
    for (const strategy of strategies) {
      strategy.pmids.forEach((pmid, index) => {
        const current = rankMap.get(pmid) ?? {};
        current[strategy.id] = index + 1;
        rankMap.set(pmid, current);
      });
    }
    const pmids = Array.from(rankMap.keys()).slice(0, 45);
    if (!pmids.length) {
      if (failure) throw failure;
      return Response.json({ query, strategies, papers: [], metrics: { ...client.metrics, candidateCount: 0, returnedCount: 0, latencyMs: Date.now() - started, identitySpace: "PMID", rankingMode: "BioMedRank lexical web profile" }, retrievedAt: new Date().toISOString() });
    }
    const fetchParams = new URLSearchParams({ db: "pubmed", id: pmids.join(","), retmode: "xml", tool: "biomedlens_site" });
    const xml = await client.request("efetch.fcgi", fetchParams, "xml");
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", trimValues: true });
    const parsed = parser.parse(xml);
    if (!parsed?.PubmedArticleSet) throw new NcbiError("NCBI article data is incomplete.", "NCBI_INVALID_RESPONSE", true);
    const terms = keywords(normalizeQuery(query));
    const papers = asArray(parsed?.PubmedArticleSet?.PubmedArticle)
      .map((article) => parseArticle(article, rankMap, terms))
      .filter((paper) => paper.pmid)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    await store.success("ncbi");
    return Response.json({
      query,
      normalizedQuery: normalizeQuery(query),
      strategies,
      papers,
      warnings: strategies.filter((strategy) => strategy.status === "unavailable").map((strategy) => ({ strategy: strategy.id, error: strategy.error })),
      metrics: {
        ...client.metrics,
        candidateCount: rankMap.size,
        returnedCount: papers.length,
        latencyMs: Date.now() - started,
        identitySpace: "PMID",
        rankingMode: "BioMedRank lexical web profile",
      },
      retrievedAt: new Date().toISOString(),
    });
  } catch (error) {
    const upstream = error instanceof NcbiError;
    console.error(JSON.stringify({ event: "pubmed_search_failed", code: upstream ? error.code : "SEARCH_ERROR", upstreamStatus: upstream ? error.upstreamStatus : undefined, apiCalls: client.metrics.apiCalls, latencyMs: Date.now() - started }));
    return Response.json({
      error: error instanceof Error ? error.message : "PubMed search failed",
      code: upstream ? error.code : "SEARCH_ERROR",
      retryable: upstream ? error.retryable : false,
      messages: {
        zh: "PubMed / NCBI 检索服务暂时不可用。你的查询仍保留，请稍后重试，或直接在 PubMed 查看。此状态不代表没有相关论文。",
        en: "PubMed / NCBI is temporarily unavailable. Your query is preserved. Retry shortly or open PubMed directly. This does not mean there are no matching papers.",
      },
      strategies,
      metrics: { ...client.metrics, latencyMs: Date.now() - started },
      boundary: "The online studio preserves the protocol even when NCBI is temporarily unavailable.",
    }, { status: upstream ? 503 : 500, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
  }
}

const QUERY_FILLER = new Set(["adults", "adult", "older", "patients", "patient", "people", "research", "interventions", "intervention", "improve", "improves", "reported", "outcomes", "whether", "evidence"]);
export class UnsupportedQuery extends Error {}

export function europeStrategies(query: string) {
  const normalized = normalizeQuery(query);
  const terms = keywords(normalized).filter((term) => !QUERY_FILLER.has(term));
  const lower = normalized.toLowerCase();
  const anchors = ["skeletal muscle", "sarcopenia", "breast cancer", "lung cancer", "lymphoma", "tuberculosis", "malaria", "diabetes", "heart failure", "alzheimer", "stroke", "antimicrobial resistance", "cancer"];
  const anchor = anchors.find((term) => lower.includes(term));
  const modifiers = ["bispecific", "car t", "resistance training", "exercise", "regeneration", "adherence", "yap", "senescence", "aging"].filter((term) => lower.includes(term) && term !== anchor);
  const core = anchor ? `"${anchor}"${modifiers.length ? ` AND (${modifiers.map((term) => `"${term}"`).join(" OR ")})` : ""}` : terms.slice(0, 5).join(" AND ");
  if (!core) throw new UnsupportedQuery("Please use biomedical terms or provide an English query.");
  const year = normalized.match(/(?:since|after|from|自|从)\s*((?:19|20)\d{2})/i)?.[1];
  const filter = ` AND SRC:MED${year ? ` AND FIRST_PDATE:[${year}-01-01 TO 3000-12-31]` : ""}`;
  return [
    { id: "broad", label: "Europe PMC · broad recall", query: `(${core})${filter}` },
    { id: "precision", label: "Europe PMC · title precision", query: `(${anchor ? `TITLE:"${anchor}"${modifiers.length ? ` AND (${modifiers.map((term) => `"${term}"`).join(" OR ")})` : ""}` : terms.slice(0, 4).map((term) => `TITLE:${term}`).join(" AND ")})${filter}` },
    { id: "clinical", label: "Europe PMC · clinical evidence", query: `(${core}) AND (PUB_TYPE:"clinical trial" OR PUB_TYPE:"systematic review" OR PUB_TYPE:"observational study" OR PUB_TYPE:"meta-analysis")${filter}` },
  ];
}

export async function searchLiterature(query: string, limit: number, store: SearchStore, deadline: number) {
  const started = Date.now();
  const planned = europeStrategies(query);
  const metrics = { apiCalls: 0, retries: 0 };
  const rankMap = new Map<string, Record<string, number>>();
  const records = new Map<string, any>();
  const primaryDeadline = Math.min(deadline - 6000, started + 16_000);
  let failure: unknown;
  const results = await Promise.all(planned.map(async (strategy): Promise<StrategyResult> => {
    try {
      let responseBody: any;
      for (let attempt = 0; attempt < 2; attempt++) {
        await store.reserve("europepmc", primaryDeadline);
        const remaining = primaryDeadline - Date.now();
        if (remaining <= 0) throw new Error("Europe PMC request deadline reached");
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.min(6500, remaining));
        let failureRecorded = false;
        try {
          metrics.apiCalls++;
          if (attempt) metrics.retries++;
          const params = new URLSearchParams({ query: strategy.query, format: "json", resultType: "core", pageSize: "30" });
          const response = await fetch(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, { signal: controller.signal, cache: "no-store", headers: { Accept: "application/json" } });
          if (!response.ok) {
            const retry = response.headers.get("retry-after");
            const cooldown = retry ? Math.max(0, Number.isFinite(Number(retry)) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 0;
            if (response.status === 429 || response.status >= 500) await store.failure("europepmc", response.status, cooldown);
            failureRecorded = true;
            if (response.status === 429 || response.status < 500) throw new ProviderUnavailable("europepmc", Date.now() + Math.max(30_000, cooldown), `Europe PMC HTTP ${response.status}`);
            throw new Error(`Europe PMC HTTP ${response.status}`);
          }
          responseBody = await response.json();
          if (!Number.isFinite(responseBody.hitCount) || !Array.isArray(responseBody.resultList?.result)) throw new Error("Europe PMC returned invalid records");
          break;
        } catch (error) {
          if (!failureRecorded && !(error instanceof ProviderUnavailable)) await store.failure("europepmc");
          if (error instanceof ProviderUnavailable || attempt === 1 || Date.now() + 700 >= primaryDeadline) throw error;
          await new Promise((resolve) => setTimeout(resolve, 400 + Math.round(Math.random() * 150)));
        } finally { clearTimeout(timer); }
      }
      const pmids: string[] = [];
      for (const article of responseBody.resultList.result) {
        const pmid = String(article.pmid ?? (article.source === "MED" ? article.id : "") ?? "");
        if (!/^\d+$/.test(pmid)) continue;
        if (!pmids.includes(pmid)) pmids.push(pmid);
        const ranks = rankMap.get(pmid) ?? {};
        ranks[strategy.id] = pmids.indexOf(pmid) + 1;
        rankMap.set(pmid, ranks);
        if (!records.has(pmid) || (!records.get(pmid).abstractText && article.abstractText)) records.set(pmid, article);
      }
      if (responseBody.hitCount > 0 && !pmids.length) throw new Error("Europe PMC records are missing valid PubMed identifiers");
      await store.success("europepmc");
      return { ...strategy, pmids, count: responseBody.hitCount, translation: strategy.query, status: "completed", provider: "europepmc" };
    } catch (error) {
      failure = error;
      return { ...strategy, pmids: [], count: 0, translation: strategy.query, status: "unavailable", provider: "europepmc", error: error instanceof Error ? error.message : "Europe PMC unavailable" };
    }
  }));

  if (!records.size && failure) {
    const fallback = await searchPubmed(query, limit, store, deadline);
    const body = await fallback.json() as any;
    if (!fallback.ok) throw new Error("Both Europe PMC and PubMed are temporarily unavailable.");
    body.strategies = [...results, ...body.strategies.map((strategy: StrategyResult) => ({ ...strategy, provider: "ncbi" }))];
    body.metrics = { ...body.metrics, apiCalls: body.metrics.apiCalls + metrics.apiCalls, retries: body.metrics.retries + metrics.retries, provider: "ncbi", latencyMs: Date.now() - started };
    body.warnings = [{ strategy: "europepmc", error: "Primary source unavailable; PubMed fallback used." }, ...(body.warnings ?? [])];
    return body;
  }

  const terms = keywords(normalizeQuery(query));
  const papers = Array.from(records.entries()).map(([pmid, article]) => {
    const mesh = asArray(article.meshHeadingList?.meshHeading);
    const mapped = {
      MedlineCitation: { PMID: pmid, Article: { ArticleTitle: String(article.title ?? "").replace(/<[^>]*>/g, " "), Abstract: { AbstractText: String(article.abstractText ?? "").replace(/<[^>]*>/g, " ") }, Journal: { Title: article.journalInfo?.journal?.title, JournalIssue: { PubDate: { Year: article.pubYear ?? article.journalInfo?.yearOfPublication } } }, AuthorList: { Author: asArray(article.authorList?.author).map((author: any) => ({ LastName: author.lastName ?? author.fullName, Initials: author.initials ?? "" })) }, PublicationTypeList: { PublicationType: article.pubTypeList?.pubType } }, MeshHeadingList: { MeshHeading: mesh.map((heading: any) => ({ DescriptorName: heading.descriptorName })) } },
      PubmedData: { ArticleIdList: { ArticleId: [{ "@IdType": "doi", "#text": article.doi ?? "" }, { "@IdType": "pmc", "#text": article.pmcid ?? "" }] } },
    };
    return { ...parseArticle(mapped, rankMap, terms), provider: "europepmc" };
  }).sort((a, b) => b.score - a.score).slice(0, limit);
  return {
    query, normalizedQuery: normalizeQuery(query), strategies: results, papers,
    warnings: results.filter((strategy) => strategy.status === "unavailable").map((strategy) => ({ strategy: strategy.id, error: strategy.error })),
    metrics: { ...metrics, provider: "europepmc", candidateCount: records.size, returnedCount: papers.length, latencyMs: Date.now() - started, identitySpace: "PMID", rankingMode: "BioMedRank lexical web profile" },
    retrievedAt: new Date().toISOString(),
  };
}
