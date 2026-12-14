// agent id -> the tool it called last; written on each event, so the line redraws
export type LastTool = Record<string, string>
// run id and role name ("2:dev") -> how many rounds its agents have reported back in that run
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
// the runs: the band draws one, shown (hidden once it is over, until one of its agents works again or another run
// takes the band); the rest work in the background. of: agent id -> its run, 0 once its run was dropped; last: newest id;
// main: the run of the newest agent started in no run, the one new agents join and that always takes the band;
// leftAt: run -> clock when it last left the band for the background
export type Runs = { shown: number; isHidden: boolean; last: number; main: number; of: Record<string, number>; leftAt: Record<number, number> }

declare module 'claude-code' {
  interface PluginState {
    'squadview': { lastTool: LastTool; rounds: Rounds; lastReport: LastReport; clock: Clock; startedAt: StartedAt; reportedAt: ReportedAt; returned: Returned; seen: Seen; runs: Runs }
  }
}
