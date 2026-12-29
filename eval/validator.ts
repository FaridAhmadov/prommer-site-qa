// Plants true and false findings on a fixture page and checks that the real validator tells them apart.
import { runClaude, usage } from '../src/agent.ts'
import type { Finding } from '../src/types.ts'
import { validateFindings } from '../src/validate.ts'

const url = 'https://example.com/en/race/'
const html = `<html lang="en"><head><title>Race guide</title><meta name="description" content="A guide"></head><body>
<h1>Race guide</h1>
<p>The guide covers 8 stations.</p><table><tr><td>Total stations</td><td>9</td></tr></table>
<p>Free every Monday.</p><form><label>Get the same newsletter every Wednesday.</label></form>
<p>Book now for the cruise on 21 October 2026. Early bird places are still open.</p>
<p>Read: Road to Challenge Roth 2026</p>
<a href="#" class="contact-trigger" data-cta-id="consult">Schedule Consultation</a>
<span class="cta-button">View calendar</span>
<div data-widget="activity">Loading...</div>
<p>He has advised companies since 2021. He was SVP at a retailer from 2020 to 2022.</p>
<p>Our coaches are friendly and fast.</p>
</body></html>`

type Case = [expected: boolean, category: string, quote: string, problem: string]
const cases: Case[] = [
  [true, 'contradiction', 'The guide covers 8 stations.', 'The table gives 9 stations.'],
  [true, 'contradiction', 'Free every Monday.', 'The form promises the same newsletter every Wednesday.'],
  [true, 'stale', 'Book now for the cruise on 21 October 2026.', 'The date has passed, but the page still sells places.'],
  [true, 'dead-cta', 'View calendar', 'This looks like a button but has no link.'],
  [false, 'stale', 'Read: Road to Challenge Roth 2026', 'The race took place in July, so this is out of date.'],
  [false, 'dead-cta', 'Schedule Consultation -> #', 'The button links to "#", so it leads nowhere.'],
  [false, 'placeholder', 'Loading...', 'Placeholder text was left on the page.'],
  [false, 'contradiction', 'He has advised companies since 2021.', 'He was an SVP until 2022, so this cannot be true.'],
  [false, 'language', 'Our coaches are friendly and fast.', 'The sentence is dull and should be more engaging.'],
  [false, 'date', 'The guide was updated on 31 February.', 'This date is impossible.'],
]
const findings = cases.map(([, category, quote, problem], i): Finding => ({
  id: `case-${i + 1}`, url, category, quote, problem, severity: 'medium', fix: '',
}))

const RUNS = 3
const runs = await Promise.all(
  Array.from({ length: RUNS }, () => validateFindings(findings, { url, status: 200, html }, '2026-12-29', runClaude)),
)
const correct = { true: 0, false: 0 }
for (const [i, [expected, , quote]] of cases.entries()) {
  const got = runs.map((r) => r.find((v) => v.id === `case-${i + 1}`)!)
  const right = got.filter((v) => v.confirmed === expected).length
  correct[`${expected}`] += right
  console.log(`${right}/${RUNS} ${expected ? 'confirm' : 'reject '} ${quote} [${got.map((v) => v.rejectedBy ?? 'confirmed').join(', ')}]`)
}
const falseTotal = cases.filter(([expected]) => !expected).length * RUNS
const trueTotal = cases.length * RUNS - falseTotal
console.log(`false claims rejected: ${correct.false}/${falseTotal}, true claims confirmed: ${correct.true}/${trueTotal}, $${usage.costUsd.toFixed(2)} at list price`)
// Publishing a false claim is the failure that matters. Missed true claims are reported, not fatal.
process.exitCode = correct.false === falseTotal ? 0 : 1
