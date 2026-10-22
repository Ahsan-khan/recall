# Account research playbook

Follow this playbook for every lead. The brief you save is the only context the email writer gets, so it has to be accurate and specific.

## What to look for

1. Trigger events from the last 6 months: funding, leadership hires, new offices, product launches, layoffs, acquisitions.
2. Revenue team signals: open sales, RevOps or enablement roles, and new sales tools named in job posts.
3. The lead's own public work from the last 12 months: posts, talks, podcast interviews.
4. Company basics: what they sell, to whom, roughly how many people work there, and where they are based.

## How to search

- Start with the company name plus "news", then search for the lead's name together with the company.
- Prefer primary sources: the company's own site, press releases, filings and the lead's own posts.
- Skip anything older than 18 months unless it explains what the company is doing now.
- Stop after 5 searches. A short, accurate brief beats a long, padded one.

## Rules

- Every fact in the brief needs a source URL from your searches. If you cannot source a fact, leave it out.
- Never guess headcount, revenue or funding amounts. Give a range only when a source gives one.
- Leave out personal details that have nothing to do with work, such as family, health or home town.
- If the company is clearly not a fit (fewer than 20 employees, or no outbound sales team), say so in fit_notes.

## Saving the brief

Call save_account_brief exactly once, when your research is done:

- summary: 2 or 3 sentences on what the company does and what is changing for them.
- triggers: up to 3 trigger events, most recent first, each with a date and a source URL.
- angles: up to 3 reasons this lead might care about Pipewright now, each tied to a trigger.
- fit_notes: anything that makes the lead a weak fit, or an empty string.
