'use strict';
// M6-1: the home title carries the brand suffix, one shared summary serves the
// meta tags, the WebSite JSON-LD and llms.txt, and robots.txt names a real
// sitemap.xml listing the one indexable page.
delete process.env.NODE_USE_ENV_PROXY;
process.env.NO_PROXY = '127.0.0.1,localhost';
const assert = require('assert');
const http = require('node:http');
const { createApp } = require('../server/app');

const SHARED = 'Every marketplace, one search: new, used, refurbished and local, with every price shown as of its time.';
const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const titleOf = (html) => decode((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '');
const metaOf = (html, name) => decode((html.match(new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`)) || [])[1] || '');

function get(server, path) {
    return new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: server.address().port, path, agent: false }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => resolve({ status: res.statusCode, body }));
        }).on('error', reject);
    });
}

(async () => {
    const app = createApp({ deals: { search: async () => ({ ok: true, total: 0, results: [] }) } });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    try {
        const home = await get(server, '/');
        assert.strictEqual(home.status, 200, 'home answers');
        assert.strictEqual(titleOf(home.body), 'Every marketplace, one search · OpenVibe.Markets', 'home title carries the brand suffix');
        assert.ok(titleOf(home.body).length <= 60, 'home title fits 60');
        assert.ok(home.body.includes('<h1>Search deals and marketplaces</h1>'), 'visible H1 preserved');
        assert.strictEqual(metaOf(home.body, 'description'), SHARED, 'meta description is the shared summary');
        assert.strictEqual(metaOf(home.body, 'og:description'), SHARED, 'og:description is the shared summary');
        assert.strictEqual(metaOf(home.body, 'twitter:description'), SHARED, 'twitter:description is the shared summary');
        const ld = home.body.match(/<script type="application\/ld\+json">(.*?)<\/script>/s);
        assert.ok(ld && ld[1].includes('"WebSite"'), 'home carries WebSite JSON-LD');
        assert.ok(ld[1].includes(SHARED), 'JSON-LD description is the shared summary');

        const llms = await get(server, '/llms.txt');
        assert.strictEqual(llms.status, 200);
        assert.ok(llms.body.includes(`> ${SHARED}`), 'served llms.txt summary is the shared summary');

        const sitemap = await get(server, '/sitemap.xml');
        assert.strictEqual(sitemap.status, 200, 'sitemap.xml answers');
        assert.ok(sitemap.body.includes('<loc>https://openvibe.markets/</loc>'), 'sitemap lists the home page');

        const robots = await get(server, '/robots.txt');
        assert.ok(robots.body.includes('Sitemap: https://openvibe.markets/sitemap.xml'), 'robots.txt names the sitemap');
    } finally {
        server.close();
    }
    console.log('seo-titles: ok');
})().catch((e) => { console.error(e); process.exit(1); });
