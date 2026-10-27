'use strict';

const { CohereClientV2 } = require('cohere-ai');
const { WELCOME_PREAMBLE } = require('./prompts');

const cohere = new CohereClientV2({ token: process.env.COHERE_API_KEY });

/**
 * A welcome line for a member who just joined.
 * @param {import('discord.js').GuildMember} member
 */
async function welcomeMember(member) {
  const response = await cohere.chat({
    model: 'command-r-08-2024',
    messages: [
      { role: 'system', content: WELCOME_PREAMBLE },
      {
        role: 'user',
        content: `Write the welcome for ${member.displayName}. They joined ${member.guild.name}, which now has ${member.guild.memberCount} members.`,
      },
    ],
  });
  return response.message.content[0].text;
}

/** The daily reminder posted in #rules. */
async function rulesReminder() {
  const response = await cohere.chat({
    model: 'command-r-08-2024',
    messages: [
      {
        role: 'user',
        content: 'Write a two-line reminder of the server rules for the #rules channel: be kind, no spoilers outside #spoilers, and report problems with /report. Vary the wording from day to day.',
      },
    ],
  });
  return response.message.content[0].text;
}

module.exports = { welcomeMember, rulesReminder };
