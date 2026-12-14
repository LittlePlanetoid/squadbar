import { atom, read, update } from 'claude-code'
import type { AgentStatus, EngineInterface, Register } from 'claude-code'

const lastTool = atom({ plugin: 'squadview', key: 'lastTool' } as const, {})
const rounds = atom({ plugin: 'squadview', key: 'rounds' } as const, {})
const lastReport = atom({ plugin: 'squadview', key: 'lastReport' } as const, {})
const clock = atom({ plugin: 'squadview', key: 'clock' } as const, 0)
const startedAt = atom({ plugin: 'squadview', key: 'startedAt' } as const, {})
const reportedAt = atom({ plugin: 'squadview', key: 'reportedAt' } as const, {})
const returned = atom({ plugin: 'squadview', key: 'returned' } as const, {})
const seen = atom({ plugin: 'squadview', key: 'seen' } as const, {})
const hidden = atom({ plugin: 'squadview', key: 'hidden' } as const, {})

// how long a finished run stays on the band with nothing running, unless the person sends a prompt first
const QUIET_MS = 2 * 60 * 1000
const BUSY: readonly string[] = ['running', 'waiting', 'pending']
// prompts the person sent; any other origin (a task notification, a plugin) is no sign they moved on
const PERSON: readonly string[] = ['composer', 'bridge', 'sdk']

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

// the run is over: hide it, every agent listed or seen, its state kept in case it goes on. Not while one works.
// Takes the full $, not the state-only one: it lists the agents
async function clearRun($: EngineInterface) {
  const live = await $.agent.list()
  const hide = await read($, hidden)
  if (live.some(a => BUSY.includes(a.status))) return
  const ids = [...live.map(a => a.id), ...Object.keys(await read($, seen))].filter(id => !hide[id])
  if (ids.length > 0) await update($, hidden, m => ({ ...m, ...Object.fromEntries(ids.map(id => [id, 'run'] as const)) }))
}

// an agent hidden works again: the hidden run comes back whole. One of an old run joins the current one alone
async function show($: Parameters<typeof read>[0], id: string) {
  const h = (await read($, hidden))[id]
  if (h) await update($, hidden, m => Object.fromEntries(Object.entries(m).filter(([k, v]) => v === 'old' && k !== id)))
}

// a new agent while a run is hidden starts a new run: the hidden one is dropped for good. True when it was
async function newRun($: Parameters<typeof read>[0]) {
  if (!Object.values(await read($, hidden)).includes('run')) return false
  await update($, hidden, m => Object.fromEntries(Object.keys(m).map(k => [k, 'old'] as const)))
  await update($, seen, () => ({}))
  await update($, lastTool, () => ({}))
  await update($, rounds, () => ({}))
  await update($, lastReport, () => ({}))
  await update($, startedAt, () => ({}))
  await update($, reportedAt, () => ({}))
  await update($, returned, () => ({}))
  return true
}

