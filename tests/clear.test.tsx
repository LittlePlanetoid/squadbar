import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type S = 'pending' | 'running' | 'idle' | 'killed'
const agent = (id: string, name: string, status: S) => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const,
  taskStatus: 'running' as const, label: name, startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} }
// a prompt the person typed
const PROMPT = { text: 'next task', wait: false, origin: { kind: 'composer' } } as const
const SPAWN = { tool_use_id: 't', prompt: 'p', description: 'x', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: false } as const
const report = (agentId: string) => ({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' as const }, status: 'completed' as const, text: '' })

// a fake session: the list the host answers, a clock that moves when the test says, and the block (columns squeezed)
const setup = (on: Parameters<TestBody>[1], $: Parameters<TestBody>[0]) => {
  const clock = mock.clock(on)
  let list: ReturnType<typeof agent>[] = []
  on('agent.list', () => ({ value: list }))
  on('agent.spawn', (_, e) => ({ model: 'm', agentId: e.resume?.agentId ?? list.at(-1)!.id }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const set = (id: string, status: S) => { list = list.map(a => (a.id === id ? { ...a, status } : a)) }
  const start = async (id: string, name: string) => {
    list = [...list, agent(id, name, 'running')]
    await $.agent.spawn({ ...SPAWN, description: name })
  }
  const done = async (id: string) => { set(id, 'idle'); await $.agent.report(report(id)) }
  const block = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).map(x => x.text.replace(/ +/g, ' ')); await ui.unmount(); return t
  }
  return { clock, set, start, done, block }
}

test('a prompt sent once every agent finished clears the block; while one runs it does not', async ($, on) => {
  const { start, done, block } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer'); await done('d')
  await $.prompt.submit(PROMPT)
  expect(await block()).toEqual(['run 1 · dev', '✓ dev', '● reviewer'])

  // the reviewer's result delivered to Claude: not the person moving on
  await done('r')
  await $.prompt.submit({ ...PROMPT, origin: { kind: 'task-notification' } })
  expect(await block()).toEqual(['run 1 · dev', '✓ dev', '✓ reviewer'])

  await $.prompt.submit(PROMPT)
  expect(await block()).toEqual([])
})

test('two quiet minutes after the last report clear the block', async ($, on) => {
  const { clock, start, done, block } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer'); await done('d')
  // a minute in, the reviewer reports: the two minutes count from then
  await clock.advance(60_000)
  await done('r')
  await clock.advance(119_000)
  expect(await block()).toEqual(['run 1 · dev', '✓ dev', '✓ reviewer'])
  await clock.advance(1_000)
  expect(await block()).toEqual([])
})

test('an agent killed without a report still clears the block two minutes on', async ($, on) => {
  const { clock, set, start, block } = setup(on, $)
  await start('d', 'dev')
  // still running when its two minutes are up: looked at again two minutes later
  await clock.advance(130_000)
  set('d', 'killed')
  expect(await block()).toEqual(['run 1 · dev', '✗ dev'])
  await clock.advance(120_000)
  expect(await block()).toEqual([])
})

// dev finished round 2 after the reviewer: the run has a round count and a red mark
const twoRounds = async ($: Parameters<TestBody>[0], { set, start, done }: ReturnType<typeof setup>) => {
  await start('d', 'dev'); await start('r', 'reviewer')
  await done('d'); await done('r')
  set('d', 'running'); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' }); await done('d')
}

test('a squad cleared by the two-minute wait comes back whole once one of its agents works again', async ($, on) => {
  const t = setup(on, $); const { clock, set, block } = t
  await twoRounds($, t)
  expect(await block()).toEqual(['run 1 · dev', '✓ dev #2', '✗ reviewer'])
  await clock.advance(120_000)
  expect(await block()).toEqual([])

  // SendMessage resumes dev: a spawn with resume, which starts its round and is no new squad
  await $.agent.spawn({ ...SPAWN, resume: { agentId: 'd' } }); set('d', 'running')
  await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
  expect(await block()).toEqual(['run 1 · dev', '● dev #3 Edit', '✗ reviewer'])
})

// the person moved on: the old run is over, resumed agents start the next one, rounds from 1, no red marks. A quiet
// timer before or after the prompt changes nothing
for (const by of ['a prompt', 'a prompt, then the two-minute wait', 'the two-minute wait, then a prompt'] as const) {
  test(`members resumed after ${by} cleared the squad start a new run together`, async ($, on) => {
    const t = setup(on, $); const { clock, set, block } = t
    await twoRounds($, t)
    if (by.startsWith('the two')) await clock.advance(120_000)
    await $.prompt.submit(PROMPT)
    if (by.endsWith('wait')) await clock.advance(120_000)
    expect(await block()).toEqual([])

    await $.agent.spawn({ ...SPAWN, resume: { agentId: 'd' } }); set('d', 'running')
    await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
    expect(await block()).toEqual(['run 2 · dev', '● dev Edit'])
    await $.agent.spawn({ ...SPAWN, resume: { agentId: 'r' } }); set('r', 'running')
    expect(await block()).toEqual(['run 2 · dev', '● dev Edit', '● reviewer'])
  })
}

test('after a prompt cleared the squad, a tool call or a late report of a member alone keeps it hidden', async ($, on) => {
  const t = setup(on, $); const { set, done, block } = t
  await twoRounds($, t)
  await $.prompt.submit(PROMPT)
  set('d', 'running'); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
  expect(await block()).toEqual([])
  await $.agent.report(report('r'))
  expect(await block()).toEqual([])
  await done('d')
  expect(await block()).toEqual([])
})

test('a new agent once the squad cleared starts a new squad: it replaces the old one', async ($, on) => {
  const { set, start, done, block } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer'); await done('d'); await done('r')
  set('d', 'running'); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' }); await done('d')
  await $.prompt.submit(PROMPT)

  // the host still lists dev and the reviewer: they are gone from the block, rounds start over
  await start('q', 'qa')
  expect(await block()).toEqual(['run 2 · qa', '● qa'])
  // an old agent's tool call is no work of this squad
  set('d', 'running'); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
  expect(await block()).toEqual(['run 2 · qa', '● qa'])
})

// a dev run after a finished one: no prompt and no two quiet minutes in between
const team = async (start: (id: string, name: string) => Promise<void>, sfx: string) => {
  for (const n of ['dev', 'reviewer', 'qa', 'publisher']) await start(`${n}${sfx}`, `${n}${sfx}`)
}
const finish = async (done: (id: string) => Promise<void>, sfx: string) => {
  for (const n of ['dev', 'reviewer', 'qa', 'publisher']) await done(`${n}${sfx}`)
}

test('a new team of another issue once the last one finished starts a new run with its own rows', async ($, on) => {
  const { start, done, block } = setup(on, $)
  await team(start, '-57'); await finish(done, '-57')
  await team(start, '-12')
  expect(await block()).toEqual(['run 2 · dev-12', '● dev-12', '● reviewer-12', '● qa-12', '● publisher-12'])
})

test('a new agent of a name the finished squad has starts a new run', async ($, on) => {
  const { start, done, block } = setup(on, $)
  await team(start, ''); await finish(done, '')
  await start('d2', 'dev')
  expect(await block()).toEqual(['run 2 · dev', '● dev'])
})

test('a late member of the same issue joins the finished squad, however late', async ($, on) => {
  const { clock, start, done, block } = setup(on, $)
  for (const n of ['dev-57', 'reviewer-57', 'qa-57']) { await start(n, n); await done(n) }
  await clock.advance(90_000)
  await start('publisher-57', 'publisher-57')
  expect(await block()).toEqual(['run 1 · dev-57', '✓ dev-57', '✓ reviewer-57', '✓ qa-57', '● publisher-57'])
})

test('a new agent without an issue number joins the finished squad: a resume after it stays in the run', async ($, on) => {
  const { set, start, done, block } = setup(on, $)
  await team(start, '-57'); await finish(done, '-57')
  await start('e', 'explore'); await done('e')
  await $.agent.spawn({ ...SPAWN, resume: { agentId: 'dev-57' } }); set('dev-57', 'running')
  // '✗ explore' records today's behaviour (QA-6: a helper takes the red mark), not a goal
  expect(await block()).toEqual(['run 1 · dev-57', '● dev-57 #2', '… reviewer-57', '… qa-57', '… publisher-57', '✗ explore'])
})

test('a second helper of one name between rounds joins: the team keeps its run', async ($, on) => {
  const { set, start, done, block } = setup(on, $)
  await team(start, '-57'); await finish(done, '-57')
  await start('e', 'explore'); await done('e')
  await $.agent.spawn({ ...SPAWN, resume: { agentId: 'dev-57' } }); set('dev-57', 'running'); await done('dev-57')
  await start('e2', 'explore'); await done('e2')
  await $.agent.spawn({ ...SPAWN, resume: { agentId: 'reviewer-57' } }); set('reviewer-57', 'running')
  expect(await block()).toEqual(['run 1 · dev-57', '✓ dev-57 #2', '● reviewer-57 #2', '… qa-57', '… publisher-57', '✗ explore #2'])
})

test('a finished member resumed after a long wait stays in its run', async ($, on) => {
  const { clock, set, start, done, block } = setup(on, $)
  await team(start, '-57'); await finish(done, '-57')
  await clock.advance(90_000)
  await $.agent.spawn({ ...SPAWN, resume: { agentId: 'dev-57' } }); set('dev-57', 'running')
  // the publisher reported last: it sent the work back, the rows in between run again
  expect(await block()).toEqual(['run 1 · dev-57', '● dev-57 #2', '… reviewer-57', '… qa-57', '✗ publisher-57'])
})

test('a new agent of another issue while a member still runs joins the squad', async ($, on) => {
  const { start, done, block } = setup(on, $)
  await team(start, '-57'); for (const n of ['reviewer-57', 'qa-57', 'publisher-57']) await done(n)
  await start('dev-12', 'dev-12')
  expect(await block()).toEqual(['run 1 · dev-57', '● dev-57', '✓ reviewer-57', '✓ qa-57', '✓ publisher-57', '● dev-12'])
})
