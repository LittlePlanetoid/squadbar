import { expect, test } from 'claude-code/testing'

const agent = (id: string, name: string, status: 'running' | 'idle') => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const,
  taskStatus: 'running' as const, label: name, startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})

// these tests check the line layout; columns is the default
const LINE = { options: { layout: 'line' } } as const
// the run's title, bold, checked in its own tests: the rest leave it aside
const notTitle = (t: { props: { bold?: boolean } }) => !t.props.bold
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} }

test('working agent shows its tool, the idle one without', LINE, async ($, on) => {
  on('agent.list', () => ({ value: [agent('a1', 'dev', 'running'), agent('a2', 'reviewer', 'idle')] }))
  on('tool.call', () => ({ result: {} }))
  on('agent.report', (_, e) => ({ text: e.text }))

  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  await $.agent.report({ agentId: 'a2', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: '' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'squadview', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 3 }, view: {} } })
    expect((await ui.find({ type: 'Text', text: /● dev/ }))?.text).toBe('● dev Bash')
    expect((await ui.find({ type: 'Text', text: /reviewer/ }))?.text).toBe('→ ✓ reviewer')
    await ui.unmount()
  }
})

test('layout setting: line draws the line', { options: { layout: 'line' } }, async ($, on) => {
  on('agent.list', () => ({ value: [agent('a', 'dev', 'running')] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} } })
  expect((await ui.findAll({ type: 'Text' })).filter(notTitle).map(t => t.text)).toEqual(['● dev'])
  await ui.unmount()
})

test('layout columns, the default: one row per agent, tree lines, aligned columns', async ($, on) => {
  let list = [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle'), { ...agent('h', 'helper', 'idle'), parentId: 'r' },
    agent('q', 'qa', 'running'), { ...agent('p', 'publish', 'idle'), status: 'pending' as const }]
  on('agent.list', () => ({ value: list }))
  on('tool.call', () => ({ result: {} }))
  on('agent.report', (_, e) => ({ text: e.text }))
  const report = (agentId: string) => $.agent.report({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: '' })
  const rows = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows: 10 } })
    const t = (await ui.findAll({ type: 'Text' })).filter(notTitle).map(x => x.text); await ui.unmount()
    return t.reduce<string[]>((r, x, i) => (i % 2 ? [...r.slice(0, -1), r.at(-1) + x] : [...r, x]), [])
  }
  await report('d'); await report('h'); await report('r'); await report('q')
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'q' })
  expect(await rows()).toEqual([
    '┌─ ✓ dev',
    '├─ ✓ reviewer',
    '│  └─ ✓ helper',
    '├─ ● qa         #2  Read',
    '└─ … publish',
  ])

  // tree lines dim, the rest in the state color
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows: 10 } })
  expect((await ui.findAll({ type: 'Text' })).filter(notTitle).slice(6, 8).map(t => [t.props.dimColor, t.props.color ?? 'none'])).toEqual([[true, 'none'], [false, 'yellow']])
  await ui.unmount()

  // agents the host dropped once finished stay in the tree with how they ended (#29)
  list = [agent('d', 'dev', 'running')]
  expect(await rows()).toEqual(['┌─ ● dev', '├─ ✓ reviewer', '│  └─ ✓ helper', '└─ ✓ qa'])
})

test('columns falls back to the line when the tree is taller than the band', async ($, on) => {
  on('agent.list', () => ({ value: [agent('d', 'dev', 'idle'), agent('p', 'publisher', 'running')] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows: 1, scroll: { offset: 0, bodyRows: 1 } } })
  expect((await ui.findAll({ type: 'Text' })).filter(notTitle).map(t => t.text)).toEqual(['○ dev', '→ ● publisher'])
  await ui.unmount()

  // then it stays on the line, even once the band has room again (#35)
  const tall = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows: 10 } })
  expect((await tall.findAll({ type: 'Text' })).filter(notTitle).map(t => t.text)).toEqual(['○ dev', '→ ● publisher'])
  await tall.unmount()
})

test('the run\'s title above the tree: its id and its first agent\'s task, bold and dim', async ($, on) => {
  on('agent.list', () => ({ value: [{ ...agent('d', 'dev', 'idle'), description: 'Implement the fix' }, agent('r', 'reviewer', 'running')] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows: 10 } })
  const [title] = await ui.findAll({ type: 'Text' })
  expect([title.text, title.props.bold, title.props.dimColor]).toEqual(['run 1 · Implement the fix', true, true])
  await ui.unmount()
})

test('the title in the line layout: the first item, before the entries', LINE, async ($, on) => {
  on('agent.list', () => ({ value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'running')] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['run 1 · dev', '○ dev', '→ ● reviewer'])
  await ui.unmount()
})

test('the title takes a row: a tree as tall as the band falls back to the line', async ($, on) => {
  on('agent.list', () => ({ value: [agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'running')] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: { ...PROPS, maxRows: 2 } })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['run 1 · dev', '○ dev', '→ ● reviewer'])
  await ui.unmount()
})

test('on the line the title\'s task is cut to 30 characters, so it leaves the row to the entries', LINE, async ($, on) => {
  on('agent.list', () => ({ value: [{ ...agent('d', 'dev', 'running'), description: 'Implement the run title above the band' }] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' }))[0]?.text).toBe('run 1 · Implement the run title above…')
  await ui.unmount()
})

test('a run whose first agent has no task nor name: the title is its number alone', LINE, async ($, on) => {
  on('agent.list', () => ({ value: [{ ...agent('d', 'dev', 'running'), name: undefined, description: '' }] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' }))[0]?.text).toBe('run 1')
  await ui.unmount()
})

test('the title\'s cut never splits an emoji', LINE, async ($, on) => {
  on('agent.list', () => ({ value: [{ ...agent('d', 'dev', 'running'), description: '12345678901234567890123456789😀x' }] }))
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' }))[0]?.text).toBe('run 1 · 12345678901234567890123456789😀…')
  await ui.unmount()
})
