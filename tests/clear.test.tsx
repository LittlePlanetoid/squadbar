import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type S = 'pending' | 'running' | 'idle'
const agent = (id: string, name: string, status: S, startTime = 0) => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const,
  taskStatus: 'running' as const, label: name, startTime, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})
const LINE = { options: { layout: 'line' } } as const
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} }
// a prompt the person typed
const PROMPT = { text: 'next task', wait: false, origin: { kind: 'composer' } } as const
const SPAWN = { tool_use_id: 't', prompt: 'p', description: 'dev', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: false } as const
const report = (agentId: string) => ({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' as const }, status: 'completed' as const, text: '' })

// a fake session: the list the host answers, a clock that moves when the test says, and the band's texts
const setup = (on: Parameters<TestBody>[1], $: Parameters<TestBody>[0], list: { value: ReturnType<typeof agent>[] }) => {
  const clock = mock.clock(on)
  on('agent.list', () => list)
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const band = async (maxRows = 3) => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows } })
    const t = (await ui.findAll({ type: 'Text' })).map(x => x.text); await ui.unmount(); return t
  }
  return { band, clock }
}

test('a prompt sent once every agent finished clears the band; while one runs it does not', LINE, async ($, on) => {
  const list = { value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'running')] }
  const { band } = setup(on, $, list)
  await $.agent.report(report('d'))

  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual(['✓ dev', '→ ● reviewer'])

  // the finished run stays until the person moves on
  await $.agent.report(report('r'))
  list.value = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')]
  expect(await band()).toEqual(['✓ dev', '→ ✓ reviewer'])

  // the reviewer's result delivered to Claude: not the person moving on
  await $.prompt.submit({ ...PROMPT, origin: { kind: 'task-notification' } })
  expect(await band()).toEqual(['✓ dev', '→ ✓ reviewer'])

  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual([])
})

test('two quiet minutes after the last agent finished clear the band', LINE, async ($, on) => {
  const list = { value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'running')] }
  const { band, clock } = setup(on, $, list)
  await $.agent.report(report('d'))

  // a minute in, the reviewer reports: its two minutes count from then, dev's timer finds the run went on
  await clock.advance(60_000)
  await $.agent.report(report('r'))
  list.value = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')]
  await clock.advance(119_000)
  expect(await band()).toEqual(['✓ dev', '→ ✓ reviewer'])

  await clock.advance(1_000)
  expect(await band()).toEqual([])
})

// QA-7: the band cleared between two rounds, by either trigger, then dev resumed: the run comes back as it was
for (const by of ['a prompt', 'the two-minute wait'] as const) {
  test(`a run cleared by ${by} comes back whole once one of its agents works again`, LINE, async ($, on) => {
    const list = { value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')] }
    const { band, clock } = setup(on, $, list)
    on('agent.spawn', () => ({ model: 'm', agentId: 'd' }))
    await $.agent.report(report('d')); await $.agent.report(report('r'))
    await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
    await $.agent.report(report('d'))
    expect(await band()).toEqual(['✓ dev #2', '→ ✗ reviewer'])

    if (by === 'a prompt') await $.prompt.submit(PROMPT)
    else await clock.advance(120_000)
    expect(await band()).toEqual([])

    // SendMessage resumes dev: a spawn with resume, which starts its round and is no new run
    await $.agent.spawn({ ...SPAWN, resume: { agentId: 'd' } })
    list.value = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle')]
    expect(await band()).toEqual(['● dev #3', '→ ✗ reviewer'])
    await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
    expect(await band()).toEqual(['● dev #3 Edit', '→ ✗ reviewer'])
  })
}

test('a new agent while a run is hidden starts a fresh run: round 1, columns again, the old agents gone', async ($, on) => {
  const list = { value: [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle')] }
  const { band } = setup(on, $, list)
  on('agent.spawn', () => ({ model: 'm', agentId: 'q' }))
  await $.agent.report(report('d')); await $.agent.report(report('r'))
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
  // too short for the tree: the line, dev in round 2, the reviewer that sent it back red
  expect(await band(1)).toEqual(['● dev #2 Read', '→ ✗ reviewer'])

  await $.agent.report(report('d'))
  list.value = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')]
  await $.prompt.submit(PROMPT)
  expect(await band(10)).toEqual([])

  // the host still lists dev and the reviewer: they stay hidden
  list.value = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'running', 1)]
  await $.agent.spawn({ ...SPAWN, description: 'qa' })
  expect(await band(10)).toEqual(['── ', '● qa'])

  // dev resumed after that joins the new run, from round 1
  list.value = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'running', 1)]
  await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
  expect(await band(10)).toEqual(['┌─ ', '● dev    Edit', '└─ ', '● qa'])
})
