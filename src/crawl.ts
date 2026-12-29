import { extractPage } from './extract.ts'
import { mapLimit } from './pool.ts'
import type { CodeFinding, Failure, Page } from './types.ts'

const CONCURRENCY = 6

export interface Fetched { url: string; status: number; html: string }

export async function get(url: string): Promise<Fetched> {
  const res = await fetch(url, {
    headers: { 'user-agent': 'site-qa-pipeline/1.0' },
    signal: AbortSignal.timeout(20_000),
  })
  return { url: res.url, status: res.status, html: await res.text() }
}

/**
 * Disallow prefixes for `User-agent: *`.
 * shortcut: no Allow rules or * and $ wildcards, upgrade before using a site whose robots.txt has them.
 */
export function disallowed(robots: string): string[] {
  const rules: string[] = []
  let applies = false
  let inAgents = false
  for (const line of robots.split('\n')) {
    const [, key, value] = /^\s*([\w-]+)\s*:\s*([^#]*)/.exec(line) ?? []
    if (!key || value === undefined) continue
    if (key.toLowerCase() === 'user-agent') {
      applies = (inAgents && applies) || value.trim() === '*'
      inAgents = true
      continue
    }
    inAgents = false
    if (applies && key.toLowerCase() === 'disallow' && value.trim()) rules.push(value.trim())
  }
  return rules
}

export const locs = (xml: string) => [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1]!)

export function metadataFindings(pages: Page[]): CodeFinding[] {
  const out: CodeFinding[] = []
  const seen = { title: new Map<string, string>(), description: new Map<string, string>() }
  for (const p of pages) {
    if (p.status !== 200) {
      out.push({ check: 'Sitemap URL does not return 200', url: p.url, detail: `HTTP ${p.status}` })
      continue
    }
    if (p.noindex) out.push({ check: 'Sitemap URL is noindex', url: p.url, detail: 'robots meta contains noindex' })
    if (p.h1s.length !== 1) out.push({ check: 'Page needs exactly one h1', url: p.url, detail: `${p.h1s.length} h1 elements` })
    for (const field of ['title', 'description'] as const) {
      const value = p[field]
      const first = seen[field].get(value)
      if (!value) out.push({ check: `Missing ${field}`, url: p.url, detail: `No ${field} found` })
      else if (first) out.push({ check: `Duplicate ${field}`, url: p.url, detail: `Same as ${first}` })
      else seen[field].set(value, p.url)
    }
  }
  return out
}

/** Internal link target -> first page that links to it. */
export function internalLinks(pages: Page[], origin: string, blocked: string[]): Map<string, string> {
  const targets = new Map<string, string>()
  // /cdn-cgi/ is Cloudflare's own path. Its email-protection links return 404 to anything but its script.
  const skip = [...blocked, '/cdn-cgi/']
  for (const p of pages) {
    for (const { href } of p.links) {
      const url = URL.parse(href, p.url)
      if (!url || url.origin !== origin || skip.some((b) => url.pathname.startsWith(b))) continue
      url.hash = ''
      if (!targets.has(url.href)) targets.set(url.href, p.url)
    }
  }
  return targets
}

export async function crawl(site: string) {
  const origin = new URL(site).origin
  const failures: Failure[] = []
  const redirects: CodeFinding[] = []

  const robots = await get(`${origin}/robots.txt`)
  if (robots.status !== 200) throw new Error(`robots.txt returned HTTP ${robots.status}`)
  const blocked = disallowed(robots.html)
  const sitemapUrl = /^sitemap:\s*(\S+)/im.exec(robots.html)?.[1] ?? `${origin}/sitemap.xml`
  const index = await get(sitemapUrl)
  if (index.status !== 200) throw new Error(`${sitemapUrl} returned HTTP ${index.status}`)
  const urls = index.html.includes('<sitemapindex')
    ? (await Promise.all(locs(index.html).map(async (u) => {
        const child = await get(u)
        if (child.status !== 200) failures.push({ step: 'sitemap', url: u, error: `HTTP ${child.status}` })
        return child.status === 200 ? locs(child.html) : []
      }))).flat()
    : locs(index.html)
  const allowed = [...new Set(urls)].filter((u) => {
    const url = URL.parse(u)
    return url?.origin === origin && !blocked.some((b) => url.pathname.startsWith(b))
  })
  if (allowed.length === 0) throw new Error(`No URLs found in ${sitemapUrl}`)

  const fetched = await mapLimit(allowed, CONCURRENCY, async (u) => {
    try {
      const f = await get(u)
      if (f.url !== u) redirects.push({ check: 'Sitemap URL redirects', url: u, detail: `Goes to ${f.url}` })
      return extractPage(u, f.status, f.html)
    } catch (e) {
      failures.push({ step: 'crawl', url: u, error: String(e) })
      return undefined
    }
  })
  const pages = fetched.filter((p) => p !== undefined)

  return { origin, blocked, pages, codeFindings: [...metadataFindings(pages), ...redirects], failures }
}

export async function checkLinks({ origin, blocked, pages }: { origin: string; blocked: string[]; pages: Page[] }) {
  const failures: Failure[] = []
  const known = new Set(pages.map((p) => p.url))
  const links = [...internalLinks(pages, origin, blocked)].filter(([url]) => !known.has(url))
  const broken = await mapLimit(links, CONCURRENCY, async ([url, from]): Promise<CodeFinding[]> => {
    try {
      const { status } = await get(url)
      if (status === 404 || status === 410) {
        return [{ check: 'Broken internal link', url: from, detail: `${url} returns HTTP ${status}` }]
      }
      // Other errors can be temporary or bot blocking, so they are not reported as broken links.
      if (status >= 400) failures.push({ step: 'link-check', url, error: `HTTP ${status}` })
      return []
    } catch (e) {
      failures.push({ step: 'link-check', url, error: String(e) })
      return []
    }
  })
  return { linksChecked: links.length, codeFindings: broken.flat(), failures }
}
