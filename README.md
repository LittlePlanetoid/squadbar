# squadbar

A Claude Code plugin that adds one line above the prompt: every sub-agent of
the session, and which ones are working right now.

```
✓ dev   ● reviewer Read   ● qa Bash   … publisher
```

`●` working (green, with the tool it is using) · `◐` waiting · `○` idle ·
`✓` done · `✗` failed or stopped · `…` not started yet.

The line shows only when the session has sub-agents, and redraws each time one
starts, calls a tool or reports back. Nothing to configure.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install squadbar --marketplace LittlePlanetoid/squadbar
```

Answer `y` to add the marketplace, then pick a scope (user is first).

From a shell:

```
claude plugin install squadbar --marketplace LittlePlanetoid/squadbar
```

In the desktop app: click + next to the prompt box, then Plugins, Add
marketplace with `LittlePlanetoid/squadbar`, then Add plugin.

## Limits

- Finished agents stay on the line until the session ends.
- A teammate running in its own terminal pane shows the status it last wrote.

## Develop

```
claude --plugin-dir .        # run it from this folder
claude plugin validate .
claude plugin test .
```

## License

MIT
