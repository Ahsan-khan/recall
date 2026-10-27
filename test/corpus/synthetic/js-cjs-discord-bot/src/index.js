'use strict';

require('dotenv').config();
const { Client, Events, GatewayIntentBits, Partials } = require('discord.js');
const config = require('./config');
const warnings = require('./warnings');
const { commands } = require('./commands');
const { answerQuestion } = require('./ai/openai');
const { summarizeThread, draftPatchNotes } = require('./ai/bedrock');
const { checkMessage } = require('./ai/mistral');
const { welcomeMember, rulesReminder } = require('./welcome');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

const DAY_MS = 24 * 60 * 60 * 1000;

client.once(Events.ClientReady, async (ready) => {
  await ready.application.commands.set(commands);
  console.log(`Logged in as ${ready.user.tag}`);
  setInterval(async () => {
    const rules = await client.channels.fetch(config.rulesChannelId);
    await rules.send(await rulesReminder());
  }, DAY_MS);
});

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.guild) return;

  const verdict = await checkMessage(message.content);
  if (verdict === 'REMOVE') {
    await message.delete();
    const count = warnings.add(message.author.id, 'Message removed by the moderation check.');
    await message.channel.send(`${message.author}, a message of yours was removed. That is warning ${count}.`);
    return;
  }
  if (verdict === 'REVIEW') {
    const modLog = await client.channels.fetch(config.modLogChannelId);
    await modLog.send(`Flagged for review: ${message.url}`);
  }

  if (message.content.startsWith(`${config.prefix}ask `)) {
    await message.channel.sendTyping();
    const answer = await answerQuestion(
      message.content.slice(config.prefix.length + 4).trim(),
      message.member?.displayName ?? message.author.username,
    );
    await message.reply(answer);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'summarize') {
    if (!interaction.channel?.isThread()) {
      await interaction.reply({ content: 'Use this inside a thread.', ephemeral: true });
      return;
    }
    await interaction.deferReply({ ephemeral: true });
    const summary = await summarizeThread(interaction.channel);
    await interaction.editReply(summary);
  } else if (interaction.commandName === 'patchnotes') {
    await interaction.deferReply();
    const notes = await draftPatchNotes();
    await interaction.editReply(notes.slice(0, 2000));
  } else if (interaction.commandName === 'warnings') {
    const user = interaction.options.getUser('member', true);
    const list = warnings.list(user.id);
    const lines = list.map((w, i) => `${i + 1}. ${w.reason} (${w.at.slice(0, 10)})`);
    await interaction.reply({ content: lines.join('\n') || 'No warnings.', ephemeral: true });
  }
});

client.on(Events.GuildMemberAdd, async (member) => {
  const channel = member.guild.systemChannel;
  if (!channel) return;
  const text = await welcomeMember(member);
  await channel.send(text);
});

client.login(process.env.DISCORD_TOKEN);
