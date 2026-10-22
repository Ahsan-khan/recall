// Case: class_param_props
// Tests: members set when the object is made: a TypeScript parameter property with a default, a
// field that the constructor may replace with Object.assign(this, opts), and a field nothing
// replaces, for comparison.
// Expected: SPEC 5 reads class members assigned a literal in the class body. this.system is set
// from the constructor's argument (the default is used only when none is passed), and
// Object.assign(this, opts) may set any member, so both are dynamic; this.footer is exact.
import OpenAI from 'openai';

const client = new OpenAI();

export class ParamBot {
  constructor(private system: string = 'Default system.') {}

  ask(q: string) {
    return client.responses.create({ model: 'gpt-5', instructions: this.system, input: q });
  }
}

export class AssignBot {
  tone = 'Be warm.';

  constructor(opts: object) {
    Object.assign(this, opts);
  }

  ask(q: string) {
    return client.responses.create({ model: 'gpt-5', instructions: this.tone, input: q });
  }
}

export class PlainBot {
  footer = 'Thanks.';

  ask(q: string) {
    return client.responses.create({ model: 'gpt-5', instructions: this.footer, input: q });
  }
}
