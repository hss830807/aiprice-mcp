// TokenPrice（tokenprice.cc）：API 中转站排行、模型中转价、站点概况。
import { fetchText, fetchFirst, mapLimit } from './http.js';
import { parseDoc, findSection, firstTable, parseTables, paragraphs, findDataTime, truncate, THIRD_PARTY_TEXT_NOTE } from './markdown.js';

export const TOKENPRICE = 'https://tokenprice.cc';

export const FAMILIES = ['claude', 'gpt', 'gemini', 'grok', 'deepseek', 'glm', 'kimi', 'qwen'];
export const CODING_BOARDS = ['claude-code', 'codex'];

export const RISK_NOTE =
  'API relays are third-party services: TokenPrice only reads their public pricing endpoints and does not test or guarantee quality, uptime or refunds. Try a small top-up first. ' +
  '（第三方中转站不保证服务质量和资金安全，价格和可用性来自公开接口、不是实测；充值前先小额试用。）';

const PARTNER_NOTE =
  'Partner listings (官方合作) have a cooperation or affiliate relationship with TokenPrice; the site pins them above the ranking and excludes them from the ranking, lowest price, median and picks.';

const FAMILY_ALIASES = {
  openai: 'gpt', chatgpt: 'gpt', 'gpt-codex': 'gpt',
  anthropic: 'claude',
  google: 'gemini',
  xai: 'grok',
  zhipu: 'glm', chatglm: 'glm', '智谱': 'glm',
  moonshot: 'kimi', '月之暗面': 'kimi',
  tongyi: 'qwen', '通义': 'qwen', '通义千问': 'qwen', '千问': 'qwen',
  claudecode: 'claude-code', 'claude code': 'claude-code', cc: 'claude-code',
  'openai codex': 'codex',
};

export function resolveBoard(family, coding) {
  let f = String(family || '').trim().toLowerCase();
  f = FAMILY_ALIASES[f] || FAMILY_ALIASES[f.replace(/[\s_-]+/g, '')] || f.replace(/[\s_]+/g, '-');
  if (coding === true) {
    if (f === 'claude') f = 'claude-code';
    else if (f === 'gpt') f = 'codex';
    else if (!CODING_BOARDS.includes(f)) {
      throw new Error(`coding=true is only available for family "claude" (Claude Code board) or "gpt" (Codex board), got "${family}"`);
    }
  }
  if (!FAMILIES.includes(f) && !CODING_BOARDS.includes(f)) {
    throw new Error(`Unknown family "${family}". Use one of: ${FAMILIES.join(', ')} (or claude-code / codex)`);
  }
  return f;
}

const SLUG_RE = /^[a-z0-9-]+$/;

