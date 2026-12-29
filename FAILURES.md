# What broke, and the fix

All of this comes from real runs on 2026-12-29.

## 1. The validator agreed with almost everything

**Symptom.** The first run confirmed 13 of 15 findings. One said a "Road to Ironman Challenge Roth 2026" link was out of date because the race was over.

**Cause.** The page never says when the race took place. The auditor used outside knowledge, and the validator repeated it. The validator only had to return `confirmed` and a reason, so nothing made it show evidence.

**Fix** (`src/validate.ts`). The validator must now return an exact `proof` quote and say whether it used `outsideFacts`, before its verdict. Code checks that proof as a backstop.

**Did it hold?** Yes for this case: the validator rejected the Roth claim in both full runs that followed. The code backstop rejected nothing in those two runs, so the credit goes to the stricter questions, not to the backstop.

## 2. The backstop rejected true findings

**Symptom.** `npm run eval` plants true and false claims. Every false claim was rejected, but only 6 of 12 verdicts on true claims were right.

**Cause.** The validator is shown the HTML around each quote, and it often gave HTML as its proof, such as `<td>Total stations</td><td>9</td>`. Code searched only the visible text, so it threw out valid proof. Each side was right by its own rules. The handoff between them was wrong.

**Fix.** `hasProof` in `src/extract.ts` also accepts HTML that is really on the page, but never script content. The prompt now also says that something that looks like a button, with no link and no sign of a click handler, is a real problem.

**Did it hold?** The next eval got 12 of 12 true and 18 of 18 false verdicts right.

## 3. A half-finished run replaced a good report

**Symptom.** One run hit a usage limit, 10 agent steps failed, and the partial result still overwrote `docs/`.

**Fix.** If more than 10% of the sampled pages fail, the run stops with an error and leaves `docs/` alone (`src/main.ts`).

## 4. A broken link that was not broken

**Symptom.** The link check reported `/cdn-cgi/l/email-protection` as HTTP 404.

**Cause.** Cloudflare replaces email addresses with that link, and a script restores them in the browser.

**Fix.** `src/crawl.ts` skips `/cdn-cgi/`, and `src/extract.ts` shows the hidden address as `(email address)`. Both have tests.
