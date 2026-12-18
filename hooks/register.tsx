import { atom, read, update } from 'claude-code'
import type { AgentStatus, EngineInterface, Register } from 'claude-code'
import type { Squad } from '../types'

const lastTool = atom({ plugin: 'squadview', key: 'lastTool' } as const, {})
const rounds = atom({ plugin: 'squadview', key: 'rounds' } as const, {})
const lastReport = atom({ plugin: 'squadview', key: 'lastReport' } as const, {})
const clock = atom({ plugin: 'squadview', key: 'clock' } as const, 0)
const startedAt = atom({ plugin: 'squadview', key: 'startedAt' } as const, {})
const reportedAt = atom({ plugin: 'squadview', key: 'reportedAt' } as const, {})
const returned = atom({ plugin: 'squadview', key: 'returned' } as const, {})
const squad = atom({ plugin: 'squadview', key: 'squad' } as const, { n: 0, task: '', isHidden: true, of: {}, names: {}, rows: [] })

// how long a finished squad stays on the band with nothing running, unless the person sends a prompt first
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

type $ = Parameters<typeof read>[0]

// the run log: AI_env provides /logs; a hooks module has no Node and $.fs has no append, so `sh >>` appends. A missing
// or read-only /logs fails the redirect (never creating it) and the line is dropped. Lines queue so they stay in order,
// and nobody awaits them. Only names, states and numbers: never a task, prompt or tool input
const LOG = '/logs/squadview.log'
let logged = Promise.resolve()
function log($: EngineInterface, level: 'INFO' | 'ERROR', event: string, detail = '') {
  const line = [new Date().toISOString().replace(/\.\d+Z$/, 'Z'), level, event, detail.replace(/[\r\n]/g, ' ')].filter(Boolean).join(' ')
  logged = logged.then(() => $.process.run(['sh', '-c', 'printf "%s\\n" "$1" >> "$2"', 'sh', line, LOG], { timeoutMs: 2000 })).then(() => {}, () => {})
}
// an agent's own name, kept at spawn as the host stops listing it once finished; '-' for none
const who = (s: Squad, id: string) => s.names?.[id] ?? '-'
// rows drawn red as sent back, "squad row", at the last draw: a change is logged once
// shortcut: a reload empties this, so a row already red logs sendback again; keep it in an atom if that matters
let sentBack = new Set<string>()

// a counter, not Date.now(): two events in the same millisecond must still be ordered
async function tick($: $) {
  let t = 0
  await update($, clock, c => (t = c + 1))
  return t
}

// an agent starts a round: the agent that reported last may have sent the work back to it; whether
// it did (the starter's row comes earlier) is decided when the block is drawn
async function markReturn($: $, by: string) {
  const reports = await read($, reportedAt)
  const last = Object.keys(reports).reduce<string | undefined>((x, id) => (!x || (reports[id] ?? 0) > (reports[x] ?? 0) ? id : x), undefined)
  if (!last || last === by) return
  const at = await tick($)
  // marks since its last report add up: a later start must not hide the real return
  await update($, returned, m => ({ ...m, [last]: { at, by: [...((m[last]?.at ?? 0) > (reports[last] ?? 0) ? m[last]?.by ?? [] : []), by] } }))
}

// an agent of the squad works: the block comes back if it was cleared. false for any other agent (a helper), and
// once a prompt of the person cleared the squad: only a resume (agent.spawn) starts its next run
async function member($: $, id: string) {
  const s = await read($, squad)
  if (!s.of[id] || (s.isHidden && s.clearedBy === 'person')) return false
  if (s.isHidden) await update($, squad, x => ({ ...x, isHidden: false }))
  return true
}

// one of the squad's agents runs, waits or is pending
async function working($: EngineInterface, s: Squad) {
  return (await $.agent.list()).some(a => s.of[a.id] && BUSY.includes(a.status))
}

// a name's issue suffix: dev-57 -> 57, '' for none
const suffix = (name: string) => /-(\d+)$/.exec(name)?.[1] ?? ''

// the next squad, replacing x: round counts are keyed by squad number and start over; state keyed by agent id
// (last report, spawn and report times, returns) is read only for agents in the squad, so it carries over only for an
// old agent resumed into it, as that agent's latest round
function newSquad(x: Squad, task: string): Squad {
  return { n: x.n + 1, task, isHidden: false, of: {}, names: {}, rows: [] }
}

