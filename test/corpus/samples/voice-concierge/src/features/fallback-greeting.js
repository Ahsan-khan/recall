'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const config = require('../config');
const hotels = require('../storage/hotels');
const experiments = require('../services/experiments');
const { getOpenAI } = require('../ai/client');

// Two delivery styles under test (experiment "fallback-greeting-delivery"): does a brighter
// greeting keep more callers on the line until they leave a message?
const CALM_DELIVERY = 'Speak like a calm night manager: unhurried, low and reassuring, with a short pause after the hotel name.';
const BRIGHT_DELIVERY = 'Speak like a friendly host welcoming someone at the door: bright and warm, at an easy pace, smiling through the words.';

/**
 * Renders a hotel's fallback voicemail greeting, the message callers hear when the concierge line
 * is busy or switched off, and saves it in the media folder.
 * @param {string} hotelId
 * @returns {Promise<string>} the public path of the WAV file
 */
async function renderFallbackGreeting(hotelId) {
  const hotel = await hotels.findById(hotelId);
  const variant = await experiments.variantFor('fallback-greeting-delivery', hotel.id);
  const deliveryStyle = variant === 'bright' ? BRIGHT_DELIVERY : CALM_DELIVERY;

  const speech = await getOpenAI().audio.speech.create({
    model: config.models.speech,
    voice: config.realtime.voice,
    input: `Thank you for calling ${hotel.name}. Our concierge line is busy right now. After the tone, please leave your name, your room number if you are staying with us, and how we can help, and we will call you back within fifteen minutes.`,
    instructions: deliveryStyle + ' ' + config.promptFragments.brandVoice,
    response_format: 'wav',
  });

  const fileName = `fallback-${hotel.id}-${variant}.wav`;
  await fs.mkdir(config.mediaDir, { recursive: true });
  await fs.writeFile(path.join(config.mediaDir, fileName), Buffer.from(await speech.arrayBuffer()));
  await hotels.update(hotel.id, { fallbackGreetingPath: `/media/${fileName}` });
  return `/media/${fileName}`;
}

module.exports = { renderFallbackGreeting };
