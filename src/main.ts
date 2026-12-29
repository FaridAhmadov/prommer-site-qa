import { mkdir, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { runClaude, usage } from './agent.ts'
import { auditPage, samplePages } from './audit.ts'
import { checkLinks, crawl, get } from './crawl.ts'
import { mapLimit } from './pool.ts'
import { renderReport, type Report } from './report.ts'
import type { Failure, Finding, Verdict } from './types.ts'
import { validateFindings } from './validate.ts'

const SITE = 'https://prommer.net'
const AGENTS = 6

const { values } = parseArgs({ options: { pages: { type: 'string', default: '24' } } })
const pageCount = Number(values.pages)
if (!Number.isInteger(pageCount) || pageCount < 1) throw new Error('--pages must be a positive integer')

const started = new Date()
const today = started.toISOString().slice(0, 10)
const runDir = `runs/${started.toISOString().replace(/[:.]/g, '-')}`
await mkdir(runDir, { recursive: true })
await mkdir('docs', { recursive: true })
const save = (name: string, data: unknown) => writeFile(`${runDir}/${name}`, JSON.stringify(data, null, 2))
const log = (msg: string) => console.log(`[${((Date.now() - started.getTime()) / 1000).toFixed(1)}s] ${msg}`)

const crawled = await crawl(SITE)
await save('1-crawl.json', crawled)
const failures: Failure[] = [...crawled.failures]
log(`crawl: ${crawled.pages.length} pages`)

const sample = samplePages(crawled.pages, pageCount)
const linkCheck = checkLinks(crawled)

const audited: Finding[][] = []
// Each page goes on to its validator as soon as its audit ends.
const validated = await mapLimit(sample, AGENTS, async (page): Promise<Verdict[]> => {
  let findings: Finding[]
  try {
    findings = await auditPage(page, today, runClaude)
    audited.push(findings)
  } catch (e) {
    failures.push({ step: 'audit', url: page.url, error: (e as Error).message })
    return []
  }
  if (findings.length === 0) return []
  try {
    return await validateFindings(findings, await get(page.url), today, runClaude)
  } catch (e) {
    // Unvalidated findings are never published as confirmed.
    failures.push({ step: 'validate', url: page.url, error: (e as Error).message })
    return []
  }
})
const verdicts = validated.flat()
await save('2-audit.json', audited.flat())
await save('3-validate.json', verdicts)
log(`audit: ${audited.length}/${sample.length} pages, ${audited.flat().length} findings`)
if (audited.length === 0) throw new Error(`Every audit failed. Last error: ${failures.at(-1)?.error}`)

const links = await linkCheck
failures.push(...links.failures)
const codeFindings = [...crawled.codeFindings, ...links.codeFindings]
log(`link check: ${links.linksChecked} links, ${codeFindings.length} code findings`)

const confirmed = verdicts.filter((v) => v.confirmed)
const rejected = verdicts.filter((v) => !v.confirmed)
const report: Report = {
  site: SITE,
  generatedAt: started.toISOString(),
  stats: {
    pagesCrawled: crawled.pages.length,
    linksChecked: links.linksChecked,
    pagesAudited: audited.length,
    reported: audited.flat().length,
    rejectedByQuoteCheck: rejected.filter((v) => v.rejectedBy === 'quote-check').length,
    rejectedByValidator: rejected.filter((v) => v.rejectedBy === 'validator-agent').length,
    rejectedByProofCheck: rejected.filter((v) => v.rejectedBy === 'proof-check').length,
    confirmed: confirmed.length,
    agentCalls: usage.calls,
  },
  confirmed,
  rejected,
  codeFindings,
  failures,
}
await save('4-report.json', report)
const failedPages = failures.filter((f) => f.step === 'audit' || f.step === 'validate').length
if (failedPages > sample.length * 0.1) {
  throw new Error(`${failedPages} of ${sample.length} pages failed, so docs/ was not updated. Last error: ${failures.at(-1)?.error}`)
}
await writeFile('docs/report.json', JSON.stringify(report, null, 2))
await writeFile('docs/index.html', renderReport(report))
log(`validate: ${confirmed.length} confirmed, ${rejected.length} rejected`)
log(`publish: docs/index.html (${usage.calls} agent calls, $${usage.costUsd.toFixed(2)} at list price, ${failures.length} failures)`)
