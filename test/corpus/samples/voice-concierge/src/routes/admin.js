'use strict';

const crypto = require('node:crypto');
const express = require('express');
const config = require('../config');
const hotels = require('../storage/hotels');
const { renderFallbackGreeting } = require('../features/fallback-greeting');
const { buildWeeklyDigest } = require('../features/weekly-digest');

const router = express.Router();

router.use(requireAdminToken);

/** Staff notes the concierge reads at the start of every call (pool closed, event in the lobby...). */
router.put('/hotels/:hotelId/concierge-notes', async (req, res, next) => {
  try {
    const notes = String(req.body.notes ?? '').trim().slice(0, 2000);
    await hotels.setConciergeNotes(req.params.hotelId, notes);
    res.json({ ok: true, length: notes.length });
  } catch (error) {
    next(error);
  }
});

/** Renders the fallback voicemail greeting again, after a name change for example. */
router.post('/hotels/:hotelId/fallback-greeting', async (req, res, next) => {
  try {
    res.json({ path: await renderFallbackGreeting(req.params.hotelId) });
  } catch (error) {
    next(error);
  }
});

/** The weekly concierge report, for the dashboard and the Monday email. */
router.get('/hotels/:hotelId/digest', async (req, res, next) => {
  try {
    const weekStart = new Date(`${req.query.weekStart}T00:00:00Z`);
    if (Number.isNaN(weekStart.getTime())) {
      res.status(400).json({ error: 'weekStart must be a date such as 2026-10-12' });
      return;
    }
    res.json({ digest: await buildWeeklyDigest(req.params.hotelId, weekStart) });
  } catch (error) {
    next(error);
  }
});

function requireAdminToken(req, res, next) {
  const given = Buffer.from(String(req.get('authorization') ?? '').replace(/^Bearer /, ''));
  const expected = Buffer.from(String(config.adminToken ?? ''));
  if (expected.length === 0 || given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  next();
}

module.exports = router;
