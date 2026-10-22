// Case: openai_audio
// Tests: audio.transcriptions.create({ prompt }) and audio.speech.create({ input, instructions }).
// Expected: the transcription prompt is one part. For speech, instructions come first (SPEC 2),
// then the input text. The file stream is not prompt text.
import fs from 'node:fs';
import OpenAI from 'openai';

const openai = new OpenAI();

export async function transcribeMeeting() {
  return openai.audio.transcriptions.create({
    file: fs.createReadStream('meeting.mp3'),
    model: 'gpt-4o-transcribe',
    prompt: 'The speakers discuss Kubernetes, Helm and Argo CD.',
  });
}

export async function speakShippingUpdate() {
  return openai.audio.speech.create({
    model: 'gpt-4o-mini-tts',
    voice: 'coral',
    input: 'Your order has shipped and will arrive on Friday.',
    instructions: 'Speak in a cheerful, upbeat tone.',
  });
}
