import { config } from '../config.js';
import { saveNote, type CallRecording } from '../db.js';
import { client } from '../lib/openai.js';
import { CALL_NOTES_INSTRUCTIONS } from '../prompts.js';

/**
 * Writes CRM notes for a recorded call and saves them on the contact.
 * @param recording the call, with its transcript
 * @returns the notes
 */
export async function writeCallNotes(recording: CallRecording): Promise<string> {
  const response = await client.responses.create({
    model: config.models.notes,
    instructions: CALL_NOTES_INSTRUCTIONS,
    input: `Call with ${recording.contactName} on ${recording.date}.\n\nTranscript:\n${recording.transcript}`,
  });
  await saveNote(recording.contactId, response.output_text);
  return response.output_text;
}
