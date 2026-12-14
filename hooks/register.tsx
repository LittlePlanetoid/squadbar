import { atom, read, update } from 'claude-code'
import type { AgentStatus, EngineInterface, Register } from 'claude-code'
import type { Runs } from '../types'

const lastTool = atom({ plugin: 'squadview', key: 'lastTool' } as const, {})
const rounds = atom({ plugin: 'squadview', key: 'rounds' } as const, {})
const lastReport = atom({ plugin: 'squadview', key: 'lastReport' } as const, {})
const clock = atom({ plugin: 'squadview', key: 'clock' } as const, 0)
const startedAt = atom({ plugin: 'squadview', key: 'startedAt' } as const, {})
const reportedAt = atom({ plugin: 'squadview', key: 'reportedAt' } as const, {})
const returned = atom({ plugin: 'squadview', key: 'returned' } as const, {})
const seen = atom({ plugin: 'squadview', key: 'seen' } as const, {})
const runs = atom({ plugin: 'squadview', key: 'runs' } as const, { shown: 1, isHidden: false, last: 1, main: 1, of: {}, leftAt: {} })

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
  const r = await read($, runs)
  const reports = await read($, reportedAt)
  // within its own run: runs never mix
  const last = Object.keys(reports).filter(id => runOf(r, id) === runOf(r, by)).reduce<string | undefined>((x, id) => (!x || (reports[id] ?? 0) > (reports[x] ?? 0) ? id : x), undefined)
  if (!last || last === by) return
  const at = await tick($)
  // marks since its last report add up: a helper spawned later must not hide the real return
  await update($, returned, m => ({ ...m, [last]: { at, by: [...((m[last]?.at ?? 0) > (reports[last] ?? 0) ? m[last]?.by ?? [] : []), by] } }))
}

// the run an agent is in: one no event named yet is in the shown run while that is the main one on the band, else in
// none (a hidden run's agents were all named when it was hidden); 0, none, as when its run was dropped
const runOf = (r: Runs, id: string) => r.of[id] ?? (r.isHidden || r.shown !== r.main ? 0 : r.shown)

// a run is over for good: its agents' state goes, and they leave it, so it is never drawn again
async function drop($: Parameters<typeof read>[0], run: number) {
  const ids = Object.entries((await read($, runs)).of).filter(([, x]) => x === run).map(([id]) => id)
  const keep = <T,>(m: Record<string, T>) => Object.fromEntries(Object.entries(m).filter(([k]) => !ids.includes(k)))
  await update($, runs, x => ({ ...x, of: { ...x.of, ...Object.fromEntries(ids.map(id => [id, 0])) } }))
  await update($, seen, keep)
  await update($, lastTool, keep)
  await update($, lastReport, keep)
  await update($, startedAt, keep)
  await update($, reportedAt, keep)
  await update($, returned, keep)
  await update($, rounds, m => Object.fromEntries(Object.entries(m).filter(([k]) => !k.startsWith(`${run}:`))))
}

// an agent works (spawned, resumed, a tool call, a report): settle its run, and the run the band shows.
// parent: the agent that started it, whose run it joins
async function join($: EngineInterface, id: string, parent?: string) {
  const r = await read($, runs)
  const p = parent === undefined ? 0 : runOf(r, parent)
  // in no run (new while the main run is not on the band, or its run dropped): a new run of its own
  const run = (r.of[id] ?? (p || runOf(r, id))) || r.last + 1
  // a new agent in no run, not one of a dropped run, starts the main run: the newest, always on the band
  const main = r.of[id] === undefined && run > r.last ? run : r.main
  // the main run and the shown one come back; while the band is hidden, any other run working takes it. Else background
  const shown = run === main || run === r.shown || r.isHidden ? run : r.shown
  if (r.of[id] === run && shown === r.shown && !r.isHidden) return
  await update($, runs, x => ({ ...x, shown, isHidden: shown === run ? false : x.isHidden, last: Math.max(x.last, run), main, of: { ...x.of, [id]: run } }))
  if (shown !== r.shown) await leave($, r.shown)
}

