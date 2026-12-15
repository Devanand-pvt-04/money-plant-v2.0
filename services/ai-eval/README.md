# AI model test

Scores the hosted AI runner (decision 0047) on a fixed set of made-up Indian
shops the dictionary doesn't know, using the runner's own prompts, schemas
and checks. Ported from v1's PC worker eval (decision 0012). Run it before a
prompt, schema or model change ships (decision 0051), and paste the summary
into the PR.

```sh
# Keys in services/ai-eval/.env (git ignores it) or the environment:
#   GROQ_API_KEY=...                     optional GROQ_MODEL=...
#   CLOUDFLARE_AI_ACCOUNT_ID=...  CLOUDFLARE_AI_TOKEN=...   optional CLOUDFLARE_AI_MODEL=...
pnpm --filter @money-plant/ai-eval eval                     # both services
pnpm --filter @money-plant/ai-eval eval -- --service groq   # one
pnpm --filter @money-plant/ai-eval eval -- --review         # month review write-ups on a made-up month
pnpm --filter @money-plant/ai-eval eval -- --explain        # "What is this?" (AI-3) on cryptic payees
pnpm --filter @money-plant/ai-eval eval -- --draft          # "Type it" (AI-1) on typed lines
pnpm --filter @money-plant/ai-eval eval -- --ask            # "Ask your money" (AI-2) on questions
```

Use the same keys as the Supabase edge function secrets. A run takes about 4
requests per service from the day's free allowance. No one's data is sent.

`--explain` scores "What is this?" (AI-3) on 12 made-up cryptic payees: "Right" counts a sure answer in the right parent, or "Not sure" for a payee nobody could place; "Sure but wrong" is the costly mistake. It uses 12 requests per service.

`--draft` scores "Type it" (AI-1) on 10 made-up typed lines, masked as the phone sends them: "All right" needs the amount, category parent, date and who paid all right; "A field filled wrong" counts drafts with a wrong (not empty) field, which the user must notice. It uses 10 requests per service.

`--ask` scores "Ask your money" (AI-2) on 10 made-up questions, masked as the phone sends them: "All right" needs every field the case checks (dates, category parent, shop words, what to work out, grouping, people, accounts, amount); "Knew what to refuse" counts questions about something other than the user's entries answered as such, and the rest not. Festival dates may be a few days off. It uses 10 requests per service.

The printed summary has no shop names. The full report, with each wrong
answer, goes to `eval-data/`, which git ignores.

| Column | Meaning |
| --- | --- |
| Parent right | The answer's parent category matches (Food for Food > Groceries) |
| Applied (≥ 0.8) | Answers confident enough that the app files them without asking |
| Applied but wrong | Of those, the share in the wrong parent: the costly mistake |

v1's qwen2.5:7b scored 84% parent right with 6% of applied answers wrong on
this set (decision 0012). Each new AI job (decision 0051: draft entry, ask,
explain) adds its own cases here in the PR that adds the job.
