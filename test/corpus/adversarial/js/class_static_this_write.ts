// Case: class_static_this_write
// Tests: a static field changed by a static method through `this` (this.PERSONA = ...), next to a
// static changed through the class name inside a static method (Notes.STYLE = ...), and a static
// that nothing changes.
// Expected: SPEC 5 ("assigned in more than one place" is dynamic): inside a static method `this` is
// the class, so this.PERSONA = ... is a second assignment of Notes.PERSONA, exactly like
// Notes.STYLE = .... Both are dynamic; Notes.FORMAT stays text. "transcript" is a placeholder.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

class Notes {
  static PERSONA = 'You take meeting notes.';
  static STYLE = 'Use bullet points.';
  static FORMAT = 'End with action items.';

  static makeFormal() {
    this.PERSONA = 'You take formal minutes.';
    Notes.STYLE = 'Use numbered paragraphs.';
  }
}

export async function takeNotes(transcript: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 600,
    system: Notes.PERSONA + ' ' + Notes.STYLE + ' ' + Notes.FORMAT,
    messages: [{ role: 'user', content: transcript }],
  });
}

export const formal = () => Notes.makeFormal();