/** 从 TokenPrice 站点页路径（/llm-gateway/xxx 或 /md/llm-gateway/xxx.md）取 slug；不是站点页返回 null。 */
function slugFromPath(pathname) {
  const m = /\/llm-gateway\/([^/?#]+)/.exec(pathname);
  if (!m) return null;
  const s = decodeURIComponent(m[1]).replace(/\.md$/, '');
  return SLUG_RE.test(s) && s !== 'models' ? s : null;
}

/** 由网址推出 TokenPrice 站点页 slug：去掉开头的 api. / www.，点换成横线。 */
export function slugCandidates(input) {
  let host = String(input || '').trim().toLowerCase();
  if (!host) return [];
  let parsed = null;
  try {
    parsed = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(host) ? host : `https://${host}`);
  } catch {
    /* 不是合法网址，按原文处理 */
  }
  if (parsed && parsed.hostname === 'tokenprice.cc' && parsed.pathname.includes('/llm-gateway/')) {
    const s = slugFromPath(parsed.pathname);
    return s ? [s] : [];
  }
  if (parsed && /^https?:\/\//.test(host)) host = parsed.hostname;
  host = host.replace(/\/.*$/, '').replace(/:\d+$/, '');
  if (!host.includes('.')) {
    return /^[a-z0-9-]+$/.test(host) && host.includes('-') ? [host] : [];
  }
  const out = [];
  const stripped = host.replace(/^(api|www)\./, '');
  out.push(stripped.replace(/\./g, '-'));
  out.push(host.replace(/\./g, '-'));
  return [...new Set(out)];
}

function detailUrlFor(domain) {
  const s = slugCandidates(domain)[0];
  return s ? `${TOKENPRICE}/llm-gateway/${s}` : null;
}

function isPartnerRow(r) {
  return Object.values(r).some((v) => typeof v === 'string' && v.startsWith('官方合作'));
}

// ---------- get_relay_ranking ----------

export async function getRelayRanking({ family, coding, limit = 10 }) {
  const board = resolveBoard(family, coding);
  const mdUrl = `${TOKENPRICE}/md/relay/${board}.md`;
  const md = await fetchText(mdUrl);
  const doc = parseDoc(md);
  const max = Math.max(1, Math.min(Number(limit) || 10, 50));

  const picksSec = findSection(doc, '精选推荐');
  const picksRule = (picksSec?.body.split('\n').find((l) => l.startsWith('规则')) || '').trim() || null;
  const picks = firstTable(picksSec?.body);

  const priceSec = doc.sections.find((s) => /每百万词元|常用模型/.test(s.heading));
  const modelPrices = firstTable(priceSec?.body);

  const rankSec = doc.sections.find((s) => s.heading === '榜单' || /排名|榜单/.test(s.heading));
  const rankRows = firstTable(rankSec?.body);
  const partners = rankRows.filter(isPartnerRow).map((r) => {
    const { 排名, ...rest } = r;
    return { ...rest, detail: detailUrlFor(r['网址']) };
  });
  const ranked = rankRows
    .filter((r) => !isPartnerRow(r))
    .slice(0, max)
    .map((r) => ({ ...r, detail: detailUrlFor(r['网址']) }));

  const distSec = findSection(doc, '倍率分布');
  const intro = paragraphs(doc.intro);

  return {
    board,
    board_type: CODING_BOARDS.includes(board) ? 'coding tool board (按模型每百万词元人民币单价排名)' : 'model family board (按实际倍率排名)',
    page_title: doc.title,
    summary: intro.find((p) => !p.startsWith('-')) || null,
    data_time: findDataTime(md),
    method: intro.filter((p) => p.startsWith('-')).join('\n') || null,
    model_prices_cny_per_million_tokens: modelPrices,
    curated_picks: { rule: picksRule, sites: picks },
    ranking_section: rankSec?.heading || null,
    top_ranked: ranked,
    ranking_rows_on_page: rankRows.filter((r) => !isPartnerRow(r)).length,
    partners_pinned: partners,
    partners_note: partners.length ? PARTNER_NOTE : undefined,
    ratio_distribution: distSec ? firstTable(distSec.body) : undefined,
    glossary:
      '实际倍率 (effective ratio) = 充值倍率 × 分组倍率 = CNY paid per 1 USD of official-price usage. 0.1x ≈ 10% of official price in CNY terms.',
    risk_note: RISK_NOTE,
    third_party_text_note: THIRD_PARTY_TEXT_NOTE,
    ranking_page: `${TOKENPRICE}/relay/${board}`,
    source: mdUrl,
  };
}

// ---------- get_model_relay_prices ----------

function normModelId(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .trim()
    .replace(/[\s._/]+/g, '-')
    .replace(/-+/g, '-');
}

export async function loadModelIndex() {
  const url = `${TOKENPRICE}/md/llm-gateway/models.md`;
  const md = await fetchText(url);
  const doc = parseDoc(md);
  const models = [];
  for (const sec of doc.sections) {
    const fam = /^([^（(]+)/.exec(sec.heading)?.[1].trim();
    for (const table of parseTables(sec.body)) {
      for (const r of table) {
        if (!r['模型 ID']) continue;
        models.push({
          family: fam,
          name: r['模型'],
          id: r['模型 ID'],
          sites_with_valid_quotes: r['有效报价站点'],
          lowest_input: r['最低输入'],
          output_of_same_quote: r['同一报价的输出'],
          vs_official: r['约官方价'],
          page: r['各站价格'],
        });
      }
    }
  }
  return { url, md, models, dataTime: findDataTime(md) };
}

function matchModel(query, models) {
  const q = normModelId(query);
  const qName = q.replace(/-/g, '');
  let hit = models.find((m) => normModelId(m.id) === q) || models.find((m) => normModelId(m.name).replace(/-/g, '') === qName);
  if (hit) return { model: hit, how: 'exact' };
  const containing = models.filter((m) => normModelId(m.id).includes(q) || normModelId(m.name).replace(/-/g, '').includes(qName));
  if (containing.length) {
    // 总表每个系列按新到旧排列，取表中第一个即最新的那一代（如 "opus" -> claude-opus-5-5）
    return { model: containing[0], how: 'partial', alternatives: containing.slice(1, 8).map((m) => m.id) };
  }
  return null;
}

function stripTags(s) {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

/** 模型页暂无 Markdown 版，只能从公开 HTML 页的价格表里取每家站的最低分组（尽力解析）。 */
export function parseModelPageHtml(html) {
  const description = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? null;
  const rows = [];
  const re = /<tr data-gm-row([^>]*)>([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1];
    const cell = m[2];
    const name = stripTags(/class="cx-shop-name"[^>]*>([\s\S]*?)<\/a>/.exec(cell)?.[1]);
    const href = /class="cx-shop-name" href="([^"]+)"/.exec(cell)?.[1];
    const domain = stripTags(/class="cx-platform"[^>]*>([\s\S]*?)<\/small>/.exec(cell)?.[1]);
    const group = stripTags(/class="cx-name"[^>]*>([\s\S]*?)<\/span>/.exec(cell)?.[1]);
    const input = stripTags(/class="cx-price"[^>]*>([\s\S]*?)<\/td>/.exec(cell)?.[1]);
    const outs = [...cell.matchAll(/class="gm-out"[^>]*>([\s\S]*?)<\/td>/g)].map((x) => stripTags(x[1]));
    const time = /<time[^>]*datetime="([^"]+)"/.exec(cell)?.[1] ?? null;
    if (!name || !input) continue;
    rows.push({
      site: name,
      domain,
      cheapest_group: truncate(group, 60),
      input_cny_per_m: input,
      output_cny_per_m: outs[0] ?? null,
      vs_official: outs[1] ?? null,
      price_checked_at: time,
      partner: /data-ad=/.test(attrs),
      detail: href ? `${TOKENPRICE}${href}` : detailUrlFor(domain),
    });
  }
  return { description: description ? stripTags(description) : null, rows };
}

