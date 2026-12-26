'use strict';
/**
 * Markets' pages, server-rendered in the network's shell (openvibe-shared/shell, kit.css) with markets.css. Every value
 * that reaches markup goes through esc(). The search works without script.
 */
const shell = require('openvibe-shared/shell');
const serve = require('openvibe-shared/serve');
const seo = require('openvibe-shared/seo');
const { PLACES } = require('./elsewhere');

// Our own files by their content (a release's change is a new address, so neither a browser nor Cloudflare keeps an old
// one for the hour they may cache it): /x.css?v=<first 10 hex of its sha256>, read once at boot.
const asset = (() => {
    const fs = require('node:fs');
    const crypto = require('node:crypto');
    const kept = new Map();
    return (name) => {
        if (!kept.has(name)) {
            let v = 'dev';
            try { v = crypto.createHash('sha256').update(fs.readFileSync(require('node:path').join(__dirname, '..', 'public', name))).digest('hex').slice(0, 10); } catch { /* missing in a test: unversioned */ }
            kept.set(name, `/${name}?v=${v}`);
        }
        return kept.get(name);
    };
})();

const SITE = 'https://openvibe.markets';
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, currency = 'USD') => {
    try { return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(n); } catch { return `${Number(n).toFixed(2)} ${currency}`; }
};
/** "as of 3 hours ago": a price is an observation, never "now". */
function asOf(iso, now = Date.now()) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return 'time not stated';
    const m = Math.max(0, Math.round((now - t) / 60000));
    if (m < 60) return `as of ${m <= 1 ? 'a minute' : `${m} minutes`} ago`;
    const h = Math.round(m / 60);
    if (h < 48) return `as of ${h} hour${h === 1 ? '' : 's'} ago`;
    return `as of ${new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}`;
}

// The one home summary: the page default, the home JSON-LD and both llms
// summaries all serve this text.
const DESCRIPTION = 'Every marketplace, one search: new, used, refurbished and local, with every price shown as of its time.';

function page({ title, body, path = '/', description = DESCRIPTION, robots = 'index, follow', jsonLd = undefined }) {
    return shell.page({
        name: 'OpenVibe.Markets', siteName: 'OpenVibe.Markets', title, description, canonical: `${SITE}${path}`, robots, jsonLd,
        navbar: { service: 'markets', apiBase: 'https://openvibe.network',
            // Sign in, out and the session through this site's own /auth (openvibe-sdk/sso), like Trade, Deals and Food:
            // without loginUrl the navbar sent people to Network's /login, which came back still saying "Sign in" (12-08).
            silentLogin: 'https://openvibe.markets/auth/login?silent=1&next={url}', sessionUrl: '/auth/me',
            loginUrl: '/auth/login?next={path}', logoutUrl: '/auth/logout?next={path}',
            links: [{ label: 'Search', href: '/' }, { label: 'Deals', href: 'https://openvibe.deals/' }] },
        footer: { service: 'markets', variant: 'full', mount: '#ov-footer' },
        head: `<link rel="stylesheet" href="${serve.url('kit.css')}"><link rel="stylesheet" href="${asset('markets.css')}"><script src="${asset('markets.js')}" defer></script>`,
        body: `<div id="navbar-mount"></div><main id="main" class="ovk-page mk">${body}</main>`,
    });
}

const searchForm = (q = '') => `<form class="mk-search" method="get" action="/search" role="search">
<label class="mk-search-box"><span class="mk-sr">What are you looking for?</span><input type="search" name="q" value="${esc(q)}" placeholder="Headphones, a sofa, a used road bike…" maxlength="100" autocomplete="off" required data-ov-trending="own"></label>
<button class="mk-btn mk-btn--primary" type="submit">Search</button></form>`;

/** Search by photo (v0.2): the photo is shrunk in the browser and sent once for OpenVibe Vision to name. */
const photoForm = () => `<form class="mk-photo" method="post" action="/photo">
<input type="hidden" name="image" value="" data-mk-image>
<label class="mk-btn mk-photo-btn"><input type="file" accept="image/*" capture="environment" data-mk-photo class="mk-sr"><span>Search by photo</span></label>
<span class="mk-photo-said" role="status" data-mk-photo-said>A photo of the thing itself works best.</span></form>`;

