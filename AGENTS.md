# Petal Pop — Agent Instructions

For any game-development task, load the `router` skill first and follow the skill it points to.

## Tooling
- **OpenGame UI MCP** (`opengame-gui`, configured globally): use `search_screens` / `search_sets` / `get_set` / `get_screen` for game HUD, menu, and screen references before designing new UI.
- **Skills** (in `.agents/skills/`): `awesome-gamedev-agent-skills` (web + three.js + puzzle + UI/UX/game-feel/audio) and `ui-ux-pro-max-skill` (`ui-ux-pro-max`, `ui-styling`, `design-system`, `brand`, `banner-design`).

## Project constraints
- Plain static HTML/CSS/JS ES modules — no bundler, no external requests, no asset files. Art and audio are generated procedurally at runtime.
- Android WebView shell in `android/` serves the same static files; `npm test` runs the headless regression suite.
