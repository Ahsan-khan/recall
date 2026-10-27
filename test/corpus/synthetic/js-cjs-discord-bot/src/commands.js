'use strict';

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('summarize')
    .setDescription('Summarize this thread for the moderators.')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
  new SlashCommandBuilder()
    .setName('patchnotes')
    .setDescription('Draft player-facing patch notes from the merged changes.')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('Show the warnings a member has received.')
    .addUserOption((option) => option.setName('member').setDescription('The member').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),
].map((command) => command.toJSON());

module.exports = { commands };