function home({ photo = false, error = null } = {}) {
    return page({
        title: 'Every marketplace, one search · OpenVibe.Markets', jsonLd: [seo.jsonLd.website({ name: 'OpenVibe.Markets', url: 'https://openvibe.markets/', description: DESCRIPTION, searchUrl: 'https://openvibe.markets/search?q={q}' })], body: `
<section class="mk-hero"><h1>Search deals and marketplaces</h1>
<p class="mk-lede">Results below are OpenVibe Deals' offers, each price as of when it was seen. The marketplaces open their own search with your words already in; Markets does not index their listings yet.</p>
${error ? `<p class="mk-error" role="alert">${esc(error)}</p>` : ''}${searchForm()}${photo ? photoForm() : ''}</section>
<section class="mk-sec"><h2>Where it looks</h2><ul class="mk-places">${PLACES.map((p) => `<li><b>${esc(p.name)}</b><small>${esc(p.kind)}</small></li>`).join('')}</ul></section>
<ul class="mk-promises">
<li><b>Neutral.</b> A commission never raises a result. Every result says where it is from and when its price was seen.</li>
<li><b>A price is an observation.</b> It is shown as of its time, never as "now".</li>
<li><b>Nothing about you.</b> Searching needs no account, and your words are not kept. A photo is sent once to OpenVibe Vision to name what it shows; neither keeps the photo.</li>
</ul>` });
}

function results({ q, deals, links, now = Date.now(), fromPhoto = false, compare = false }) {
    // A deal without a picture takes the whole width: no empty square.
    const card = (r) => `<li class="mk-card${r.image ? '' : ' mk-card--text'}">${r.image ? `<img class="mk-card-img" src="${esc(r.image)}" alt="" loading="lazy" width="72" height="72">` : ''}
<span class="mk-card-body"><a class="mk-card-title" href="${esc(r.url)}">${esc(r.title)}</a>
<small>${esc(r.store || 'A store')} · ${esc(r.source)}${r.condition && r.condition !== 'new' ? ` · ${esc(r.condition)}` : ''}</small></span>
<span class="mk-card-price">${r.price != null ? `<b>${esc(money(r.price, r.currency || 'USD'))}</b>${r.was != null && r.was > r.price ? `<s>${esc(money(r.was, r.currency || 'USD'))}</s>` : ''}<small>${esc(asOf(r.observed_at, now))}</small>
<a class="mk-afford" href="https://openvibe.finance/ahead?cost=${encodeURIComponent(r.price.toFixed(2))}">Can I afford it?</a>` : '<small>price not stated</small>'}</span></li>`;
    const found = deals.ok ? (deals.results.length
        ? `<p class="mk-count">${deals.total} deal${deals.total === 1 ? '' : 's'} on OpenVibe Deals${deals.total > deals.results.length ? `, ${deals.results.length} of them here, best title matches first (<a href="https://openvibe.deals/search?q=${encodeURIComponent(q)}">all of them</a>)` : ''}</p><ul class="mk-cards">${deals.results.map(card).join('')}</ul>`
        : '<p class="mk-empty">No deal on OpenVibe Deals matches these words yet. The marketplaces below search their own listings.</p>')
        : `<p class="mk-empty">${esc(deals.error || 'Deals could not be searched just now.')} The marketplaces below still work.</p>`;
    return page({
        title: `${q}: OpenVibe Deals and marketplace links`, description: `OpenVibe Deals results for “${q}”; other marketplaces open their own search with these words.`, path: `/search?q=${encodeURIComponent(q)}`, robots: 'noindex, follow', body: `
<header class="mk-head"><h1 class="mk-results-h">“${esc(q)}” on OpenVibe Deals</h1>${searchForm(q)}${fromPhoto ? `<p class="mk-from-photo">From your photo: <b>${esc(q)}</b>. Not quite it? Change the words above.</p>` : ''}
${compare ? `<p class="mk-to-compare"><a href="/compare?q=${encodeURIComponent(q)}">New, used or repair? Compare the costs</a></p>` : ''}
<p class="mk-note mk-search-note">Results below are OpenVibe Deals' offers. The marketplaces under “Also search” open in a new tab with your words filled in; Markets does not index their listings.</p>
${links.length ? `<nav class="mk-jump" aria-label="Search it on other marketplaces"><span>Also search</span>${links.slice(0, 4).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.name)}</a>`).join('')}<a class="mk-jump-all" href="#mk-else-h">All ${links.length}</a></nav>` : ''}</header>
<section class="mk-sec" aria-labelledby="mk-deals-h"><h2 id="mk-deals-h">Deals from OpenVibe Deals</h2>${found}
<p class="mk-watch"><a href="https://openvibe.deals/watches?query=${encodeURIComponent(q)}">Alert me about new deals for “${esc(q)}”</a> <small>on OpenVibe Deals, when you are signed in</small></p></section>
<section class="mk-sec" aria-labelledby="mk-else-h"><h2 id="mk-else-h">Search it on</h2>
<ul class="mk-elsewhere">${links.map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(l.name)}</b><small>${esc(l.kind)}</small></a></li>`).join('')}</ul>
<p class="mk-note">These open each marketplace's own search with your words in it. Markets does not fetch from them or know what you do there; as a permitted feed comes for one, its listings join the results above.</p></section>` });
}

