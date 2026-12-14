import { expect, test } from 'claude-code/testing'

type S = 'pending' | 'running' | 'idle' | 'completed' | 'failed'
const agent = (id: string, name: string, status: S, parentId?: string, startTime = 0) => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const, parentId,
  taskStatus: 'running' as const, label: name, startTime, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})
// these tests check the line layout; columns is the default
const LINE = { options: { layout: 'line' } } as const
// the run's title, bold, checked in its own tests: the rest leave it aside
const notTitle = (t: { props: { bold?: boolean } }) => !t.props.bold
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} }
const report = (agentId: string, status: 'completed' | 'failed' = 'completed') => ({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' as const }, status, text: '' })

test('one entry per role, round number only past round 1', LINE, async ($, on) => {
  let list = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'idle')]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }

  // round 1: no number
  await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
  expect(await lines()).toEqual(['● dev Edit yellow', '→ ○ reviewer dim', '→ ○ qa dim'])

  // dev and reviewer report round 1, the reviewer requests changes, dev resumed for round 2: reviewer sent back
  await $.agent.report(report('d')); await $.agent.report(report('r'))
  list = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'idle')]
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
  expect(await lines()).toEqual(['● dev #2 Read yellow', '→ ✗ reviewer red', '→ ○ qa dim'])

  // round 3: dev reports again, reviewer respawned as a NEW agent of the same name, with a nested helper
  await $.agent.report(report('d'))
  list = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'completed'), agent('q', 'qa', 'idle'),
    agent('r2', 'reviewer', 'running'), agent('h', 'grep-helper', 'running', 'r2')]
  await $.agent.report(report('r', 'failed'))
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'r2' })
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ● reviewer #3 Grep yellow', '› ● grep-helper yellow', '→ ○ qa dim'])

  // reviewer's new agent fails, qa ran and passed
  await $.agent.report(report('r2', 'failed')); await $.agent.report(report('q'))
  list = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'completed'), agent('q', 'qa', 'idle'), agent('r2', 'reviewer', 'failed')]
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✗ reviewer #3 red', '→ ✓ qa green'])
})

test('a role that passed while an earlier one still ran stays green: the earlier one resuming itself is no return', LINE, async ($, on) => {
  let list = [agent('d', 'dev', 'running'), agent('r', 'reviewer', 'idle')]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'd' })
  await $.agent.report(report('r'))
  expect(await lines()).toEqual(['● dev Edit yellow', '→ ✓ reviewer green'])

  // dev reports after the reviewer, then resumes: dev sent nothing back to itself, the reviewer stays green
  await $.agent.report(report('d')); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' }); await $.agent.report(report('d'))
  list = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')]
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✓ reviewer green'])
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'r' }); await $.agent.report(report('r'))
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✓ reviewer #2 green'])
})

test('the list out of start order: roles, the latest agent and red all follow start time', LINE, async ($, on) => {
  // newest first, as a list may come: QA (started last) before Review, the re-run Review r2 before the old r
  let list = [agent('q', 'qa', 'running', undefined, 4), agent('r2', 'reviewer', 'idle', undefined, 3),
    agent('d', 'dev', 'idle', undefined, 1), agent('r', 'reviewer', 'idle', undefined, 2)]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  // dev, reviewer r, dev sent back for round 2, a new reviewer r2 passes, then qa starts
  await $.agent.report(report('d')); await $.agent.report(report('r'))
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' }); await $.agent.report(report('d'))
  await $.agent.report(report('r2'))
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'q' })
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✓ reviewer #2 green', '→ ● qa Read yellow'])
})

test('the role that sent the work back turns red, the roles in between go back to pending', LINE, async ($, on) => {
  const list = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'idle'), agent('p', 'publish', 'idle')]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  // dev, reviewer and qa pass in turn; qa sends the work back: dev resumed
  await $.agent.report(report('d')); await $.agent.report(report('r')); await $.agent.report(report('q'))
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' }); await $.agent.report(report('d'))
  expect(await lines()).toEqual(['✓ dev #2 green', '→ … reviewer dim', '→ ✗ qa red', '→ ○ publish dim'])

  // reviewer runs again: green; then qa: green
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'r' }); await $.agent.report(report('r'))
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✓ reviewer #2 green', '→ ✗ qa red', '→ ○ publish dim'])
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'q' }); await $.agent.report(report('q'))
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✓ reviewer #2 green', '→ ✓ qa #2 green', '→ ○ publish dim'])
})

