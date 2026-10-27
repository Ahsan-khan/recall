import { tool } from '@langchain/core/tools';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { ChatOpenAI } from '@langchain/openai';
import { z } from 'zod';
import { leaseForUnit, workOrders } from './db';

const llm = new ChatOpenAI({ model: 'gpt-5', temperature: 0 });

const lookupLease = tool(
  async ({ unit }) => {
    const lease = leaseForUnit(unit);
    return lease ? JSON.stringify(lease) : `No lease found for unit ${unit}.`;
  },
  {
    name: 'lookup_lease',
    description: 'Look up the lease for a unit: tenant, end date and pet policy.',
    schema: z.object({ unit: z.string().describe('The unit number, for example 4B') }),
  },
);

const createWorkOrder = tool(
  async ({ unit, description, urgent }) => `Work order ${workOrders.create(unit, description, urgent)} opened.`,
  {
    name: 'create_work_order',
    description: 'Open a maintenance work order for a unit.',
    schema: z.object({ unit: z.string(), description: z.string(), urgent: z.boolean() }),
  },
);

export const supportAgent = createReactAgent({
  llm,
  tools: [lookupLease, createWorkOrder],
  prompt: `You are Brightdesk's assistant for property managers. You can look up leases and open maintenance work orders.
Before opening a work order, check the lease for the unit so the order names the right tenant.
Mark a work order urgent only for leaks, no heat, no water, broken locks or anything unsafe.
Never change rent, deposits or lease dates; tell the manager to do that in the Leases screen.`,
});

export async function askAgent(question: string) {
  const result = await supportAgent.invoke({ messages: [{ role: 'user', content: question }] });
  return result.messages[result.messages.length - 1]?.content ?? '';
}
