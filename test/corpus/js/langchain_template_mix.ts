// Case: langchain_template_mix
// Tests: a LangChain template written as a JS template literal that mixes a code placeholder
// ${LANGUAGE} with a LangChain variable {question}.
// Expected: ${LANGUAGE} is a template-literal placeholder (always a placeholder, SPEC 5); {question}
// in the literal text is a LangChain template variable, so it is a template-var placeholder. The
// part is a user message (ChatPromptTemplate.fromTemplate holds one human message).
import { ChatPromptTemplate } from '@langchain/core/prompts';

const LANGUAGE = 'Spanish';

export const answerInLanguagePrompt = ChatPromptTemplate.fromTemplate(`Answer in ${LANGUAGE}: {question}`);
