import { expect, test } from 'claude-code/testing'

const agent = (id: string, name: string, status: 'running' | 'idle') => ({
  id, name, description: name, type: 'general-purpose', status, kind: 'local_agent' as const,
  taskStatus: 'running' as const, label: name, startTime: 0, cwd: '/', tokenCount: 0, tokenSamples: [], hasRow: true,
})

test('working agent shows its tool, the idle one without', async ($, on) => {
  on('agent.list', () => ({ value: [agent('a1', 'dev', 'running'), agent('a2', 'reviewer', 'idle')] }))
  on('tool.call', () => ({ result: {} }))
  on('agent.report', (_, e) => ({ text: e.text }))

  await $.tool.call({ tool: 'Bash', command: 'ls', agentId: 'a1' })
  await $.agent.report({ agentId: 'a2', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, status: 'completed', text: '' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'squadbar', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 3 }, view: {} } })
    expect((await ui.find({ type: 'Text', text: /dev/ }))?.text).toBe('● dev Bash')
    expect((await ui.find({ type: 'Text', text: /reviewer/ }))?.text).toBe('→ ✓ reviewer')
    await ui.unmount()
  }
})

test('layout setting: line draws the line', { options: { layout: 'line' } }, async ($, on) => {
  on('agent.list', () => ({ value: [agent('a', 'dev', 'running')] }))
  const ui = await $.ui.mount({ plugin: 'squadbar', surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 3, bodyColumns: 100, scroll: { offset: 0, bodyRows: 2 }, view: {} } })
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toEqual(['● dev'])
  await ui.unmount()
})
