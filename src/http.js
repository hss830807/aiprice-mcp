// 只读 GET 请求两个公开网站（aiprice.club、tokenprice.cc），带缓存、超时和清楚的错误信息。
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const VERSION = pkg.version;
export const USER_AGENT = `aiprice-mcp/${VERSION}`;
export const TIMEOUT_MS = 15_000;
export const CACHE_TTL_MS = 10 * 60 * 1000;

const ALLOWED_HOSTS = new Set(['aiprice.club', 'tokenprice.cc']);
export const MAX_REDIRECTS = 3;
const cache = new Map(); // url -> { time, promise }

export class FetchError extends Error {
  constructor(message, { url, status } = {}) {
    super(message);
    this.name = 'FetchError';
    this.url = url;
    this.status = status;
  }
}

function assertAllowed(url) {
  const host = new URL(url).hostname;
  if (!ALLOWED_HOSTS.has(host)) {
    throw new FetchError(`Refusing to fetch non-AIPrice/TokenPrice host: ${host}`, { url });
  }
}

/**
 * 取回一个公开页面的文本。同一网址 10 分钟内只请求一次（两站数据每小时才更新）。
 * 只允许请求 aiprice.club 和 tokenprice.cc；跳转逐跳检查域名，最多跟随 3 次。
 * maxRedirects 设为 0 时不跟随跳转，遇到 3xx 抛出带 status 的 FetchError（用于判断页面是否存在）。
 */
export async function fetchText(url, { ttl = CACHE_TTL_MS, maxRedirects = MAX_REDIRECTS } = {}) {
  assertAllowed(url);
  const key = `${maxRedirects}|${url}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.time < ttl) return hit.promise;

  const promise = doFetch(url, maxRedirects);
  cache.set(key, { time: Date.now(), promise });
  promise.catch(() => cache.delete(key)); // 失败不缓存
  return promise;
}

async function doFetch(url, redirectsLeft) {
  assertAllowed(url);
  let res;
  try {
    res = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/markdown, text/plain, text/html;q=0.9, */*;q=0.5' },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new FetchError(`Request timed out after ${TIMEOUT_MS / 1000}s (请求超时): ${url}`, { url });
    }
    const cause = err?.cause?.code || err?.cause?.message || err?.message || String(err);
    throw new FetchError(`Network error fetching ${url} (网络错误): ${cause}`, { url });
  }
  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    res.body?.cancel().catch(() => {});
    if (!location) throw new FetchError(`HTTP ${res.status} without Location from ${url}`, { url, status: res.status });
    const next = new URL(location, url).href;
    if (redirectsLeft <= 0) {
      throw new FetchError(`Redirected (HTTP ${res.status}, 页面跳转) from ${url} to ${next}`, { url, status: res.status });
    }
    return doFetch(next, redirectsLeft - 1); // doFetch 开头会再检查域名白名单
  }
  if (res.status === 404) {
    throw new FetchError(`Not found (404, 页面不存在): ${url}`, { url, status: 404 });
  }
  if (!res.ok) {
    throw new FetchError(`HTTP ${res.status} from ${url} (请求失败)`, { url, status: res.status });
  }
  return res.text();
}

/** 依次尝试多个网址，返回第一个成功的 { url, text }；全部 404（或在 maxRedirects=0 时跳转）则返回 null。 */
export async function fetchFirst(urls, options = {}) {
  let lastError = null;
  for (const url of urls) {
    try {
      return { url, text: await fetchText(url, options) };
    } catch (err) {
      if (err instanceof FetchError && (err.status === 404 || (err.status >= 300 && err.status < 400))) continue;
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return null;
}

/** 并发受限地执行一组异步任务（对网站保持克制）。 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { ok: true, value: await fn(items[i], i) };
      } catch (error) {
        results[i] = { ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