const MODEL_ID_RE = /^[a-z0-9][a-z0-9._:-]{0,99}$/;

/** 直接查模型页用的 ID：保留点号（TokenPrice 模型页路径保留点号），只把空白换成横线，并做白名单校验。 */
export function directModelId(input) {
  const id = String(input || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-');
  if (!MODEL_ID_RE.test(id)) {
    throw new Error(
      `Invalid model ID "${input}" (模型 ID 只能包含字母、数字、点、横线、下划线、冒号，最长 100 字符), e.g. "claude-opus-5-5", "gpt-4.1-nano"`,
    );
  }
  return id;
}

function modelPageUrl(id) {
  return `${TOKENPRICE}/llm-gateway/models/${encodeURIComponent(id)}`;
}

export async function getModelRelayPrices({ model, limit = 10 }) {
  const index = await loadModelIndex();
  const matched = matchModel(model, index.models);
  const max = Math.max(1, Math.min(Number(limit) || 10, 50));

  let id;
  let pageUrl;
  let page = null;
  let pageError = null;
  if (matched) {
    id = matched.model.id;
    pageUrl = matched.model.page && /^https:\/\/tokenprice\.cc\//.test(matched.model.page) ? matched.model.page : modelPageUrl(id);
    try {
      page = parseModelPageHtml(await fetchText(pageUrl));
    } catch (err) {
      pageError = err.message;
    }
  } else {
    // 不在总表里：先试保留点号的写法，不存在（404 或跳回总表）再试点号换横线的写法
    id = directModelId(model);
    const tries = [...new Set([id, id.replace(/[._]+/g, '-')])].filter((x) => MODEL_ID_RE.test(x));
    for (const candidate of tries) {
      const url = modelPageUrl(candidate);
      try {
        const parsed = parseModelPageHtml(await fetchText(url, { maxRedirects: 0 }));
        if (parsed.rows.length) {
          id = candidate;
          pageUrl = url;
          page = parsed;
          break;
        }
      } catch (err) {
        pageError = err.message;
      }
    }
    pageUrl = pageUrl || modelPageUrl(id);
  }
  if (!matched && (!page || !page.rows.length)) {
    const head = normModelId(id).split('-').slice(0, 2).join('-');
    const similar = index.models.filter((m) => normModelId(m.id).startsWith(head)).slice(0, 12).map((m) => m.id);
    throw new Error(
      `No relay prices found for model "${model}" (没有找到该模型). ` +
        (similar.length ? `Similar model IDs: ${similar.join(', ')}. ` : '') +
        `Full list: ${index.url}`,
    );
  }
  const partners = page ? page.rows.filter((r) => r.partner) : [];
  const ranked = page ? page.rows.filter((r) => !r.partner) : [];

  return {
    query: model,
    model: matched
      ? matched.model
      : {
          id,
          note: `Not in the ${index.models.length} popular models list; read directly from the model page (不在 ${index.models.length} 个热门模型总表里，直接读取模型页)`,
        },
    match_type: matched?.how ?? 'direct',
    alternatives: matched?.alternatives,
    match_note:
      matched?.how === 'partial' && matched.alternatives?.length
        ? 'Partial match, not unique: picked the newest model in the list; confirm with the user or re-query with an ID from alternatives (模糊匹配不唯一，已取总表里最新的一个，请从 alternatives 中确认).'
        : undefined,
    summary: page?.description ?? null,
    cheapest_sites: ranked.slice(0, max).map(({ partner, ...r }) => r),
    sites_listed_on_page: ranked.length,
    partners_pinned: partners.map(({ partner, ...r }) => r),
    partners_note: partners.length ? PARTNER_NOTE : undefined,
    page_error: page?.rows.length ? undefined : pageError ?? undefined,
    third_party_text_note: THIRD_PARTY_TEXT_NOTE,
    method:
      'Prices are CNY per 1M tokens. Each site uses its cheapest valid group; free / test / trial groups are excluded (每家站取最便宜的有效分组，已排除免费、测试、体验分组).',
    risk_note: RISK_NOTE,
    model_page: pageUrl,
    source: [index.url, pageUrl],
    data_time: index.dataTime,
  };
}

// ---------- get_relay_site ----------

let siteIndex = null; // { time, promise }

/** 站名 -> 网址 的索引：从各系列排行榜、Claude Code / Codex 榜、新收录页汇总（缓存 10 分钟）。 */
async function loadSiteNameIndex() {
  if (siteIndex && Date.now() - siteIndex.time < 10 * 60 * 1000) return siteIndex.promise;
  const pages = [...FAMILIES, ...CODING_BOARDS, 'new'].map((b) => `${TOKENPRICE}/md/relay/${b}.md`);
  const promise = mapLimit(pages, 3, fetchText).then((results) => {
    const map = new Map();
    for (const r of results) {
      if (!r.ok) continue;
      for (const table of parseTables(r.value)) {
        for (const row of table) {
          const name = row['站点'];
          const domain = row['网址'];
          if (name && domain && !map.has(name)) map.set(name, domain);
        }
      }
    }
    return map;
  });
  siteIndex = { time: Date.now(), promise };
  promise.catch(() => {
    siteIndex = null;
  });
  return promise;
}

function normName(s) {
  return String(s || '').normalize('NFKC').toLowerCase().replace(/[\s\-_.]+/g, '');
}

export async function getRelaySite({ site, model, limit = 20 }) {
  let candidates = slugCandidates(site);
  let resolvedBy = 'domain';
  let found = candidates.length ? await fetchFirst(candidates.map((s) => `${TOKENPRICE}/md/llm-gateway/${s}.md`)) : null;

  if (!found) {
    const index = await loadSiteNameIndex();
    const q = normName(site);
    let domain = null;
    for (const [name, d] of index) if (normName(name) === q || normName(d) === q) domain = d;
    if (!domain) {
      for (const [name, d] of index) {
        if (q.length >= 2 && (normName(name).includes(q) || normName(d).includes(q))) {
          domain = d;
          break;
        }
      }
    }
    if (domain) {
      resolvedBy = 'name';
      candidates = slugCandidates(domain);
      found = await fetchFirst(candidates.map((s) => `${TOKENPRICE}/md/llm-gateway/${s}.md`));
    }
  }
  if (!found) {
    throw new Error(
      `TokenPrice has no page for "${site}" (没有找到这个中转站). Pass the site's domain, e.g. "api.example.com", or search ${TOKENPRICE}/ . ` +
        'Name lookup only covers sites that appear in the public ranking pages.',
    );
  }

  const md = found.text;
  const doc = parseDoc(md);
  const verdict = findSection(doc, '一句话结论', '结论');
  const ranks = findSection(doc, '各模型系列排名', '排名');
  const basics = findSection(doc, '基本信息');
  const prices = findSection(doc, '每百万词元价格');
  const similar = doc.sections.find((s) => s.heading.includes('其他中转站') || s.heading.includes('差不多'));
  const faq = findSection(doc, '常见问题');
  let connect = null;
  if (faq) {
    const m = /### [^\n]*(?:怎么接入|官网地址)[^\n]*\n+([\s\S]*?)(?=\n### |$)/.exec(faq.body);
    if (m) connect = m[1].trim();
  }

  let priceRows = firstTable(prices?.body);
  const totalPriceRows = priceRows.length;
  if (model) {
    const q = String(model).toLowerCase().replace(/[\s._]+/g, '-');
    priceRows = priceRows.filter((r) => (r['模型'] || '').toLowerCase().replace(/[\s._]+/g, '-').includes(q));
  }
  const max = Math.max(1, Math.min(Number(limit) || 20, 80));
  const basicInfo = {};
  for (const r of firstTable(basics?.body)) basicInfo[r['项目']] = r['内容'];
  const slug = /\/md\/llm-gateway\/(.+)\.md$/.exec(found.url)?.[1];

  return {
    query: site,
    resolved_by: resolvedBy,
    page_title: doc.title,
    verdict: verdict ? paragraphs(verdict.body)[0] : null,
    basic_info: basicInfo,
    family_rankings: firstTable(ranks?.body),
    how_to_connect: connect,
    prices_cny_per_million_tokens: priceRows.slice(0, max),
    prices_note:
      `${model ? `Filtered by model "${model}". ` : ''}Showing ${Math.min(max, priceRows.length)} of ${totalPriceRows} price rows published on the page (页面只列出前 ${totalPriceRows} 条).` +
      (model && !priceRows.length
        ? ' The model is not among the rows published on this page; the verdict above lists representative model prices, and get_model_relay_prices compares this model across sites.'
        : ''),
    similar_sites: firstTable(similar?.body),
    risk_note: RISK_NOTE,
    third_party_text_note: THIRD_PARTY_TEXT_NOTE,
    site_page: `${TOKENPRICE}/llm-gateway/${slug}`,
    source: found.url,
    data_time: findDataTime(md) || 'hourly (每小时更新)',
  };
}
