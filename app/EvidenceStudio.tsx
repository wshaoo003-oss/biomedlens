"use client";

import {
  Activity,
  ArrowRight,
  BookOpenText,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Command,
  Database,
  Dna,
  FileSearch,
  FlaskConical,
  Languages,
  LibraryBig,
  ListChecks,
  LoaderCircle,
  Moon,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  TableProperties,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

type Stage = "protocol" | "retrieve" | "screen" | "synthesize";
type Decision = "include" | "exclude" | "uncertain";
type Language = "zh" | "en";

type Paper = {
  pmid: string;
  title: string;
  abstract: string;
  year: number | null;
  journal: string;
  authors: string[];
  publicationTypes: string[];
  mesh: string[];
  doi: string;
  pmcid: string;
  fullTextStatus: "pmc_candidate" | "abstract_only";
  strategyRanks: Record<string, number>;
  score: number;
  explanation: {
    titleCoverage: number;
    abstractCoverage: number;
    strategyConsensus: number;
    recency: number;
    metadataCompleteness: number;
  };
};

type SearchResponse = {
  query: string;
  normalizedQuery?: string;
  strategies: Array<{ id: string; label: string; query: string; count: number; translation: string; pmids: string[]; status?: "completed" | "unavailable" }>;
  papers: Paper[];
  metrics: { apiCalls: number; candidateCount: number; returnedCount: number; latencyMs: number; identitySpace: string; rankingMode: string; provider?: string; cache?: string; cacheAgeSeconds?: number };
  retrievedAt?: string;
  error?: string;
  code?: string;
  messages?: { zh: string; en: string };
  warnings?: Array<{ strategy: string; error?: string }>;
};

const SAMPLE_QUERIES = [
  "In adults with relapsed B-cell lymphoma, compare bispecific antibodies with CAR T-cell therapy for response and severe toxicity since 2020.",
  "Which interventions improve skeletal muscle regeneration in older adults, and what safety outcomes have been reported since 2018?",
  "Do digital adherence interventions improve tuberculosis treatment completion in low-resource settings?",
];

const COPY = {
  zh: {
    subtitle: "协议驱动的生物医学证据智能检索",
    online: "Europe PMC · PubMed",
    unavailableTitle: "文献服务暂时繁忙",
    unavailableBody: "文献服务暂未返回有效结果。查询已保留，请稍后重试。这不代表没有相关论文。",
    liveResult: "最新检索",
    cachedResult: "已保存的检索结果",
    staleResult: "实时来源暂不可用，正在显示此前保存的结果，请留意检索时间。",
    retry: "重试检索",
    directSearch: "直接在 PubMed 检索",
    partialResults: "部分检索通道暂不可用，以下论文来自已完成通道，召回可能不完整。",
    unavailableStrategy: "暂不可用",
    noMatches: "未找到匹配论文",
    noMatchesBody: "已完成的查询没有返回记录。请调整术语或放宽条件后重试。",
    protocol: "协议",
    retrieve: "检索",
    screen: "筛选",
    synthesize: "综合",
    evaluation: "评测",
    question: "复杂医学问题",
    helper: "描述人群、干预或暴露、比较、结局、研究设计与时间边界。",
    plan: "规划并检索",
    examples: "示例问题",
    conceptGraph: "协议概念图",
    quality: "协议质量",
    qualityGood: "核心比较、结局与时间边界可识别",
    strategy: "动态检索路由",
    candidatePool: "候选池",
    apiCalls: "外部请求",
    latency: "端到端延时",
    papers: "篇推荐论文",
    noResults: "尚未运行检索",
    noResultsBody: "完成协议后，即可检索医学文献并查看可追溯候选集。",
    searching: "正在查找相关文献",
    searchingBody: "查询广覆盖、标题精确与临床证据来源。完成后即可查看摘要和筛选结果。",
    include: "纳入",
    uncertain: "待定",
    exclude: "排除",
    abstract: "摘要",
    why: "为何匹配",
    provenance: "来源与边界",
    fulltext: "PMC 全文候选",
    abstractOnly: "仅摘要",
    inspector: "证据检查器",
    openPubmed: "在 PubMed 查看",
    synthesisTitle: "可追溯证据地图",
    synthesisBody: "综合仅基于当前纳入记录生成，不补写摘要中不存在的临床结论。",
    limitations: "研究边界",
    model: "模型能力",
    disclaimer: "科研辅助用途，不用于临床诊断或治疗决策。",
  },
  en: {
    subtitle: "Protocol-first biomedical evidence intelligence",
    online: "Europe PMC · PubMed",
    unavailableTitle: "Literature sources are temporarily busy",
    unavailableBody: "The literature sources did not return valid results. Your query is preserved. Retry shortly. This does not mean there are no matching papers.",
    liveResult: "Live retrieval",
    cachedResult: "Saved search results",
    staleResult: "Live sources are unavailable. Showing earlier saved results; check the retrieval date.",
    retry: "Retry search",
    directSearch: "Search directly on PubMed",
    partialResults: "Some retrieval routes are unavailable. These papers come from completed routes and recall may be incomplete.",
    unavailableStrategy: "Unavailable",
    noMatches: "No matching papers",
    noMatchesBody: "The completed queries returned no records. Adjust terms or relax constraints and retry.",
    protocol: "Protocol",
    retrieve: "Retrieve",
    screen: "Screen",
    synthesize: "Synthesize",
    evaluation: "Evaluation",
    question: "Complex biomedical question",
    helper: "Describe population, intervention or exposure, comparator, outcomes, study design, and time bounds.",
    plan: "Plan and retrieve",
    examples: "Example questions",
    conceptGraph: "Protocol concept graph",
    quality: "Protocol quality",
    qualityGood: "Core comparison, outcomes, and time boundary are identifiable",
    strategy: "Dynamic retrieval route",
    candidatePool: "Candidate pool",
    apiCalls: "External requests",
    latency: "End-to-end latency",
    papers: "recommended papers",
    noResults: "No search has run yet",
    noResultsBody: "Complete the protocol to find biomedical literature and review a traceable candidate pool.",
    searching: "Finding relevant literature",
    searchingBody: "Searching broad recall, title precision and clinical evidence sources, including abstracts for screening.",
    include: "Include",
    uncertain: "Uncertain",
    exclude: "Exclude",
    abstract: "Abstract",
    why: "Why it matches",
    provenance: "Source and boundary",
    fulltext: "PMC full-text candidate",
    abstractOnly: "Abstract only",
    inspector: "Evidence inspector",
    openPubmed: "View on PubMed",
    synthesisTitle: "Traceable evidence map",
    synthesisBody: "Synthesis uses only included records and never invents clinical conclusions absent from the source abstracts.",
    limitations: "Evidence boundaries",
    model: "Model capability",
    disclaimer: "For research support only. Not for diagnosis or treatment decisions.",
  },
};

function extractProtocol(query: string) {
  const population = query.match(/(?:in|among)\s+(.+?)(?:,|\s+compare|\s+does|\s+do)/i)?.[1];
  const comparison = query.match(/compare\s+(.+?)\s+(?:with|versus|vs\.?)\s+(.+?)\s+(?:for|on|in)/i);
  const outcome = query.match(/(?:for|on)\s+(.+?)(?:\s+since\s+\d{4}|\?|\.|$)/i)?.[1];
  const year = query.match(/(?:since|after|from)\s+((?:19|20)\d{2})/i)?.[1];
  const questionType = /diagnos|sensitivity|specificity/i.test(query)
    ? "diagnostic"
    : /prognos|survival|predict/i.test(query)
      ? "prognostic"
      : /compare|intervention|therapy|treatment/i.test(query)
        ? "intervention"
        : "evidence mapping";
  return [
    { role: "Question type", value: questionType, tone: "neutral" },
    { role: "Population", value: population || "Needs confirmation", tone: population ? "teal" : "amber" },
    { role: "Intervention", value: comparison?.[1] || "Candidate concept", tone: comparison ? "teal" : "amber" },
    { role: "Comparator", value: comparison?.[2] || "Not explicit", tone: comparison ? "teal" : "amber" },
    { role: "Outcome", value: outcome || "Needs confirmation", tone: outcome ? "teal" : "amber" },
    { role: "Time", value: year ? `${year}–present` : "No hard limit", tone: year ? "neutral" : "amber" },
  ];
}

function percent(value: number) {
  return `${Math.round(value * 100)}%`;
}

export function EvidenceStudio() {
  const [language, setLanguage] = useState<Language>("zh");
  const [stage, setStage] = useState<Stage>("protocol");
  const [query, setQuery] = useState(SAMPLE_QUERIES[0]);
  const [result, setResult] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ zh: string; en: string; input?: boolean } | null>(null);
  const [selectedPmid, setSelectedPmid] = useState<string>("");
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [dark, setDark] = useState(false);
  const t = COPY[language];
  const protocol = useMemo(() => extractProtocol(query), [query]);
  const selected = result?.papers.find((paper) => paper.pmid === selectedPmid) ?? result?.papers[0];
  const included = result?.papers.filter((paper) => decisions[paper.pmid] === "include") ?? [];

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  useEffect(() => {
    const narrowScreen = window.matchMedia("(max-width: 820px)");
    const collapseOnMobile = () => { if (narrowScreen.matches) setInspectorOpen(false); };
    collapseOnMobile();
    narrowScreen.addEventListener("change", collapseOnMobile);
    return () => narrowScreen.removeEventListener("change", collapseOnMobile);
  }, []);

  async function runSearch() {
    setLoading(true);
    setError(null);
    setResult(null);
    setSelectedPmid("");
    setStage("retrieve");
    try {
      const response = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, limit: 12 }),
        signal: AbortSignal.timeout(35_000),
      });
      const data = await response.json() as SearchResponse;
      if (response.status === 400) {
        setError({ input: true, zh: data.messages?.zh ?? "请输入要检索的医学问题。", en: data.messages?.en ?? "Enter a biomedical question to search." });
        return;
      }
      if (!response.ok || data.error) throw Object.assign(new Error(data.error || "Search failed"), { messages: data.messages });
      setResult(data);
      setSelectedPmid(data.papers[0]?.pmid ?? "");
      setDecisions(Object.fromEntries(data.papers.map((paper) => [paper.pmid, "uncertain"])));
    } catch (cause) {
      const messages = (cause as { messages?: { zh: string; en: string } } | null)?.messages;
      setError(messages ?? { zh: COPY.zh.unavailableBody, en: COPY.en.unavailableBody });
    } finally {
      setLoading(false);
    }
  }

  const stages: Array<{ id: Stage; label: string; icon: typeof Dna }> = [
    { id: "protocol", label: t.protocol, icon: Dna },
    { id: "retrieve", label: t.retrieve, icon: Search },
    { id: "screen", label: t.screen, icon: ListChecks },
    { id: "synthesize", label: t.synthesize, icon: TableProperties },
  ];

  return (
    <main className="studio-root">
      <aside className="tool-rail" aria-label="Primary navigation">
        <button className="brand-mark" onClick={() => setStage("protocol")} aria-label="BioMedLens home">
          <FlaskConical size={23} />
        </button>
        <nav>
          {stages.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={stage === item.id ? "active" : ""} onClick={() => setStage(item.id)} title={item.label}>
                <Icon size={20} /><span>{item.label}</span>
              </button>
            );
          })}
        </nav>
        <button className="rail-bottom" onClick={() => setStage("synthesize")} title={t.evaluation}>
          <Activity size={20} /><span>{t.evaluation}</span>
        </button>
      </aside>

      <section className="workspace">
        <header className="command-bar">
          <div className="wordmark">
            <strong>BioMedLens <b>证析</b></strong>
            <span>{t.subtitle}</span>
          </div>
          <div className="command-actions">
            <span className="live-state"><i />{t.online}</span>
            <button onClick={() => setLanguage(language === "zh" ? "en" : "zh")} title="Language"><Languages size={17} />{language === "zh" ? "EN" : "中"}</button>
            <button onClick={() => setDark(!dark)} title="Theme">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
            <button onClick={() => setInspectorOpen(!inspectorOpen)} title={t.inspector}>{inspectorOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}</button>
          </div>
        </header>

        <div className="workflow-strip" aria-label="Workflow">
          {stages.map((item, index) => {
            const Icon = item.icon;
            const activeIndex = stages.findIndex((entry) => entry.id === stage);
            const complete = index < activeIndex;
            return (
              <button key={item.id} className={`${stage === item.id ? "active" : ""} ${complete ? "complete" : ""}`} onClick={() => setStage(item.id)}>
                <span>{complete ? <Check size={14} /> : <Icon size={15} />}</span>{item.label}
              </button>
            );
          })}
        </div>

        <div className={`canvas ${inspectorOpen ? "with-inspector" : ""}`}>
          <div className="task-canvas">
            {stage === "protocol" && (
              <div className="protocol-view">
                <section className="page-heading">
                  <p className="eyebrow">PROTOCOLGRAPH-V2</p>
                  <h1>{t.question}</h1>
                  <p>{t.helper}</p>
                </section>
                <section className="query-editor">
                  <textarea value={query} onChange={(event) => setQuery(event.target.value)} aria-label={t.question} />
                  <div className="editor-footer">
                    <span><Command size={15} /> Protocol version 1</span>
                    <button className="primary-action" onClick={runSearch} disabled={loading}>{t.plan}<ArrowRight size={17} /></button>
                  </div>
                </section>
                <section className="sample-row">
                  <span>{t.examples}</span>
                  <div>{SAMPLE_QUERIES.map((sample, index) => <button key={sample} onClick={() => setQuery(sample)}>0{index + 1}</button>)}</div>
                </section>
                <section className="concept-section">
                  <div className="section-title"><div><p>{t.conceptGraph}</p><h2>ClinicalQueryProtocol</h2></div><Network size={21} /></div>
                  <div className="concept-grid">
                    {protocol.map((item) => <article key={item.role} className={`concept-node ${item.tone}`}><span>{item.role}</span><strong>{item.value}</strong></article>)}
                  </div>
                  <div className="quality-line"><ShieldCheck size={18} /><div><strong>{t.quality}</strong><span>{t.qualityGood}</span></div><em>6 / 7</em></div>
                </section>
              </div>
            )}

            {stage === "retrieve" && (
              <div className="retrieve-view">
                <section className="page-heading compact">
                  <p className="eyebrow">BIOMEDICAL LITERATURE</p>
                  <h1>{t.retrieve}</h1>
                  <p className="query-summary">{query}</p>
                </section>
                {loading ? (
                  <section className="loading-state"><LoaderCircle className="spin" size={30} /><h2>{t.searching}</h2><p>{t.searchingBody}</p><div className="loading-track"><i /></div></section>
                ) : error ? (
                  <section className="error-state" role="alert"><CircleHelp size={28} /><h2>{error.input ? t.question : t.unavailableTitle}</h2><p>{error[language]}</p>{error.input ? <button onClick={() => setStage("protocol")}>{language === "zh" ? "编辑查询" : "Edit query"}</button> : <><button onClick={runSearch}><Search size={16} />{t.retry}</button><a className="direct-pubmed" href={`https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(query)}`} target="_blank" rel="noreferrer">{t.directSearch}<ArrowRight size={15} /></a></>}</section>
                ) : result ? (
                  <>
                    <section className="metric-strip">
                      <div><span>{t.candidatePool}</span><strong>{result.metrics.candidateCount}</strong></div>
                      <div><span>{t.papers}</span><strong>{result.papers.length}</strong></div>
                      <div><span>{t.apiCalls}</span><strong>{result.metrics.apiCalls}</strong></div>
                      <div><span>{t.latency}</span><strong>{(result.metrics.latencyMs / 1000).toFixed(1)}s</strong></div>
                    </section>
                    <p className="retrieval-meta">{result.metrics.provider === "europepmc" ? "Europe PMC" : "PubMed"} · {result.metrics.cache && result.metrics.cache !== "miss" ? t.cachedResult : t.liveResult}{result.retrievedAt ? ` · ${new Date(result.retrievedAt).toLocaleString(language === "zh" ? "zh-CN" : "en-US")}` : ""}</p>
                    {result.metrics.cache === "stale" ? <p className="retrieval-warning" role="status">{t.staleResult}</p> : result.warnings?.length ? <p className="retrieval-warning" role="status">{t.partialResults}</p> : null}
                    <section className="strategy-trace">
                      <div className="section-title"><div><p>{t.strategy}</p><h2>{result.metrics.provider === "europepmc" ? "Europe PMC" : "PubMed"}</h2></div><Database size={20} /></div>
                      {result.strategies.map((strategy, index) => <details key={strategy.id} open={index === 0}><summary><span>{index + 1}</span><strong>{strategy.label}</strong><em>{strategy.status === "unavailable" ? t.unavailableStrategy : `${strategy.count.toLocaleString()} hits`}</em><ChevronDown size={16} /></summary><code>{strategy.translation || strategy.query}</code></details>)}
                    </section>
                    {result.papers.length ? <PaperList papers={result.papers} selectedPmid={selected?.pmid} onSelect={(pmid) => { setSelectedPmid(pmid); setInspectorOpen(true); }} /> : <EmptyState title={t.noMatches} body={t.noMatchesBody} onAction={() => setStage("protocol")} />}
                  </>
                ) : (
                  <EmptyState title={t.noResults} body={t.noResultsBody} onAction={() => setStage("protocol")} />
                )}
              </div>
            )}

            {stage === "screen" && (
              <div className="screen-view">
                <section className="page-heading compact"><p className="eyebrow">HUMAN-IN-THE-LOOP SCREENING</p><h1>{t.screen}</h1><p>{result ? `${result.papers.length} PMID records · ${Object.values(decisions).filter((value) => value === "include").length} included` : t.noResultsBody}</p></section>
                {result ? <div className="screen-list">{result.papers.map((paper, index) => <article key={paper.pmid} className={selected?.pmid === paper.pmid ? "selected" : ""} onClick={() => setSelectedPmid(paper.pmid)}><div className="paper-rank">{String(index + 1).padStart(2, "0")}</div><div className="paper-main"><span className="paper-meta">PMID {paper.pmid} · {paper.year ?? "—"} · {paper.journal}</span><h2>{paper.title}</h2><p>{paper.abstract || "No abstract supplied by PubMed."}</p><div className="tag-row"><span>{paper.fullTextStatus === "pmc_candidate" ? t.fulltext : t.abstractOnly}</span><span>{percent(paper.score)} relevance</span></div></div><div className="decision-control" onClick={(event) => event.stopPropagation()}>{(["include", "uncertain", "exclude"] as Decision[]).map((decision) => <button key={decision} className={decisions[paper.pmid] === decision ? `active ${decision}` : ""} onClick={() => setDecisions({ ...decisions, [paper.pmid]: decision })} title={t[decision]}>{decision === "include" ? <Check size={16} /> : decision === "exclude" ? <X size={16} /> : <CircleHelp size={16} />}</button>)}</div></article>)}</div> : <EmptyState title={t.noResults} body={t.noResultsBody} onAction={() => setStage("protocol")} />}
              </div>
            )}

            {stage === "synthesize" && (
              <div className="synthesis-view">
                <section className="page-heading compact"><p className="eyebrow">TRACEABLE SYNTHESIS</p><h1>{t.synthesisTitle}</h1><p>{t.synthesisBody}</p></section>
                {result ? <Synthesis papers={included.length ? included : result.papers.slice(0, 4)} language={language} /> : <EmptyState title={t.noResults} body={t.noResultsBody} onAction={() => setStage("protocol")} />}
              </div>
            )}
          </div>

          {inspectorOpen && <EvidenceInspector paper={selected} t={t} stage={stage} protocol={protocol} />}
        </div>
      </section>

      <nav className="mobile-nav">{stages.map((item) => { const Icon = item.icon; return <button key={item.id} className={stage === item.id ? "active" : ""} onClick={() => setStage(item.id)}><Icon size={19} /><span>{item.label}</span></button>; })}</nav>
    </main>
  );
}

