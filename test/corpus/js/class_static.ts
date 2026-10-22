// Case: class_static
// Tests: a static class property read as ClassName.X, an instance property assigned in the
// constructor (this.persona), and a client held in a class field.
// Expected: SPEC 5 resolves ClassName.X assigned a literal in the class body. this.persona is set
// in the constructor, not in the class body, so it is dynamic. "essay" is a placeholder.
import OpenAI from 'openai';

export class EssayReviewer {
  static SYSTEM = 'You review essays for clarity.';
  private persona: string;
  private client = new OpenAI();

  constructor() {
    this.persona = 'Be encouraging.';
  }

  async review(essay: string) {
    return this.client.responses.create({
      model: 'gpt-5',
      instructions: EssayReviewer.SYSTEM + ' ' + this.persona,
      input: essay,
    });
  }
}
