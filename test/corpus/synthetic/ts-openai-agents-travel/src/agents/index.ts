import { Agent, type RunContext } from '@openai/agents';
import { RECOMMENDED_PROMPT_PREFIX } from '@openai/agents-core/extensions';
import { z } from 'zod';
import { BOOKING_INSTRUCTIONS, REFUNDS_INSTRUCTIONS } from './instructions.js';
import { changeBooking, lookupBooking, startRefund } from './tools.js';

export interface TravelerContext {
  sessionId: string;
  travelerName?: string;
}

export const bookingAgent = new Agent<TravelerContext>({
  name: 'Booking assistant',
  handoffDescription: 'Changes dates, seats, rooms and traveler names on an existing booking.',
  instructions: (runContext: RunContext<TravelerContext>) =>
    `${BOOKING_INSTRUCTIONS}\n\nYou are speaking with ${runContext.context.travelerName ?? 'a traveler who has not given their name'}.`,
  tools: [lookupBooking, changeBooking],
  model: 'gpt-4.1',
});

const RefundDecision = z.object({
  eligible: z.boolean(),
  rule: z.string(),
  messageToTraveler: z.string(),
});

export const refundsAgent = Agent.create({
  name: 'Refunds assistant',
  handoffDescription: 'Explains refund rules and starts refunds for cancelled trips.',
  instructions: REFUNDS_INSTRUCTIONS,
  tools: [lookupBooking, startRefund],
  outputType: RefundDecision,
  model: 'gpt-4.1-mini',
});

export const triageAgent = new Agent<TravelerContext>({
  name: 'Front desk',
  instructions: `${RECOMMENDED_PROMPT_PREFIX}
You are the front desk of Wayfarer Desk, a small travel agency. Travelers write to you about trips they have already booked with us.

Answer simple questions yourself: office hours, what a booking includes, and which documents to bring.
Hand off to the booking assistant when the traveler wants to change a date, a seat, a room or a name.
Hand off to the refunds assistant when a trip was cancelled or the traveler asks for money back.
Never guess a booking detail. Look it up with lookup_booking, using the reference the traveler gives you.`,
  handoffs: [bookingAgent, refundsAgent],
  tools: [lookupBooking],
  model: 'gpt-4.1-mini',
});
