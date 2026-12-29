export interface Link { text: string; href: string }

export interface Page {
  url: string
  status: number
  lang: string
  title: string
  description: string
  noindex: boolean
  h1s: string[]
  links: Link[]
  text: string
}

export interface CodeFinding { check: string; url: string; detail: string }

export interface Finding {
  id: string
  url: string
  category: string
  severity: 'high' | 'medium' | 'low'
  quote: string
  problem: string
  fix: string
}

export interface Verdict extends Finding {
  confirmed: boolean
  reason: string
  proof?: string
  rejectedBy?: 'quote-check' | 'validator-agent' | 'proof-check'
}

export interface Failure { step: string; url: string; error: string }
