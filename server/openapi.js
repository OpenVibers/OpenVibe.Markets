'use strict';
// The public OpenAPI description of OpenVibe.Markets (/.well-known/agent.json points at it): search and health only.
const pkg = require('../package.json');

module.exports = {
    openapi: '3.1.0',
    info: {
        title: 'OpenVibe.Markets',
        version: String(pkg.version || '0.0.0'),
        description: 'Every marketplace, one search: OpenVibe Deals offers with the time each price was seen, and links to other marketplaces with the words filled in.',
    },
    servers: [{ url: 'https://openvibe.markets' }],
    paths: {
        '/api/v1/search': {
            get: {
                summary: 'Search OpenVibe Deals and list the other marketplaces that take the same words',
                parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string', maxLength: 100 } }],
                responses: {
                    200: {
                        description: 'Search results; prices are observations with their times',
                        content: { 'application/json': { schema: { type: 'object', properties: {
                            q: { type: 'string' },
                            deals: { type: 'object', properties: { ok: { type: 'boolean' }, total: { type: 'integer' }, results: { type: 'array', items: { type: 'object' } } } },
                            elsewhere: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, kind: { type: 'string' }, url: { type: 'string' } } } },
                        } } } },
                    },
                    422: { description: 'q is missing' },
                },
            },
        },
        '/api/health': {
            get: {
                summary: 'Liveness check',
                responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { status: { type: 'string' }, service: { type: 'string' } } } } } } },
            },
        },
    },
};
