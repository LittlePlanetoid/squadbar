// agent id -> the tool it called last; written on each event, so the line redraws
export type LastTool = Record<string, string>
// role name -> how many rounds its agents have reported back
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
// agent id -> what the tree draws of an agent that reported, kept once the host drops it from the list
export type Seen = Record<string, { id: string; name?: string; description: string; parentId?: string; startTime: number }>
// agent id -> hidden: 'run', of the run hidden once it finished (it all comes back if one works again);
// 'old', of a run a new one replaced (it comes back alone, in the new run, if it works again)
export type Hidden = Record<string, 'run' | 'old'>

declare module 'claude-code' {
  interface PluginState {
    'squadview': { lastTool: LastTool; rounds: Rounds; lastReport: LastReport; clock: Clock; startedAt: StartedAt; reportedAt: ReportedAt; returned: Returned; seen: Seen; hidden: Hidden }
  }
}
