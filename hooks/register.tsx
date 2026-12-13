import { atom, read, update } from 'claude-code'
import type { AgentStatus, Register } from 'claude-code'

const lastTool = atom({ plugin: 'squadbar', key: 'lastTool' } as const, {})

const ICON: Record<AgentStatus, string> = {
  pending: '…', running: '●', waiting: '◐', idle: '○',
  completed: '✓', failed: '✗', killed: '✗',
}

export const register: Register = on => {
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.agentId) await update($, lastTool, m => ({ ...m, [r.agentId as string]: '' }))
    return r
  }).catch(($, e, next) => next(e)) // a failed state write never blocks the agent

  on('agent.report', async ($, e, next) => {
    await update($, lastTool, m => ({ ...m, [e.agentId]: '' }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (e.agentId) await update($, lastTool, m => ({ ...m, [e.agentId as string]: e.tool }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const tools = await read($, lastTool)
    const agents = await $.agent.list()
    if (agents.length === 0 || e.props.hasSurvey) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="row" gap={2}>
        {agents.map(a => {
          const isWorking = a.status === 'running'
          const tool = isWorking && tools[a.id] ? ` ${tools[a.id]}` : ''
          return (
            <Text key={a.id} color={isWorking ? 'green' : undefined} dimColor={!isWorking}>
              {ICON[a.status]} {a.name ?? a.description}{tool}
            </Text>
          )
        })}
      </Box>
    )
  })
}
