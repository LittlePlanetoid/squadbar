// agent id -> the tool it called last; written on each event, so the line redraws
export type LastTool = Record<string, string>

declare module 'claude-code' {
  interface PluginState {
    'squadbar': { lastTool: LastTool }
  }
}
