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

// the block cleared between two rounds, by either trigger, then dev resumed: the squad comes back as it was
for (const by of ['a prompt', 'the two-minute wait'] as const) {
  test(`a squad cleared by ${by} comes back whole once one of its agents works again`, async ($, on) => {
    const { clock, set, start, done, block } = setup(on, $)
    await start('d', 'dev'); await start('r', 'reviewer')
    await done('d'); await done('r')
    set('d', 'running'); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' }); await done('d')
    expect(await block()).toEqual(['run 1 · dev', '✓ dev #2', '✗ reviewer'])

    if (by === 'a prompt') await $.prompt.submit(PROMPT)
    else await clock.advance(120_000)
    expect(await block()).toEqual([])

    // SendMessage resumes dev: a spawn with resume, which starts its round and is no new squad
    await $.agent.spawn({ ...SPAWN, resume: { agentId: 'd' } }); set('d', 'running')
    await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
    expect(await block()).toEqual(['run 1 · dev', '● dev #3 Edit', '✗ reviewer'])
  })
}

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
