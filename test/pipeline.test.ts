import assert from 'node:assert/strict'
import { test } from 'node:test'
import { retryOnce, type RunAgent } from '../src/agent.ts'
import { auditPage, samplePages } from '../src/audit.ts'
import { checkLinks, crawl, disallowed, internalLinks, locs, metadataFindings } from '../src/crawl.ts'
import { evidenceHtml, extractPage, hasQuote } from '../src/extract.ts'
import { mapLimit } from '../src/pool.ts'
import { groupByQuote, renderReport } from '../src/report.ts'
import type { Finding, Page } from '../src/types.ts'
import { validateFindings } from '../src/validate.ts'

const URL_A = 'https://example.com/en/a/'
const HTML = `<html lang="en"><head><title>A &amp; B</title><meta name="description" content="Desc"></head>
<body><script>var hidden = 1</script><h1>Hello</h1><p>It’s   <b>open</b> now.</p>
<div><a href="#" class="contact-trigger">Book</a></div></body></html>`
const page = (over: Partial<Page> = {}): Page => ({ ...extractPage(URL_A, 200, HTML), ...over })
const finding = (id: string, quote: string): Finding => ({
  id, url: URL_A, category: 'date', severity: 'low', quote, problem: 'p', fix: 'f',
})
const live = { url: URL_A, status: 200, html: HTML }
const verdict = (id: string, over = {}) => ({ id, reason: 'r', proof: 'Hello', outsideFacts: false, confirmed: true, ...over })
const agent = (answer: unknown): RunAgent => async <T>() => answer as T

test('extractPage reads metadata and drops scripts', () => {
  const p = page()
  assert.equal(p.title, 'A & B')
  assert.equal(p.description, 'Desc')
  assert.deepEqual(p.h1s, ['Hello'])
  assert.deepEqual(p.links, [{ text: 'Book', href: '#' }])
  assert.ok(!p.text.includes('hidden'))
})

test('hasQuote ignores whitespace and curly quotes, but not wording', () => {
  assert.ok(hasQuote(page(), "It's open now."))
  assert.ok(hasQuote(page(), 'Book -> #'))
  assert.ok(!hasQuote(page(), 'It is open now.'))
  assert.ok(!hasQuote(page(), '  '))
})

test('evidenceHtml keeps the attributes around a quote', () => {
  assert.match(evidenceHtml(HTML, 'Book -> #'), /contact-trigger/)
  assert.equal(evidenceHtml(HTML, 'absent'), '')
  const long = `<body><div><p>${'x '.repeat(3000)}</p><p>${'y '.repeat(3000)}the late quote</p></div></body>`
  assert.match(evidenceHtml(long, 'the late quote'), /the late quote/)
})

test('robots rules apply only to the * group', () => {
  assert.deepEqual(disallowed('User-agent: X\nDisallow: /x\n\nUser-agent: *\nAllow: /\nDisallow: /r/ # note\n'), ['/r/'])
  assert.deepEqual(disallowed('User-agent: *\nUser-agent: X\nDisallow: /y'), ['/y'])
})

test('locs reads sitemap URLs', () => assert.deepEqual(locs('<url><loc> https://e.com/ </loc></url>'), ['https://e.com/']))

test('internalLinks skips blocked, external and duplicate targets', () => {
  const links = ['/ok/', '/ok/#top', '/r/x', '/cdn-cgi/l/email-protection', 'https://other.com/', 'mailto:a@b.c'].map((href) => ({ text: '', href }))
  assert.deepEqual([...internalLinks([page({ links })], 'https://example.com', ['/r/'])], [['https://example.com/ok/', URL_A]])
})

test('metadataFindings reports status, noindex, h1, missing and duplicate fields', () => {
  const checks = metadataFindings([
    page(),
    page({ url: 'https://example.com/b/', h1s: [], description: '', noindex: true }),
    page({ url: 'https://example.com/c/', status: 404 }),
  ]).map((f) => f.check)
  assert.deepEqual(checks, [
    'Sitemap URL is noindex', 'Page needs exactly one h1', 'Duplicate title', 'Missing description',
    'Sitemap URL does not return 200',
  ])
})

test('samplePages balances sections and skips unusable pages', () => {
  const at = (path: string, over = {}) => page({ url: `https://example.com${path}`, ...over })
  const got = samplePages([at('/en/x/1'), at('/en/x/2'), at('/de/y/1'), at('/de/z/', { status: 500 })], 2)
  assert.deepEqual(got.map((p) => new URL(p.url).pathname), ['/en/x/1', '/de/y/1'])
})

test('auditPage gives each finding an id and url', async () => {
  const raw = { category: 'date', severity: 'low', quote: 'q', problem: 'p', fix: 'f' }
  const [f] = await auditPage(page(), '2026-01-01', agent({ findings: [raw] }))
  assert.equal(f?.id, '/en/a/#1')
  assert.equal(f?.url, URL_A)
})

test('validateFindings rejects missing quotes without an agent call', async () => {
  const run: RunAgent = async () => assert.fail('agent must not run')
  const [v] = await validateFindings([finding('1', 'invented')], live, '2026-01-01', run)
  assert.equal(v?.confirmed, false)
  assert.equal(v?.rejectedBy, 'quote-check')
})

