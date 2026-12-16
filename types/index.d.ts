// agent id -> the tool it called last; written on each event, so the block redraws
export type LastTool = Record<string, string>
// squad number and row name ("2:dev") -> how many rounds its agents have reported back
export type Rounds = Record<string, number>
// agent id -> how its last round ended
export type LastReport = Record<string, 'completed' | 'failed' | 'stopped'>
// event counter, so events can be ordered
export type Clock = number
// agent id -> clock when its latest round started (spawn, or first tool call after a report)
export type StartedAt = Record<string, number>
// agent id -> clock when it last reported
export type ReportedAt = Record<string, number>
// agent id -> agents that started a round after it reported last (it may have sent the work back), and when
export type Returned = Record<string, { at: number; by: string[] }>
// the squad: the agents the main session started. n: its number, task: its first agent's task; isHidden: cleared, kept
// in case it goes on; clearedBy: what cleared it (a prompt of the person, or the quiet timer), read only while hidden;
// of: agent id -> its row's name; rows: the names, in first-start order
export type Squad = { n: number; task: string; isHidden: boolean; clearedBy?: 'person' | 'quiet'; of: Record<string, string>; rows: string[] }

declare module 'claude-code' {
  interface PluginState {
    'squadview': { lastTool: LastTool; rounds: Rounds; lastReport: LastReport; clock: Clock; startedAt: StartedAt; reportedAt: ReportedAt; returned: Returned; squad: Squad }
  }
}
