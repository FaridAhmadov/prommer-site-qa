# prommer.net site QA pipeline

A multi-step agent workflow that finds content problems on [prommer.net](https://prommer.net), tries to disprove each one, and publishes only what survives. Unofficial, and not affiliated with the site owner.

**Result:** [live report](https://faridahmadov.github.io/prommer-site-qa/) (data: [docs/report.json](docs/report.json))

| Step | Runs on | Output, and what the next step gets |
|---|---|---|
| 1. Crawl | Code | Reads robots.txt and the sitemap, fetches every page, checks metadata and internal links. Passes text and links of a balanced page sample. |
| 2. Audit | Claude agent 1 | Reads one page. Returns up to 5 findings as JSON, each with an exact quote. |
| 3. Validate | Code, then Claude agent 2, then code | Fetches the page again. Code drops findings whose quote is missing. The agent tries to refute the rest, using the HTML around each quote. Code then checks the proof it gives. |
| 4. Publish | Code | Writes the report: confirmed findings, rejected findings with reasons, and any failed step. |

Agents run through headless Claude Code (`claude -p`) with no tools, no user settings and a JSON schema. Page text is untrusted, so an agent can only return data.

## Run it

Needs Node 22.18 or later and a signed-in [Claude Code](https://claude.com/claude-code) CLI.

```sh
npm ci
npm run qa               # 24 pages, about 90 seconds
npm run qa -- --pages 6
npm run eval             # planted true and false claims against the validator
npm run typecheck && npm run lint && npm test && npm run build
```

Raw output of each step goes to `runs/` (not committed).

## Limits

- Findings come from AI agents. Only some were also checked by hand, so treat them as leads to review.
- Pages are read without running JavaScript.
- 24 of 169 pages are audited by default. Code checks cover all of them.
- Results change from run to run, because the agents do not give identical answers each time.
- The eval is a small regression test: 6 false and 4 true claims on one fixture page, 3 runs each. The latest run got all 30 verdicts right. The validator prompt was improved with some of these cases in view, so this is not an independent accuracy score.
- If more than 10% of the sampled pages fail, the run stops with an error and keeps the last good report.

What broke during the build, and the fixes: [FAILURES.md](FAILURES.md).
