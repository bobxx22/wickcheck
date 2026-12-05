export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Key-value cache with expiry. In memory for now; the deployed site keeps it in a database. */
export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlMs: number): Promise<void>;
}

export class MemoryCache implements Cache {
  private readonly map = new Map<string, { value: unknown; expires: number }>();

  constructor(
    private readonly clock: () => number = Date.now,
    private readonly maxEntries = 500,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.expires < this.clock()) {
      this.map.delete(key);
      return undefined;
    }
    return e.value as T;
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expires: this.clock() + ttlMs });
  }
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly host: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * GET a JSON document with a timeout and a couple of retries on 429 and 5xx. Errors carry only
 * the host, never the full URL or headers.
 */
export async function getJson<T>(
  fetchFn: FetchLike,
  url: string,
  opts: { headers?: Record<string, string>; timeoutMs?: number; retries?: number } = {},
): Promise<T> {
  const host = new URL(url).host;
  const retries = opts.retries ?? 2;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetchFn(url, { headers: { accept: "application/json", ...opts.headers }, signal: AbortSignal.timeout(Math.max(1, Math.floor(opts.timeoutMs ?? 8000))) });
    } catch (err) {
      if (attempt < retries) {
        await sleep(300 * (attempt + 1));
        continue;
      }
      throw new HttpError(0, host, `${host}: ${(err as Error).name === "TimeoutError" ? "timed out" : "network error"}`);
    }
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3) * 1000 : 400 * (attempt + 1));
      continue;
    }
    throw new HttpError(res.status, host, `${host}: HTTP ${res.status}`);
  }
}

/** Loads in progress, per cache, so identical requests made at the same moment share one answer. */
const inFlight = new WeakMap<Cache, Map<string, Promise<unknown>>>();

/**
 * Run a fetch through the cache. Identical loads running at the same moment share one request, and
 * a value that `keep` rejects (an empty or failed answer) is returned but not stored. Errors are
 * never stored.
 */
export async function cached<T>(cache: Cache | undefined, key: string, ttlMs: number, load: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  if (!cache) return load();
  const hit = await cache.get<T>(key);
  if (hit !== undefined) return hit;
  let running = inFlight.get(cache);
  if (!running) inFlight.set(cache, (running = new Map()));
  const pending = running.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const jobs = running;
  const task = (async () => {
    try {
      const value = await load();
      if (keep(value)) await cache.set(key, value, ttlMs);
      return value;
    } finally {
      jobs.delete(key);
    }
  })();
  jobs.set(key, task);
  return task;
}
