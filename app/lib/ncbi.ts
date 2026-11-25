const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/";
let nextRequestAt = 0;

export class NcbiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly retryable: boolean,
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = "NcbiError";
  }
}

type Options = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  deadlineMs?: number;
  requestTimeoutMs?: number;
  minIntervalMs?: number;
  maxApiCalls?: number;
  beforeRequest?: () => Promise<void>;
  onFailure?: (status?: number, retryAfterMs?: number) => Promise<void>;
};

export function createNcbiClient(options: Options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const deadline = now() + (options.deadlineMs ?? 28_000);
  const minInterval = options.minIntervalMs ?? 360;
  const maximum = options.maxApiCalls ?? 6;
  const metrics = { apiCalls: 0, retries: 0 };

  async function request(endpoint: string, parameters: URLSearchParams, format: "json" | "xml", reservedCalls = 0): Promise<string> {
    let lastError: NcbiError | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (metrics.apiCalls >= maximum - reservedCalls) {
        if (lastError) throw lastError;
        throw new NcbiError("The NCBI request budget has been reached.", "NCBI_BUDGET_EXHAUSTED", false);
      }
      if (now() >= deadline) throw new NcbiError("The NCBI search deadline was reached.", "NCBI_TIMEOUT", true);

      if (minInterval > 0) {
        const slot = Math.max(now(), nextRequestAt);
        const delay = slot - now();
        if (slot >= deadline) throw new NcbiError("The NCBI search deadline was reached.", "NCBI_TIMEOUT", true);
        nextRequestAt = slot + minInterval;
        if (delay > 0) await sleep(delay);
      }

      const controller = new AbortController();
      await options.beforeRequest?.();
      const remaining = deadline - now();
      if (remaining <= 0) throw new NcbiError("The NCBI search deadline was reached.", "NCBI_TIMEOUT", true);
      const timer = setTimeout(() => controller.abort(), Math.min(options.requestTimeoutMs ?? 7000, remaining));
      let retryAfterMs = 0;
      metrics.apiCalls++;
      if (attempt) metrics.retries++;
      try {
        const response = await fetchImpl(`${EUTILS}${endpoint}?${parameters}`, {
          headers: { Accept: format === "json" ? "application/json" : "application/xml" },
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) {
          const retryAfter = response.headers.get("retry-after");
          retryAfterMs = retryAfter ? (Number.isFinite(Number(retryAfter)) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now()) : 0;
          throw new NcbiError(`NCBI ${endpoint.replace(".fcgi", "")} returned HTTP ${response.status}.`, response.status === 429 ? "NCBI_RATE_LIMITED" : "NCBI_UPSTREAM_ERROR", response.status === 429 || response.status >= 500, response.status);
        }
        const text = await response.text();
        if (format === "json") {
          try { JSON.parse(text); } catch {
            throw new NcbiError("NCBI returned an invalid JSON response.", "NCBI_INVALID_RESPONSE", true);
          }
        } else if (!/<PubmedArticleSet(?:\s|>)/.test(text) || /<(?:html|ERROR)(?:\s|>)/i.test(text)) {
          throw new NcbiError("NCBI returned an invalid article response.", "NCBI_INVALID_RESPONSE", true);
        }
        return text;
      } catch (error) {
        lastError = error instanceof NcbiError ? error : new NcbiError(
          controller.signal.aborted ? "NCBI did not respond before the request timeout." : "The connection to NCBI failed.",
          controller.signal.aborted ? "NCBI_TIMEOUT" : "NCBI_CONNECTION_ERROR",
          true,
        );
      } finally {
        clearTimeout(timer);
      }
      if (lastError.retryable) await options.onFailure?.(lastError.upstreamStatus, retryAfterMs);
      if (!lastError.retryable || attempt === 1) throw lastError;
      const pause = Math.max(650 + Math.round(random() * 200), Math.min(2000, Math.max(0, retryAfterMs || 0)));
      if (now() + pause >= deadline) throw lastError;
      await sleep(pause);
    }
    throw lastError;
  }

  return { request, metrics };
}
