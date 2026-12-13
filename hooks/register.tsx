import { atom, read, update } from 'claude-code'
import type { AgentStatus, Register } from 'claude-code'

const lastTool = atom({ plugin: 'squadbar', key: 'lastTool' } as const, {})
const rounds = atom({ plugin: 'squadbar', key: 'rounds' } as const, {})
const lastReport = atom({ plugin: 'squadbar', key: 'lastReport' } as const, {})
const clock = atom({ plugin: 'squadbar', key: 'clock' } as const, 0)
const startedAt = atom({ plugin: 'squadbar', key: 'startedAt' } as const, {})
const reportedAt = atom({ plugin: 'squadbar', key: 'reportedAt' } as const, {})
const returned = atom({ plugin: 'squadbar', key: 'returned' } as const, {})

// pending and idle have no color: drawn dim
const COLOR: Record<string, string> = {
  running: 'yellow', waiting: 'yellow',
  completed: 'green', failed: 'red', killed: 'red', stopped: 'red',
}

const ICON: Record<AgentStatus | 'stopped', string> = {
  pending: '…', running: '●', waiting: '◐', idle: '○',
  completed: '✓', failed: '✗', killed: '✗', stopped: '✗',
}

// a counter, not Date.now(): two events in the same millisecond must still be ordered
async function tick($: Parameters<typeof read>[0]) {
  let t = 0
  await update($, clock, c => (t = c + 1))
  return t
}

// an agent starts a round: the agent that reported last may have sent the work back to it; whether
// it did (the starter's role comes earlier on the line) is decided when the line is drawn
async function markReturn($: Parameters<typeof read>[0], by: string) {
  const reports = await read($, reportedAt)
  const last = Object.keys(reports).reduce<string | undefined>((x, id) => (!x || (reports[id] ?? 0) > (reports[x] ?? 0) ? id : x), undefined)
  if (!last || last === by) return
  const at = await tick($)
  // marks since its last report add up: a helper spawned later must not hide the real return
  await update($, returned, m => ({ ...m, [last]: { at, by: [...((m[last]?.at ?? 0) > (reports[last] ?? 0) ? m[last]?.by ?? [] : []), by] } }))
}

export const register: Register = (on, options) => {
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId) {
      await update($, lastTool, m => ({ ...m, [r.agentId as string]: '' }))
      const t = await tick($)
      await update($, startedAt, m => ({ ...m, [r.agentId as string]: t }))
      await markReturn($, r.agentId)
    }
    return r
  }).catch(($, e, next) => next(e)) // a failed state write never blocks the agent

  on('agent.report', async ($, e, next) => {
    await update($, lastTool, m => ({ ...m, [e.agentId]: '' }))
    // counted per role name here, not over the list when drawn: a finished agent may leave the list
    const me = (await $.agent.list()).find(a => a.id === e.agentId)
    const role = me ? me.name ?? me.description : e.agentId
    // each write redraws: the report time goes first, so no redraw counts the round both reported and running
    const t = await tick($)
    await update($, reportedAt, m => ({ ...m, [e.agentId]: t }))
    await update($, rounds, m => ({ ...m, [role]: (m[role] ?? 0) + 1 }))
    await update($, lastReport, m => ({ ...m, [e.agentId]: e.status }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (id) {
      await update($, lastTool, m => ({ ...m, [id]: e.tool }))
      // first tool call since its last report: the agent was resumed for a new round
      const [s, r] = [(await read($, startedAt))[id] ?? 0, (await read($, reportedAt))[id] ?? 0]
      if (r > s) {
        const t = await tick($)
        await update($, startedAt, m => ({ ...m, [id]: t }))
        await markReturn($, id)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (options.layout !== 'line') return next(e) // userConfig `layout`: line is the only layout so far
    const tools = await read($, lastTool)
    const done = await read($, rounds)
    const ended = await read($, lastReport)
    const back = await read($, returned)
    const started = await read($, startedAt)
    const reported = await read($, reportedAt)
    // start order: the list promises none, and roles, the latest agent of a role and "earlier" all rely on it
    const all = [...await $.agent.list()].sort((a, b) => a.startTime - b.startTime)
    if (all.length === 0 || e.props.hasSurvey) return next(e)

    // one entry per role name: its latest agent, the round counted over every agent of that name
    const nameOf = (a: typeof all[number]) => a.name ?? a.description
    const latest = new Map(all.map(a => [nameOf(a), a]))
    const agents = [...latest.values()]
    // running counts as a new round unless it reported since it last started: right after a report the list may still say running
    const round = (a: typeof all[number]) =>
      (done[nameOf(a)] ?? 0) + (a.status === 'running' && !((reported[a.id] ?? 0) > (started[a.id] ?? 0)) ? 1 : 0)

    // each child right after its parent; a parent no longer listed makes its child a root
    const ids = new Set(agents.map(a => a.id))
    const ordered: [typeof agents[number], number][] = []
    const walk = (parent: string | undefined, depth: number) => agents
      .filter(a => (depth === 0 ? !a.parentId || !ids.has(a.parentId) : a.parentId === parent))
      .forEach(a => { ordered.push([a, depth]); walk(a.id, depth + 1) })
    walk(undefined, 0)

    // work sent back: an agent (from) reported last before an earlier role (to, top level, in line order)
    // started a round. The sender turns red, the roles in between go back to pending, until they run again
    const roots = ordered.filter(([, d]) => d === 0).map(([a]) => nameOf(a))
    const at = (id: string) => { const x = all.find(y => y.id === id); return x ? roots.indexOf(nameOf(x)) : -1 }
    const returns = Object.entries(back).flatMap(([from, b]) => b.by.map(by => ({ from, to: at(by), at: b.at })))
      .filter(r => r.to >= 0 && r.to < at(r.from))
    const since = (a: typeof all[number]) => returns.filter(r => r.at > (reported[a.id] ?? 0))
    const sentBack = (a: typeof all[number]) => since(a).some(r => r.from === a.id)
    const between = (a: typeof all[number]) => since(a).some(r => r.to < at(a.id) && at(a.id) < at(r.from))

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {ordered.map(([a, depth], i) => {
          const isWorking = a.status === 'running'
          // an idle agent shows how its last round ended, by color and icon
          let state: keyof typeof ICON = a.status === 'idle' ? ended[a.id] ?? 'idle' : a.status
          if (state === 'completed' && depth === 0) state = sentBack(a) ? 'failed' : between(a) ? 'pending' : state
          const color = COLOR[state]
          const tool = isWorking && tools[a.id] ? ` ${tools[a.id]}` : ''
          return (
            <Text key={a.id} wrap="truncate-end" color={color} dimColor={!color}>
              {depth === 0 && i > 0 ? '→ ' : ''}{'› '.repeat(depth)}{ICON[state]} {nameOf(a)}{round(a) > 1 ? ` #${round(a)}` : ''}{tool}
            </Text>
          )
        })}
      </Box>
    )
  })
}