export const register: Register = (on, options) => {
  // the band was once too short for the columns tree: the line until a new run. Not in $.state: a render hook may not
  // write it, and only a render knows maxRows. shortcut: a reload forgets it, so the band may switch once more then
  let squeezed = false

  on('prompt.submit', async ($, e, next) => {
    if (PERSON.includes(e.origin.kind)) await clearRun($)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId) {
      // a resumed agent of the hidden run brings it back first, so it is no new run
      await show($, r.agentId)
      if (await newRun($)) squeezed = false
      await update($, lastTool, m => ({ ...m, [r.agentId as string]: '' }))
      const t = await tick($)
      await update($, startedAt, m => ({ ...m, [r.agentId as string]: t }))
      await markReturn($, r.agentId)
    }
    return r
  }).catch(($, e, next) => next(e)) // a failed state write never blocks the agent

  on('agent.report', async ($, e, next) => {
    await show($, e.agentId)
    await update($, lastTool, m => ({ ...m, [e.agentId]: '' }))
    // counted per role name here, not over the list when drawn: a finished agent may leave the list
    const me = (await $.agent.list()).find(a => a.id === e.agentId)
    const role = me ? me.name ?? me.description : e.agentId
    // kept so the agent stays in the tree after the host drops it from the list
    if (me) await update($, seen, m => ({ ...m, [me.id]: { id: me.id, name: me.name, description: me.description, parentId: me.parentId, startTime: me.startTime } }))
    // each write redraws: the report time goes first, so no redraw counts the round both reported and running
    const t = await tick($)
    await update($, reportedAt, m => ({ ...m, [e.agentId]: t }))
    await update($, rounds, m => ({ ...m, [role]: (m[role] ?? 0) + 1 }))
    await update($, lastReport, m => ({ ...m, [e.agentId]: e.status }))
    // shortcut: a reload loses pending timers, so only the next prompt clears then; arm again at session.start if that matters
    // quiet for QUIET_MS: no spawn, report or resumed round since (the clock still at t) and nothing busy
    $.clock.after(QUIET_MS, () => {
      read($, clock).then(c => (c === t ? clearRun($) : undefined)).catch(() => {})
    })
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (id) {
      await show($, id)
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
    const tools = await read($, lastTool)
    const done = await read($, rounds)
    const ended = await read($, lastReport)
    const back = await read($, returned)
    const started = await read($, startedAt)
    const reported = await read($, reportedAt)
    // start order: the list promises none, and roles, the latest agent of a role and "earlier" all rely on it
    // a hidden run comes back whole once one of its agents works again; an old run's agent only by itself
    const hide = await read($, hidden)
    const listed = await $.agent.list()
    const resumed = listed.some(a => hide[a.id] && BUSY.includes(a.status))
    const shown = (id: string, busy: boolean) => !hide[id] || (hide[id] === 'run' ? resumed : busy)
    const live = listed.filter(a => shown(a.id, BUSY.includes(a.status)))
    const gone = Object.values(await read($, seen)).filter(a => !listed.some(l => l.id === a.id) && shown(a.id, false))
    // an agent the host dropped has finished: idle, so it shows how its last round ended
    const all = [...live, ...gone.map(a => ({ ...a, status: 'idle' as const }))].sort((a, b) => a.startTime - b.startTime)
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
    // a role later on the line reporting after the return means the work moved past the sender again
    const resolved = (r: { from: string, at: number }) => all.some(x => at(x.id) > at(r.from) && (reported[x.id] ?? 0) > r.at)
    const returns = Object.entries(back).flatMap(([from, b]) => b.by.map(by => ({ from, to: at(by), at: b.at })))
      .filter(r => r.to >= 0 && r.to < at(r.from) && !resolved(r))
    const since = (a: typeof all[number]) => returns.filter(r => r.at > (reported[a.id] ?? 0))
    const sentBack = (a: typeof all[number]) => since(a).some(r => r.from === a.id)
    const between = (a: typeof all[number]) => since(a).some(r => r.to < at(a.id) && at(a.id) < at(r.from))

    // what each entry shows, in either layout
    const entries = ordered.map(([a, depth]) => {
      // an idle agent shows how its last round ended, by color and icon
      let state: keyof typeof ICON = a.status === 'idle' ? ended[a.id] ?? 'idle' : a.status
      if (state === 'completed' && depth === 0) state = sentBack(a) ? 'failed' : between(a) ? 'pending' : state
      const n = round(a)
      return { a, depth, state, color: COLOR[state], round: n > 1 ? `#${n}` : '', tool: a.status === 'running' ? tools[a.id] ?? '' : '' }
    })

    const { Box, Text } = $.ui.resolve(e)
    // a tree taller than the band's rows would scroll, one row showing while Claude works: draw the line instead,
    // until a new run starts: maxRows shrinks and grows on each turn of Claude's, and the layout must not flip (#35)
    if (options.layout === 'columns' && entries.length > e.props.maxRows) squeezed = true
    if (options.layout === 'columns' && !squeezed) {
      // one row per entry, tree lines as the tree command draws them, then aligned columns
      const more: boolean[] = [] // per depth: does an entry of that level still follow
      const rows = entries.map((x, k) => {
        // last of its siblings: the next entry not below it is shallower, or there is none
        const after = entries.slice(k + 1).find(y => y.depth <= x.depth)
        const last = !after || after.depth < x.depth
        const lead = more.slice(0, x.depth).map(m => (m ? '│  ' : '   ')).join('')
        const branch = x.depth === 0 && entries.filter(y => y.depth === 0).length === 1 ? '──' : x.depth === 0 && k === 0 ? '┌─' : last ? '└─' : '├─'
        more[x.depth] = !last
        return { ...x, tree: `${lead}${branch} `, label: `${ICON[x.state]} ${nameOf(x.a)}` }
      })
      const w = Math.max(...rows.map(r => r.tree.length + r.label.length))
      const rw = Math.max(...rows.map(r => r.round.length))
      return (
        <Box flexDirection="column">
          {rows.map(r => (
            <Box key={r.a.id} flexDirection="row">
              <Text dimColor>{r.tree}</Text>
              <Text wrap="truncate-end" color={r.color} dimColor={!r.color}>
                {`${r.label.padEnd(w - r.tree.length)}  ${r.round.padEnd(rw)}  ${r.tool}`.trimEnd()}
              </Text>
            </Box>
          ))}
        </Box>
      )
    }
    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
        {entries.map((x, k) => (
          <Text key={x.a.id} wrap="truncate-end" color={x.color} dimColor={!x.color}>
            {x.depth === 0 && k > 0 ? '→ ' : ''}{'› '.repeat(x.depth)}{ICON[x.state]} {nameOf(x.a)}{x.round ? ` ${x.round}` : ''}{x.tool ? ` ${x.tool}` : ''}
          </Text>
        ))}
      </Box>
    )
  })
}
