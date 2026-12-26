'use strict';

const { getProvider } = require('./providers.cjs');
const { normalizeApiKey } = require('./security.cjs');

const HORDE_ANONYMOUS_KEY = '0000000000';
const HORDE_ANONYMOUS_HEADERS = Object.freeze({
  'Client-Agent': 'TokenDeck:0.3:anonymous'
});

/**
 * Build the outbound Authorization headers for one candidate. Only providers
 * explicitly marked keyless may omit a stored API Key. A keyless record can
 * still carry an optional personal credential; when present it takes priority
 * over the public anonymous defaults.
 */
function upstreamAuthHeaders(providerId, secret) {
  const provider = getProvider(providerId);
  const supplied = String(secret ?? '').trim();

  if (provider && provider.keyless) {
    if (supplied) {
      return { Authorization: `Bearer ${normalizeApiKey(supplied)}` };
    }
    if (providerId === 'aihorde') {
      return {
        ...HORDE_ANONYMOUS_HEADERS,
        Authorization: `Bearer ${HORDE_ANONYMOUS_KEY}`
      };
    }
    return {};
  }

  return { Authorization: `Bearer ${normalizeApiKey(supplied)}` };
}

function isAnonymousCredential(providerId, secret) {
  const provider = getProvider(providerId);
  return Boolean(provider && provider.keyless && !String(secret ?? '').trim());
}

module.exports = {
  HORDE_ANONYMOUS_KEY,
  HORDE_ANONYMOUS_HEADERS,
  upstreamAuthHeaders,
  isAnonymousCredential
};