/** A count in the page's one form, 1,051. */
const count = (n) => esc(Number(n).toLocaleString('en-US'));

const TITLES = { new: 'Buy new', used: 'Buy used or refurbished', repair: 'Repair yours' };

/** One option: its cost, where each part of it came from, and what is not known (a pilot: plan card 102). */
function compareCard(o, cur, now, partial) {
    const m = (n) => esc(money(n, cur || 'USD'));
    // Deals' offset cap stopped the read: what is shown is over the newest offers read, never all of them.
    const notAll = o.partial && partial ? `Only the newest ${count(partial.read)} of ${count(partial.total)} offers were read; the rest were not, and one of them may cost less.` : '';
    let body;
    if (o.state === 'unknown') body = '<p class="mk-cmp-cost">Not known</p><ul class="mk-cmp-notes"><li>Could not check OpenVibe Deals, so this is not "none seen".</li></ul>';
    else if (o.kind === 'repair') {
        // The quote in the currency its form named, never the offers' or a default: without one it is a bare amount.
        const amount = o.currency ? esc(money(o.amount, o.currency)) : esc(Number(o.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
        const which = !o.currency ? '<li>Currency not stated.</li>'
            : cur && cur !== o.currency ? `<li>In ${esc(o.currency)}; the offers are in ${esc(cur)}. Not converted.</li>` : '';
        body = o.state === 'yours'
            ? `<p class="mk-cmp-cost">${amount}</p><ul class="mk-cmp-notes"><li>Your quote, as you typed it. Not checked.</li>${which}<li>Markets does not keep it.</li></ul>`
            : '<p class="mk-cmp-cost">No quote yet</p><ul class="mk-cmp-notes"><li>Markets has no repair prices. Ask a repair shop for a written quote, parts and labor, and add it below.</li></ul>';
    } else if (o.state === 'none') {
        body = notAll
            ? `<p class="mk-cmp-cost">None seen in the offers read</p><ul class="mk-cmp-notes"><li>${notAll}</li></ul>`
            : '<p class="mk-cmp-cost">None seen</p><ul class="mk-cmp-notes"><li>No offer on OpenVibe Deals with these words and this condition.</li></ul>';
    }
    else {
        const parts = o.shipping != null ? `${m(o.price)} price + ${m(o.shipping)} shipping` : `${m(o.price)} price, shipping not stated${o.shippingNote ? ` (“${esc(o.shippingNote)}”)` : ''}`;
        const notes = [
            notAll,
            o.count === 1 ? 'Only one offer seen.' : `${o.count} offers seen, up to ${m(o.high)}.`,
            o.shipping == null ? 'Shipping not counted: the offer did not state it.' : '',
            o.fresh ? '' : 'This price may have changed since it was seen.',
            'Before tax. Words matched, not checked to be the same model.',
        ].filter(Boolean);
        body = `<p class="mk-cmp-cost">${o.shipping == null ? 'From ' : ''}${m(o.cost)}</p><p class="mk-cmp-parts">${parts}</p>
<p class="mk-cmp-src"><span>Seen at <a href="${esc(o.url)}" rel="nofollow noopener noreferrer">${esc(o.store || 'a store')}</a></span><span>${esc(o.source)} · ${esc(asOf(o.observed_at, now))}</span></p>
<ul class="mk-cmp-notes">${notes.map((n) => `<li>${n}</li>`).join('')}</ul>`;
    }
    return `<li class="mk-cmp-card" data-state="${esc(o.state)}"><h2>${TITLES[o.kind]}</h2>${body}</li>`;
}

/** The compare page (pilot, MARKETS_COMPARE): new, used and repair side by side. It shows; it never buys, sells or lends. */
function comparePage({ q, cmp, now = Date.now(), quoteError = false, quote = '', quoteCurrency = null }) {
    const l = cmp.left;
    // The quote is asked in the offers' currency, or the one it was asked in before when Deals names none now.
    const formCurrency = cmp.currency || quoteCurrency;
    const out = [l.words && `${l.words} with other words in the title`, l.condition && `${l.condition} with no condition stated, or damaged`,
        l.gone && `${l.gone} sold out or no longer sold`, l.price && `${l.price} with no price`, l.currency && `${l.currency} in another currency`].filter(Boolean);
    return page({
        title: `New, used or repair: ${q}`, description: `What OpenVibe Deals has seen for “${q}”, new and used, beside your own repair quote.`, path: `/compare?q=${encodeURIComponent(q)}`, robots: 'noindex, follow', body: `
<header class="mk-head"><h1 class="mk-results-h">New, used or repair: “${esc(q)}”</h1>
<p class="mk-note">What OpenVibe Deals has seen, side by side. A pilot: it is not advice, and nothing here buys, sells or lends.</p>
${cmp.ok ? '' : `<p class="mk-error" role="alert">${esc(cmp.error)} New and used are not known right now.</p>`}
${cmp.ok && cmp.partial ? `<p class="mk-note mk-cmp-partial" role="status">OpenVibe Deals has ${count(cmp.partial.total)} offers for these words; Markets could read only the newest ${count(cmp.partial.read)} of them (Deals' limit). The lowest costs below are among those, not all ${count(cmp.partial.total)}.</p>` : ''}</header>
<ul class="mk-cmp">${cmp.options.map((o) => compareCard(o, cmp.currency, now, cmp.ok ? cmp.partial : null)).join('')}</ul>
<form class="mk-cmp-quote" method="post" action="/compare"><input type="hidden" name="q" value="${esc(q)}">${formCurrency ? `<input type="hidden" name="cur" value="${esc(formCurrency)}">` : ''}
<label for="mk-quote">Repair quote${formCurrency ? ` in ${esc(formCurrency)}` : ''}, parts and labor</label>
<span class="mk-cmp-row"><input id="mk-quote" name="repair" inputmode="decimal" maxlength="12" autocomplete="off" value="${esc(quote)}"${quoteError ? ' aria-invalid="true" aria-describedby="mk-quote-err"' : ''}>
<button class="mk-btn mk-btn--primary" type="submit">Compare</button></span>
${quoteError ? '<span class="mk-error" id="mk-quote-err" role="alert">Type an amount, like 120 or 89.50.</span>' : '<small>Optional. Sent once to show it here; not kept.</small>'}</form>
<p class="mk-note">${cmp.ok ? `Counted: ${cmp.partial ? `of the newest ${count(cmp.partial.read)} offers read, those` : 'offers'} whose title has all your words and that say new, used or refurbished${cmp.currency ? `, in ${esc(cmp.currency)}` : ''}.${out.length ? ` Left out: ${esc(out.join(', '))}.` : ''}` : ''}
<a href="/search?q=${encodeURIComponent(q)}">Back to the results</a></p>` });
}

module.exports = { page, home, results, comparePage, esc, money, asOf, DESCRIPTION };
