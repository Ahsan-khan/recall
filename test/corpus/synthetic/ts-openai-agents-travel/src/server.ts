import express from 'express';
import { config } from './config.js';
import { query, type BookingRow } from './db.js';
import { answerTraveler } from './chat.js';
import { draftItinerary } from './itinerary.js';
import { refreshCityGuides } from './guides.js';

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/bookings/:reference', (req, res) => {
  const [booking] = query<BookingRow>('SELECT * FROM bookings WHERE reference = ?', req.params.reference.toUpperCase());
  if (!booking) {
    res.status(404).json({ error: 'No booking with that reference.' });
    return;
  }
  res.json(booking);
});

app.post('/chat', async (req, res) => {
  const reply = await answerTraveler(req.body.sessionId, req.body.message);
  res.json({ reply });
});

app.post('/trips/:id/itinerary', async (req, res) => {
  const itinerary = await draftItinerary(req.params.id);
  res.json({ itinerary });
});

setInterval(() => {
  refreshCityGuides(config.guidesDir).catch((error) => console.error('guide refresh failed', error));
}, config.guideRefreshHours * 60 * 60 * 1000);

app.listen(config.port, () => {
  console.log(`Wayfarer Desk listening on ${config.port}`);
});