test('a later role reporting after a return clears it: no red once the work moved past the sender', LINE, async ($, on) => {
  const list = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle'), agent('q', 'qa', 'idle'), agent('p', 'publish', 'idle')]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  // dev, reviewer and qa pass; dev resumed after qa (to push): qa red, reviewer pending
  await $.agent.report(report('d')); await $.agent.report(report('r')); await $.agent.report(report('q'))
  await $.tool.call({ tool: 'Bash', command: 'git push', agentId: 'd' }); await $.agent.report(report('d'))
  expect(await lines()).toEqual(['✓ dev #2 green', '→ … reviewer dim', '→ ✗ qa red', '→ ○ publish dim'])

  // the publisher, after qa on the line, reports: the work moved past qa, all green
  await $.agent.report(report('p'))
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ✓ reviewer green', '→ ✓ qa green', '→ ✓ publish green'])

})

test('round numbers: never drop when an old agent leaves the list, never run ahead right after a report', LINE, async ($, on) => {
  let list = [agent('r', 'reviewer', 'running')]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  // the report arrives while the list still says running: still round 1
  await $.agent.report(report('r'))
  expect(await lines()).toEqual(['● reviewer yellow'])

  // a new reviewer agent runs rounds 2 and 3, then the first one leaves the list: still #3
  list = [agent('r', 'reviewer', 'completed'), agent('r2', 'reviewer', 'idle', undefined, 1)]
  await $.agent.report(report('r2')); await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'r2' }); await $.agent.report(report('r2'))
  expect(await lines()).toEqual(['✓ reviewer #3 green'])
  list = [agent('r2', 'reviewer', 'idle', undefined, 1)]
  expect(await lines()).toEqual(['✓ reviewer #3 green'])
})

test('12 agents wrap whole onto more lines instead of squeezing', LINE, async ($, on) => {
  on('agent.list', () => ({ value: Array.from({ length: 12 }, (_, i) => agent('a' + i, 'agent-' + i, 'running')) }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, bodyColumns: 60 } })
  expect((await ui.drawn())).toMatchObject({ type: 'Box', props: { flexWrap: 'wrap' } })
  const texts = (await ui.findAll({ type: 'Text' })).filter(notTitle)
  expect(texts.length).toBe(12)
  expect(texts.every(t => t.props.wrap === 'truncate-end')).toBe(true)
  await ui.unmount()
})

test('a pending agent is dim, a stopped round shows ✗ in red', LINE, async ($, on) => {
  on('agent.list', () => ({ value: [agent('p', 'docs', 'pending'), agent('s', 'qa', 'idle')] }))
  on('agent.report', (_, e) => ({ text: e.text }))
  await $.agent.report({ ...report('s'), status: 'stopped' })
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' })).filter(notTitle).map(t => `${t.text} ${t.props.color ?? 'dim'}`)).toEqual(['… docs dim', '→ ✗ qa red'])
  await ui.unmount()
})

test('a resumed role keeps its place: the host gives it the resume time as its start (#48)', LINE, async ($, on) => {
  let list = [agent('d', 'dev', 'running', undefined, 1), agent('r', 'reviewer', 'pending', undefined, 2), agent('q', 'qa', 'pending', undefined, 3)]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const lines = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => `${x.text} ${x.props.color ?? 'dim'}`); await ui.unmount(); return t
  }
  const set = (id: string, status: S, startTime?: number) => { list = list.map(a => (a.id === id ? { ...a, status, startTime: startTime ?? a.startTime } : a)) }

  await $.agent.report(report('d')); set('d', 'idle'); set('r', 'running')
  await $.agent.report(report('r')); set('r', 'idle'); set('q', 'running')
  await $.agent.report(report('q')); set('q', 'idle')
  // qa sends the work back: dev resumed for round 2, then the reviewer, each with its resume time as start
  set('d', 'running', 10)
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'd' })
  expect(await lines()).toEqual(['● dev #2 Read yellow', '→ … reviewer dim', '→ ✗ qa red'])
  await $.agent.report(report('d')); set('d', 'idle'); set('r', 'running', 20)
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'r' })
  expect(await lines()).toEqual(['✓ dev #2 green', '→ ● reviewer #2 Read yellow', '→ ✗ qa red'])
})

test('a role keeps its first place, drawn by its latest started agent: an older one resumed after a newer one', LINE, async ($, on) => {
  let list = [agent('d', 'dev', 'idle', undefined, 1), agent('r', 'reviewer', 'idle', undefined, 2), agent('r2', 'reviewer', 'idle', undefined, 3)]
  on('agent.list', () => ({ value: list }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  await $.agent.report(report('d')); await $.agent.report(report('r')); await $.agent.report(report('r2'))
  // r resumed with SendMessage: the host gives it the resume time as its start
  list = list.map(a => (a.id === 'r' ? { ...a, status: 'running' as const, startTime: 10 } : a))
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'r' })
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => x.text)).toEqual(['✓ dev', '→ ● reviewer #3 Read'])
  await ui.unmount()
})
