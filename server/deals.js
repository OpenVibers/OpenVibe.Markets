'use strict';
/**
 * Deals' offers, the first source Markets searches (plan §L.1: "Deals keeps the one product graph … No second
 * catalogue"). GET {DEALS_URL}/api/v1/search (Deals #380): every offer with its latest observation, a price only "as of"
 * its time. Deals down or slow is said plainly; the marketplaces' links still work.
 *
 *   createDeals({ baseUrl, fetchImpl, timeoutMs }) → { search(q, { limit }) → { ok, total, results, error? } }
 *   results: [{ title, url, store, price, currency, observed_at, source, image }]
 */
const take = (v) => (v == null ? null : v);

/** Fold case, accents and punctuation so a title and the query's words compare in one readable form. */
const fold = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * 12-22 (plan card 101; the owner, 12-05): "Rank matching products first in Markets." Deals answers newest first, so
 * a coffee maker created later than a matching desk lamp came first. Put titles matching the query's words ahead
 * (exact title, then the phrase, then title words, including a plural/prefix), keeping Deals' order for ties.
 */
function rank(results, query) {
    const phrase = fold(query);
    if (!phrase) return results;
    const words = [...new Set(phrase.split(' ').filter(Boolean))];
    return results.map((result, index) => {
        const title = fold(result.title), titleWords = title.split(' ').filter(Boolean), seen = new Set(titleWords);
        const exact = title === phrase, contains = !exact && title.includes(phrase);
        const matched = words.filter((word) => seen.has(word)).length;
        const prefix = words.filter((word) => word.length > 2 && titleWords.some((t) => t.startsWith(word))).length;
        return { result, index, score: (exact ? 1000 : contains ? 100 : 0) + matched * 10 + prefix };
    }).sort((a, b) => b.score - a.score || a.index - b.index).map((x) => x.result);
}

function resultOf(o) {
    const obs = o.latest_observation || {};
    const feed = o.feed || {};
    const price = feed.price ? Number(feed.price.amount) : (obs.price != null ? Number(obs.price) : NaN);
    const thumb = feed.media && feed.media.thumb;
    return {
        title: String(o.title || '').slice(0, 200),
        url: String(o.url || ''),
        store: take(feed.store) || take(o.store && (o.store.name || o.store.domain)) || take(o.seller),
        price: Number.isFinite(price) ? price : null,
        was: Number.isFinite(Number(feed.was)) && feed.was != null ? Number(feed.was) : null,
        currency: take(feed.price && feed.price.currency) || take(obs.currency),
        observed_at: take(obs.observed_at),
        condition: take(obs.condition),
        image: typeof thumb === 'string' && /^https:\/\//.test(thumb) ? thumb : null,
        source: 'OpenVibe Deals',
    };
}

function createDeals({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    async function search(q, { limit = 20 } = {}) {
        if (!base) return { ok: false, total: 0, results: [], error: 'Deals is not connected here.' };
        try {
            const res = await fetchImpl(`${base}/api/v1/search?q=${encodeURIComponent(q)}&limit=${Math.min(50, Math.max(1, limit))}`, {
                headers: { accept: 'application/json', 'user-agent': 'OpenVibe.Markets' }, signal: AbortSignal.timeout(timeoutMs), redirect: 'error',
            });
            const body = await res.json().catch(() => null);
            if (!res.ok || !body || !Array.isArray(body.offers)) return { ok: false, total: 0, results: [], error: `Deals answered ${res.status}.` };
            return { ok: true, total: Number(body.total) || body.offers.length, results: rank(body.offers.map(resultOf).filter((r) => r.title && /^https:\/\//.test(r.url)), q) };
        } catch (err) {
            return { ok: false, total: 0, results: [], error: err && err.name === 'TimeoutError' ? 'Deals did not answer in time.' : 'Deals could not be reached.' };
        }
    }
    return { search };
}

module.exports = { createDeals, resultOf };
