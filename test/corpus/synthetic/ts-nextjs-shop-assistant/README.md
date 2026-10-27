# Larkspur Shop Assistant

The chat assistant and product tools for the Larkspur Outdoor web shop, built with Next.js (App Router) and the Vercel AI SDK.

## What it does

- **Chat** (`app/api/chat/route.ts`): a streaming shopping assistant that searches the catalog and looks up orders with tools.
- **Spec sheet import** (`app/api/products/extract/route.ts`): staff paste a supplier spec sheet and get a structured product record back.
- **Review summaries** (`app/api/reviews/[id]/route.ts`): three bullet points at the top of each product page, cached in the database.
- **Product questions** (`components/ProductQuestion.tsx`): a server action that answers one question about one product.

All prompts live in `lib/prompts.ts`.

## Running it

```sh
cp .env.example .env.local   # OPENAI_API_KEY, DATABASE_URL, STAFF_TOKEN
npm install
npm run db:push
npm run dev
```
