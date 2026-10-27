'use strict';

module.exports = {
  prefix: process.env.BOT_PREFIX || '!',
  rulesChannelId: process.env.RULES_CHANNEL_ID,
  modLogChannelId: process.env.MODLOG_CHANNEL_ID,
  faqFile: process.env.FAQ_FILE || 'data/faq.json',
  warningsFile: process.env.WARNINGS_FILE || 'data/warnings.json',
  changesFile: process.env.CHANGES_FILE || 'data/merged-changes.txt',
  awsRegion: process.env.AWS_REGION || 'us-east-1',
};
