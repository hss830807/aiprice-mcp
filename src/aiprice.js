// AI价网（aiprice.club）：卡网商品比价、官方订阅各地区价格。
import { fetchText } from './http.js';
import { parseDoc, findSection, firstTable, bullets, paragraphs, parseLink, findDataTime, truncate, THIRD_PARTY_TEXT_NOTE } from './markdown.js';
import { bestMatch, familyOf } from './match.js';

export const AIPRICE = 'https://aiprice.club';
const INDEX_MD = `${AIPRICE}/md/index.md`;
const LLMS_TXT = `${AIPRICE}/llms.txt`;

// ---------- 商品清单 ----------

/** 商品清单：优先 /md/index.md 的总表，失败时退回 llms.txt。 */
export async function loadProductCatalog() {
  try {
    const md = await fetchText(INDEX_MD);
    const doc = parseDoc(md);
    const rows = firstTable(findSection(doc, '各商品卡网参考价', '各商品卡网最低价')?.body);
    if (rows.length) {
      return {
        source: INDEX_MD,
        dataTime: findDataTime(md),
        products: rows.map((r) => {
          const mdUrl = /^https?:/.test(r['比价页']) ? r['比价页'] : null;
          const slug = mdUrl ? /\/category\/([^/]+)\.md$/.exec(mdUrl)?.[1] ?? null : null;
          return {
            name: r['商品'],
            slug,
            names: [r['商品']],
            lowest: r['最低价'],
            inStock: r['是否有货'],
            lowestShop: r['最低价店铺'],
            offers: r['有货报价'],
            shops: r['在卖店铺'],
          };
        }),
      };
    }
  } catch {
    // 退回 llms.txt
  }
  const txt = await fetchText(LLMS_TXT);
  const doc = parseDoc(txt);
  const rows = firstTable(findSection(doc, '当前卡网参考价', '当前卡网最低价')?.body);
  if (!rows.length) throw new Error('Could not parse the AIPrice product list (商品清单解析失败)');
  return {
    source: LLMS_TXT,
    dataTime: findDataTime(txt),
    products: rows.map((r) => {
      const link = parseLink(r['商品']);
      const slug = link.url ? /\/category\/([^/?#]+)/.exec(link.url)?.[1] ?? null : null;
      return {
        name: link.text,
        slug,
        names: [link.text],
        lowest: r['最低价'],
        inStock: '有货',
        lowestShop: null,
        offers: r['有货报价'],
        shops: r['店铺数'],
      };
    }),
  };
}

function pickProduct(query, products) {
  // 同一个 slug 可能出现两行（如 "Claude Max" 也指向 claude-max-5x），优先名字和 slug 对得上的那行
  const items = products.map((p) => ({ ...p }));
  const m = bestMatch(query, items);
  if (!m) return null;
  if (m.item.slug) {
    const same = items.filter((p) => p.slug === m.item.slug);
    const exact = same.find((p) => p.name.toLowerCase().replace(/\s+/g, '-') === m.item.slug);
    if (exact) return { ...m, item: exact };
  }
  return m;
}

function parseQuickFacts(text) {
  const facts = {};
  let m;
  if ((m = /收录了\s*(\d+)\s*家卡网的\s*(\d+)\s*条/.exec(text))) {
    facts.shops_tracked = Number(m[1]);
    facts.offers_tracked = Number(m[2]);
  }
  if ((m = /(\d+)\s*家店铺有货/.exec(text))) facts.shops_in_stock = Number(m[1]);
  if ((m = /有货最低\s*(¥[\d.,]+)(?:（([^）]+)）)?/.exec(text))) {
    facts.lowest_in_stock = m[1];
    if (m[2]) facts.lowest_shop = m[2];
  }
  if ((m = /中位数约\s*(¥[\d.,]+)/.exec(text))) facts.median_of_shop_lowest = m[1];
  const byDelivery = [];
  const re = /(成品号|代充|卡密|车位|激活码|共享号|邀请码|拼车|直充)最低\s*(¥[\d.,]+)（(\d+)\s*家有货）/g;
  while ((m = re.exec(text))) byDelivery.push({ delivery: m[1], lowest: m[2], shops_in_stock: Number(m[3]) });
  if (byDelivery.length) facts.lowest_by_delivery = byDelivery;
  if ((m = /写明质保\s*(\d+)\s*天以上的最低\s*(¥[\d.,]+)（(\d+)\s*家）/.exec(text))) {
    facts.lowest_with_warranty = { min_days: Number(m[1]), lowest: m[2], shops: Number(m[3]) };
  }
  return facts;
}

export async function searchSubscriptionPrices({ product, delivery, limit = 8 }) {
  const catalog = await loadProductCatalog();
  const m = pickProduct(product, catalog.products);
  if (!m) {
    const names = [...new Set(catalog.products.map((p) => p.name))];
    throw new Error(
      `No AIPrice product matches "${product}" (没有找到对应商品). Available products: ${names.join(', ')}`,
    );
  }
  const p = m.item;
  const fam = familyOf(p.name);
  const related = fam
    ? catalog.products
        .filter((o) => o !== p && familyOf(o.name) === fam && o.name !== p.name)
        .slice(0, 10)
        .map((o) => ({ name: o.name, lowest: o.lowest, shops: o.shops, slug: o.slug }))
    : [];

  const base = {
    query: product,
    matched_product: p.name,
    match_type: m.how,
  };

  if (!p.slug) {
    return {
      ...base,
      lowest_in_stock: p.lowest,
      in_stock: p.inStock,
      lowest_shop: p.lowestShop,
      offers_in_stock_total: p.offers,
      shops_selling: p.shops,
      note: 'This product has no dedicated comparison page yet; figures come from the AIPrice homepage table (该商品暂无独立比价页，数据来自首页总表).',
      related_products: related,
      compare_page: `${AIPRICE}/market`,
      source: catalog.source,
      data_time: catalog.dataTime,
    };
  }

  const mdUrl = `${AIPRICE}/md/market/category/${p.slug}.md`;
  const pageUrl = `${AIPRICE}/market/category/${p.slug}`;
  const md = await fetchText(mdUrl);
  const doc = parseDoc(md);
  const quick = doc.sections.find((s) => s.heading.includes('速览')) || doc.sections[0];
  const quickBullets = bullets(quick?.body);
  const facts = parseQuickFacts(quickBullets.join('\n'));

  const shopSection = findSection(doc, '有货最便宜', '最便宜');
  let rows = firstTable(shopSection?.body);
  const totalRows = rows.length;
  if (delivery) {
    const d = String(delivery).trim();
    rows = rows.filter((r) => (r['交付方式'] || '').includes(d));
  }
  const max = Math.max(1, Math.min(Number(limit) || 8, 30));
  const cheapest = rows.slice(0, max).map((r) => ({
    shop: r['店铺'],
    item: truncate(r['商品'], 90),
    price: r['价格'],
    delivery: r['交付方式'],
    warranty: r['质保'],
    stock: r['库存'],
    shop_page: r['店铺详情'] || null,
  }));

  return {
    ...base,
    page_title: doc.title,
    ...facts,
    summary: quickBullets,
    cheapest_shops: cheapest,
    cheapest_shops_note:
      (delivery
        ? `Filtered by delivery type "${delivery}" within the ${totalRows} cheapest in-stock shops on the page (只在页面列出的前 ${totalRows} 家里按交付方式筛选). `
        : '') +
      'One cheapest listing per shop, in-stock only, sorted by price. Verify warranty and description on the shop page before buying (下单前请核对商品说明和质保).',
    third_party_text_note: THIRD_PARTY_TEXT_NOTE,
    related_products: related,
    compare_page: pageUrl,
    source: mdUrl,
    data_time: findDataTime(md),
  };
}

// ---------- 官方订阅各地区价格 ----------

/** 官方套餐清单：从 llms.txt 里列出的 /md/official-price/*.md 解析。 */
export async function loadOfficialPlans() {
  const txt = await fetchText(LLMS_TXT);
  const plans = [];
  const re = /\[([^\]]+?) 官方订阅各地区价格\]\((https:\/\/aiprice\.club\/md\/official-price\/([a-z0-9-]+)\.md)\)/g;
  let m;
  while ((m = re.exec(txt))) {
    const label = m[1];
    const names = [label, ...label.split(/[()（）]/).map((s) => s.trim()).filter(Boolean)];
    if (!plans.some((p) => p.slug === m[3])) plans.push({ slug: m[3], label, names });
  }
  if (!plans.length) throw new Error('Could not parse the official plan list from llms.txt (官方套餐清单解析失败)');
  return { source: LLMS_TXT, plans };
}

function regionRowsZh(md) {
  const doc = parseDoc(md);
  const sec = doc.sections.find((s) => s.heading.startsWith('全部')) || findSection(doc, '价格（人民币');
  return {
    doc,
    rows: firstTable(sec?.body).map((r) => ({
      region: r['地区'],
      channel: r['渠道'],
      local_price: r['当地价格'],
      cny_per_month: r['约合人民币/月'],
      tax: r['税'],
    })),
  };
}

function regionRowsEn(md) {
  const doc = parseDoc(md);
  const sec = doc.sections.find((s) => s.heading.startsWith('All')) || doc.sections.at(-1);
  return firstTable(sec?.body).map((r) => ({
    region_en: r['Country / region'],
    channel: r['Channel'],
    local_price: r['Local price'],
    usd_per_month: r['USD / month'],
  }));
}

/**
 * 中文页（人民币）和英文页（美元）的行按 "渠道 + 当地价格" 对齐。
 * 只有这个组合在两边都唯一时才能确定是同一个地区；多个地区同价（如都标 $200.00）时
 * 只补美元价（同一当地价格对应的美元价相同），英文地区名留空，避免张冠李戴。
 */
function joinRows(zh, en) {
  const key = (r) => `${/app/i.test(r.channel) ? 'app' : 'web'}|${r.local_price}`;
  const group = (rows) => {
    const m = new Map();
    for (const r of rows) {
      const k = key(r);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(r);
    }
    return m;
  };
  const enBy = group(en);
  const zhBy = group(zh);
  return zh.map((r) => {
    const k = key(r);
    const es = enBy.get(k) || [];
    const unique = es.length === 1 && zhBy.get(k).length === 1;
    const usds = new Set(es.map((e) => e.usd_per_month));
    return {
      ...r,
      region_en: unique ? es[0].region_en : null,
      usd_per_month: unique || usds.size === 1 ? es[0]?.usd_per_month ?? null : null,
    };
  });
}

export async function getOfficialRegionPrices({ plan, region, channel = 'all', limit = 10 }) {
  const { plans } = await loadOfficialPlans();
  const m = bestMatch(plan, plans);
  if (!m) {
    throw new Error(
      `No official plan matches "${plan}" (没有找到对应官方套餐). Available plans: ${plans.map((p) => p.label).join(', ')}`,
    );
  }
  const p = m.item;
  const zhUrl = `${AIPRICE}/md/official-price/${p.slug}.md`;
  const enUrl = `${AIPRICE}/md/en/official-price/${p.slug}.md`;
  const [zhMd, enMd, catalog] = await Promise.all([
    fetchText(zhUrl),
    fetchText(enUrl).catch(() => null),
    loadProductCatalog().catch(() => null),
  ]);
  const shopProduct = catalog?.products.find((x) => x.slug === p.slug);
  const { doc, rows: zhRows } = regionRowsZh(zhMd);
  if (!zhRows.length) throw new Error(`Could not parse the regional price table at ${zhUrl} (价格表解析失败)`);
  const enRows = enMd ? regionRowsEn(enMd) : [];
  let rows = enMd ? joinRows(zhRows, enRows) : zhRows;

  if (channel && channel !== 'all') {
    const wantApp = /app/i.test(channel);
    rows = rows.filter((r) => /app/i.test(r.channel) === wantApp);
  }
  const max = Math.max(1, Math.min(Number(limit) || 10, 50));
  const us = rows.filter((r) => r.region === '美国' || r.region_en === 'United States');
  let regionMatches;
  if (region) {
    const REGION_SYNONYMS = { turkey: 'türkiye', usa: 'united states', us: 'united states', uk: 'united kingdom', korea: 'south korea' };
    const raw = String(region).trim().toLowerCase();
    const q = REGION_SYNONYMS[raw] || raw;
    regionMatches = rows.filter(
      (r) => (r.region || '').toLowerCase().includes(q) || (r.region_en || '').toLowerCase().includes(q),
    );
    // 英文名查不到时直接查英文页（美元价）
    const zhNamed = new Set(regionMatches.map((r) => r.region_en).filter(Boolean));
    for (const e of enRows) {
      if ((e.region_en || '').toLowerCase().includes(q) && !zhNamed.has(e.region_en)) {
        if (channel && channel !== 'all' && /app/i.test(e.channel) !== /app/i.test(channel)) continue;
        regionMatches.push({ region_en: e.region_en, channel: e.channel, local_price: e.local_price, usd_per_month: e.usd_per_month });
      }
    }
  }

  return {
    query: plan,
    matched_plan: p.label,
    match_type: m.how,
    page_title: doc.title,
    summary: paragraphs(doc.intro).filter((x) => !x.startsWith('来源'))[0] || null,
    regions_count: new Set(rows.map((r) => r.region || r.region_en)).size,
    price_rows_listed: rows.length,
    counts_note: 'regions_count = distinct countries/regions in this result; price_rows_listed counts website and App Store rows separately (一个地区可能有官网、App Store 两行).',
    ...(region ? { region_query: region, region_matches: regionMatches } : {}),
    cheapest_regions: rows.slice(0, max),
    united_states: us,
    most_expensive: rows.at(-1) || null,
    note: 'Monthly plans only. CNY/USD converted at the daily exchange rate; App Store prices include local tax, website prices marked "另计税" add tax at checkout. The checkout page is authoritative (以结账页为准).',
    compare_page: `${AIPRICE}/official-price/${p.slug}`,
    compare_page_en: `${AIPRICE}/en/official-price/${p.slug}`,
    ...(shopProduct
      ? {
          card_shop_reference: {
            product: shopProduct.name,
            lowest_in_stock: shopProduct.lowest,
            compare_page: `${AIPRICE}/market/category/${p.slug}`,
          },
        }
      : {}),
    source: enMd ? [zhUrl, enUrl] : [zhUrl],
    data_time: findDataTime(zhMd),
  };
}
