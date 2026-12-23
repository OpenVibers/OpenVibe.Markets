'use strict';
/**
 * OpenVibe.Markets' process: the app on 127.0.0.1:PORT (5294), searching Deals over loopback (DEALS_URL). No database
 * and nothing kept; sign-in through OpenVibe.Network (OV_OAUTH_CLIENT_ID / OV_OAUTH_CLIENT_SECRET, the `markets`
 * client). SIGTERM closes the server.
 */
const { createSsoClient } = require('openvibe-sdk/sso');
const { createApp } = require('./app');
const { createDeals } = require('./deals');
const { createVision } = require('./vision');

const env = process.env;
const port = Number(env.PORT || 5294);
const deals = createDeals({ baseUrl: env.DEALS_URL || 'http://127.0.0.1:4840', timeoutMs: Number(env.DEALS_TIMEOUT_MS || 5000) });
// Search by photo: OpenVibe Vision's ask with Markets' own token (Network #1118); off without a client secret.
const vision = createVision({ visionUrl: env.VISION_URL || 'http://127.0.0.1:5130', networkUrl: env.OV_NETWORK_INTERNAL_URL || 'http://127.0.0.1:4000',
    clientId: env.OV_OAUTH_CLIENT_ID || 'markets', clientSecret: env.OV_OAUTH_CLIENT_SECRET || '' });
const auth = env.OV_OAUTH_CLIENT_ID && env.OV_OAUTH_CLIENT_SECRET ? createSsoClient({
    site: 'markets', siteName: 'OpenVibe.Markets', baseUrl: env.BASE_URL || 'https://openvibe.markets', clientId: env.OV_OAUTH_CLIENT_ID, clientSecret: env.OV_OAUTH_CLIENT_SECRET,
    networkUrl: env.OV_NETWORK_URL || 'https://openvibe.network', networkInternalUrl: env.OV_NETWORK_INTERNAL_URL || 'http://127.0.0.1:4000',
    secureCookies: env.NODE_ENV === 'production',
}) : null;
if (!auth) console.warn('[markets] no OAuth client: sign-in is off');
// New, used or repair (plan card 102): a pilot, off unless MARKETS_COMPARE=1.
const server = createApp({ deals, vision, auth, comparePilot: env.MARKETS_COMPARE === '1' }).listen(port, env.HOST || '127.0.0.1', () => console.log(`[markets] listening on ${env.HOST || '127.0.0.1'}:${port}`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
