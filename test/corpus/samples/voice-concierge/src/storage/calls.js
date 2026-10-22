'use strict';

const db = require('./db');

// Fields the app may update, and their columns.
const COLUMNS = {
  status: 'status',
  durationSeconds: 'duration_seconds',
  recordingUrl: 'recording_url',
  transcript: 'transcript',
  summary: 'summary',
  crmNote: 'crm_note',
  followUpDraft: 'follow_up_draft',
  escalation: 'escalation',
  transferred: 'transferred',
  roomNumber: 'room_number',
  processedAt: 'processed_at',
};

// Post-call steps and the call field each one fills.
const STEP_FIELDS = {
  transcript: 'transcript',
  summary: 'summary',
  crm_note: 'crmNote',
  follow_up_draft: 'followUpDraft',
};

function toCall(row) {
  return {
    callSid: row.call_sid,
    hotelId: row.hotel_id,
    guestId: row.guest_id,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    from: row.from_number,
    language: row.language,
    status: row.status,
    startedAt: row.started_at,
    durationSeconds: row.duration_seconds,
    recordingUrl: row.recording_url,
    transcript: row.transcript,
    summary: row.summary,
    crmNote: row.crm_note,
    followUpDraft: row.follow_up_draft,
    escalation: row.escalation,
    transferred: row.transferred,
    roomNumber: row.room_number,
    turns: row.turns ?? [],
    actions: row.actions ?? [],
    processedAt: row.processed_at,
  };
}

/**
 * Records a new call when its media stream starts.
 * @param {{ callSid: string, hotelId: string, from: string, guestId: string|null, language: string }} call
 */
async function create({ callSid, hotelId, from, guestId, language }) {
  await db.query(
    `INSERT INTO calls (call_sid, hotel_id, from_number, guest_id, language, status, started_at)
     VALUES ($1, $2, $3, $4, $5, 'in-progress', now())
     ON CONFLICT (call_sid) DO NOTHING`,
    [callSid, hotelId, from, guestId, language],
  );
}

/**
 * A call with its guest's name and email. Throws when it does not exist.
 * @param {string} callSid
 * @returns {Promise<object>}
 */
async function get(callSid) {
  const { rows } = await db.query(
    `SELECT c.*, concat_ws(' ', g.first_name, g.last_name) AS guest_name, g.email AS guest_email
       FROM calls c
       LEFT JOIN guests g ON g.id = c.guest_id
      WHERE c.call_sid = $1`,
    [callSid],
  );
  if (rows.length === 0) throw new Error(`Unknown call ${callSid}`);
  return toCall(rows[0]);
}

/**
 * Updates some of a call's fields (see COLUMNS). Unknown fields are ignored.
 * @param {string} callSid
 * @param {object} fields
 */
async function update(callSid, fields) {
  const entries = Object.entries(fields).filter(([key]) => key in COLUMNS);
  if (entries.length === 0) return;
  const assignments = entries.map(([key], index) => `${COLUMNS[key]} = $${index + 2}`).join(', ');
  await db.query(`UPDATE calls SET ${assignments} WHERE call_sid = $1`, [callSid, ...entries.map(([, value]) => value)]);
}

/**
 * Saves where the recording is once Twilio has finished it.
 * @param {string} callSid
 * @param {{ recordingUrl: string, durationSeconds: number }} recording
 */
async function setRecording(callSid, { recordingUrl, durationSeconds }) {
  await update(callSid, { recordingUrl, durationSeconds });
}

/**
 * Appends one transcribed turn of the live conversation.
 * @param {string} callSid
 * @param {{ speaker: 'guest'|'concierge', text: string, at: string }} turn
 */
async function appendTurn(callSid, turn) {
  await db.query("UPDATE calls SET turns = coalesce(turns, '[]'::jsonb) || $2::jsonb WHERE call_sid = $1", [callSid, JSON.stringify([turn])]);
}

/**
 * Records something the concierge did for the caller (a housekeeping ticket, a booking).
 * @param {string} callSid
 * @param {object} action
 */
async function addAction(callSid, action) {
  await db.query("UPDATE calls SET actions = coalesce(actions, '[]'::jsonb) || $2::jsonb WHERE call_sid = $1", [callSid, JSON.stringify([action])]);
}

/**
 * The post-call steps whose output is already saved, so a retried job can skip them.
 * @param {string} callSid
 * @returns {Promise<Set<string>>}
 */
async function completedSteps(callSid) {
  const call = await get(callSid);
  const done = new Set();
  for (const [step, field] of Object.entries(STEP_FIELDS)) {
    if (call[field] !== null && call[field] !== undefined) done.add(step);
  }
  return done;
}

/**
 * The calls a hotel received in the seven days from weekStart.
 * @param {string} hotelId
 * @param {Date} weekStart
 * @returns {Promise<object[]>}
 */
async function listForWeek(hotelId, weekStart) {
  const { rows } = await db.query(
    `SELECT * FROM calls
      WHERE hotel_id = $1 AND started_at >= $2 AND started_at < $2::timestamptz + interval '7 days'
      ORDER BY started_at`,
    [hotelId, weekStart],
  );
  return rows.map(toCall);
}

module.exports = { create, get, update, setRecording, appendTurn, addAction, completedSteps, listForWeek };
