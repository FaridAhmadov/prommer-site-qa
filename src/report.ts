import { normalize } from './extract.ts'
import type { CodeFinding, Failure, Verdict } from './types.ts'

export interface Report {
  site: string
  generatedAt: string
  stats: {
    pagesCrawled: number
    linksChecked: number
    pagesAudited: number
    reported: number
    rejectedByQuoteCheck: number
    rejectedByValidator: number
    rejectedByProofCheck: number
    confirmed: number
    agentCalls: number
  }
  confirmed: Verdict[]
  rejected: Verdict[]
  codeFindings: CodeFinding[]
  failures: Failure[]
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const link = (url: string) => `<a href="${esc(url)}">${esc(new URL(url).pathname)}</a>`

/** Shared templates repeat one problem on many pages. Group findings that quote the same text. */
export const groupByQuote = (findings: Verdict[]): Verdict[][] => [...Map.groupBy(findings, (f) => normalize(f.quote)).values()]

const RANK = { high: 0, medium: 1, low: 2 }

export function renderReport(r: Report): string {
  const s = r.stats
  const groups = groupByQuote(r.confirmed.toSorted((a, b) => RANK[a.severity] - RANK[b.severity]))
  const confirmed = groups
    .map(
      ([f, ...same]) => f && `<article>
<p class="meta"><b class="${f.severity}">${f.severity}</b> ${esc(f.category)} on ${[f, ...same].map((x) => link(x.url)).join(', ')}</p>
<blockquote>${esc(f.quote)}</blockquote>
<p>${esc(f.problem)}</p>
<p><b>Suggested fix:</b> ${esc(f.fix)}</p>
${f.proof && normalize(f.proof) !== normalize(f.quote) ? `<p class="meta"><b>Proof on the page:</b> ${esc(f.proof)}</p>\n` : ''}<p class="meta"><b>Validator:</b> ${esc(f.reason)}</p>
</article>`,
    )
    .join('\n')
  const rejected = r.rejected
    .map((f) => `<li>${link(f.url)}: "${esc(f.quote)}"<br>Claim: ${esc(f.problem)}<br><b>Rejected (${f.rejectedBy}):</b> ${esc(f.reason)}</li>`)
    .join('\n')
  const checks = Object.entries(Object.groupBy(r.codeFindings, (f) => f.check))
    .map(
      ([check, items = []]) =>
        `<details><summary>${esc(check)} (${items.length})</summary><ul>${items
          .map((f) => `<li>${link(f.url)}: ${esc(f.detail)}</li>`)
          .join('')}</ul></details>`,
    )
    .join('\n')
  const failures = r.failures.map((f) => `<li>${esc(f.step)}: ${link(f.url)}: ${esc(f.error)}</li>`).join('')

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Site QA report: ${esc(new URL(r.site).host)}</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.55 system-ui,sans-serif;max-width:52rem;margin:0 auto;padding:2rem 1rem;overflow-wrap:anywhere}
h1{line-height:1.2}h2{margin-top:2.5rem}
article{border-top:1px solid #8886;padding:1rem 0}
blockquote{margin:.5rem 0;padding:.5rem 1rem;border-left:4px solid #8888;font-family:ui-monospace,monospace;font-size:.9rem}
.meta{font-size:.9rem}.high{color:light-dark(#b00020,#ff8a94)}.medium{color:light-dark(#8a5000,#ffc069)}
summary{cursor:pointer;padding:.4rem 0}li{margin:.5rem 0}
</style>
</head>
<body>
<main>
<h1>Site QA report: ${esc(new URL(r.site).host)}</h1>
<p>Generated ${esc(r.generatedAt)} by an automated pipeline. Unofficial, and not affiliated with the site owner.</p>
<h2>How this was made</h2>
<ol>
<li><b>Crawl (code):</b> ${s.pagesCrawled} sitemap pages and ${s.linksChecked} further internal links checked, within robots.txt.</li>
<li><b>Audit (agent 1):</b> ${s.pagesAudited} sampled pages read. ${s.reported} problems reported, each with a quote.</li>
<li><b>Validate (code, then agent 2):</b> each page fetched again. ${s.rejectedByQuoteCheck} rejected because the quote was not there, ${s.rejectedByValidator} refuted by the second agent, ${s.rejectedByProofCheck} rejected by code because the agent's proof did not hold.</li>
<li><b>Publish (code):</b> only the ${s.confirmed} surviving findings are listed below. Findings that quote the same text are shown once, which leaves ${groups.length} entries.</li>
</ol>
<h2>Confirmed content findings (${s.confirmed})</h2>
${confirmed || '<p>None.</p>'}
<h2>Checks made by code (${r.codeFindings.length})</h2>
${checks || '<p>No problems found.</p>'}
<h2>Rejected findings (${r.rejected.length})</h2>
<details><summary>Show what the validation step removed, and why</summary><ul>${rejected || '<li>None.</li>'}</ul></details>
${failures ? `<h2>Steps that failed (${r.failures.length})</h2><ul>${failures}</ul>` : ''}
</main>
</body>
</html>
`
}
