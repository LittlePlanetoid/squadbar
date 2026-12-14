import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type S = 'pending' | 'running' | 'idle' | 'killed'
const agent = (id: string, name: string, status: S, startTime = 0) => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const,
  taskStatus: 'running' as const, label: name, startTime, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})
const LINE = { options: { layout: 'line' } } as const
// the run's title, bold, checked in its own tests: the rest leave it aside
const notTitle = (t: { props: { bold?: boolean } }) => !t.props.bold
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
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => x.text); await ui.unmount(); return t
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

  // dev resumed after that works in the background, in its own run (#37)
  list.value = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'running', 1)]
  await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
  expect(await band(10)).toEqual(['── ', '● qa'])
})

// #37: one run on the band, never mixed. Run 1 (dev, reviewer) finished and cleared, then run 2 (qa) started
const twoRuns = async ($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) => {
  const list = { value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')] }
  const { band, clock } = setup(on, $, list)
  on('agent.spawn', (_, e) => ({ model: 'm', agentId: e.resume?.agentId ?? e.description![0] }))
  await $.agent.report(report('d')); await $.agent.report(report('r'))
  await $.prompt.submit(PROMPT)
  list.value = [...list.value, agent('q', 'qa', 'running', 1)]
  await $.agent.spawn({ ...SPAWN, description: 'qa' })
  // an agent resumed with SendMessage, and one reporting
  const resume = async (id: string) => {
    await $.agent.spawn({ ...SPAWN, resume: { agentId: id } })
    list.value = list.value.map(a => (a.id === id ? { ...a, status: 'running' as const } : a))
    await $.tool.call({ tool: 'Read', file_path: '/a', agentId: id })
  }
  const done = (id: string) => { list.value = list.value.map(a => (a.id === id ? { ...a, status: 'idle' as const } : a)); return $.agent.report(report(id)) }
  // a new agent, its id the first letter of its name
  const spawn = async (name: string, parentAgentId?: string) => {
    list.value = [...list.value, agent(name[0], name, 'running', 5)]
    await $.agent.spawn({ ...SPAWN, description: name, ...(parentAgentId ? { parentAgentId } : {}) })
  }
  return { band, clock, resume, done, spawn, list }
}

test('an agent of an older run resumed works in the background: not drawn, no round or mark in the shown run', LINE, async ($, on) => {
  const { band, resume, done } = await twoRuns($, on)
  await done('q')
  expect(await band()).toEqual(['✓ qa'])
  // in one run the reviewer, earlier on the line, starting after qa reported would turn qa red
  await resume('r')
  expect(await band()).toEqual(['✓ qa'])
  await done('r')
  expect(await band()).toEqual(['✓ qa'])
})

test('once the shown run clears, the newest run still working in the background takes the band', LINE, async ($, on) => {
  const { band, resume, done } = await twoRuns($, on)
  await resume('r')
  await done('q')
  expect(await band()).toEqual(['✓ qa'])
  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual(['✓ dev', '→ ● reviewer #2 Read'])
  // then it clears like any run
  await done('r')
  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual([])
})

test('red marks stay within a run: dev of run 1 resumed after qa of run 2 reported still marks its own reviewer', LINE, async ($, on) => {
  const { band, resume, done } = await twoRuns($, on)
  await done('q')
  await resume('d')
  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual(['● dev #2 Read', '→ ✗ reviewer'])
})

test('a new agent listed before its spawn hook ran is not drawn into the hidden run', LINE, async ($, on) => {
  const list = { value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')] }
  const { band } = setup(on, $, list)
  await $.agent.report(report('d')); await $.agent.report(report('r'))
  await $.prompt.submit(PROMPT)
  list.value = [...list.value, agent('q', 'qa', 'running', 1)]
  expect(await band()).toEqual([])
})

test('a background team goes on across its turns within two minutes: rounds and marks kept', LINE, async ($, on) => {
  const { band, clock, resume, done } = await twoRuns($, on)
  await resume('r')
  await done('r')
  // nothing of run 1 works now; dev resumed a minute later is the same run going on
  await clock.advance(60_000)
  await resume('d')
  await done('q')
  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual(['● dev #2 Read', '→ ✗ reviewer #2'])
})

test('a run quiet in the background for two minutes is dropped: never drawn again, its state gone', LINE, async ($, on) => {
  const { band, clock, resume, done } = await twoRuns($, on)
  await resume('r')
  await done('r')
  await clock.advance(120_000)
  await done('q')
  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual([])
  // its state is gone: resumed once more, the reviewer starts a run of its own from round 1, no #3
  await resume('r')
  expect(await band()).toEqual(['● reviewer Read'])
})

test('a run quiet in the background, not yet dropped, does not take the band', LINE, async ($, on) => {
  const { band, resume, done } = await twoRuns($, on)
  await resume('r')
  await done('r')
  await done('q')
  await $.prompt.submit(PROMPT)
  expect(await band()).toEqual([])
})

test('the newest run resumed takes the band back from an older one that took the hidden band', LINE, async ($, on) => {
  const { band, resume, done } = await twoRuns($, on)
  await done('q'); await $.prompt.submit(PROMPT)
  await resume('r')
  expect(await band()).toEqual(['✓ dev', '→ ● reviewer #2 Read'])
  await resume('q')
  expect(await band()).toEqual(['● qa #2 Read'])
})

test('a new agent while an older run took the band starts a new run, on the band', LINE, async ($, on) => {
  const { band, resume, done, spawn } = await twoRuns($, on)
  await resume('d'); await done('q'); await $.prompt.submit(PROMPT)
  expect(await band()).toEqual(['● dev #2 Read', '→ ✗ reviewer'])
  await spawn('planner')
  expect(await band()).toEqual(['● planner'])
})

test('a helper spawned by a background agent stays in its run, not drawn', LINE, async ($, on) => {
  const { band, resume, spawn } = await twoRuns($, on)
  await resume('r')
  await spawn('helper', 'r')
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'h' })
  expect(await band()).toEqual(['● qa'])
})