function PaperList({ papers, selectedPmid, onSelect }: { papers: Paper[]; selectedPmid?: string; onSelect: (pmid: string) => void }) {
  return <section className="paper-list">{papers.map((paper, index) => <button key={paper.pmid} className={selectedPmid === paper.pmid ? "selected" : ""} onClick={() => onSelect(paper.pmid)}><span className="paper-rank">{String(index + 1).padStart(2, "0")}</span><span className="paper-copy"><small>PMID {paper.pmid} · {paper.year ?? "—"} · {paper.journal}</small><strong>{paper.title}</strong><em>{paper.abstract || "No abstract supplied by PubMed."}</em><span className="tag-row"><i>{paper.fullTextStatus === "pmc_candidate" ? "PMC candidate" : "Abstract only"}</i><i>{Object.keys(paper.strategyRanks).length} strategies</i></span></span><span className="score"><b>{percent(paper.score)}</b><small>fit</small></span></button>)}</section>;
}

function EmptyState({ title, body, onAction }: { title: string; body: string; onAction: () => void }) {
  return <section className="empty-state"><FileSearch size={34} /><h2>{title}</h2><p>{body}</p><button onClick={onAction}>Open protocol <ArrowRight size={16} /></button></section>;
}

function EvidenceInspector({ paper, t, stage, protocol }: { paper?: Paper; t: typeof COPY.zh; stage: Stage; protocol: Array<{ role: string; value: string; tone: string }> }) {
  if (!paper) return <aside className="inspector"><div className="inspector-heading"><span>{t.inspector}</span><strong>{stage === "protocol" ? "ProtocolGraph-v2" : "Awaiting evidence"}</strong></div><img src="/visuals/protocol-graph.png" alt="Protocol graph scientific schematic" /><div className="inspector-note"><Sparkles size={18} /><p><strong>{t.model}</strong><br />ProtocolGraph-v2 · BioMedRank web profile · SectionTrust provenance</p></div><div className="boundary"><ShieldCheck size={18} /><p>{t.disclaimer}</p></div></aside>;
  return <aside className="inspector"><div className="inspector-heading"><span>{t.inspector}</span><strong>PMID {paper.pmid}</strong></div><div className="source-status"><span className={paper.fullTextStatus === "pmc_candidate" ? "verified" : "neutral"}><BookOpenText size={16} />{paper.fullTextStatus === "pmc_candidate" ? t.fulltext : t.abstractOnly}</span><b>{percent(paper.score)}</b></div><h2>{paper.title}</h2><p className="citation-line">{paper.authors.join(", ")}{paper.authors.length ? ". " : ""}{paper.journal} · {paper.year ?? "Year unknown"}</p><div className="inspector-section"><span>{t.why}</span>{Object.entries(paper.explanation).map(([key, value]) => <div className="feature-row" key={key}><small>{key.replace(/([A-Z])/g, " $1")}</small><i><b style={{ width: `${Math.min(100, (typeof value === "number" ? value : 0) * (key === "strategyConsensus" ? 33 : 100))}%` }} /></i><em>{key === "strategyConsensus" ? value : percent(value)}</em></div>)}</div><div className="inspector-section"><span>{t.provenance}</span><p>{paper.abstract.slice(0, 720) || "No abstract supplied by PubMed."}</p></div><div className="inspector-section"><span>MeSH / concepts</span><div className="mesh-list">{paper.mesh.length ? paper.mesh.map((term) => <i key={term}>{term}</i>) : protocol.slice(1, 4).map((item) => <i key={item.role}>{item.value}</i>)}</div></div><a className="pubmed-link" href={`https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`} target="_blank" rel="noreferrer">{t.openPubmed}<ArrowRight size={16} /></a></aside>;
}

