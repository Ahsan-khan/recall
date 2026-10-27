'use strict';

const fs = require('fs');
const { BedrockRuntimeClient, ConverseCommand, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
const config = require('../config');
const prompts = require('../prompts');

const bedrock = new BedrockRuntimeClient({ region: config.awsRegion });

/**
 * Summarizes the last 100 messages of a thread for the moderators.
 * @param {import('discord.js').ThreadChannel} channel
 */
async function summarizeThread(channel) {
  const fetched = await channel.messages.fetch({ limit: 100 });
  const transcript = [...fetched.values()]
    .reverse()
    .map((m) => `${m.member?.displayName ?? m.author.username}: ${m.content}`)
    .join('\n');

  const response = await bedrock.send(
    new ConverseCommand({
      modelId: 'anthropic.claude-3-5-haiku-20241022-v1:0',
      system: [{ text: prompts.SUMMARY_SYSTEM }],
      messages: [
        { role: 'user', content: [{ text: 'Thread transcript, oldest message first:\n\n' + transcript }] },
      ],
      inferenceConfig: { maxTokens: 600, temperature: 0.2 },
    }),
  );
  return response.output.message.content[0].text;
}

/** Drafts patch notes from the merged-changes file the release pipeline writes. */
async function draftPatchNotes() {
  const changes = fs.readFileSync(config.changesFile, 'utf8').split('\n').filter(Boolean);
  const response = await bedrock.send(
    new InvokeModelCommand({
      modelId: 'anthropic.claude-3-5-sonnet-20240620-v1:0',
      contentType: 'application/json',
      accept: 'application/json',
      body: JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 1500,
        system: prompts.PATCH_NOTES_SYSTEM,
        messages: [{ role: 'user', content: 'Merged changes since the last patch:\n' + changes.map((c) => '- ' + c).join('\n') }],
      }),
    }),
  );
  const payload = JSON.parse(new TextDecoder().decode(response.body));
  return payload.content[0].text;
}

module.exports = { summarizeThread, draftPatchNotes };