// the shown run is over: the newest run still working in the background takes the band, else the band is hidden,
// the run kept in case it goes on. Not while one of its agents works. Takes the full $: it lists the agents
async function clearRun($: EngineInterface) {
  const live = await $.agent.list()
  const r = await read($, runs)
  if (live.some(a => runOf(r, a.id) === r.shown && BUSY.includes(a.status))) return
  const next = Math.max(0, ...live.filter(a => BUSY.includes(a.status)).map(a => runOf(r, a.id)))
  if (r.isHidden && !next) return
  // agents no event named yet stay in the run that was shown; none pinned to 0, which means dropped: they join by parent
  await update($, runs, x => ({ ...x, shown: next || x.shown, isHidden: !next, of: { ...Object.fromEntries(live.filter(a => runOf(x, a.id)).map(a => [a.id, runOf(x, a.id)])), ...x.of } }))
  if (next) await leave($, r.shown)
}

// a run goes to the background: its two minutes start again from now
async function leave($: EngineInterface, run: number) {
  const t = await tick($)
  await update($, runs, x => ({ ...x, leftAt: { ...x.leftAt, [run]: t } }))
  await arm($, run)
}

// the clock of a run's latest spawn, report, resumed round or leaving the band
async function latest($: Parameters<typeof read>[0], run: number) {
  const [r, s, p] = [await read($, runs), await read($, startedAt), await read($, reportedAt)]
  return Math.max(r.leftAt[run] ?? 0, ...[...Object.keys(s), ...Object.keys(p)].filter(id => runOf(r, id) === run).map(id => Math.max(s[id] ?? 0, p[id] ?? 0)))
}

// shortcut: a reload loses pending timers, so only the next prompt clears then; arm again at session.start if that matters
// QUIET_MS on, if the run had nothing since (no spawn, report or resumed round) and nothing of it works: the shown run
// clears, one in the background (decision 11) is over and dropped. Still working: look again then, so an agent
// killed without a report still ends its run
async function arm($: EngineInterface, run: number) {
  const t = await latest($, run)
  $.clock.after(QUIET_MS, () => { quiet($, run, t).catch(() => {}) })
}
async function quiet($: EngineInterface, run: number, t: number) {
  if ((await latest($, run)) !== t) return
  const r = await read($, runs)
  if ((await $.agent.list()).some(a => runOf(r, a.id) === run && BUSY.includes(a.status))) return arm($, run)
  return run === r.shown ? clearRun($) : drop($, run)
}

