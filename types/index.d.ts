// agent id -> the tool it called last; written on each event, so the line redraws
export type LastTool = Record<string, string>
// agent id -> how many rounds it has reported back
export type Rounds = Record<string, number>
// agent id -> how its last round ended
export type LastReport = Record<string, 'completed' | 'failed' | 'stopped'>

declare module 'claude-code' {
  interface PluginState {
    'squadbar': { lastTool: LastTool; rounds: Rounds; lastReport: LastReport }
  }
}
