import { parse, type HTMLElement } from 'node-html-parser'
import type { Page } from './types.ts'

export const normalize = (s: string) =>
  s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()

function parseVisible(html: string): HTMLElement {
  const root = parse(html)
  for (const el of root.querySelectorAll('script, style, noscript, template, svg')) el.remove()
  // Cloudflare hides addresses until a script runs. Without this they look like placeholder text.
  for (const el of root.querySelectorAll('.__cf_email__')) el.textContent = '(email address)'
  return root
}

export function extractPage(url: string, status: number, html: string): Page {
  const root = parseVisible(html)
  const meta = (name: string) => root.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? ''
  const body = root.querySelector('body') ?? root
  return {
    url,
    status,
    lang: root.querySelector('html')?.getAttribute('lang') ?? '',
    title: normalize(root.querySelector('title')?.text ?? ''),
    description: normalize(meta('description')),
    noindex: /noindex/i.test(meta('robots')),
    h1s: root.querySelectorAll('h1').map((h) => normalize(h.text)),
    links: body.querySelectorAll('a[href]').map((a) => ({
      text: normalize(a.text),
      href: a.getAttribute('href') ?? '',
    })),
    text: body.structuredText.split('\n').map(normalize).filter(Boolean).join('\n'),
  }
}

/** Everything an auditor may quote from. The quote check searches this same string. */
export function pageDocument(page: Page): string {
  return [
    `TITLE: ${page.title}`,
    `DESCRIPTION: ${page.description}`,
    `LANG: ${page.lang}`,
    'TEXT:',
    page.text,
    'LINKS:',
    ...page.links.map((l) => `${l.text} -> ${l.href}`),
  ].join('\n')
}

export function hasQuote(page: Page, quote: string): boolean {
  const q = normalize(quote)
  return q.length > 0 && normalize(pageDocument(page)).includes(q)
}

const HTML_TAG = /<\/?[a-z][^>]*>/i

/** True if the text, or the HTML the validator was shown, is on the page. Scripts do not count. */
export function hasProof(page: Page, html: string, proof: string): boolean {
  if (hasQuote(page, proof)) return true
  return HTML_TAG.test(proof) && normalize(parseVisible(html).outerHTML).includes(normalize(proof))
}

export const visibleText = (s: string) => (HTML_TAG.test(s) ? normalize(parse(s.replace(/></g, '> <')).text) : normalize(s))

/** HTML around the smallest element that contains the quote, cut so the quote stays inside. */
export function evidenceHtml(html: string, quote: string): string {
  const needle = normalize(quote.split(' -> ')[0] ?? '')
  let el: HTMLElement | undefined = parseVisible(html).querySelector('body') ?? undefined
  if (!needle || !el || !normalize(el.text).includes(needle)) return ''
  for (;;) {
    const child: HTMLElement | undefined = el.children.find((c) => normalize(c.text).includes(needle))
    if (!child) break
    el = child
  }
  const own = el.outerHTML
  const context = el.parentNode?.outerHTML ?? own
  // In a long element, start from the opening words of the quote. Inline tags can hide them, so 0 is the fallback.
  const inside = Math.max(0, own.indexOf(needle.slice(0, 25)))
  const at = Math.max(0, context.indexOf(own)) + inside
  return context.slice(Math.max(0, at - 700), at + 1500)
}
