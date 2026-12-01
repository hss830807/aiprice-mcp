// 冒烟测试：用官方 SDK 的 Client + StdioClientTransport 启动本服务器，列出工具，
// 对线上数据真实调用每个工具一次，断言返回非空且带来源链接。
// 运行：npm test（需要能访问 aiprice.club 和 tokenprice.cc）
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const serverPath = fileURLToPath(new URL('../bin/aiprice-mcp.js', import.meta.url));

const CALLS = [
  { name: 'search_ai_subscription_prices', arguments: { product: 'ChatGPT Plus', limit: 3 }, expect: 'https://aiprice.club/' },
  { name: 'get_official_region_prices', arguments: { plan: 'Claude Pro', limit: 3 }, expect: 'https://aiprice.club/' },
  { name: 'get_relay_ranking', arguments: { family: 'claude', coding: true, limit: 3 }, expect: 'https://tokenprice.cc/' },
  { name: 'get_model_relay_prices', arguments: { model: 'claude-opus-5-5', limit: 3 }, expect: 'https://tokenprice.cc/' },
  { name: 'get_relay_site', arguments: { site: 'api.routeeasy.ai', limit: 3 }, expect: 'https://tokenprice.cc/llm-gateway/' },
];

const client = new Client({ name: 'aiprice-mcp-smoke', version: '0.0.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'inherit' });

let failed = 0;
try {
  await client.connect(transport);
  const info = client.getServerVersion();
  console.log(`connected: ${info?.name} ${info?.version}`);

  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  console.log(`tools (${names.length}): ${names.join(', ')}`);
  for (const c of CALLS) assert.ok(names.includes(c.name), `missing tool ${c.name}`);
  for (const t of tools) {
    assert.ok(t.description && t.description.length > 80, `${t.name} needs a description`);
    assert.equal(t.annotations?.readOnlyHint, true, `${t.name} should be read-only`);
  }

  for (const c of CALLS) {
    const started = Date.now();
    try {
      const result = await client.callTool({ name: c.name, arguments: c.arguments });
      const text = result.content?.find((b) => b.type === 'text')?.text ?? '';
      assert.ok(!result.isError, `${c.name} returned an error: ${text}`);
      assert.ok(text.length > 200, `${c.name} returned too little: ${text}`);
      assert.ok(text.includes(c.expect), `${c.name} result has no source link (${c.expect})`);
      const data = JSON.parse(text);
      assert.ok(data.source, `${c.name} result has no "source" field`);
      const headline =
        data.lowest_in_stock ??
        data.cheapest_regions?.[0]?.cny_per_month ??
        data.top_ranked?.[0]?.['站点'] ??
        data.cheapest_sites?.[0]?.input_cny_per_m ??
        data.basic_info?.['可用性'];
      console.log(`ok   ${c.name} ${JSON.stringify(c.arguments)} -> ${text.length} chars, ${Date.now() - started} ms, e.g. ${headline}`);
    } catch (err) {
      failed++;
      console.error(`FAIL ${c.name}: ${err.message}`);
    }
  }

  // 回归检查：带点号、不在总表里的模型 ID；完整的 TokenPrice 站点页网址；模糊匹配取最新
  const REGRESSIONS = [
    {
      name: 'get_model_relay_prices',
      arguments: { model: 'gpt-4.1-nano', limit: 1 },
      check: (d) => d.match_type === 'direct' && d.model_page.endsWith('/llm-gateway/models/gpt-4.1-nano') && d.cheapest_sites.length > 0,
    },
    {
      name: 'get_relay_site',
      arguments: { site: 'https://tokenprice.cc/llm-gateway/routeeasy-ai', limit: 1 },
      check: (d) => d.site_page === 'https://tokenprice.cc/llm-gateway/routeeasy-ai',
    },
    {
      name: 'get_official_region_prices',
      arguments: { plan: 'ChatGPT Plus', limit: 1 },
      check: (d) => d.regions_count > 0 && d.price_rows_listed >= d.regions_count && d.regions_listed === undefined,
    },
    {
      name: 'get_model_relay_prices',
      arguments: { model: 'opus', limit: 1 },
      check: (d) => d.match_type === 'partial' && d.match_note && d.alternatives?.length > 0,
    },
  ];
  for (const c of REGRESSIONS) {
    try {
      const result = await client.callTool({ name: c.name, arguments: c.arguments });
      const text = result.content?.find((b) => b.type === 'text')?.text ?? '';
      assert.ok(!result.isError, `${c.name} returned an error: ${text}`);
      const data = JSON.parse(text);
      assert.ok(c.check(data), `${c.name} ${JSON.stringify(c.arguments)} failed regression check`);
      console.log(`ok   regression ${c.name} ${JSON.stringify(c.arguments)} -> ${data.model?.id ?? data.site_page ?? `${data.regions_count} regions / ${data.price_rows_listed} rows`}`);
    } catch (err) {
      failed++;
      console.error(`FAIL regression ${c.name}: ${err.message}`);
    }
  }

  // 错误路径：查不到或输入不合规时应返回 isError，而不是抛异常或空结果
  const bad = await client.callTool({ name: 'get_relay_ranking', arguments: { family: 'no-such-family' } });
  assert.equal(bad.isError, true, 'unknown family should return isError');
  const badId = await client.callTool({ name: 'get_model_relay_prices', arguments: { model: 'x?y#z' } });
  assert.equal(badId.isError, true, 'model id with ? and # should be rejected');
  console.log('ok   error paths return isError with a clear message (unknown family, invalid model id)');
} catch (err) {
  failed++;
  console.error(`FAIL ${err.stack || err.message}`);
} finally {
  await client.close();
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall smoke checks passed');