export const register: Register = (on, options) => {
  // runs whose band was once too short for the columns tree: the line from then on. Not in $.state: a render hook may
  // not write it, and only a render knows maxRows. shortcut: a reload forgets it, so the band may switch once more then
  const squeezed = new Set<number>()

  on('prompt.submit', async ($, e, next) => {
    if (PERSON.includes(e.origin.kind)) await clearRun($)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId) {
      await join($, r.agentId, e.parentAgentId)
      await update($, lastTool, m => ({ ...m, [r.agentId as string]: '' }))
      const t = await tick($)
      await update($, startedAt, m => ({ ...m, [r.agentId as string]: t }))
      await markReturn($, r.agentId)
      await arm($, runOf(await read($, runs), r.agentId))
    }
    return r
  }).catch(($, e, next) => next(e)) // a failed state write never blocks the agent

  on('agent.report', async ($, e, next) => {
    await join($, e.agentId)
    await update($, lastTool, m => ({ ...m, [e.agentId]: '' }))
    // counted per role name here, not over the list when drawn: a finished agent may leave the list
    const me = (await $.agent.list()).find(a => a.id === e.agentId)
    const run = runOf(await read($, runs), e.agentId)
    const role = `${run}:${me ? me.name ?? me.description : e.agentId}`
    // kept so the agent stays in the tree after the host drops it from the list. Its first start time: the host gives a
    // resumed agent the resume time, and a role keeps its place across rounds (#48)
    if (me) await update($, seen, m => ({ ...m, [me.id]: { id: me.id, name: me.name, description: me.description, parentId: me.parentId, startTime: m[me.id]?.startTime ?? me.startTime } }))
    // each write redraws: the report time goes first, so no redraw counts the round both reported and running
    const t = await tick($)
    await update($, reportedAt, m => ({ ...m, [e.agentId]: t }))
    await update($, rounds, m => ({ ...m, [role]: (m[role] ?? 0) + 1 }))
    await update($, lastReport, m => ({ ...m, [e.agentId]: e.status }))
    await arm($, run)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (id) {
      await join($, id)
      await update($, lastTool, m => ({ ...m, [id]: e.tool }))
      // first tool call since its last report: the agent was resumed for a new round
      const [s, r] = [(await read($, startedAt))[id] ?? 0, (await read($, reportedAt))[id] ?? 0]
      if (r > s) {
        const t = await tick($)
        await update($, startedAt, m => ({ ...m, [id]: t }))
        await markReturn($, id)
        await arm($, runOf(await read($, runs), id))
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
    // one run only, never mixed: the shown one, back as soon as one of its agents works again once hidden
    const r = await read($, runs)
    const listed = await $.agent.list()
    const mine = (id: string) => runOf(r, id) === r.shown
    if (r.isHidden && !listed.some(a => mine(a.id) && BUSY.includes(a.status))) return next(e)
    const first = await read($, seen)
    // ordered by first start: the host gives a resumed agent the resume time (#48)
    const live = listed.filter(a => mine(a.id)).map(a => ({ ...a, startTime: first[a.id]?.startTime ?? a.startTime }))
    const gone = Object.values(first).filter(a => !listed.some(l => l.id === a.id) && mine(a.id))
    // an agent the host dropped has finished: idle, so it shows how its last round ended
    const all = [...live, ...gone.map(a => ({ ...a, status: 'idle' as const }))].sort((a, b) => a.startTime - b.startTime)
    if (all.length === 0 || e.props.hasSurvey) return next(e)

    // one entry per role name: its latest agent, the round counted over every agent of that name
    const nameOf = (a: typeof all[number]) => a.name ?? a.description
    const latest = new Map<string, typeof all[number]>()
    // the agent whose round started last, by our clock; the role keeps its first agent's place (set keeps a key's place)
    all.forEach(a => { if ((started[a.id] ?? 0) >= (started[latest.get(nameOf(a))?.id ?? ''] ?? 0)) latest.set(nameOf(a), a) })
    const agents = [...latest.values()]
    // running counts as a new round unless it reported since it last started: right after a report the list may still say running
    const round = (a: typeof all[number]) =>
      (done[`${r.shown}:${nameOf(a)}`] ?? 0) + (a.status === 'running' && !((reported[a.id] ?? 0) > (started[a.id] ?? 0)) ? 1 : 0)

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

    // a tree taller than the band's rows would scroll, one row showing while Claude works: draw the line instead,
    // for the rest of the run: maxRows shrinks and grows on each turn of Claude's, and the layout must not flip (#35).
    // The title takes a row too
    if (options.layout === 'columns' && entries.length + 1 > e.props.maxRows) squeezed.add(r.shown)
    const isLine = options.layout !== 'columns' || squeezed.has(r.shown)

    // which run this is, since others may work in the background: its id, its first agent's task, how many others work.
    // On the line it shares the row with the entries: the task cut to 30 characters, so it takes little of the row
    const others = new Set(listed.filter(a => BUSY.includes(a.status)).map(a => runOf(r, a.id)).filter(x => x && x !== r.shown)).size
    // counted in code points: a cut never splits an emoji
    const task = [...(all[0].description || all[0].name || '')]
    const title = [`run ${r.shown}`, isLine && task.length > 30 ? `${task.slice(0, 30).join('').trimEnd()}…` : task.join(''), others ? `+${others} in background` : ''].filter(Boolean).join(' · ')

    const { Box, Text } = $.ui.resolve(e)
    const heading = <Text key="title" bold dimColor wrap="truncate-end">{title}</Text>
    if (!isLine) {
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
          {heading}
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
        {heading}
        {entries.map((x, k) => (
          <Text key={x.a.id} wrap="truncate-end" color={x.color} dimColor={!x.color}>
            {x.depth === 0 && k > 0 ? '→ ' : ''}{'› '.repeat(x.depth)}{ICON[x.state]} {nameOf(x.a)}{x.round ? ` ${x.round}` : ''}{x.tool ? ` ${x.tool}` : ''}
          </Text>
        ))}
      </Box>
    )
  })
}
