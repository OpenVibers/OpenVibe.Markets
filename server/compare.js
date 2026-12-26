'use strict';
/**
 * New, used or repair (plan card 102, a pilot behind MARKETS_COMPARE, off by default): what OpenVibe Deals has seen for
 * the words, new beside used or refurbished, and the person's own repair quote, each with where its cost came from and
 * how sure it is. It only shows: it buys, sells, lists and lends nothing, and keeps nothing (the quote is not stored).
 *
 *   compare(deals, q, { repair, repairCurrency, now }) → { ok, error, currency, left: { words, condition, gone, price, currency }, partial, options: [new, used, repair] }
 *     partial: null when every matching offer was read, else { read, total } (Deals' offset cap stopped the read): then
 *     each new/used option is over the newest `read` only and carries partial: true, so its cheapest is not "the" cheapest
 *     deals: server/deals.js's search({ all: true }) answer; repair: parseQuote()'s amount or null; repairCurrency: the
 *     currency the quote was asked in (the form's), or null when the page named none
 *     an option: { kind, state: 'seen' | 'none' | 'unknown' | 'yours', … } — 'unknown' when Deals failed, never 'none'
 *   parseQuote(text) → { ok, amount }   a positive amount up to 100,000 with at most two decimals; empty is null
 */
const { titleHasAll } = require('./deals');

// Deals' conditions (new, used, refurbished, damaged). Damaged is not a like-for-like buy; not stated is not "new".
const KIND = { new: 'new', used: 'used', refurbished: 'used' };
// Deals' own rule (server/domain/values.js isEligibleAvailability): these can no longer be bought, so they are no cost.
const GONE = new Set(['out_of_stock', 'discontinued', 'sold_out']);
/** Sold out, out of stock, discontinued, no longer active, or past its stated end (before Deals' expiry job has run). */
function gone(r, now) {
    if (GONE.has(r.availability)) return true;
    if (r.status && r.status !== 'active') return true;
    const end = Date.parse(r.expires_at || '');
    return Number.isFinite(end) && end <= now;
}
/** A three-letter code, or null: the currency the quote form named. */
const currencyOf = (c) => (typeof c === 'string' && /^[A-Z]{3}$/.test(c) ? c : null);

function parseQuote(text) {
    const s = String(text == null ? '' : text).trim().replace(/^\$\s*/, '').replace(/,(?=\d{3}(?:\D|$))/g, '');
    if (!s) return { ok: true, amount: null };
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(s)) return { ok: false, amount: null };
    const n = Number(s);
    return n > 0 && n <= 100000 ? { ok: true, amount: n } : { ok: false, amount: null };
}

/** The cheapest full cost seen (price plus stated shipping), the range, and what is not known about it. */
function option(kind, list) {
    if (!list.length) return { kind, state: 'none', count: 0 };
    const costed = list.map((r) => ({ r, cost: Math.round((r.price + (r.shipping || 0)) * 100) / 100 })).sort((a, b) => a.cost - b.cost);
    const { r, cost } = costed[0];
    return {
        kind, state: 'seen', count: list.length, cost, high: costed[costed.length - 1].cost,
        price: r.price, shipping: r.shipping, shippingNote: r.shipping_note || null,
        fresh: r.freshness === 'fresh', observed_at: r.observed_at, store: r.store || null, url: r.url, source: r.source, title: r.title,
    };
}

function compare(deals, q, { repair = null, repairCurrency = null, now = Date.now() } = {}) {
    const left = { words: 0, condition: 0, gone: 0, price: 0, currency: 0 };
    let partial = null;
    const repairOption = { kind: 'repair', state: repair != null ? 'yours' : 'none', amount: repair, currency: currencyOf(repairCurrency) };
    if (!deals || !deals.ok) {
        const error = (deals && deals.error) || 'Deals could not be searched just now.';
        return { ok: false, error, currency: null, left, partial, options: [{ kind: 'new', state: 'unknown' }, { kind: 'used', state: 'unknown' }, repairOption] };
    }
    const cov = deals.coverage;
    if (cov && cov.complete === false) partial = { read: Number(cov.read) || 0, total: Number(cov.total) || 0 };
    const kept = [];
    for (const r of deals.results) {
        if (!titleHasAll(r.title, q)) left.words += 1;
        else if (!KIND[r.condition]) left.condition += 1;
        else if (gone(r, now)) left.gone += 1;
        else if (r.price == null || !r.currency) left.price += 1;
        else kept.push(r);
    }
    // One currency, never converted: the one most offers state (USD, then A–Z, on a tie).
    const counts = new Map();
    for (const r of kept) counts.set(r.currency, (counts.get(r.currency) || 0) + 1);
    const currency = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || (b === 'USD') - (a === 'USD') || a.localeCompare(b))[0] || null;
    const same = kept.filter((r) => r.currency === currency);
    left.currency = kept.length - same.length;
    const bought = ['new', 'used'].map((kind) => option(kind, same.filter((r) => KIND[r.condition] === kind)));
    return {
        ok: true, error: null, currency, left, partial,
        options: [...bought.map((o) => (partial ? { ...o, partial: true } : o)), repairOption],
    };
}

module.exports = { compare, parseQuote, currencyOf };
