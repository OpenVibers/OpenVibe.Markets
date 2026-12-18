'use strict';
// Task R1218-0600-1 (plan-seo-agents §2): Markets agent descriptor, MCP discovery card, command-line recipes run on
// real fixture endpoints, Markdown twin negotiation, and the agent links in llms.txt / llms-full.txt.
const assert = require('assert');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { createApp } = require('../server/app');
const { createDeals } = require('../server/deals');

const SITE = 'https://openvibe.markets';
const NOW = Date.parse('2026-11-18T12:00:00Z');
const OFFERS = [
    { title: 'Noise cancelling headphones, over-ear', url: 'https://openvibe.deals/d/nc-1', latest_observation: { observed_at: '2026-11-18T09:00:00Z', currency: 'USD', condition: 'new' },
        feed: { price: { amount: 149.99, currency: 'USD' }, was: 199.99, store: 'Shop Example', media: { thumb: 'https://img.example/nc.jpg' } } },
    { title: 'Refurbished studio headphones', url: 'https://openvibe.deals/d/st-2', latest_observation: { observed_at: '2026-11-18T09:00:00Z', currency: 'USD', condition: 'refurbished' },
        feed: { price: { amount: 59, currency: 'USD' }, store: 'Refurb Co' } },
];

(async () => {
    const fake = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname !== '/api/v1/search') { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ q: u.searchParams.get('q'), total: OFFERS.length, offers: OFFERS }));
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const deals = createDeals({ baseUrl: `http://127.0.0.1:${fake.address().port}` });
    const server = createApp({ deals, now: () => NOW }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' }).then(async (r) => ({ status: r.status, headers: r.headers, text: await r.text() }));
    try {
        // Agent manifest and MCP discovery, including the alias path.
        const agentRes = await get('/.well-known/agent.json');
        assert.strictEqual(agentRes.status, 200);
        const agent = JSON.parse(agentRes.text);
        assert.strictEqual(agent.id, 'markets');
        assert.strictEqual(agent.site, 'openvibe.markets');
        assert.strictEqual(agent.mcp.url, 'https://openvibe.services/mcp');
        assert.strictEqual(agent.mcp.transport, 'streamable-http');
        assert.strictEqual(agent.openapi, 'https://openvibe.markets/openapi.json');

        for (const p of ['/.well-known/mcp.json', '/.well-known/mcp']) {
            const mcpRes = await get(p);
            assert.strictEqual(mcpRes.status, 200, p);
            assert.match(mcpRes.headers.get('content-type') || '', /^application\/json/);
            const card = JSON.parse(mcpRes.text);
            assert.strictEqual(card.site, 'openvibe.markets');
            assert.ok(card.servers.some((s) => s.url === 'https://openvibe.services/mcp' && s.transport === 'streamable-http'), 'network MCP server listed');
            assert.strictEqual(card.agentCard, 'https://openvibe.markets/.well-known/agent.json');
        }

        const robots = await get('/robots.txt');
        assert.strictEqual(robots.status, 200);
        assert.match(robots.text, /Hello, crawlers and AI agents/, 'robots greets agents');
        assert.match(robots.text, /Sitemap: https:\/\/openvibe\.markets\/sitemap\.xml/);
        assert.ok(robots.text.includes('https://openvibe.markets/.well-known/agent.json'));
        assert.ok(robots.text.includes('https://openvibe.markets/.well-known/mcp.json'));
        assert.ok(!/Disallow: \/search/.test(robots.text), 'searches stay crawlable');

        const llmsRes = await get('/llms.txt');
        assert.strictEqual(llmsRes.status, 200);
        const llms = llmsRes.text;
        assert.strictEqual((llms.match(/## Command line/g) || []).length, 1, 'one Command line section');
        assert.match(llms, /\[OpenAPI 3\.1 document\]\(https:\/\/openvibe\.markets\/openapi\.json\)/);
        assert.ok(llms.includes('https://openvibe.markets/.well-known/agent.json'), 'agent descriptor linked');
        assert.ok(llms.includes('https://openvibe.markets/.well-known/mcp.json'), 'MCP card linked');
        assert.ok(llms.includes('https://openvibe.network/agents'), 'network front door linked');
        assert.ok(llms.includes('\n## For AI agents\n'), 'For AI agents block present');
        assert.ok(llms.includes('\n## Optional\n') && llms.lastIndexOf('\n## ') === llms.indexOf('\n## Optional\n'), 'Optional remains last');
        assert.ok(!llms.includes('https://openvibe.markets/auth/'), 'no private auth path');
        const block = /## Command line\n\n[\s\S]*?```sh\n([\s\S]*?)```/.exec(llms);
        assert.ok(block, 'documented command line block');
        const recipes = block[1].trim().split('\n');
        assert.deepStrictEqual(recipes, [
            `curl -fsS "${SITE}/api/v1/search?q=headphones" | jq '.deals.total'`,
            `curl -fsS "${SITE}/api/v1/search?q=headphones" | jq '.deals.results[0] | {title, price}'`,
            `curl -fsS "${SITE}/openapi.json" | jq '.paths | length'`,
            `curl -fsS -H "Accept: text/markdown" "${SITE}/" | head -20`,
        ]);
        const jq = (selector, input) => execFileSync('jq', ['-c', selector], { input, encoding: 'utf8' }).trim();
        const searchBody = (await get('/api/v1/search?q=headphones')).text;
        assert.strictEqual(jq('.deals.total', searchBody), '2', 'search total recipe matches the fixture');
        const first = JSON.parse(jq('.deals.results[0] | {title, price}', searchBody));
        assert.deepStrictEqual(first, { title: 'Noise cancelling headphones, over-ear', price: 149.99 }, 'result recipe extracts the fixture deal');
        assert.strictEqual(jq('.paths | length', (await get('/openapi.json')).text), '2', 'OpenAPI path count recipe runs on the served document');
        assert.match(recipes[3], /-H "Accept: text\/markdown" "https:\/\/openvibe\.markets\/" \| head -20/);

        const fullRes = await get('/llms-full.txt');
        assert.strictEqual(fullRes.status, 200);
        assert.ok(fullRes.text.includes('## Command line') && fullRes.text.includes('curl -fsS "https://openvibe.markets/api/v1/search?q=headphones" | jq'), 'llms-full carries the recipes');
        assert.ok(fullRes.text.indexOf('## Command line') < fullRes.text.indexOf('## OpenVibe.Markets'), 'recipes first');
        assert.ok(fullRes.text.startsWith('# OpenVibe.Markets'));

        // A Markdown twin by Accept and by .md; the normal HTML page still renders for browsers.
        const md = await get('/', { accept: 'text/markdown' });
        assert.strictEqual(md.status, 200);
        assert.match(md.headers.get('content-type') || '', /^text\/markdown/);
        assert.match(md.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, 'Markdown / varies on Accept');
        assert.match(md.text, /^---\ntitle: /);
        assert.ok(md.text.includes('Search deals and marketplaces'));
        assert.ok(md.text.includes('## For AI agents'), 'twin carries the For AI agents block');
        const named = await get('/index.md');
        assert.strictEqual(named.status, 200);
        assert.match(named.headers.get('content-type') || '', /^text\/markdown/);
        assert.match(named.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, 'named Markdown varies on Accept');
        const html = await get('/');
        assert.strictEqual(html.status, 200);
        assert.match(html.headers.get('content-type') || '', /^text\/html/);
        assert.match(html.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, 'HTML / varies on Accept so a shared cache never serves it to a Markdown client');
        assert.ok(html.text.includes('<section class="mk-hero">'));
        const results = await get('/search?q=headphones');
        assert.strictEqual(results.status, 200);
        assert.match(results.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, 'HTML /search varies on Accept');
        assert.ok(results.text.includes('Noise cancelling headphones'));
        assert.strictEqual(results.headers.get('x-robots-tag'), 'noindex, follow', 'HTML /search stays noindex');
        const searchMd = await get('/search?q=headphones', { accept: 'text/markdown' });
        assert.strictEqual(searchMd.status, 200);
        assert.match(searchMd.headers.get('content-type') || '', /^text\/markdown/);
        assert.match(searchMd.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, 'Markdown /search varies on Accept');
        assert.strictEqual(searchMd.headers.get('x-robots-tag'), 'noindex, follow', 'negotiated Markdown /search keeps noindex');
        const searchNamed = await get('/search.md?q=headphones');
        assert.strictEqual(searchNamed.status, 200);
        assert.match(searchNamed.headers.get('content-type') || '', /^text\/markdown/);
        assert.match(searchNamed.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, 'named Markdown /search varies on Accept');
        assert.strictEqual(searchNamed.headers.get('x-robots-tag'), 'noindex, follow', '/search.md keeps noindex');
        for (const path of ['/search/?q=headphones', '/Search?q=headphones', '/Search/?q=headphones']) {
            const slashHtml = await get(path);
            assert.strictEqual(slashHtml.status, 200, `${path} HTML`);
            assert.match(slashHtml.headers.get('content-type') || '', /^text\/html/);
            assert.strictEqual(slashHtml.headers.get('x-robots-tag'), 'noindex, follow', `${path} HTML keeps noindex`);
            const slashMd = await get(path, { accept: 'text/markdown' });
            assert.strictEqual(slashMd.status, 200, `${path} Markdown`);
            assert.match(slashMd.headers.get('content-type') || '', /^text\/markdown/);
            assert.match(slashMd.headers.get('vary') || '', /(?:^|,\s*)Accept(?:,|$)/i, `${path} Markdown varies on Accept`);
            assert.strictEqual(slashMd.headers.get('x-robots-tag'), 'noindex, follow', `${path} Markdown keeps noindex`);
        }
        for (const path of ['/search/.md?q=headphones', '/Search.md?q=headphones']) {
            const namedVariant = await get(path);
            assert.strictEqual(namedVariant.status, 200, path);
            assert.match(namedVariant.headers.get('content-type') || '', /^text\/markdown/);
            assert.strictEqual(namedVariant.headers.get('x-robots-tag'), 'noindex, follow', `${path} keeps noindex`);
        }
        console.log('llms cli ok');
    } finally {
        server.close();
        fake.close();
    }
})().catch((err) => { console.error(err); process.exit(1); });
