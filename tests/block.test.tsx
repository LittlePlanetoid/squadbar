import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type S = 'pending' | 'running' | 'idle'
const agent = (id: string, name: string, status: S, parentId?: string) => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const, parentId,
  taskStatus: 'running' as const, label: name, startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})
const PROPS = { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} }
const SPAWN = { tool_use_id: 't', prompt: 'p', description: 'x', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'm', background: true, fork: false } as const
const report = (agentId: string) => ({ agentId, subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' as const }, status: 'completed' as const, text: '' })

// a fake session: start adds an agent to the host's list and spawns it, set changes its status, block reads the band
const setup = (on: Parameters<TestBody>[1], $: Parameters<TestBody>[0]) => {
  mock.clock(on)
  let list: ReturnType<typeof agent>[] = []
  on('agent.list', () => ({ value: list }))
  on('agent.spawn', (_, e) => ({ model: 'm', agentId: e.resume?.agentId ?? list.findLast(a => a.description === e.description)!.id }))
  on('agent.report', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: {} }))
  const start = async (id: string, name: string, parentAgentId?: string) => {
    list = [...list, agent(id, name, 'running', parentAgentId)]
    await $.agent.spawn({ ...SPAWN, description: name, ...(parentAgentId ? { parentAgentId } : {}) })
  }
  const set = (id: string, status: S) => { list = list.map(a => (a.id === id ? { ...a, status } : a)) }
  const done = async (id: string) => { set(id, 'idle'); await $.agent.report(report(id)) }
  const block = async () => {
    const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
    const t = (await ui.findAll({ type: 'Text' })).map(x => x.text); await ui.unmount(); return t
  }
  return { start, set, done, block, setList: (l: typeof list) => { list = l } }
}

test('nothing until a squad agent starts; then the title and one row per agent, columns aligned', async ($, on) => {
  const { start, done, block, setList } = setup(on, $)
  // listed by the host, but no spawn seen yet
  setList([agent('x', 'dev', 'running')]); expect(await block()).toEqual([]); setList([])

  await start('d', 'dev')
  await start('r', 'reviewer')
  await $.tool.call({ tool: 'Read', file_path: '/a', agentId: 'r' })
  await done('d')
  expect(await block()).toEqual(['run 1 · dev', '✓ dev', '● reviewer    Read'])

  // the title bold and dim, each row in its state's color
  const ui = await $.ui.mount({ plugin: 'squadview', surface: 'terminal', component: 'AbovePrompt', props: PROPS })
  expect((await ui.findAll({ type: 'Text' })).map(t => [t.props.bold ?? false, t.props.color ?? 'dim'])).toEqual([[true, 'dim'], [false, 'green'], [false, 'yellow']])
  await ui.unmount()
})

test('4 agents: 4 rows in start order, whatever order the host lists them in', async ($, on) => {
  const { start, block, setList } = setup(on, $)
  await start('d', 'dev'); await start('r', 'reviewer'); await start('q', 'qa'); await start('p', 'publisher')
  setList([agent('p', 'publisher', 'pending'), agent('q', 'qa', 'running'), agent('d', 'dev', 'idle'), agent('r', 'reviewer', 'idle')])
  expect(await block()).toEqual(['run 1 · dev', '○ dev', '○ reviewer', '● qa', '… publisher'])
})

test('rows keep their place across rounds and resumes, and finished agents keep their last state', async ($, on) => {
  const { start, set, done, block, setList } = setup(on, $)
  await start('d', 'dev'); await done('d')
  await start('r', 'reviewer'); await done('r')
  // dev resumed with SendMessage, a new reviewer agent of the same name takes the reviewer's row
  await $.agent.spawn({ ...SPAWN, resume: { agentId: 'd' } }); set('d', 'running')
  expect(await block()).toEqual(['run 1 · dev', '● dev       #2', '✗ reviewer'])
  // started while dev still works: a new agent of a name already there once the squad finished starts a new run
  await start('r2', 'reviewer'); await done('d')
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'r2' })
  expect(await block()).toEqual(['run 1 · dev', '✓ dev       #2', '● reviewer  #2  Grep'])
  // the host drops both: they stay, with how they ended
  await done('r2'); setList([])
  expect(await block()).toEqual(['run 1 · dev', '✓ dev       #2', '✓ reviewer  #2'])
})

test('helpers started by an agent are not shown: no row, no round, no red mark', async ($, on) => {
  const { start, done, block } = setup(on, $)
  await start('d', 'dev'); await done('d')
  await start('r', 'reviewer'); await done('r')
  await start('h', 'helper', 'd')
  await $.tool.call({ tool: 'Grep', pattern: 'x', agentId: 'h' })
  await done('h')
  expect(await block()).toEqual(['run 1 · dev', '✓ dev', '✓ reviewer'])
})

test('a squad whose first agent has no task nor name: the title is its number alone', async ($, on) => {
  const { block, setList } = setup(on, $)
  setList([{ ...agent('d', '', 'running'), name: undefined as unknown as string, description: '' }])
  await $.agent.spawn({ ...SPAWN, description: '' })
  expect((await block())[0]).toBe('run 1')
})

test('two agents spawned at once make one squad, both rows', async ($, on) => {
  const { block, setList } = setup(on, $)
  setList([agent('d', 'dev', 'running'), agent('r', 'reviewer', 'running')])
  await Promise.all([$.agent.spawn({ ...SPAWN, description: 'dev' }), $.agent.spawn({ ...SPAWN, description: 'reviewer' })])
  expect(await block()).toEqual(['run 1 · dev', '● dev', '● reviewer'])
})

test('two agents of one name: the row shows the one still working, not the one that reported', async ($, on) => {
  const { start, done, block } = setup(on, $)
  await start('a', 'dev')
  await $.tool.call({ tool: 'Edit', file_path: '/a', old_string: 'a', new_string: 'b', agentId: 'a' })
  await start('b', 'dev')
  await done('b')
  expect(await block()).toEqual(['run 1 · dev', '● dev  #2  Edit'])
})
