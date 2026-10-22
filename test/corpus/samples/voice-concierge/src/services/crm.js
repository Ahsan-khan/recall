'use strict';

const config = require('../config');

/**
 * Adds a call note to the guest's CRM profile, or replaces it (the note id is the call id, so a
 * retried job never adds a second note).
 * @param {string} guestId
 * @param {{ callSid: string }} note
 * @returns {Promise<object>}
 */
async function upsertCallNote(guestId, note) {
  const url = `${config.crm.baseUrl}/guests/${encodeURIComponent(guestId)}/notes/${encodeURIComponent(note.callSid)}`;
  const response = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${config.crm.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'keyhollow-concierge', ...note }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`CRM note upsert failed with HTTP ${response.status}`);
  return response.json();
}

module.exports = { upsertCallNote };
