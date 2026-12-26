'use strict';
/**
 * Deals' offers, the first source Markets searches (plan §L.1: "Deals keeps the one product graph … No second
 * catalogue"). GET {DEALS_URL}/api/v1/search (Deals #380): every offer with its latest observation, a price only "as of"
 * its time. Deals down or slow is said plainly; the marketplaces' links still work.
 *
 *   createDeals({ baseUrl, fetchImpl, timeoutMs }) → { search(q, { limit, all }) → { ok, total, results, error?, coverage? } }
 *   coverage (all only): { complete, read, total } — complete false when Deals' offset cap stopped the read before its
 *   total: the offers past `read` were never seen, so nothing computed over `results` is over all of them.
 *   results: [{ title, url, store, price, currency, observed_at, source, image }]
 */
const take = (v) => (v == null ? null : v);
// Deals clamps ?offset= to 1000 (its http/api.js), so the last page it can serve starts there: 1050 offers at most.
const MAX_OFFSET = 1000;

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
        // The phrase must be whole words: "ring stand" is not inside "Spring Stand".
        const exact = title === phrase, contains = !exact && ` ${title} `.includes(` ${phrase} `);
        const matched = words.filter((word) => seen.has(word)).length;
        const prefix = words.filter((word) => word.length > 2 && titleWords.some((t) => t.startsWith(word))).length;
        return { result, index, score: (exact ? 1000 : contains ? 100 : 0) + matched * 10 + prefix };
    }).sort((a, b) => b.score - a.score || a.index - b.index).map((x) => x.result);
}

/** Every word of the query is in the title, whole or as rank()'s prefix (a plural): the compare page counts only these. */
function titleHasAll(title, query) {
    const words = fold(query).split(' ').filter(Boolean);
    const titleWords = fold(title).split(' ').filter(Boolean);
    return words.length > 0 && words.every((word) => titleWords.includes(word) || (word.length > 2 && titleWords.some((t) => t.startsWith(word))));
}

function resultOf(o) {
    const obs = o.latest_observation || {};
    const feed = o.feed || {};
    const price = feed.price ? Number(feed.price.amount) : (obs.price != null ? Number(obs.price) : NaN);
    const thumb = feed.media && feed.media.thumb;
    const currency = take(feed.price && feed.price.currency) || take(obs.currency);
    // Shipping is stated in the observation's currency; one in another currency, or none, is "not stated" (never free).
    const shipping = obs.shipping != null && obs.shipping !== '' && obs.currency === currency ? Number(obs.shipping) : NaN;
    return {
        title: String(o.title || '').slice(0, 200),
        url: String(o.url || ''),
        store: take(feed.store) || take(o.store && (o.store.name || o.store.domain)) || take(o.seller),
        price: Number.isFinite(price) ? price : null,
        was: Number.isFinite(Number(feed.was)) && feed.was != null ? Number(feed.was) : null,
        currency,
        shipping: Number.isFinite(shipping) && shipping >= 0 ? shipping : null,
        shipping_note: typeof obs.shipping_note === 'string' && obs.shipping_note ? obs.shipping_note.slice(0, 120) : null,
        observed_at: take(obs.observed_at),
        // Deals' own word on whether the price still holds ('fresh', 'stale'); null when it said none.
        freshness: o.freshness && typeof o.freshness.state === 'string' ? o.freshness.state : null,
        condition: take(obs.condition),
        // Whether it can still be bought, as Deals states it (null when it said nothing: an older Deals, or not stated).
        availability: typeof obs.availability === 'string' ? obs.availability : null,
        status: typeof o.status === 'string' ? o.status : null,
        expires_at: take(o.expires_at),
        image: typeof thumb === 'string' && /^https:\/\//.test(thumb) ? thumb : null,
        source: 'OpenVibe Deals',
    };
}

function createDeals({ baseUrl, fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
    const base = String(baseUrl || '').replace(/\/+$/, '');
    // all: every matching offer read (ranked), not the first `limit`: the compare page's "cheapest" must see them all.
    async function search(q, { limit = 20, all = false } = {}) {
        if (!base) return { ok: false, total: 0, results: [], error: 'Deals is not connected here.' };
        const pageLimit = Math.min(50, Math.max(1, Math.trunc(limit) || 20));
        // Deals caps one search answer at 50 and orders it newest first. Read every matching page (its offset
        // caps at 1000) before ranking so an older exact title is not hidden behind 50 newer description hits.
        const perPage = 50;
        const offers = [];
        const seenUrls = new Set();
        const signal = AbortSignal.timeout(timeoutMs);
        let total = 0, read = 0, complete = false;
        try {
            for (let offset = 0; ; offset += perPage) {
                const page = `${base}/api/v1/search?q=${encodeURIComponent(q)}&limit=${perPage}${offset ? `&offset=${offset}` : ''}`;
                const res = await fetchImpl(page, {
                    headers: { accept: 'application/json', 'user-agent': 'OpenVibe.Markets' }, signal, redirect: 'error',
                });
                const body = await res.json().catch(() => null);
                if (!res.ok || !body || !Array.isArray(body.offers)) return { ok: false, total: 0, results: [], error: `Deals answered ${res.status}.` };
                if (!offset) total = Number(body.total) || body.offers.length;
                else if (Number(body.total)) total = Number(body.total);
                read += body.offers.length;
                for (const offer of body.offers) {
                    const result = resultOf(offer);
                    if (!result.title || !/^https:\/\//.test(result.url) || seenUrls.has(result.url)) continue;
                    seenUrls.add(result.url);
                    offers.push(result);
                }
                if (body.offers.length < perPage || offset + perPage >= total) { complete = true; break; }
                // At the cap with more said to remain: stop, and say the read is partial rather than pass it off as all.
                if (offset >= MAX_OFFSET) break;
            }
            if (!all) return { ok: true, total, results: rank(offers, q).slice(0, pageLimit) };
            return { ok: true, total, results: rank(offers, q), coverage: { complete, read, total: Math.max(total, read) } };
        } catch (err) {
            return { ok: false, total: 0, results: [], error: err && err.name === 'TimeoutError' ? 'Deals did not answer in time.' : 'Deals could not be reached.' };
        }
    }
    return { search };
}

module.exports = { createDeals, resultOf, titleHasAll };