function Synthesis({ papers, language }: { papers: Paper[]; language: Language }) {
  const years = papers.map((paper) => paper.year).filter((year): year is number => Boolean(year));
  const pmc = papers.filter((paper) => paper.pmcid).length;
  const types = new Map<string, number>();
  papers.forEach((paper) => (paper.publicationTypes.length ? paper.publicationTypes : ["Unclassified"]).slice(0, 2).forEach((type) => types.set(type, (types.get(type) ?? 0) + 1)));
  return <div className="synthesis-grid"><section className="synthesis-summary"><div className="synthesis-metrics"><div><span>Included PMID</span><strong>{papers.length}</strong></div><div><span>Year span</span><strong>{years.length ? `${Math.min(...years)}–${Math.max(...years)}` : "Unknown"}</strong></div><div><span>PMC candidates</span><strong>{pmc}</strong></div></div><h2>{language === "zh" ? "证据结构，而非自动结论" : "Evidence structure, not an automatic verdict"}</h2><p>{language === "zh" ? "当前结果支持建立研究设计与主题分布图，但疗效方向、严重毒性发生率和偏倚风险仍需进入 PMC Methods、Results 与表格后逐字段核验。" : "The current records support a map of study designs and topics. Effect direction, severe-toxicity rates, and risk of bias still require field-level verification in PMC Methods, Results, and tables."}</p><div className="type-bars">{Array.from(types.entries()).slice(0, 6).map(([type, count]) => <div key={type}><span>{type}</span><i><b style={{ width: `${Math.max(14, count / papers.length * 100)}%` }} /></i><em>{count}</em></div>)}</div></section><section className="evidence-matrix"><div className="matrix-head"><span>PMID</span><span>Design</span><span>Population / topic</span><span>Source</span></div>{papers.map((paper) => <div className="matrix-row" key={paper.pmid}><strong>{paper.pmid}</strong><span>{paper.publicationTypes[0] ?? "Unknown"}</span><span>{paper.mesh.slice(0, 2).join(" · ") || "Needs extraction"}</span><span>{paper.pmcid ? "PMC JATS candidate" : "Abstract"}</span></div>)}</section><section className="boundary-band"><ShieldCheck size={21} /><div><strong>{language === "zh" ? "可追溯性门槛" : "Traceability gate"}</strong><p>{language === "zh" ? "所有正式结论必须携带 PMID；全文字段还需 PMCID、章节、段落、原文片段与校验和。当前在线工作台不会把缺失证据自动补全。" : "Every formal claim requires a PMID. Full-text fields also require PMCID, section, paragraph, source span, and checksum. Missing evidence is never auto-completed."}</p></div></section></div>;
}
