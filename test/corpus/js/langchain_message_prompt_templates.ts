// Case: langchain_message_prompt_templates
// Tests: SystemMessagePromptTemplate.fromTemplate and HumanMessagePromptTemplate.fromTemplate.
// Expected: one call site each (role system / user, slot arg0); {domain} and {concept} are
// template-var placeholders.
import { HumanMessagePromptTemplate, SystemMessagePromptTemplate } from '@langchain/core/prompts';

export const expertSystemTemplate = SystemMessagePromptTemplate.fromTemplate('You are an expert in {domain}.');
export const explainHumanTemplate = HumanMessagePromptTemplate.fromTemplate('Explain {concept} simply.');
