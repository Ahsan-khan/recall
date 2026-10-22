// Case: langchain_templates
// Tests: ChatPromptTemplate.fromTemplate, PromptTemplate.fromTemplate and
// new PromptTemplate({ template, inputVariables }).
// Expected: ChatPromptTemplate.fromTemplate holds one human message, so its part has role "user";
// the PromptTemplate forms are string templates (role "template"). Slot arg0 for the positional
// string, slot "template" for the property. Every {name} is a template-var placeholder; "\n\n" is
// two real newlines.
import { ChatPromptTemplate, PromptTemplate } from '@langchain/core/prompts';

export const jokePrompt = ChatPromptTemplate.fromTemplate('Tell me a joke about {topic}.');

export const summaryPrompt = PromptTemplate.fromTemplate('Summarise in {nWords} words:\n\n{text}');

export const translatePrompt = new PromptTemplate({
  template: 'Translate to {language}: {sentence}',
  inputVariables: ['language', 'sentence'],
});