// the squad is over unless one of its agents works: the block clears, kept in case it goes on. by: what cleared it;
// the quiet timer after a prompt leaves it cleared by the person
async function clear($: EngineInterface, by: 'person' | 'quiet') {
  const s = await read($, squad)
  if (await working($, s)) return false
  if (!s.isHidden) log($, 'INFO', 'clear', `run ${s.n} by ${by}`)
  await update($, squad, x => ({ ...x, isHidden: true, clearedBy: x.isHidden && x.clearedBy === 'person' ? 'person' : by }))
  return true
}

// the clock of the squad's latest spawn, report or resumed round
async function latest($: $) {
  return Math.max(0, ...Object.values(await read($, startedAt)), ...Object.values(await read($, reportedAt)))
}

// shortcut: a reload loses pending timers, so only the next prompt clears then; arm again at session.start if that matters
// QUIET_MS on, if the squad had nothing since (no spawn, report or resumed round), it clears; still working: look again
// then, so an agent killed without a report still ends the squad
async function arm($: EngineInterface) {
  const t = await latest($)
  $.clock.after(QUIET_MS, () => { quiet($, t).catch(() => log($, 'ERROR', 'quiet', 'failed')) })
}
async function quiet($: EngineInterface, t: number) {
  if ((await latest($)) !== t) return
  if (!(await clear($, 'quiet'))) return arm($)
}

