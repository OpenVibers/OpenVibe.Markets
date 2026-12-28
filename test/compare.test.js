'use strict';
/**
 * New, used or repair (plan card 102, the MARKETS_COMPARE pilot): off by default; on, each option has its full cost and
 * where it came from (price + stated shipping, the store, Deals, "as of"), and what is not known (shipping not stated, a
 * price that may have changed, one offer only). A Deals failure or timeout is "not known", never "none seen". The repair
 * quote is the person's, posted once, never in a URL or kept; nothing on the page buys, sells or lends.
 */
const assert = require('assert');
const http = require('node:http');
const { createApp } = require('../server/app');
const { createDeals, resultOf } = require('../server/deals');
const { parseQuote } = require('../server/compare');

const NOW = Date.parse('2026-12-23T12:00:00Z');
const at = '2026-12-23T09:00:00Z';
const offer = (title, slug, amount, condition, { currency = 'USD', shipping, freshness = 'fresh', store = 'Shop A', availability, status, expires_at } = {}) => ({
    title, url: `https://openvibe.deals/d/${slug}`, ...(status ? { status } : {}), ...(expires_at ? { expires_at } : {}),
    latest_observation: { observed_at: at, currency, condition, ...(shipping !== undefined ? { shipping } : {}), ...(availability ? { availability } : {}) },
    feed: { price: { amount, currency }, store }, ...(freshness ? { freshness: { state: freshness } } : {}),
});
const LAMPS = [
    offer('Desk lamp, LED, new', 'new-1', 40, 'new', { shipping: '5.00' }),
    offer('LED desk lamp with clamp', 'new-2', 30, 'new', { freshness: 'stale', store: 'Shop B' }),
    offer('Used desk lamp', 'used-1', 12, 'used', { shipping: '8.00', store: 'Second Hand Co' }),
    offer('Refurbished desk lamps (pair)', 'used-2', 25, 'refurbished', { shipping: '0' }),
    // Born before Deals stated freshness or shipping: neither is assumed (not "fresh", not "free").
    { title: 'Old desk lamp listing', url: 'https://openvibe.deals/d/old-1', latest_observation: { observed_at: '2026-10-01T09:00:00Z', currency: 'USD', condition: 'used' }, feed: { price: { amount: 9, currency: 'USD' } } },
    offer('Coffee maker, 12 cup', 'cm-1', 5, 'new'),
    offer('Desk lamp, condition not said', 'nc-1', 3, null),
    offer('Desk lamp, damaged', 'dmg-1', 2, 'damaged'),
    offer('Desk lamp in euros', 'eur-1', 1, 'used', { currency: 'EUR', shipping: '1.00' }),
];

// Offers that can no longer be bought (Deals' sold out, out of stock, discontinued; not active; past their stated end
// before Deals' expiry job ran) are no cost, however cheap; an older Deals that states none of it is kept.
const PHONES = [
    offer('Phone X sold out', 'p-so', 5, 'new', { availability: 'sold_out' }),
    offer('Phone X out of stock', 'p-oos', 6, 'new', { availability: 'out_of_stock' }),
    offer('Phone X discontinued', 'p-dis', 7, 'used', { availability: 'discontinued' }),
    offer('Phone X ended an hour ago', 'p-end', 8, 'new', { expires_at: '2026-12-23T11:00:00Z' }),
    offer('Phone X expired', 'p-exp', 9, 'new', { status: 'expired' }),
    offer('Phone X in stock', 'p-ok', 400, 'new', { availability: 'in_stock', status: 'active', expires_at: '2026-12-24T12:00:00Z' }),
    offer('Phone X, nothing stated', 'p-old', 450, 'new'),
    offer('Phone X refurbished, limited', 'p-ref', 250, 'refurbished', { availability: 'limited' }),
];
// Sixty matching offers in Deals' newest-first order, the cheapest the oldest (past the first 50 ranked).
const MANY = Array.from({ length: 60 }, (_, i) => offer(`Widget model ${i}`, `w-${i}`, i === 59 ? 1 : 100 + i, 'new'));
// beyond-offset-cap: Deals clamps ?offset= to 1000, so 1050 offers is all Markets can read. 1051 new gadgets, the cheapest
// the oldest (#1051, never served): the read is partial and must say so, not report $100 as the cheapest. 1050: all read.
const CAP = Array.from({ length: 1051 }, (_, i) => offer(`Gadget ${i}`, `g-${i}`, i === 1050 ? 1 : 100 + (i % 7), 'new'));
const SETS = { 'desk lamp': LAMPS, 'phone x': PHONES, widget: MANY, gadget: CAP, 'gadget full': CAP.slice(0, 1050).map((o) => ({ ...o, title: `${o.title} full` })),
    'euro lamp': [offer('Euro lamp', 'e-1', 50, 'new', { currency: 'EUR' })] };

