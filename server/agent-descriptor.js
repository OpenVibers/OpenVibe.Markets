'use strict';
// What openvibe.markets tells an agent about itself (openvibe-shared/agent-layer): /.well-known/agent.json and
// /.well-known/mcp.json. Every field is something this site really serves; Markets has no dedicated MCP server and
// advertises the OpenVibe network's. Search reads OpenVibe Deals only and never stores the words.
module.exports = {
    id: 'markets',
    name: 'OpenVibe.Markets',
    purpose: 'Every marketplace, one search: OpenVibe Deals offers with every price as of when it was seen, and the big marketplaces opened with the search filled in.',
    home: 'https://openvibe.markets',
    site: 'openvibe.markets',
    api: '/api/v1/search',
    openapi: '/openapi.json',
    mcp: { transport: 'streamable-http', url: 'https://openvibe.services/mcp' },
    policy: {
        auth: ['none', 'Network OIDC'],
        rateLimit: '60 searches a minute per address; 10 photo searches an hour and 300 a day',
    },
};
