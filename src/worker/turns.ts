// An agent turn: the work an agent does from one prompt until it stops. Wake saves a checkpoint
// when a turn starts, so the Review tab can show, and put back, what that turn changed.
import type { PluginEvents } from 'orca/host'

export type AgentState = PluginEvents['agent.status.changed']['state']

/**
 * True when `next` opens a turn. From `blocked` the same turn goes on: the agent only waited for a
 * permission. An unknown `previous` counts as a start, because the worker can start mid-session.
 */
export function startsTurn(previous: AgentState | undefined, next: AgentState): boolean {
  return next === 'working' && previous !== 'working' && previous !== 'blocked'
}

export function turnLabel(title: string | undefined): string {
  const name = title?.replace(/\s+/g, ' ').trim()
  return name ? `Before the agent turn: ${name}` : 'Before an agent turn'
}