test('validateFindings merges verdicts and fails if one is missing', async () => {
  const both = [finding('1', 'Hello'), finding('2', 'Book -> #')]
  const verdicts = [verdict('1'), verdict('2', { confirmed: false })]
  const got = await validateFindings(both, live, '2026-01-01', agent({ verdicts }))
  assert.deepEqual(got.map((v) => [v.confirmed, v.rejectedBy]), [[true, undefined], [false, 'validator-agent']])
  await assert.rejects(validateFindings(both, live, '2026-01-01', agent({ verdicts: verdicts.slice(1) })), /skipped 1/)
  await assert.rejects(validateFindings(both, { ...live, status: 503 }, '2026-01-01', agent({ verdicts })), /503/)
})

test('a confirmed verdict still fails without proof from the page', async () => {
  const check = async (over: object, category = 'date') => {
    const verdicts = [verdict('1', over)]
    const [v] = await validateFindings([{ ...finding('1', 'Hello'), category }], live, '2026-01-01', agent({ verdicts }))
    return v?.confirmed ? 'confirmed' : v?.rejectedBy
  }
  assert.equal(await check({}), 'confirmed')
  assert.equal(await check({ outsideFacts: true }), 'proof-check')
  assert.equal(await check({ proof: 'invented' }), 'proof-check')
  assert.equal(await check({ proof: '' }), 'proof-check')
  assert.equal(await check({}, 'contradiction'), 'proof-check')
  assert.equal(await check({ proof: 'Book' }, 'contradiction'), 'confirmed')
  assert.equal(await check({ proof: 'Hell' }, 'contradiction'), 'proof-check')
  assert.equal(await check({ proof: 'It' }), 'proof-check')
  assert.equal(await check({ proof: 'LANG:' }), 'proof-check')
  assert.equal(await check({ proof: 'LANG: en' }), 'confirmed')
  assert.equal(await check({ proof: '<a href="#" class="contact-trigger">Book</a>' }, 'contradiction'), 'confirmed')
  assert.equal(await check({ proof: '<a href="/x">Book</a>' }), 'proof-check')
  assert.equal(await check({ proof: '<h1>Hello</h1>' }, 'contradiction'), 'proof-check')
  assert.equal(await check({ proof: '<script>var hidden = 1</script>' }), 'proof-check')
})

test('protected email addresses are not placeholder text', () => {
  const p = extractPage(URL_A, 200, '<body><p>Mail <a class="__cf_email__" href="/cdn-cgi/l/email-protection">[email&#160;protected]</a></p></body>')
  assert.equal(p.text, 'Mail (email address)')
})

test('retryOnce retries one time only', async () => {
  let calls = 0
  await assert.rejects(retryOnce(async () => { calls++; throw new Error('x') }))
  assert.equal(calls, 2)
})

test('mapLimit keeps order and respects the limit', async () => {
  let active = 0
  let peak = 0
  const got = await mapLimit([3, 1, 2], 2, async (n) => {
    peak = Math.max(peak, ++active)
    await new Promise((r) => setTimeout(r, n))
    active--
    return n * 2
  })
  assert.deepEqual(got, [6, 2, 4])
  assert.equal(peak, 2)
})

test('groupByQuote merges findings from a shared template', () => {
  const v = (id: string, quote: string) => ({ ...finding(id, quote), confirmed: true, reason: '' })
  assert.deepEqual(groupByQuote([v('1', 'a  b'), v('2', 'c'), v('3', 'a b')]).map((g) => g.map((f) => f.id)), [['1', '3'], ['2']])
})

test('failed requests are reported, not hidden', async (t) => {
  const site: Record<string, [number, string]> = {
    '/robots.txt': [200, 'Sitemap: https://example.com/sitemap.xml'],
    '/sitemap.xml': [200, '<sitemapindex><loc>https://example.com/ok.xml</loc><loc>https://example.com/down.xml</loc></sitemapindex>'],
    '/ok.xml': [200, '<loc>https://example.com/a/</loc>'],
    '/down.xml': [500, ''],
    '/a/': [200, '<a href="/gone/">x</a><a href="/busy/">y</a>'],
    '/gone/': [404, ''],
    '/busy/': [503, ''],
  }
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const [status, body] = site[new URL(url).pathname]!
    return { url, status, text: async () => body }
  })
  const crawled = await crawl('https://example.com')
  const links = await checkLinks(crawled)
  assert.deepEqual(crawled.failures.map((f) => [f.step, f.error]), [['sitemap', 'HTTP 500']])
  assert.deepEqual(links.failures.map((f) => f.url), ['https://example.com/busy/'])
  assert.deepEqual(links.codeFindings.map((f) => f.check), ['Broken internal link'])
})

test('renderReport escapes page and agent text', () => {
  const evil = { ...finding('1', '<script>alert(1)</script>'), confirmed: true, reason: '<img src=x>' }
  const html = renderReport({
    site: 'https://example.com', generatedAt: 'now',
    stats: { pagesCrawled: 1, linksChecked: 0, pagesAudited: 1, reported: 1, rejectedByQuoteCheck: 0, rejectedByValidator: 0, rejectedByProofCheck: 0, confirmed: 1, agentCalls: 2 },
    confirmed: [evil], rejected: [], codeFindings: [], failures: [],
  })
  assert.ok(!html.includes('<script>') && !html.includes('<img'))
  assert.match(html, /&lt;script&gt;/)
})
