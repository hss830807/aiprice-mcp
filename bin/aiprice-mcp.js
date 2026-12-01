#!/usr/bin/env node
// aiprice-mcp：stdio MCP 服务器入口。stdout 是协议通道，日志一律写 stderr。
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createServer } from '../src/server.js';
import { VERSION } from '../src/http.js';

const handle = serveStdio(createServer, {
  onerror: (err) => console.error('[aiprice-mcp]', err?.message || err),
});

console.error(`[aiprice-mcp] v${VERSION} ready on stdio (data: aiprice.club, tokenprice.cc)`);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    handle.close().finally(() => process.exit(0));
  });
}
