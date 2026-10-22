/**
 * Pipewright's shared prompt library. Every prompt that more than one app sends lives here, so a
 * change to the brand voice or the compliance rules reaches every email the product writes.
 *
 * Prompts that only one feature uses stay next to that feature (see README, "Where prompts live").
 */
export * from './compliance';
export * from './follow-up';
export * from './outbound';
export * from './tone';
