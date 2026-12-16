import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type S = 'pending' | 'running' | 'idle'
const agent = (id: string, name: string, status: S) => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const,
  taskStatus: 'running' as const, label: name, startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} }
const SPAWN = { tool_use_id: 't', prompt: 'p', description: 'x', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: false } as const
const report = (agentId: string, status: 'completed' | 'failed' | 'stopped' = 'completed') => ({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' as const }, status, text: '' })

// a fake session: start spawns a squad agent, resume runs a round again, done reports one; rows are the block
// without its title, columns squeezed to single spaces, each with its color
const setup = (on: Parameters<TestBody>[1], $: Parameters<TestBody>[0]) => {
  mock.clock(on)
  let list: ReturnType<typeof agent>[] = []
  on('agent.list', () => ({ value: list }))
  on('agent.spawn', (_, e) => ({ model: 'm', agentId: e.resume?.agentId ?? list.at(-1)!.id }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const set = (id: string, status: S) => { list = list.map(a => (a.id === id ? { ...a, status } : a)) }
  const start = async (id: string, name: string, status: S = 'running') => {
    list = [...list, agent(id, name, status)]
    await $.agent.spawn({ ...SPAWN, description: name })
  }
  const resume = async (id: string) => { set(id, 'running'); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: id }) }
  const done = async (id: string, status?: 'failed' | 'stopped') => { set(id, 'idle'); await $.agent.report(report(id, status)) }
  const rows = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).slice(1).map(x => `${x.text.replace(/ +/g, ' ')} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  return { start, set, resume, done, rows }
}

test('round number only past round 1, counted per row across the agents of that name', async ($, on) => {
  const { start, resume, done, rows } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer', 'idle')
  expect(await rows()).toEqual(['● dev yellow', '○ reviewer dim'])

  // the reviewer requests changes, dev resumed for round 2: the reviewer sent the work back
  await done('d'); await done('r'); await resume('d')
  expect(await rows()).toEqual(['● dev #2 Read yellow', '✗ reviewer red'])

  // a new reviewer agent, started while dev still works, runs round 2 and fails
  await start('r2', 'reviewer'); await done('d'); await done('r2', 'failed')
  expect(await rows()).toEqual(['✓ dev #2 green', '✗ reviewer #2 red'])
})

test('right after a report the host may still list the agent running: no round ahead', async ($, on) => {
  const { start, rows } = setup(on, $)
  await start('r', 'reviewer')
  await $.agent.report(report('r'))
  expect(await rows()).toEqual(['● reviewer yellow'])
})

test('an earlier row resuming after it reported itself sends nothing back: the later one stays green', async ($, on) => {
  const { start, resume, done, rows } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer')
  await done('r'); await done('d'); await resume('d'); await done('d')
  expect(await rows()).toEqual(['✓ dev #2 green', '✓ reviewer green'])
})

test('the row that sent the work back turns red, the rows in between go back to pending, until they run again', async ($, on) => {
  const { start, resume, done, rows } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer'); await start('q', 'qa'); await start('p', 'publish', 'idle')
  await done('d'); await done('r'); await done('q')
  // qa sends the work back: dev resumed
  await resume('d'); await done('d')
  expect(await rows()).toEqual(['✓ dev #2 green', '… reviewer dim', '✗ qa red', '○ publish dim'])
  await resume('r'); await done('r')
  expect(await rows()).toEqual(['✓ dev #2 green', '✓ reviewer #2 green', '✗ qa red', '○ publish dim'])
  await resume('q'); await done('q')
  expect(await rows()).toEqual(['✓ dev #2 green', '✓ reviewer #2 green', '✓ qa #2 green', '○ publish dim'])
})

test('a later row reporting after a return clears it: the work moved past the sender', async ($, on) => {
  const { start, resume, done, rows } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer'); await start('q', 'qa'); await start('p', 'publish', 'idle')
  await done('d'); await done('r'); await done('q')
  // dev resumed after qa, to push: qa red, the reviewer pending; then the publisher reports
  await resume('d'); await done('d')
  await done('p')
  expect(await rows()).toEqual(['✓ dev #2 green', '✓ reviewer green', '✓ qa green', '✓ publish green'])
})

test('a later row starting after a return clears it: the publisher starts once dev pushed after qa', async ($, on) => {
  const { start, resume, done, rows } = setup(on, $)
  await start('d', 'dev'); await done('d'); await start('r', 'reviewer'); await done('r'); await start('q', 'qa'); await done('q')
  // dev resumed after qa, to commit and push: qa red, the reviewer pending until a later row starts
  await resume('d'); await done('d')
  expect(await rows()).toEqual(['✓ dev #2 green', '… reviewer dim', '✗ qa red'])
  await start('p', 'publish')
  expect(await rows()).toEqual(['✓ dev #2 green', '✓ reviewer green', '✓ qa green', '● publish yellow'])
})

test('a pending agent is dim, a stopped round shows ✗ in red', async ($, on) => {
  const { start, done, rows } = setup(on, $)
  await start('p', 'docs', 'pending'); await start('s', 'qa')
  await done('s', 'stopped')
  expect(await rows()).toEqual(['… docs dim', '✗ qa red'])
})
