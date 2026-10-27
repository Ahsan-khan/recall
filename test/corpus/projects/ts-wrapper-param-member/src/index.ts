import { handleAsk } from './handlers/ask';

export default {
  async fetch(request: Request, env: { PRODUCT: string }) {
    return handleAsk(env, 'How do I reset my password?');
  },
};