/** Shows, above the prompt, the squad of sub-agents the main session started: one row each, with its last tool, its rounds and how its last round ended. */
export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    if (PERSON.includes(e.origin.kind)) await clear($, 'person')
    return next(e)
  }).catch(($, e, next) => { log($, 'ERROR', 'prompt.submit', next.error.kind); return next(e) })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    const id = r.agentId
    // the squad: agents the main session starts. A helper, started by an agent, is ignored
    if (id && !e.parentAgentId) {
      const me = (await $.agent.list()).find(a => a.id === id)
      const name = me ? me.name ?? me.description : e.description ?? id
      const task = me?.description ?? e.description ?? ''
      // a new agent starts a new squad that replaces the current one once it cleared (a resumed member too, if a prompt
      // of the person cleared it), or once it is finished and the
      // agent is of a new team: a name with an issue suffix no row has, or a name it already has (unsuffixed: only in a
      // squad with no suffixed row, a plain-name team). A late member, or a helper without a suffix between rounds, joins
      const s = await read($, squad)
      const idle = !(await working($, s))
      // one update, so agents spawned at once never both start a squad (idle counts only if no other spawn replaced s
      // since); a row per name, in first-start order: an agent of a name already there takes that row
      await update($, squad, x => {
        const own = suffix(name)
        const repeat = x.rows.includes(name) && (own !== '' || x.rows.every(r => suffix(r) === ''))
        const team = repeat || (own !== '' && !x.rows.some(r => suffix(r) === own))
        const fresh = x.isHidden ? !x.of[id] || x.clearedBy === 'person' : !x.of[id] && idle && x.n === s.n && team
        const b = fresh ? newSquad(x, task) : x
        return { ...b, isHidden: false, of: { ...b.of, [id]: name }, names: { ...b.names, [id]: me?.name ?? '-' }, rows: b.rows.includes(name) ? b.rows : [...b.rows, name] }
      })
      const n = (await read($, squad)).n
      if (n !== s.n) log($, 'INFO', 'squad', `run ${n}`)
      log($, 'INFO', 'start', `${me?.name ?? '-'} run ${n}`)
      await update($, lastTool, m => ({ ...m, [id]: '' }))
      const t = await tick($)
      await update($, startedAt, m => ({ ...m, [id]: t }))
      await markReturn($, id)
      await arm($)
    }
    return r
  }).catch(($, e, next) => { log($, 'ERROR', 'agent.spawn', next.error.kind); return next(e) }) // a failed state write never blocks the agent

  on('agent.report', async ($, e, next) => {
    const id = e.agentId
    if (await member($, id)) {
      const s = await read($, squad)
      const role = `${s.n}:${s.of[id]}`
      await update($, lastTool, m => ({ ...m, [id]: '' }))
      // each write redraws: the report time goes first, so no redraw counts the round both reported and running
      const t = await tick($)
      await update($, reportedAt, m => ({ ...m, [id]: t }))
      // counted per squad and row name: a row keeps its count across the agents of that name
      let n = 0
      await update($, rounds, m => ({ ...m, [role]: (n = (m[role] ?? 0) + 1) }))
      await update($, lastReport, m => ({ ...m, [id]: e.status }))
      log($, 'INFO', 'report', `${who(s, id)} ${e.status} run ${s.n} round ${n}`)
      await arm($)
    }
    return next(e)
  }).catch(($, e, next) => { log($, 'ERROR', 'agent.report', next.error.kind); return next(e) })

  on('tool.call', async ($, e, next) => {
    const id = e.agentId
    if (id && (await member($, id))) {
      await update($, lastTool, m => ({ ...m, [id]: e.tool }))
      // first tool call since its last report: the agent was resumed for a new round
      const [s, r] = [(await read($, startedAt))[id] ?? 0, (await read($, reportedAt))[id] ?? 0]
      if (r > s) {
        const t = await tick($)
        await update($, startedAt, m => ({ ...m, [id]: t }))
        await markReturn($, id)
        await arm($)
      }
    }
    return next(e)
  }).catch(($, e, next) => { log($, 'ERROR', 'tool.call', next.error.kind); return next(e) })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const s = await read($, squad)
    if (s.isHidden || s.rows.length === 0 || e.props.hasSurvey) return next(e)
    const tools = await read($, lastTool)
    const done = await read($, rounds)
    const ended = await read($, lastReport)
    const back = await read($, returned)
    const started = await read($, startedAt)
    const reported = await read($, reportedAt)
    const listed = await $.agent.list()

    // the row an agent is on, rows in first-start order
    const at = (id: string) => s.rows.indexOf(s.of[id] ?? '')
    // work sent back: an agent (from) reported last before an earlier row (to) started a round. The sender turns red,
    // the rows in between go back to pending, until they run again
    // a later row starting or reporting after the return means the work moved past the sender again
    const resolved = (r: { from: string, at: number }) =>
      Object.keys(s.of).some(x => at(x) > at(r.from) && Math.max(started[x] ?? 0, reported[x] ?? 0) > r.at)
    const returns = Object.entries(back).flatMap(([from, b]) => b.by.map(by => ({ from, to: at(by), at: b.at })))
      .filter(r => r.to >= 0 && r.to < at(r.from) && !resolved(r))
    const since = (id: string) => returns.filter(r => r.at > (reported[id] ?? 0))

    const rows = s.rows.map(name => {
      // drawn by an agent of that name still working (not reported since it started: the list may lag a report),
      // else the one whose round started last
      const busy = (x: string) => BUSY.includes(listed.find(a => a.id === x)?.status ?? 'idle') && !((reported[x] ?? 0) > (started[x] ?? 0))
      const key = (x: string) => [busy(x) ? 1 : 0, started[x] ?? 0] as const
      const id = Object.keys(s.of).filter(x => s.of[x] === name).reduce((x, y) => {
        const [a, b] = [key(x), key(y)]
        return b[0] > a[0] || (b[0] === a[0] && b[1] >= a[1]) ? y : x
      })
      // an agent the host no longer lists has finished: idle, so it shows how its last round ended
      const status = listed.find(a => a.id === id)?.status ?? 'idle'
      let state: keyof typeof ICON = status === 'idle' ? ended[id] ?? 'idle' : status
      const sent = state === 'completed' && since(id).some(r => r.from === id)
      if (state === 'completed') state = sent ? 'failed' : since(id).some(r => r.to < at(id) && at(id) < at(r.from)) ? 'pending' : state
      // running counts as a new round unless it reported since it last started: right after a report the list may still say running
      const n = (done[`${s.n}:${name}`] ?? 0) + (status === 'running' && !((reported[id] ?? 0) > (started[id] ?? 0)) ? 1 : 0)
      return { id, name, sent, color: COLOR[state], label: `${ICON[state]} ${name}`, round: n > 1 ? `#${n}` : '', tool: status === 'running' ? tools[id] ?? '' : '' }
    })
    // a row turning red as sent back, or back from red in the same squad, is logged once
    const red = new Set(rows.filter(r => r.sent).map(r => `${s.n} ${r.name}`))
    for (const r of rows) {
      const k = `${s.n} ${r.name}`
      if (red.has(k) !== sentBack.has(k)) log($, 'INFO', red.has(k) ? 'sendback' : 'resolved', `${who(s, r.id)} run ${s.n}`)
    }
    sentBack = red
    const w = Math.max(...rows.map(r => r.label.length))
    const rw = Math.max(...rows.map(r => r.round.length))

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Text bold dimColor wrap="truncate-end">{[`run ${s.n}`, s.task].filter(Boolean).join(' · ')}</Text>
        {rows.map(r => (
          <Text key={r.id} wrap="truncate-end" color={r.color} dimColor={!r.color}>
            {`${r.label.padEnd(w)}  ${r.round.padEnd(rw)}  ${r.tool}`.trimEnd()}
          </Text>
        ))}
      </Box>
    )
  })
}