(async () => {
    const fake = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://x');
        const q = u.searchParams.get('q');
        if (q === 'boom') { res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{}'); }
        const all = SETS[q] || [];
        const from = Math.min(1000, Number(u.searchParams.get('offset')) || 0), per = Number(u.searchParams.get('limit')) || 20;
        const send = () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ q, total: all.length, offers: all.slice(from, from + per) })); };
        if (q === 'slow') return setTimeout(send, 800);
        return send();
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const deals = createDeals({ baseUrl: `http://127.0.0.1:${fake.address().port}`, timeoutMs: 300 });
    const servers = [];
    const start = async (opts) => {
        const s = createApp({ deals, now: () => NOW, ...opts }).listen(0, '127.0.0.1');
        servers.push(s);
        await new Promise((r) => s.once('listening', r));
        const base = `http://127.0.0.1:${s.address().port}`;
        return (p, init = {}) => fetch(base + p, { redirect: 'manual', ...init }).then(async (r) => ({ status: r.status, headers: r.headers, text: await r.text() }));
    };
    // cur: the currency the quote form named (its hidden field); the desk lamp page names USD.
    const post = (q, repair, site = 'same-origin', cur = 'USD') => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': site }, body: new URLSearchParams({ q, repair, ...(cur ? { cur } : {}) }).toString() });
    const card = (html, title) => { const m = new RegExp(`<li class="mk-cmp-card" data-state="(\\w+)"><h2>${title}</h2>([\\s\\S]*?)</li>(?=<li class="mk-cmp-card"|</ul>)`).exec(html); assert.ok(m, `a "${title}" card`); return { state: m[1], html: m[2] }; };
    try {
        // Off by default: no page, no link to it.
        let get = await start({});
        assert.strictEqual((await get('/compare?q=desk%20lamp')).status, 404, 'the pilot is off unless switched on');
        assert.strictEqual((await get('/compare', post('desk lamp', '120'))).status, 404);
        assert.doesNotMatch((await get('/search?q=desk%20lamp')).text, /\/compare\?/);

        get = await start({ comparePilot: true });
        assert.match((await get('/search?q=desk%20lamp')).text, /<a href="\/compare\?q=desk%20lamp">New, used or repair\? Compare the costs<\/a>/);
        let r = await get('/compare?q=desk%20lamp');
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.headers.get('x-robots-tag'), 'noindex, follow');
        assert.match(r.headers.get('cache-control'), /public/);
        const fresh = card(r.text, 'Buy new');
        assert.strictEqual(fresh.state, 'seen');
        // The cheapest full cost: $30 with shipping not stated is a floor ("From"), below $40 + $5; never the $5 coffee maker.
        assert.match(fresh.html, /<p class="mk-cmp-cost">From \$30\.00<\/p><p class="mk-cmp-parts">\$30\.00 price, shipping not stated<\/p>/);
        assert.match(fresh.html, /Seen at <a href="https:\/\/openvibe\.deals\/d\/new-2" rel="nofollow noopener noreferrer">Shop B<\/a><\/span><span>OpenVibe Deals · as of 3 hours ago/);
        assert.match(fresh.html, /2 offers seen, up to \$45\.00\./);
        assert.match(fresh.html, /This price may have changed since it was seen\./, 'Deals called it stale');
        const used = card(r.text, 'Buy used or refurbished');
        // Old listing: $9 and nothing said of shipping or freshness, so a floor that may have changed.
        assert.match(used.html, /<p class="mk-cmp-cost">From \$9\.00<\/p>/);
        assert.match(used.html, /3 offers seen, up to \$25\.00\./);
        assert.match(used.html, /Shipping not counted/);
        assert.match(used.html, /may have changed/, 'no freshness stated is not fresh');
        const repair = card(r.text, 'Repair yours');
        assert.strictEqual(repair.state, 'none');
        assert.match(repair.html, /Markets has no repair prices/);
        assert.match(r.text, /Left out: 1 with other words in the title, 2 with no condition stated, or damaged, 1 in another currency\./);
        // Shows only: no buying, selling, listing or lending, and no Finance handoff from this page.
        assert.doesNotMatch(r.text, /openvibe\.finance|checkout|add to cart|buy now|apply|loan/i);
        assert.deepStrictEqual([...r.text.matchAll(/<form [^>]*action="([^"]+)"/g)].map((m) => m[1]).filter((a) => a !== '/search'), ['/compare']);
        assert.match(r.text, /<form class="mk-cmp-quote" method="post" action="\/compare"><input type="hidden" name="q" value="desk lamp"><input type="hidden" name="cur" value="USD">/);
        // Its Markdown twin, by name and by Accept, says what the page says and keeps noindex (openvibe-shared 4.556.0 makes
        // no copy of a noindex page from the page itself, so the twin is rendered).
        for (const [path, headers] of [['/compare.md?q=desk%20lamp', {}], ['/compare?q=desk%20lamp', { accept: 'text/markdown' }]]) {
            const md = await get(path, { headers });
            assert.strictEqual(md.status, 200, path);
            assert.match(md.headers.get('content-type') || '', /^text\/markdown/, path);
            assert.strictEqual(md.headers.get('x-robots-tag'), 'noindex, follow', `${path} keeps noindex`);
            assert.match(md.text, /Buy used or refurbished/, `${path} has the cards`);
        }
        const preferHtml = await get('/compare?q=desk%20lamp', { headers: { accept: 'text/html, text/markdown;q=0.5' } });
        assert.match(preferHtml.headers.get('content-type') || '', /^text\/html/, 'a reader who prefers HTML gets the page');
        assert.match(preferHtml.headers.get('cache-control') || '', /max-age=60/, 'from the route itself');

        // Sold out, out of stock, discontinued, not active or past its end: never "the cheapest", and counted as left out.
        r = await get('/compare?q=phone%20x');
        const phone = card(r.text, 'Buy new');
        assert.match(phone.html, /<p class="mk-cmp-cost">From \$400\.00<\/p>/, 'the cheapest new one that can still be bought');
        assert.match(phone.html, /2 offers seen, up to \$450\.00\./);
        assert.match(card(r.text, 'Buy used or refurbished').html, /From \$250\.00[\s\S]*Only one offer seen\./);
        assert.match(r.text, /Left out: 5 sold out or no longer sold\./);
        // Every matching offer counts, not the first 50: the cheapest is the 60th.
        r = await get('/compare?q=widget');
        assert.match(card(r.text, 'Buy new').html, /<p class="mk-cmp-cost">From \$1\.00<\/p>[\s\S]*60 offers seen, up to \$158\.00\./);

        // beyond-offset-cap: 1051 matching, 1050 readable. Partial, said so on the page and on each card; never "None seen".
        const capped = await deals.search('gadget', { all: true });
        assert.strictEqual(capped.ok, true);
        assert.deepStrictEqual(capped.coverage, { complete: false, read: 1050, total: 1051 });
        assert.strictEqual(capped.results.length, 1050);
        r = await get('/compare?q=gadget');
        assert.match(r.text, /<p class="mk-note mk-cmp-partial" role="status">OpenVibe Deals has 1,051 offers for these words; Markets could read only the newest 1,050 of them \(Deals' limit\)\. The lowest costs below are among those, not all 1,051\.<\/p>/);
        const capNew = card(r.text, 'Buy new');
        assert.strictEqual(capNew.state, 'seen');
        assert.match(capNew.html, /From \$100\.00<\/p>[\s\S]*<li>Only the newest 1,050 of 1,051 offers were read; the rest were not, and one of them may cost less\.<\/li><li>1050 offers seen/);
        const capUsed = card(r.text, 'Buy used or refurbished');
        assert.strictEqual(capUsed.state, 'none');
        assert.match(capUsed.html, /None seen in the offers read<\/p>[\s\S]*Only the newest 1,050 of 1,051/);
        assert.doesNotMatch(r.text, /None seen<\/p>/, 'none of 1,050 read is not none of 1,051');
        assert.match(r.text, /Counted: of the newest 1,050 offers read, those whose title has all your words/);
        // Exactly 1050: every one read, nothing labeled partial.
        const full = await deals.search('gadget full', { all: true });
        assert.deepStrictEqual(full.coverage, { complete: true, read: 1050, total: 1050 });
        r = await get('/compare?q=gadget%20full');
        assert.doesNotMatch(r.text, /mk-cmp-partial|newest 1,050|offers read/);
        assert.match(card(r.text, 'Buy new').html, /1050 offers seen/);
        // The search API's shape is unchanged: coverage belongs to the compare read only.
        assert.strictEqual((await deals.search('gadget', { limit: 24 })).coverage, undefined);

        // The repair quote: posted, shown, not kept, never put in a link.
        r = await get('/compare', post('desk lamp', '$1,200.50'));
        assert.strictEqual(r.status, 200);
        assert.strictEqual(r.headers.get('cache-control'), 'no-store');
        const mine = card(r.text, 'Repair yours');
        assert.strictEqual(mine.state, 'yours');
        assert.match(mine.html, /\$1,200\.50<\/p>.*Your quote, as you typed it\. Not checked\./);
        assert.doesNotMatch(r.text, /repair=|1200\.5/, 'the quote is in no URL');
        // Two at once, each its own: nothing is shared between requests.
        const [a, b] = await Promise.all([get('/compare', post('desk lamp', '75')), get('/compare', post('desk lamp', '80'))]);
        assert.match(card(a.text, 'Repair yours').html, /\$75\.00/);
        assert.match(card(b.text, 'Repair yours').html, /\$80\.00/);
        r = await get('/compare', post('desk lamp', 'abc'));
        assert.strictEqual(r.status, 422);
        assert.match(r.text, /aria-invalid="true"[\s\S]*Type an amount, like 120 or 89\.50\./);
        assert.strictEqual((await get('/compare', post('desk lamp', '120', 'cross-site'))).status, 403);

        // The quote stays in the currency its form named: "in EUR" is never shown in dollars, even when Deals fails on the
        // post or answers in another currency; a form that named none gives a bare amount, never an assumed "$".
        assert.match((await get('/compare?q=euro%20lamp')).text, /<input type="hidden" name="cur" value="EUR">\s*<label for="mk-quote">Repair quote in EUR, parts and labor/);
        r = await get('/compare', post('boom', '120', 'same-origin', 'EUR'));
        assert.match(card(r.text, 'Repair yours').html, /<p class="mk-cmp-cost">€120\.00<\/p>/);
        assert.match(r.text, /<input type="hidden" name="cur" value="EUR">\s*<label for="mk-quote">Repair quote in EUR,/, 'asked again in EUR');
        r = await get('/compare', post('desk lamp', '75', 'same-origin', 'EUR'));
        assert.match(card(r.text, 'Repair yours').html, /€75\.00<\/p>[\s\S]*In EUR; the offers are in USD\. Not converted\./);
        for (const cur of ['', 'usd', '<b>']) {
            r = await get('/compare', post('boom', '120', 'same-origin', cur));
            const yours = card(r.text, 'Repair yours').html;
            assert.match(yours, /<p class="mk-cmp-cost">120\.00<\/p>[\s\S]*Currency not stated\./, `cur=${cur}`);
            assert.doesNotMatch(r.text, /\$120|name="cur"/);
        }

        // Deals failing or late is "not known", never "none seen".
        for (const q of ['boom', 'slow']) {
            r = await get(`/compare?q=${q}`);
            assert.strictEqual(card(r.text, 'Buy new').state, 'unknown', q);
            assert.strictEqual(card(r.text, 'Buy used or refurbished').state, 'unknown', q);
            assert.match(r.text, /role="alert">Deals (?:answered 500|did not answer in time)\. New and used are not known right now\./);
            assert.doesNotMatch(r.text, /None seen/);
        }
        r = await get('/compare?q=a%20sofa');
        assert.strictEqual(card(r.text, 'Buy new').state, 'none');
        assert.match(r.text, /None seen/);

        assert.deepStrictEqual(['', '120', '$1,200.50', '0', '1e3', '-5', '100001', '12.345'].map((x) => parseQuote(x)),
            [{ ok: true, amount: null }, { ok: true, amount: 120 }, { ok: true, amount: 1200.5 }, { ok: false, amount: null }, { ok: false, amount: null }, { ok: false, amount: null }, { ok: false, amount: null }, { ok: false, amount: null }]);
        // Shipping in another currency than the price is not stated (never added across currencies).
        assert.strictEqual(resultOf({ title: 'x', url: 'https://a', latest_observation: { currency: 'EUR', shipping: '4' }, feed: { price: { amount: 10, currency: 'USD' } } }).shipping, null);
    } finally {
        servers.forEach((s) => s.close());
        fake.close();
    }
    console.log('compare: new, used and repair side by side, each cost attributed, unknown never read as none, off by default');
})().catch((err) => { console.error(err); process.exit(1); });
