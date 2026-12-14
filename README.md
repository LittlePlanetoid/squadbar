# squadview

A Claude Code plugin that shows, above the prompt, each sub-agent role of the
session and where its current round stands, one role per row as a tree, under a
title naming the run:

```
run 2 · Implement the fix · +1 in background
┌─ ✓ Dev       #3
├─ ✓ Review    #3
│  └─ ✓ Helper
├─ ● QA        #2  Read
└─ … Publish
```

The title gives the run's number, its task (what its first agent was asked to
do) and, when other runs work in the background, how many. One entry per role
name, in the order they started, from round 2 on with its round number (`#2`)
and, while it runs, the tool it is using. An agent started by another one sits
under it. It can also all fit on one line: see [Settings](#settings).

Colors: yellow in progress (with the tool a running agent is using), green
passed, red failed, stopped or sent the work back, dim not started or not run yet. Icons: `●`
running · `◐` waiting · `✓` passed · `✗` failed or stopped · `○` idle, no
round finished yet · `…` not started yet, or to run again. An idle agent shows how its last
round ended, by color and icon, so pass and fail read without color too.
A role that passed turns red `✗` when it sent the work back: it reported last
before an earlier role (one started before it) began a new round, as when dev is resumed
after the reviewer. The roles between the two go back to pending `…`: they run
again next. When QA sends the work back to dev, QA turns red and the reviewer
pending. Each turns green again once it runs again and passes, or once a
role after it on the line reports: the work has moved past it, as when the
publisher finishes after QA.

squadview shows only when the session has sub-agents, and redraws each time one
starts, calls a tool or reports back. Once no agent is running, waiting or
pending, the finished run stays on screen until you send your next prompt, or
for two minutes after its last spawn, report or resumed round with nothing
running, whichever comes first; then the band clears. If one of its agents is
resumed, the run comes back as it was, round counts and red marks included. A
new agent starts a fresh run instead: round counts, red marks and the layout
start over, and the old agents stay hidden.

The band shows one run only, the newest one Claude started, its number and task
in the title; runs never mix. An agent of an older run that is resumed works in
the background, in its own run, unless the band is hidden: then its run takes
the band. In the background it is not drawn, and it counts no round and turns no
agent red in the run on the band: the title only counts it among the runs in the
background. When the run on the band clears, the newest run still working in the
background takes its place, with its own round counts and marks, until the
newest run works again or a new agent starts a new run: either takes the band
back. A run in the background with none of its agents working is dropped for
good two minutes after its last spawn, report or resumed round, or after it left
the band if that came later; an agent of it resumed before then carries the run
on. An agent stopped without a report counts as no longer working.

## Settings

In `/config`, search `layout`:

- **Layout** (`layout`): how squadview draws.
  - `columns` (default): one agent per row, in start order, with tree lines and
    aligned columns (name, round, tool):

    ```
    run 2 · Implement the fix
    ┌─ ✓ Dev       #3
    ├─ ✓ Review    #3
    │  └─ ✓ Helper
    ├─ ● QA        #2  Read
    └─ … Publish
    ```

    When the tree and its title are taller than the rows Claude Code gives the
    band (often only one or two while Claude works), squadview draws the `line`
    layout instead, so every agent stays in view. It then stays on the line for
    the rest of that run, so the layout does not flip on each turn of Claude's.
  - `line`: the title, then the same entries on one line, joined by `→`, an
    agent started by another one marked `›`:

    ```
    run 2 · Implement the fix   ✓ Dev #3   → ✓ Review #3   › ✓ Helper   → ● QA #2 Read   → … Publish
    ```

    When the line is full, whole entries move to the next line; a name too
    long for the line is cut with `…`, and so is the title's task past 30
    characters, so the title leaves the row to the entries.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install squadview --marketplace LittlePlanetoid/squadview
```

Answer `y` to add the marketplace, then pick a scope (user is first).

From a shell:

```
claude plugin install squadview --marketplace LittlePlanetoid/squadview
```

In the desktop app: click + next to the prompt box, then Plugins, Add
marketplace with `LittlePlanetoid/squadview`, then Add plugin.

## Limits

- A prompt sent while an agent still runs does not clear the band: the next
  prompt or the two-minute wait after the last one finishes does.
- A run in the background still quiet but not yet dropped does not take the
  band when the run on it clears: only a run still working does.
- An agent of a dropped run that is resumed starts a run of its own, from
  round 1; two agents of it resumed apart are two runs.
- Green means the agent finished its round, not that its result was good: a
  reviewer that asks for changes shows green until the work goes back to an
  earlier role.
- "Earlier" is start order (first started first); agents started by
  another one never turn red this way.
- Agents with the same name share one entry and one round count.
- In `columns`, names are padded by character count: wide characters (emoji,
  CJK) can break the alignment.
- A teammate running in its own terminal pane shows the status it last wrote.

## Develop

```
claude --plugin-dir .        # run it from this folder
claude plugin validate .
claude plugin test .
```

## License

MIT
