'use client';

import { useState, type FormEvent } from 'react';
import { askAboutProduct } from '@/app/actions';

export function ProductQuestion({ productId }: { productId: string }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!question.trim()) return;
    setPending(true);
    try {
      setAnswer(await askAboutProduct(productId, question.trim()));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="product-question" onSubmit={handleSubmit}>
      <label htmlFor="product-question-input">Ask about this product</label>
      <input
        id="product-question-input"
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        placeholder="Will this fit a 30 cm sleeping pad?"
      />
      <button type="submit" disabled={pending}>
        {pending ? 'Asking...' : 'Ask'}
      </button>
      {answer && <p className="answer">{answer}</p>}
    </form>
  );
}
