import { atom, read, update } from 'claude-code'
import type { AgentStatus, Register } from 'claude-code'

const lastTool = atom({ plugin: 'squadbar', key: 'lastTool' } as const, {})
const rounds = atom({ plugin: 'squadbar', key: 'rounds' } as const, {})
const lastReport = atom({ plugin: 'squadbar', key: 'lastReport' } as const, {})

// pending and idle have no color: drawn dim
const COLOR: Record<string, string> = {
  running: 'yellow', waiting: 'yellow',
  completed: 'green', failed: 'red', killed: 'red', stopped: 'red',
}

const ICON: Record<AgentStatus | 'stopped', string> = {
  pending: '…', running: '●', waiting: '◐', idle: '○',
  completed: '✓', failed: '✗', killed: '✗', stopped: '✗',
}

export const register: Register = on => {
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId) await update($, lastTool, m => ({ ...m, [r.agentId as string]: '' }))
    return r
  }).catch(($, e, next) => next(e)) // a failed state write never blocks the agent

  on('agent.report', async ($, e, next) => {
    await update($, lastTool, m => ({ ...m, [e.agentId]: '' }))
    await update($, rounds, m => ({ ...m, [e.agentId]: (m[e.agentId] ?? 0) + 1 }))
    await update($, lastReport, m => ({ ...m, [e.agentId]: e.status }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (e.agentId) await update($, lastTool, m => ({ ...m, [e.agentId as string]: e.tool }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const tools = await read($, lastTool)
    const done = await read($, rounds)
    const ended = await read($, lastReport)
    const all = await $.agent.list()
    if (all.length === 0 || e.props.hasSurvey) return next(e)

    // one entry per role name: its latest agent, the round counted over every agent of that name
    const nameOf = (a: typeof all[number]) => a.name ?? a.description
    const latest = new Map(all.map(a => [nameOf(a), a]))
    const agents = [...latest.values()]
    const round = (a: typeof all[number]) =>
      all.filter(b => nameOf(b) === nameOf(a)).reduce((n, b) => n + (done[b.id] ?? 0), 0) + (a.status === 'running' ? 1 : 0)

    // each child right after its parent; a parent no longer listed makes its child a root
    const ids = new Set(agents.map(a => a.id))
    const ordered: [typeof agents[number], number][] = []
    const walk = (parent: string | undefined, depth: number) => agents
      .filter(a => (depth === 0 ? !a.parentId || !ids.has(a.parentId) : a.parentId === parent))
      .forEach(a => { ordered.push([a, depth]); walk(a.id, depth + 1) })
    walk(undefined, 0)

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {ordered.map(([a, depth]) => {
          const isWorking = a.status === 'running'
          // an idle agent shows how its last round ended, by color and icon
          const state = a.status === 'idle' ? ended[a.id] ?? 'idle' : a.status
          const color = COLOR[state]
          const tool = isWorking && tools[a.id] ? ` ${tools[a.id]}` : ''
          return (
            <Text key={a.id} wrap="truncate-end" color={color} dimColor={!color}>
              {'› '.repeat(depth)}{ICON[state]} {nameOf(a)}{round(a) > 1 ? ` #${round(a)}` : ''}{tool}
            </Text>
          )
        })}
      </Box>
    )
  })
}
