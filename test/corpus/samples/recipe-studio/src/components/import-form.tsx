'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

type ImportState = { kind: 'idle' } | { kind: 'working'; step: string } | { kind: 'failed'; message: string };

const STEP_LABELS: Record<string, string> = {
  queued: 'Starting',
  page_fetched: 'Reading the page',
  extracted: 'Converting the amounts to your units',
  units_converted: 'Writing the intro',
  intro_written: 'Saving your recipe',
};

const POLL_EVERY_MS = 1500;

/** Paste a recipe link and follow the import step by step until the new card is ready. */
export function ImportRecipeForm() {
  const router = useRouter();
  const [url, setUrl] = useState('');
  const [state, setState] = useState<ImportState>({ kind: 'idle' });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ kind: 'working', step: STEP_LABELS.queued });
    const response = await fetch('/api/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const body = await response.json();
    if (!response.ok) {
      setState({ kind: 'failed', message: body.error });
      return;
    }
    await followImport(body.jobId);
  }

  async function followImport(jobId: string) {
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, POLL_EVERY_MS));
      const job = await fetch(`/api/import?job=${encodeURIComponent(jobId)}`).then((res) => res.json());
      if (job.status === 'done') {
        setUrl('');
        setState({ kind: 'idle' });
        router.refresh();
        return;
      }
      if (job.status === 'failed') {
        setState({ kind: 'failed', message: job.error });
        return;
      }
      setState({ kind: 'working', step: STEP_LABELS[job.status] ?? 'Working' });
    }
  }

  const working = state.kind === 'working';
  return (
    <form onSubmit={onSubmit} className="import-form">
      <label htmlFor="recipe-url">Recipe link</label>
      <input
        id="recipe-url"
        type="url"
        required
        placeholder="https://"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        disabled={working}
      />
      <button type="submit" disabled={working}>
        Import
      </button>
      {state.kind === 'working' && <p role="status">{state.step}…</p>}
      {state.kind === 'failed' && <p role="alert">{state.message}</p>}
    </form>
  );
}
