// Case: method_wrapper
// Tests: a wrapper that is a class method (SupportBot.replyToCustomer) whose parameter reaches the
// prompt, called on an instance built in the same file.
// Expected: SPEC 5 (wrappers): bot.replyToCustomer('...') is a call of that method, so it is the
// call site, with the literal in place of the parameter; it is the method's only call, so the
// method's own call site is dropped. SupportBot.SYSTEM is a static class property.
import OpenAI from 'openai';

class SupportBot {
  static SYSTEM = 'You are the Acme support bot.';
  private client = new OpenAI();

  async replyToCustomer(customerMessage: string) {
    return this.client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        { role: 'system', content: SupportBot.SYSTEM },
        { role: 'user', content: customerMessage },
      ],
    });
  }
}

const bot = new SupportBot();
export const answer = bot.replyToCustomer('My invoice is wrong.');
