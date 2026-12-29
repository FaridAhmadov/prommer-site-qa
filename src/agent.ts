import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'

export interface AgentRequest { system: string; prompt: string; schema: object }
export type RunAgent = <T>(req: AgentRequest) => Promise<T>

export const usage = { calls: 0, costUsd: 0 }

/**
 * One headless Claude Code call. No tools, no user settings and no MCP servers:
 * page text is untrusted, so the agent can only return JSON.
 */
export const runClaude: RunAgent = <T>({ system, prompt, schema }: AgentRequest) =>
  new Promise<T>((resolve, reject) => {
    const child = spawn(
      'claude',
      [
        '-p', '--model', 'sonnet', '--tools', '', '--setting-sources', '', '--strict-mcp-config',
        '--disable-slash-commands', '--no-session-persistence', '--max-budget-usd', '1',
        '--output-format', 'json', '--system-prompt', system, '--json-schema', JSON.stringify(schema),
      ],
      { cwd: tmpdir(), timeout: 180_000, windowsHide: true },
    )
    let out = ''
    let err = ''
    child.stdout.setEncoding('utf8').on('data', (d: string) => (out += d))
    child.stderr.setEncoding('utf8').on('data', (d: string) => (err += d))
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.on('close', (code) => {
      try {
        const res = JSON.parse(out) as { is_error: boolean; total_cost_usd?: number; structured_output?: T; result?: string }
        usage.calls++
        usage.costUsd += res.total_cost_usd ?? 0
        if (res.is_error || res.structured_output === undefined) throw new Error(res.result ?? 'no structured output')
        resolve(res.structured_output)
      } catch (e) {
        reject(new Error(`claude exited ${code}: ${(e as Error).message} ${err.slice(0, 300)}`.trim()))
      }
    })
    child.stdin.end(prompt)
  })

/** One retry, for timeouts and malformed answers. */
export async function retryOnce<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch {
    return fn()
  }
}
