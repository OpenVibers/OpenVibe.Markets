'use strict';
/**
 * OpenVibe.Markets (plan §L.1): every marketplace, one search. The surface and the search orchestrator; Deals keeps the
 * product graph (no second catalogue), and the marketplaces with no permitted feed yet are opened with the search filled
 * in.
 *
 *   createApp({ deals, now }) → an Express app
 *     deals: server/deals.js's client ({ search(q, { limit }) })
 *
 * Pages: / (the search), /search?q= (results; noindex). API: GET /api/v1/search?q= → { q, deals, elsewhere }.
 * Searching needs no account and keeps nothing: the words are not logged or stored. Signing in (the navbar's) goes
 * through OpenVibe.Network at /auth (openvibe-sdk/sso, the `markets` client), like every OpenVibe site: before
 * 2026-12-08 Markets had no /auth, so a person who signed in at Network came back to a page still saying "Sign in".
 */
const express = require('express');
const path = require('node:path');
const v = require('./views');
const { linksFor } = require('./elsewhere');
const { compare, parseQuote, currencyOf } = require('./compare');

const clean = (q) => String(q || '').replace(/\s+/g, ' ').trim().slice(0, 100);

/** At most `max` in a sliding window, per key (and one key for all): search by photo costs a model call. */
function limiter(max, windowMs) {
    const seen = new Map();
    return (key, t) => {
        const list = (seen.get(key) || []).filter((x) => t - x < windowMs);
        if (list.length >= max) { seen.set(key, list); return false; }
        list.push(t);
        seen.set(key, list);
        if (seen.size > 20000) seen.delete(seen.keys().next().value);
        return true;
    };
}

