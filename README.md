# squadview

A Claude Code plugin that shows, above the prompt, the squad of sub-agents the
session started and where each one's current round stands: a title naming the
run, then one row per agent:

```
run 2 · Implement the fix
✓ Dev      #3
✓ Review   #3
● QA       #2  Read
… Publish
```

The squad is the agents the main session starts. Nothing shows until the
first one starts; from then on the block stays until the squad is over. The
title gives the run's number and its task (what its first agent was asked to
do). Each agent name has one row, in the order they first started, from round 2
on with its round number (`#2`) and, while it runs, the tool it is using. A row
never moves nor goes away while the squad lives: a resumed agent, or a new agent
of the same name started while the squad works, keeps its row, and a finished
agent keeps its last state. An agent with no name shows its task. Agents started
by another agent (helpers) are not shown and count for nothing.

Colors: yellow in progress (with the tool a running agent is using), green
passed, red failed, stopped or sent the work back, dim not started or not run yet. Icons: `●`
running · `◐` waiting · `✓` passed · `✗` failed or stopped · `○` idle, no
round finished yet · `…` not started yet, or to run again. An idle agent shows how its last
round ended, by color and icon, so pass and fail read without color too.
A row that passed turns red `✗` when it sent the work back: it reported last
before an earlier row (one started before it) began a new round, as when dev is resumed
after the reviewer. The rows between the two go back to pending `…`: they run
again next. When QA sends the work back to dev, QA turns red and the reviewer
pending. Each turns green again once it runs again and passes, or once a
row after it starts or reports: the work has moved past it, as when the
publisher starts after QA.

squadview redraws each time a squad agent starts, calls a tool or reports
back. Once no agent of the squad is running, waiting or pending, the finished
squad stays on screen until you send your next prompt, or for two minutes after
its last spawn, report or resumed round with nothing running, whichever comes
first; then the block clears. If one of its agents is resumed after the two
minutes cleared it, the squad comes back as it was, round counts and red marks
included. Once you send a prompt after it finished (before or after the two
minutes), you have moved on: an agent resumed with SendMessage starts a new
squad instead, with the next run number and its task as title, round counts
from 1; other agents resumed then join it. Until one is resumed, tool calls or
reports of the old agents do not bring the block back. A new agent started once
the block cleared starts a new squad instead, with the next run number: it
replaces the old one, round counts and red marks start over, and the old agents
are gone from the block. So does a new agent started while the block still shows
a finished squad (none of its agents running, waiting or pending) when it is of
a new team: its name ends in an issue number none of the squad's rows has
(`dev-12` after `dev-57`), or the squad already has a row of its name (a second
`dev`). A name without an issue number starts a new run only by repeating a row
of a squad with no issue numbers: a second `explore` helper of a `-57` team joins.
Any other new agent joins the squad, however late, and a resumed agent of the
current squad stays in it unless your prompt cleared the block. An agent stopped
without a report counts as no longer working.

squadview appends one line per event (an agent starts or reports, a row is sent
back or resolved, a squad starts or clears, an error) to `/logs/squadview.log`,
as `<UTC time> <INFO|ERROR> <event> <detail>`: agent names, states and run and
round numbers only, never tasks, prompts or tool input. `/logs` is the in-memory
folder AI_env provides; without it nothing is written.

## Install

squadview is not in the official plugin directory, so you add its GitHub repo as
a marketplace first. At the prompt of a Claude Code terminal session:

```
/plugin marketplace add https://github.com/LittlePlanetoid/squadview
/plugin install squadview@squadview
```

Then pick a scope (user is first).

From a shell:

```
claude plugin marketplace add https://github.com/LittlePlanetoid/squadview
claude plugin install squadview@squadview
```

In the desktop app: click + next to the prompt box, then Plugins, Add
marketplace with `LittlePlanetoid/squadview`, then Add plugin.

## Limits

- A prompt sent while an agent still runs does not clear the block: the next
  prompt or the two-minute wait after the last one finishes does.
- A new team started while an agent of the last one still runs joins its run.
- A new agent of a name already in a finished run (say after one was killed)
  starts a new run, if the name has an issue number or the run has none.
- When Claude Code gives the band fewer rows than the block needs (often only
  one or two while Claude works), it cuts the block: there is no one-line
  fallback.
- A row appears only when its agent first starts: an agent the host lists
  before squadview saw it start is not drawn until then.
- Green means the agent finished its round, not that its result was good: a
  reviewer that asks for changes shows green until the work goes back to an
  earlier row.
- "Earlier" is start order (first started first).
- Agents with the same name share one row and one round count.
- Names are padded by character count: wide characters (emoji, CJK) can break
  the alignment.
- An agent of an older squad resumed after a new one started joins the current
  squad as a row, or starts a new squad if the block is cleared, or if the
  current squad is finished and its name is of another issue or repeats a row
  (a name with an issue number, or any name in a squad without numbers); its
  tool calls alone count for nothing.
- A name ending in `-<number>` is read as an issue number: numbered agents
  (`worker-2` after a finished `worker-1`) start a new run.
- A teammate running in its own terminal pane shows the status it last wrote.

## Develop

```
claude --plugin-dir .        # run it from this folder
claude plugin validate .
claude plugin test .
```

Technical documentation: `npx -p typescript@5.7.3 -p typedoc@0.27.9 typedoc` builds it from the
code's doc comments into `docs/api/` (open `docs/api/index.html`); CI builds it on every PR.

Each version's changes are in [CHANGELOG.md](CHANGELOG.md); a PR adds its
line under `## [Unreleased]`.

## License

MIT
