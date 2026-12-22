'use strict';
/**
 * Markets ranks matching products first (plan card 101; 12-22): Deals answers offers newest first, so a newly posted
 * coffee maker came above a desk lamp for "desk lamp". The search still keeps Deals' order for equally matching
 * titles and never drops its error path.
 */
const assert = require('assert');
const http = require('node:http');
const { createApp } = require('../server/app');
const { createDeals } = require('../server/deals');

const offer = (title, slug) => ({ title, url: `https://openvibe.deals/d/${slug}`, latest_observation: { observed_at: '2026-12-21T09:00:00Z', currency: 'USD' }, feed: { price: { amount: 19, currency: 'USD' }, store: 'Shop' } });
const OFFERS = [
    offer('Coffee Maker A', 'coffee-a'),
    offer('Desk Organizer', 'desk-organizer'),
    offer('Lamp for desk', 'lamp-desk'),
    offer('Coffee Maker B', 'coffee-b'),
    offer('Wooden Desk Lamp', 'wooden-desk-lamp'),
    offer('Desk Lamp', 'desk-lamp'),
];
const RANKED = [
    ['Desk Lamp', 'https://openvibe.deals/d/desk-lamp'],
    ['Wooden Desk Lamp', 'https://openvibe.deals/d/wooden-desk-lamp'],
    ['Lamp for desk', 'https://openvibe.deals/d/lamp-desk'],
    ['Desk Organizer', 'https://openvibe.deals/d/desk-organizer'],
    ['Coffee Maker A', 'https://openvibe.deals/d/coffee-a'],
    ['Coffee Maker B', 'https://openvibe.deals/d/coffee-b'],
];

(async () => {
    const answers = {
        'desk lamp': OFFERS,
        'table café': [offer('Café table', 'cafe-table'), offer('Stool', 'stool'), offer('Table café', 'table-cafe')],
        'ring stand': [offer('Replacement Spring Stand', 'spring-stand'), offer('Ring Holder Stand', 'ring-holder'), offer('Ring Stand', 'ring-stand')],
        zenith: [offer('Other one', 'other-1'), offer('Other two', 'other-2')],
    };
    const fake = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        if (u.pathname !== '/api/v1/search') { res.writeHead(404); return res.end(); }
        const q = u.searchParams.get('q');
        const all = answers[q] || [];
        const limit = Math.min(50, Math.max(1, parseInt(u.searchParams.get('limit'), 10) || 20));
        const offset = Math.max(0, parseInt(u.searchParams.get('offset'), 10) || 0);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ q, total: all.length, offers: all.slice(offset, offset + limit) }));
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const deals = createDeals({ baseUrl: `http://127.0.0.1:${fake.address().port}` });
    const server = createApp({ deals }).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        // Accents and punctuation fold to the same words: a full title match leads, then title words.
        const folded = await (await fetch(`${base}/api/v1/search?q=table%20caf%C3%A9`)).json();
        assert.deepStrictEqual(folded.deals.results.map((x) => x.title), ['Table café', 'Café table', 'Stool']);
        // No title matches: the original results stay in the order Deals sent them.
        const ties = await (await fetch(`${base}/api/v1/search?q=zenith`)).json();
        assert.deepStrictEqual(ties.deals.results.map((x) => x.title), ['Other one', 'Other two']);

        const api = await (await fetch(`${base}/api/v1/search?q=desk%20lamp`)).json();
        assert.strictEqual(api.deals.ok, true);
        assert.deepStrictEqual(api.deals.results.map((x) => x.title), RANKED.map((x) => x[0]), 'title matches lead and Deals order stays on ties');

        const response = await fetch(`${base}/search?q=desk%20lamp`);
        assert.strictEqual(response.headers.get('x-robots-tag'), 'noindex, follow');
        const html = await response.text();
        const order = RANKED.map(([title, url]) => html.indexOf(`class="mk-card-title" href="${url}">${title}<`));
        assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `the page draws the ranked cards first: ${order}`);
        assert.match(html, /6 deals on OpenVibe Deals/);

        // A phrase only matches whole words: "Spring Stand" is not "ring stand".
        const ring = await (await fetch(`${base}/api/v1/search?q=ring%20stand`)).json();
        assert.deepStrictEqual(ring.deals.results.map((x) => x.title), ['Ring Stand', 'Ring Holder Stand', 'Replacement Spring Stand'], 'whole-word phrases and word matches rank ring stand first');

        // Deals caps a page newest first: even an exact title beyond the first 50 hits (51st or 101st) must
        // be found and ranked first, with the truthful total and page limit.
        for (const newer of [24, 50, 100]) {
            answers['desk lamp'] = [...Array.from({ length: newer }, (_, i) => offer(`Desk accessory ${i + 1}`, `newer-${i + 1}`)), offer('Desk Lamp', 'exact-desk-lamp')];
            const hidden = await (await fetch(`${base}/api/v1/search?q=desk%20lamp`)).json();
            assert.strictEqual(hidden.deals.results[0].title, 'Desk Lamp', `ranks the matching pages before the page limit (${newer + 1} hits)`);
            assert.strictEqual(hidden.deals.results.length, 24, 'still returns the page limit');
            assert.strictEqual(hidden.deals.total, newer + 1, 'keeps the truthful total');
        }

        // Offers shifted by inserts between pages can repeat a URL; each result appears once.
        const duplicate = offer('Desk Lamp', 'exact-desk-lamp');
        answers['desk lamp'] = [duplicate, ...Array.from({ length: 60 }, (_, i) => offer(`Desk accessory ${i + 1}`, `newer-${i + 1}`)), duplicate];
        const deduped = await (await fetch(`${base}/api/v1/search?q=desk%20lamp`)).json();
        assert.deepStrictEqual(deduped.deals.results.filter((x) => x.url.endsWith('/exact-desk-lamp')).length, 1, 'a repeated URL across pages is listed once');

        const empty = await (await fetch(`${base}/api/v1/search?q=sofa`)).json();
        assert.deepStrictEqual([empty.deals.ok, empty.deals.results.length], [true, 0], 'no matches stays an ordinary empty answer');
    } finally {
        server.close();
        fake.close();
    }
    console.log('markets search rank: matching product titles are first and ties keep Deals order');
})().catch((err) => { console.error(err); process.exit(1); });