function createApp({ deals, vision = null, auth = null, now = () => Date.now(), photoLimits = { perHour: 10, perDay: 300 }, comparePilot = false }) {
    const perAddress = limiter(photoLimits.perHour, 3600e3);
    const perDay = limiter(photoLimits.perDay, 24 * 3600e3);
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 'loopback');
    try {
        const release = require('openvibe-shared/release').createRelease({ service: 'markets', root: path.join(__dirname, '..') });
        require('openvibe-shared/metrics').instrument(app, { service: 'markets', release: release.release });
        app.get('/release.json', release.handler);
    } catch { /* metrics are optional in tests */ }
    app.use((req, res, next) => {
        res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY' });
        next();
    });
    app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'markets' }));
    app.get('/api/ready', (_req, res) => res.json({ status: 'ok', service: 'markets' }));
    const openapi = require('./openapi');
    app.get('/openapi.json', (_req, res) => res.type('application/json').set('Cache-Control', 'public, max-age=3600').send(JSON.stringify(openapi)));
    // The agent layer (openvibe-shared/agent-layer): /.well-known/agent.json, the MCP card and the Markdown twins of public
    // pages. Only discovery and twin requests reach this mount; HTML pages keep their own routes.
    const agentDescriptor = require('./agent-descriptor');
    const agentLayer = express();
    require('openvibe-shared/agent-layer').mount(agentLayer, { descriptor: agentDescriptor });
    // Search results say noindex, and since openvibe-shared 4.556.0 the layer makes no copy of such a page from the page itself:
    // their twins come from render(), the same views as the HTML routes, and keep noindex. Only a search twin reaches this one.
    const resultsLayer = express();
    require('openvibe-shared/agent-layer').mount(resultsLayer, { descriptor: agentDescriptor, render: (p, { query }) => resultsTwin(p, query) });
    const agentDiscoveryPaths = new Set(['/.well-known/agent.json', '/.well-known/mcp.json', '/.well-known/mcp']);
    app.use((req, res, next) => {
        const twin = req.path.endsWith('.md') || req.query.format === 'markdown' || String(req.headers.accept || '').includes('text/markdown');
        if (!agentDiscoveryPaths.has(req.path) && !twin) return next();
        // Search results stay noindex on every representation, with the same case-insensitive, optional-trailing-slash
        // route matching as Express's /search route and its .md twin (/search/, /Search, /search.md).
        if (/^\/(?:search|compare)(?:\/|\.md)?$/i.test(req.path) || /^\/(?:search|compare)\/\.md$/i.test(req.path)) {
            res.set('X-Robots-Tag', 'noindex, follow');
            // A reader who prefers HTML (Accept naming Markdown below it) still gets the HTML route.
            const named = req.path.endsWith('.md') || req.query.format === 'markdown';
            const read = req.method === 'GET' || req.method === 'HEAD';
            if (named || (read && req.accepts(['html', 'text/markdown']) === 'text/markdown')) return resultsLayer(req, res, next);
        }
        return agentLayer(req, res, next);
    });
    // Every page crawlable, by every bot, AI included (the owner, 2026-11-21: "Everything should be just crawlable"); a search
    // here reads OpenVibe Deals only, so it is no cost to open. A greeting for agents opens robots.txt, and a sitemap names the home.
    const seo = require('openvibe-shared/seo');
    const greeting = require('openvibe-shared/agent-hospitality').robotsGreeting().join('\n');
    app.get('/robots.txt', (_req, res) => res.type('text').set('Cache-Control', 'public, max-age=3600').send([
        greeting,
        seo.robotsTxt({ disallow: ['/auth/'], sitemaps: ['https://openvibe.markets/sitemap.xml'] }),
        '# Agent manifest: https://openvibe.markets/.well-known/agent.json',
        '# MCP discovery: https://openvibe.markets/.well-known/mcp.json',
        '',
    ].join('\n')));
    app.get('/sitemap.xml', (_req, res) => res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(seo.sitemapXml([{ loc: 'https://openvibe.markets/', changefreq: 'daily', priority: 1.0 }])));
    const SITE = 'https://openvibe.markets';
    // The curl + jq recipes and agent links for /llms.txt and /llms-full.txt (plan-seo-agents section 2, command line).
    const commandLine = () => `## Command line

Public marketplace search and metadata with curl and jq:

\`\`\`sh
curl -fsS "${SITE}/api/v1/search?q=headphones" | jq '.deals.total'
curl -fsS "${SITE}/api/v1/search?q=headphones" | jq '.deals.results[0] | {title, price}'
curl -fsS "${SITE}/openapi.json" | jq '.paths | length'
curl -fsS -H "Accept: text/markdown" "${SITE}/" | head -20
\`\`\`
`;
    app.get('/llms.txt', (_req, res) => {
        const text = seo.llmsTxt({
            name: 'OpenVibe.Markets',
            summary: v.DESCRIPTION,
            base: SITE,
            agents: agentDescriptor,
            sections: [
                { title: 'Search and API', links: [
                    { title: 'Search deals and marketplaces', url: `${SITE}/search?q=<words>`, note: 'HTML; results are noindex, follow' },
                    { title: 'Search API', url: `${SITE}/api/v1/search?q=<words>`, note: 'JSON: { q, deals: { ok, total, results }, elsewhere: [{ id, name, kind, url }] }' },
                    { title: 'OpenAPI 3.1 document', url: `${SITE}/openapi.json`, note: 'the search and health routes' },
                    { title: 'The OpenVibe network for agents', url: 'https://openvibe.network/agents', note: 'every site and tool, MCP tools and CLI recipes' },
                ] },
            ],
            optional: [
                { title: 'Full text for language models', url: `${SITE}/llms-full.txt`, note: 'the command line and the home page as words' },
                { title: 'Sitemap', url: `${SITE}/sitemap.xml` },
            ],
        });
        const body = text.includes('\n## Optional\n') ? text.replace('\n## Optional\n', `\n${commandLine()}\n## Optional\n`) : `${text}\n${commandLine()}`;
        res.type('text').set('Cache-Control', 'public, max-age=3600').send(body);
    });
    // The full text for language models: the command-line recipes first, then the home page as Markdown from its own render.
    app.get('/llms-full.txt', (_req, res) => {
        const words = require('openvibe-shared/agent-layer').markdownTwin({ html: v.home({ photo: Boolean(vision && vision.ready) }), canonical: `${SITE}/` }).replace(/^---[\s\S]*?\n---\n/, '').trim();
        res.type('text').set('Cache-Control', 'public, max-age=3600').send(seo.llmsFull({
            site: { name: 'OpenVibe.Markets', url: SITE },
            summary: v.DESCRIPTION,
            base: SITE,
            sections: [
                { title: 'Command line', url: `${SITE}/llms.txt`, body: commandLine().replace(/^## Command line\n\n/, '') },
                { title: 'OpenVibe.Markets', url: '/', body: words },
            ],
        }));
    });
    app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
    app.use('/shared', require('openvibe-shared/serve').handler());
    // Sign-in, sign-out and the session the navbar reads (Network's /sso/check hands a signed-in browser back here).
    if (auth) app.use('/auth', auth.router(express));

    async function find(q) {
        const [found] = await Promise.all([deals.search(q, { limit: 24 })]);
        return { deals: found, elsewhere: linksFor(q) };
    }
    const resultsHtml = async (q, fromPhoto) => {
        const out = await find(q);
        return v.results({ q, deals: out.deals, links: out.elsewhere, now: now(), fromPhoto, compare: comparePilot });
    };
    // The page a search twin is made from (the layer's render): a path the HTML routes answer, with words to search; else none.
    async function resultsTwin(p, query) {
        const q = clean(query.get('q'));
        if (!q) return null;
        if (/^\/search\/?$/i.test(p)) return { html: await resultsHtml(q, query.get('from') === 'photo') };
        if (comparePilot && /^\/compare\/?$/i.test(p)) return { html: (await compareHtml(q, '')).html };
        return null;
    }
    // quoteCurrency: the currency the form asked the quote in (its hidden `cur`), so a quote typed "in EUR" stays in
    // EUR even when Deals fails or answers in another currency on the post; null when the form named none.
    async function compareHtml(q, quote, quoteCurrency = null) {
        const parsed = parseQuote(quote);
        // Every matching offer, not the first 50 ranked: the cheapest may be past them.
        const found = await deals.search(q, { all: true });
        const t = now();
        const cmp = compare(found, q, { repair: parsed.amount, repairCurrency: quoteCurrency, now: t });
        return { ok: parsed.ok, html: v.comparePage({ q, cmp, now: t, quoteError: !parsed.ok, quote: parsed.ok ? '' : String(quote).slice(0, 12), quoteCurrency: currencyOf(quoteCurrency) }) };
    }
    const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

    app.get('/', handle(async (req, res) => {
        const q = clean(req.query.q);
        if (q) return res.redirect(302, `/search?q=${encodeURIComponent(q)}`);
        res.set({ 'Cache-Control': 'public, max-age=300', Vary: 'Accept' }).send(v.home({ photo: Boolean(vision && vision.ready) }));
    }));
    app.get('/search', handle(async (req, res) => {
        const q = clean(req.query.q);
        if (!q) return res.redirect(302, '/');
        const html = await resultsHtml(q, req.query.from === 'photo');
        res.set({ 'Cache-Control': 'public, max-age=60', Vary: 'Accept', 'X-Robots-Tag': 'noindex, follow' }).send(html);
    }));
    // New, used or repair (plan card 102): a pilot, off unless MARKETS_COMPARE=1. GET shows what Deals has seen; POST adds
    // the person's repair quote, which is only rendered back (no-store, never in a URL, a log or a store).
    if (comparePilot) {
        const showCompare = async (req, res, q, quote, quoteCurrency = null) => {
            const shown = await compareHtml(q, quote, quoteCurrency);
            res.set({ 'X-Robots-Tag': 'noindex, follow', Vary: 'Accept' }).status(shown.ok ? 200 : 422).send(shown.html);
        };
        app.get('/compare', handle(async (req, res) => {
            const q = clean(req.query.q);
            if (!q) return res.redirect(302, '/');
            res.set('Cache-Control', 'public, max-age=60');
            return showCompare(req, res, q, '');
        }));
        app.post('/compare', express.urlencoded({ extended: false, limit: '2kb' }), handle(async (req, res) => {
            res.set('Cache-Control', 'no-store');
            const site = req.get('sec-fetch-site');
            if (site && site !== 'same-origin') return res.status(403).send(v.page({ title: 'Not from here', robots: 'noindex', body: '<p class="mk-empty">A quote must come from openvibe.markets itself. <a href="/">Search</a>.</p>' }));
            const q = clean(req.body && req.body.q);
            if (!q) return res.redirect(303, '/');
            return showCompare(req, res, q, req.body.repair, req.body.cur);
        }));
    }
    // Search by photo (v0.2): Vision names it, Markets searches the words. Nothing of the photo is kept here.
    app.post('/photo', express.urlencoded({ extended: false, limit: '3mb' }), handle(async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const site = req.get('sec-fetch-site');
        if (site && site !== 'same-origin') return res.status(403).send(v.home({ photo: true, error: 'A photo search must come from openvibe.markets itself.' }));
        if (!vision || !vision.ready) return res.status(503).send(v.home({ error: 'Search by photo is not set up here yet.' }));
        const t = now();
        if (!perAddress(`ip:${req.ip}`, t)) return res.status(429).send(v.home({ photo: true, error: 'That is ten photos this hour from here. Type the name instead, or try again later.' }));
        if (!perDay('all', t)) return res.status(429).send(v.home({ photo: true, error: 'Search by photo has had its fill for today. Type the name instead.' }));
        const out = await vision.name(String(req.body.image || ''));
        if (!out.ok) return res.status(422).send(v.home({ photo: true, error: out.error }));
        res.redirect(303, `/search?q=${encodeURIComponent(out.query)}&from=photo`);
    }));
    app.get('/api/v1/search', handle(async (req, res) => {
        const q = clean(req.query.q);
        if (!q) return res.status(422).json({ error: 'Say what to search for (?q=).', code: 'markets.search.words' });
        const out = await find(q);
        res.set('Cache-Control', 'public, max-age=60').json({ q, deals: out.deals, elsewhere: out.elsewhere });
    }));
    app.use((req, res) => res.status(404).send(v.page({ title: 'Not here', robots: 'noindex, follow', body: '<p class="mk-empty">No such page. <a href="/">Search every marketplace</a>.</p>' })));
    // eslint-disable-next-line no-unused-vars
    app.use((err, _req, res, _next) => { console.error('[markets]', err && err.message); res.status(500).send(v.page({ title: 'Something went wrong', robots: 'noindex', body: '<p class="mk-empty">Something went wrong. <a href="/">Try again</a>.</p>' })); });
    return app;
}

module.exports = { createApp };
