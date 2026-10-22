// Case: llamaindex_prompts
// Tests: LlamaIndex.TS new PromptTemplate({ template }) imported from 'llamaindex' (not LangChain's
// class of the same name), and the systemPrompt option of new ContextChatEngine({ ... }).
// Expected: SPEC 3 (LlamaIndex): the template is a framework template, so {context} and {query} are
// template-var placeholders and each "\n" escape is a real newline (role and slot "template"). The
// chat engine's systemPrompt is one system part. The retriever is not prompt text.
import { ContextChatEngine, PromptTemplate, VectorStoreIndex } from 'llamaindex';

export const qaPrompt = new PromptTemplate({
  template: 'Context:\n{context}\nAnswer the question: {query}\n',
  templateVars: ['context', 'query'],
});

export function billingEngine(index: VectorStoreIndex) {
  return new ContextChatEngine({
    retriever: index.asRetriever(),
    systemPrompt: 'You answer billing questions only.',
  });
}
