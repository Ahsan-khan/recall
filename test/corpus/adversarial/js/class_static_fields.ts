// Case: class_static_fields
// Tests: static class fields read as ClassName.X: a static readonly field, a static built from
// another static with `this` (inside a static initializer `this` is the class), an ES private
// static (#STYLE) read inside the class, a subclass that overrides one static and inherits
// another, and a static reassigned after the class body (Grader.RUBRIC = ...).
// Expected: SPEC 5 resolves ClassName.X assigned in the class body. ChemistryTutor.SYSTEM is the
// subclass's own value. ChemistryTutor.FULL is inherited: it was computed once, with this =
// BaseTutor, so it is BaseTutor's text, not one rebuilt from the subclass's SYSTEM.
// Grader.RUBRIC is assigned in two places, so it is dynamic. "answer", "essay" and "question" are
// placeholders; no function is called in the file.
import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic();

class BaseTutor {
  static readonly SYSTEM = 'You are a patient tutor.';
  static readonly FULL = this.SYSTEM + ' Explain each step.';
  static #STYLE = 'Use short sentences.';

  async explainStep(answer: string) {
    return client.messages.create({
      model: 'claude-sonnet-4-5',
      max_tokens: 400,
      system: BaseTutor.FULL + ' ' + BaseTutor.#STYLE,
      messages: [{ role: 'user', content: answer }],
    });
  }
}

class ChemistryTutor extends BaseTutor {
  static readonly SYSTEM = 'You are a chemistry tutor.';
}

export class Grader {
  static RUBRIC = 'Grade from 1 to 5.';
}
Grader.RUBRIC = 'Grade from 1 to 10.';

export async function gradeEssayStatic(essay: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 400,
    system: ChemistryTutor.SYSTEM + ' ' + Grader.RUBRIC,
    messages: [{ role: 'user', content: essay }],
  });
}

export async function chemistryIntroStatic(question: string) {
  return client.messages.create({
    model: 'claude-sonnet-4-5',
    max_tokens: 400,
    system: ChemistryTutor.FULL,
    messages: [{ role: 'user', content: question }],
  });
}
