'use strict';

const { OpenAI } = require('openai');
const { SYSTEM } = require('../prompts');
const faq = require('../faq');

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

/**
 * Answers a member's question from the FAQ.
 * @param {string} question
 * @param {string} askedBy the member's display name
 */
async function answerQuestion(question, askedBy) {
  const entries = faq.search(question, 4);
  const completion = await openai.chat.completions.create({
    model: 'gpt-4.1-mini',
    temperature: 0.3,
    messages: [
      { role: 'system', content: SYSTEM },
      { role: 'system', content: 'FAQ entries:\n' + entries.map((e) => `Q: ${e.question}\nA: ${e.answer}`).join('\n\n') },
      { role: 'user', content: `${askedBy} asks: ${question}` },
    ],
  });
  return completion.choices[0].message.content;
}

module.exports = { answerQuestion };
