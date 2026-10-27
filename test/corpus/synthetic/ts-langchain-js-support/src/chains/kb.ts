import { StringOutputParser } from '@langchain/core/output_parsers';
import { ChatOpenAI } from '@langchain/openai';
import { recentTicketSubjects, searchArticles, type Article } from '../db';
import { kbSearchQueryPrompt } from '../prompts';

const rewriter = new ChatOpenAI({ model: 'gpt-5-mini', temperature: 0 });

const searchQueryChain = kbSearchQueryPrompt.pipe(rewriter).pipe(new StringOutputParser());

export async function findArticles(question: string): Promise<Article[]> {
  const query = await searchQueryChain.invoke({ question });
  return searchArticles(query.trim());
}

/** Weekly report for the docs team: questions tenants ask that the help center does not answer. */
export async function helpCenterGapReport(): Promise<string> {
  const subjects = recentTicketSubjects(7);
  const response = await rewriter.invoke(
    'Here are the subjects of last week\'s tenant tickets, one per line. List the five most common questions that a help-center article could answer, most frequent first, as a numbered list.\n\n' +
      subjects.join('\n'),
  );
  return String(response.content);
}
