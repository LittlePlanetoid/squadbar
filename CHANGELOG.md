# Changelog

## [Unreleased]

### 📚 Documentation

- Technical documentation built with TypeDoc from the code's doc comments
  into `docs/api/`; a CI job builds it on every PR and uploads it as an
  artifact, so a broken doc comment fails the PR (#68)

## [0.7.0] - 2026-12-17

### 🚀 Features

- A run log in `/logs/squadview.log` (#64)

### 🐛 Bug Fixes

- A new team after a finished one starts a new run (#59)
- A resumed agent after your prompt starts a new run (#60)
- A send-back clears once a later role starts (#62)

### 📚 Documentation

- The README installs squadview from its GitHub URL (#58)

## [0.6.0] - 2026-12-15

### 🚀 Features

- One squad: a fixed block of one row per agent (#53)

### 🐛 Bug Fixes

- The columns layout stays on the line once the band was too short (#39)
- The band clears once a run is over, and comes back if it goes on (#40)
- The band shows one run only, with a title; older runs wait in the
  background (#42)

## [0.5.0] - 2026-12-14

### 💥 Breaking

- The plugin is renamed from squadbar to squadview: install it under its new
  name (#45)

### 🐛 Bug Fixes

- A role's red clears once a later role reports (#41)

## [0.4.1] - 2026-12-14

### 🐛 Bug Fixes

- The columns layout falls back to the line when the band is too short (#31)
- A finished agent stays in the tree once the host drops it (#32)

## [0.4.0] - 2026-12-13

### 🚀 Features

- A layout setting, with the line layout only at first (#24)
- A columns layout, one agent per row as a tree, now the default (#26)

## [0.3.1] - 2026-12-13

### 🐛 Bug Fixes

- The role that sent the work back turns red, the roles in between show as
  pending, and agents are listed in start order (#16)
- Rounds are counted per role, not over the agents listed now (#18)
- No `#2` flash when an agent reports (#20)

## [0.3.0] - 2026-12-13

### 🚀 Features

- Sub-agent entries are joined with → from task N to task N+1 (#12)

## [0.2.1] - 2026-12-13

### 🐛 Bug Fixes

- A role turns red when the work returns to an earlier role (#8)

## [0.2.0] - 2026-12-13

### 🚀 Features

- One entry per role, with round numbers, status colors and nesting (#2)

### 🐛 Bug Fixes

- Agents not started yet are dimmed, and a finished round shows ✓ or ✗ (#4)

## [0.1.0] - 2026-12-13

### 🚀 Features

- squadbar: a one-line status of the session's sub-agents
