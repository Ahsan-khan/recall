import { Mastra } from '@mastra/core/mastra';
import { locationScout, captionWriter } from './agents';

export const mastra = new Mastra({
  agents: { locationScout, captionWriter },
});
