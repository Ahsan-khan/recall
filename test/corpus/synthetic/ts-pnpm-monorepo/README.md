# Acme Dispatch

Scheduling and dispatch for heating, cooling and plumbing companies. This pnpm workspace holds:

| Folder | Package | What it is |
| --- | --- | --- |
| `apps/api` | `@acme/api` | Express API: job briefs for technicians, SMS reply drafts, the overdue-jobs digest (Anthropic SDK) |
| `apps/web` | `@acme/web` | Next.js site builder for customers' service pages (Vercel AI SDK) |
| `packages/prompts` | `@acme/prompts` | Every prompt both apps send, in one reviewed package |

Apps import prompts by package name (`import { JOB_SUMMARY_SYSTEM } from '@acme/prompts'`); pnpm links the workspace package, and its `exports` point straight at the TypeScript source.

```sh
pnpm install
pnpm dev
```
