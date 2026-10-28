'use strict';

// A request to an AI server is not necessarily a message to a model. Only exclude
// known management routes; keep unknown paths available for the prompt reader.
function isManagementRequest(provider, url) {
  const path = String(url || '').split(/[?#]/, 1)[0];
  if (provider === 'ollama' && /\/api\/(?:tags|ps|version|show|pull|push|copy|delete|create|blobs)(?:\/[^/]*)?\/?$/.test(path)) return true;
  return /\/v1\/models(?:\/[^/]*)?\/?$/.test(path);
}

module.exports = { isManagementRequest };
