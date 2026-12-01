// 商品 / 套餐名字的中英文别名匹配。

const STOP_WORDS = [
  '多少钱', '最便宜', '最低价', '价格', '会员', '订阅', '账号', '官方', '卡网', '代充', '成品号', '套餐', '月费',
  'subscriptions', 'subscription', 'prices', 'price', 'membership', 'accounts', 'account', 'monthly', 'cheapest',
  '的',
];

/** 统一大小写、全角半角，去空格和符号，ChatGPT -> gpt。 */
export function normalize(s) {
  let t = String(s || '').normalize('NFKC').toLowerCase();
  t = t.replace(/chat\s*gpt|openai/g, 'gpt');
  t = t.replace(/\$\s*(\d+)/g, '$1');
  for (const w of STOP_WORDS) t = t.split(w).join('');
  return t.replace(/[\s\-_.,，、/()（）[\]【】:：'"`·]+/g, '');
}

// 键是 normalize 之后的写法，值是 AI价网 的商品 / 套餐 slug。
const ALIAS_ENTRIES = {
  'gpt-plus': ['gptplus', 'plus', 'gpt4plus', 'gpt会员', 'gpt', 'gptplus会员'],
  'gpt-pro-200': ['gptpro', 'gptpro200', 'gptpro20x', 'pro200', 'gpt专业版'],
  'gpt-pro-100': ['gptpro100', 'gptpro5x', 'pro100'],
  'gpt-pro-500': ['gptpro500', 'pro500'],
  'gpt-go': ['gptgo', 'go'],
  'gpt-team': ['gptteam', 'gptbusiness', 'gpt团队', 'team车位', 'gptteam车位'],
  'gpt-team-5x': ['gptteam5x'],
  'gpt-free': ['gptfree', 'gpt免费号', 'gpt白号'],
  'claude-pro': ['claudepro', 'claude会员', 'claude'],
  'claude-max-5x': ['claudemax', 'claudemax5x', 'claudemax100', 'max5x', 'claudemax原max5x'],
  'claude-max-20x': ['claudeultra', 'claudemax20x', 'claudemax200', 'max20x'],
  'claude-team': ['claudeteam'],
  'claude-free': ['claudefree'],
  'gemini-pro': ['geminipro', 'geminiadvanced', 'googleaipro', 'googleonepremium', 'googleoneaipremium', 'gemini'],
  'gemini-plus': ['geminiplus', 'googleaiplus'],
  'gemini-ultra-20x': ['geminiultra', 'geminiultra20x', 'googleaiultra', 'googleaiultra20x'],
  'gemini-ultra-5x': ['geminiultra5x', 'googleaiultra5x'],
  'grok-premium': ['supergrok', 'grokpremium', 'supergrok30', 'grok'],
  'grok-super': ['groksuper', 'supergrokplus', 'supergrok100'],
  'grok-ultra': ['grokultra'],
  'grok-plus': ['grokplus'],
  'supergrok-heavy': ['supergrokheavy', 'grokheavy'],
  'supergrok-lite': ['supergroklite', 'groklite'],
  cursor: ['cursor', 'cursorpro', 'cursorultra'],
  copilot: ['copilot', 'githubcopilot'],
  'phone-verification': ['接码', 'sms', 'phoneverification', '短信接码', '手机号接码'],
  vcc: ['虚拟卡', 'vcc', '虚拟信用卡', 'virtualcard'],
  'apple-id': ['appleid', '苹果id', '外区appleid'],
  'api-gateway': ['中转站', 'api中转', 'apigateway', 'api额度'],
  icloud: ['icloud', 'icloud邮箱'],
  gmail: ['gmail', '谷歌邮箱'],
  outlook: ['outlook', 'hotmail', '微软邮箱'],
  'x-premium': ['xpremium', 'twitterpremium', 'twitterblue'],
};

export const ALIASES = new Map();
for (const [slug, keys] of Object.entries(ALIAS_ENTRIES)) {
  for (const k of keys) ALIASES.set(normalize(k), slug);
  ALIASES.set(normalize(slug), slug);
}

/**
 * 在候选项里找最匹配的一个。
 * items: [{ slug, names: [显示名…] }]
 * 返回 { item, how } 或 null。
 */
export function bestMatch(query, items) {
  const q = normalize(query);
  if (!q) return null;
  const aliasSlug = ALIASES.get(q);
  if (aliasSlug) {
    const hit = items.find((it) => it.slug === aliasSlug);
    if (hit) return { item: hit, how: 'alias' };
  }
  for (const it of items) {
    if (it.names.some((n) => normalize(n) === q) || normalize(it.slug || '') === q) {
      return { item: it, how: 'exact' };
    }
  }
  // 查询里包含某个名字：取最长的那个（"Claude Max 20x 卡网" -> Claude Max 20x）
  let best = null;
  for (const it of items) {
    for (const n of [...it.names, it.slug || '']) {
      const nn = normalize(n);
      if (nn.length >= 2 && q.includes(nn) && (!best || nn.length > best.len)) best = { item: it, len: nn.length };
    }
  }
  if (best) return { item: best.item, how: 'contains' };
  // 名字里包含查询：取最短的那个
  for (const it of items) {
    for (const n of [...it.names, it.slug || '']) {
      const nn = normalize(n);
      if (q.length >= 2 && nn.includes(q) && (!best || nn.length < best.len)) best = { item: it, len: nn.length };
    }
  }
  return best ? { item: best.item, how: 'partial' } : null;
}

/** 产品线：GPT / Claude / Gemini / Grok …，用于列出同系列的其他商品。 */
export function familyOf(name) {
  const n = normalize(name);
  for (const f of ['gpt', 'claude', 'gemini', 'grok', 'cursor', 'copilot']) {
    if (n.startsWith(f) || (f === 'grok' && n.startsWith('supergrok'))) return f;
  }
  return null;
}