test('a background run whose agent was killed without a report is dropped two minutes on', LINE, async ($, on) => {
  const { band, clock, resume, done, list } = await twoRuns($, on)
  await resume('r')
  // still working when its first two minutes are up; killed after that, dropped two minutes later
  await clock.advance(130_000)
  list.value = list.value.map(a => (a.id === 'r' ? { ...a, status: 'killed' as const } : a))
  await clock.advance(120_000)
  await done('q'); await $.prompt.submit(PROMPT)
  expect(await band()).toEqual([])
  // dropped: resumed, the reviewer starts a run of its own, no #2
  await resume('r')
  expect(await band()).toEqual(['● reviewer Read'])
})

test('leaving the band starts a run\'s two minutes again: the newest run resumed then takes the band back', LINE, async ($, on) => {
  const { band, clock, resume, done } = await twoRuns($, on)
  await done('q')
  await clock.advance(30_000)
  await $.prompt.submit(PROMPT)
  await resume('r')
  // two minutes after qa reported, but not after its run left the band
  await clock.advance(100_000)
  await resume('q')
  expect(await band()).toEqual(['● qa #2 Read'])
})

test('a helper listed before its spawn hook, while an older run is on the band, joins its parent\'s run', LINE, async ($, on) => {
  const { band, resume, done, list } = await twoRuns($, on)
  await resume('d'); await done('q'); await $.prompt.submit(PROMPT)
  list.value = [...list.value, { ...agent('h', 'helper', 'running', 5), parentId: 'd' }]
  await done('d'); await $.prompt.submit(PROMPT)
  await $.agent.spawn({ ...SPAWN, description: 'helper', parentAgentId: 'd' })
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'h' })
  expect(await band()).toEqual(['✓ dev #2', '› ● helper Grep', '→ ✗ reviewer'])
})

test('a resumed round seen only by a tool call starts the two minutes: an agent killed then still clears the band', LINE, async ($, on) => {
  const list = { value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')] }
  const { band, clock } = setup(on, $, list)
  await $.agent.report(report('r')); await $.agent.report(report('d'))
  await clock.advance(100_000)
  list.value = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle')]
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
  await clock.advance(10_000)
  list.value = [agent('d', 'dev', 'killed'), agent('r', 'reviewer', 'idle')]
  await clock.advance(10_000)
  expect(await band()).toEqual(['✗ dev', '→ ✓ reviewer'])
  await clock.advance(100_000)
  expect(await band()).toEqual([])
})

test('the title counts the other runs working in the background', LINE, async ($, on) => {
  const { resume, done } = await twoRuns($, on)
  const title = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' }))[0]?.text; await ui.unmount(); return t
  }
  expect(await title()).toBe('run 2 · qa')
  await resume('r')
  expect(await title()).toBe('run 2 · qa · +1 in background')
  await done('r')
  expect(await title()).toBe('run 2 · qa')
})
