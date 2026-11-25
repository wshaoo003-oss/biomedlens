export type SqlDatabase = {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
};

type CacheEntry = { payload: string; created_at: number; expires_at: number; stale_until: number };
type ProviderState = { next_at: number; circuit_until: number; failures: number };
const cache = new Map<string, CacheEntry>();
const locks = new Map<string, { owner: string; expires_at: number }>();
const providers = new Map<string, ProviderState>();
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class ProviderUnavailable extends Error {
  constructor(readonly provider: string, readonly retryAt: number, message = "Provider is cooling down") { super(message); }
}

export class SearchStore {
  private degraded = false;
  constructor(private db?: SqlDatabase) {}
  get mode() { return this.db && !this.degraded ? "shared" : "local"; }

  async health() {
    const row = await this.sql<{ ok: number }>("SELECT 1 AS ok FROM search_cache LIMIT 1", []);
    return { storage: this.mode, sharedCacheAvailable: !!this.db && row !== undefined };
  }

  private async sql<T>(query: string, values: unknown[], write = false): Promise<T | null | undefined> {
    if (!this.db) return undefined;
    try {
      const statement = this.db.prepare(query).bind(...values);
      return (write ? await statement.run() : await statement.first<T>()) as T | null;
    } catch {
      this.degraded = true;
      console.warn(JSON.stringify({ event: "search_storage_degraded" }));
      return undefined;
    }
  }

  async get(key: string): Promise<CacheEntry | null> {
    const now = Date.now();
    const row = await this.sql<CacheEntry>("SELECT payload, created_at, expires_at, stale_until FROM search_cache WHERE key = ? AND stale_until > ?", [key, now]);
    if (row !== undefined) return row;
    const local = cache.get(key);
    return local && local.stale_until > now ? local : null;
  }

  async put(key: string, payload: unknown, options: { empty?: boolean; partial?: boolean } = {}) {
    const now = Date.now();
    const row = { payload: JSON.stringify(payload), created_at: now, expires_at: now + (options.empty || options.partial ? 60_000 : 900_000), stale_until: now + (options.empty ? 60_000 : 86_400_000) };
    cache.delete(key);
    cache.set(key, row);
    while (cache.size > 128) cache.delete(cache.keys().next().value!);
    await this.sql("INSERT INTO search_cache (key,payload,created_at,expires_at,stale_until) VALUES (?,?,?,?,?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload,created_at=excluded.created_at,expires_at=excluded.expires_at,stale_until=excluded.stale_until", [key, row.payload, now, row.expires_at, row.stale_until], true);
    await this.sql("DELETE FROM search_cache WHERE stale_until <= ? OR key IN (SELECT key FROM search_cache ORDER BY created_at DESC LIMIT -1 OFFSET 1000)", [now], true);
    await this.sql("DELETE FROM search_locks WHERE expires_at <= ?", [now], true);
  }

  async acquire(key: string, owner: string): Promise<boolean> {
    const now = Date.now();
    const row = await this.sql<{ owner: string }>("INSERT INTO search_locks (key,owner,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE search_locks.expires_at <= ? RETURNING owner", [key, owner, now + 35_000, now]);
    if (row !== undefined) return row?.owner === owner;
    if ((locks.get(key)?.expires_at ?? 0) > now) return false;
    locks.set(key, { owner, expires_at: now + 35_000 });
    return true;
  }

  async release(key: string, owner: string) {
    await this.sql("DELETE FROM search_locks WHERE key=? AND owner=?", [key, owner], true);
    if (locks.get(key)?.owner === owner) locks.delete(key);
  }

  async reserve(provider: string, deadline: number) {
    const now = Date.now();
    const interval = provider === "europepmc" ? 300 : 500;
    const queueDeadline = Math.min(deadline, now + 3000);
    let row = await this.sql<ProviderState>("INSERT INTO provider_state (provider,next_at,circuit_until,failures) VALUES (?,?,0,0) ON CONFLICT(provider) DO UPDATE SET next_at=MAX(next_at,?)+? WHERE circuit_until<=? AND next_at<? RETURNING next_at,circuit_until,failures", [provider, now + interval, now, interval, now, queueDeadline]);
    if (row === undefined) {
      const local = providers.get(provider) ?? { next_at: now, circuit_until: 0, failures: 0 };
      if (local.circuit_until > now) throw new ProviderUnavailable(provider, local.circuit_until);
      if (local.next_at >= queueDeadline) throw new ProviderUnavailable(provider, local.next_at, "Provider queue is busy");
      local.next_at = Math.max(local.next_at, now) + interval;
      providers.set(provider, local);
      row = { ...local };
    }
    if (!row) {
      const state = await this.sql<ProviderState>("SELECT next_at,circuit_until,failures FROM provider_state WHERE provider=?", [provider]);
      throw new ProviderUnavailable(provider, Math.max(state?.circuit_until ?? 0, state?.next_at ?? now + 1000));
    }
    const scheduled = row.next_at - interval;
    if (Date.now() >= deadline) throw new ProviderUnavailable(provider, scheduled, "Provider queue is busy");
    if (scheduled > now) {
      await delay(Math.max(0, scheduled - Date.now()));
      const latest = await this.sql<{ circuit_until: number }>("SELECT circuit_until FROM provider_state WHERE provider=?", [provider]);
      const cooldown = latest?.circuit_until ?? providers.get(provider)?.circuit_until ?? 0;
      if (cooldown > Date.now()) throw new ProviderUnavailable(provider, cooldown);
    }
  }

  async failure(provider: string, status?: number, retryAfterMs = 0) {
    const until = Date.now() + Math.max(30_000, retryAfterMs);
    await this.sql("INSERT INTO provider_state (provider,next_at,circuit_until,failures) VALUES (?,0,?,1) ON CONFLICT(provider) DO UPDATE SET failures=failures+1,circuit_until=CASE WHEN ?=429 OR failures+1>=2 THEN MAX(circuit_until,?) ELSE circuit_until END", [provider, status === 429 ? until : 0, status ?? 0, until], true);
    const local = providers.get(provider) ?? { next_at: 0, circuit_until: 0, failures: 0 };
    local.failures++;
    if (status === 429 || local.failures >= 2) local.circuit_until = Math.max(local.circuit_until, until);
    providers.set(provider, local);
  }

  async success(provider: string) {
    const now = Date.now();
    await this.sql("UPDATE provider_state SET failures=0,circuit_until=0 WHERE provider=? AND circuit_until<=?", [provider, now], true);
    const local = providers.get(provider);
    if (local && local.circuit_until <= now) { local.failures = 0; local.circuit_until = 0; }
  }
}
