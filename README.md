# Echo Bout

**A zero-dependency, offline-capable HTML5 Canvas fighting game where your next opponent is a Reactive Echo Ghost trained on your own habits.**

Built for **Forbidden Finds Jam 1: Fighting Games** (itch.io).

## AI-Assistance Disclosure

This is an **AI-assisted entry**. The game was designed and implemented with **Mistral Vibe** (an AI pair-programming agent by Mistral AI) driving the coding, with human direction on design and QA. All game code in this repo is original and written for this jam; no third-party game code, engines, or assets are included. The simulation, AI, renderer, tests, and tooling are all first-party, zero-dependency JavaScript.

## The Hook: Reactive Round Ghost

- **Round 1** is a balanced sparring AI.
- **Every round you finish**, your next opponent becomes a **Reactive Echo Ghost** trained deterministically from *your own previous round's input distribution* — attack cadence, spacing habits, jump/block ratios, dash-jab sequences, jump-ins, and favorite strike ranges.
- The Echo **actively punishes repeated habits**: jump a lot and it anti-airs you; dash-jab on repeat and it reads the dash with parries and blocks; spam heavies and it crouch-blocks and whiff-punishes.
- The HUD shows the Echo's learned counter-profile, e.g. `Adapting to: Dash-Jab 42% · Jump-In 28%`.

## Modes

| Mode | What it is |
|---|---|
| **Echo Arcade** | 3 escalating rounds across 3 arenas — *Sunlit Courtyard*, *Neon Dojo*, *Clockwork Rooftop*. Round 2+ is the Echo trained on your previous round. |
| **Training Lab** | Color-coded hurtboxes (blue/red) and hitboxes (yellow), live frame-data readout (startup/active/recovery, on-block advantage), and instant **slow-mo replay** (press `R`). |
| **Guided Judge Demo** | One click runs a fully deterministic AI-vs-Echo exhibition bout — same result every time, ideal for judges. |

## Controls

| Action | Keyboard | Gamepad (HTML5 Gamepad API) |
|---|---|---|
| Move | `A`/`D` or `←`/`→` | D-pad / left stick |
| Jump | `W` or `↑` | D-pad up / `Y` |
| Crouch-block (stops **all** strikes) | `S` or `↓` | D-pad down |
| Standing guard (hold back; stops lights, **loses to heavies**) | hold away | hold away |
| Light Strike | `J` or `Z` | `A` (button 0) |
| Heavy Strike | `K` or `X` | `B` (button 1) |
| Dash / Parry (parry window: first 8 frames) | `L` or `C` | `X` (button 2) |
| Slow-mo replay (Training) | `R` | — |
| Menu | `Esc` | — |

**Accessible 1-Button Mode** (toggle in the HUD): one button + direction —
button = light, forward+button = heavy, down+button = dash/parry, up = jump,
hold back = standing guard, hold down = crouch-block.

### Guard rock-paper-scissors

- **Light (high)** — stopped by any guard.
- **Heavy (low)** — blows through standing guard; only crouch-block or a parry stops it.
- **Parry** — dash within 8 frames of an incoming strike to negate it and put the attacker in 26 frames of punish recovery.

## Run It

No build step, no dependencies, no network:

- Open `index.html` directly (`file://` works — classic scripts, no modules), or
- Serve the folder over HTTP (e.g. GitHub Pages, subpath-safe — all paths relative). `sw.js` adds an offline cache when served over http(s).

## Develop

```sh
npm test        # 50+ deterministic unit tests (node --test tests/)
npm run check   # syntax check all JS + static hygiene (0 external URLs, .nojekyll)
npm run smoke   # headless-Chromium QA (boot, combat, modes, overflow, console errors)
```

The simulation (`src/engine.js`, `src/echo_ai.js`) is pure deterministic
fixed-timestep (60 Hz) code with **zero DOM dependencies** — the same files run
in the browser (UMD global) and in Node (CommonJS), so entire bouts are unit
tested headlessly and replay identically everywhere.

## Files

```
index.html            shell + menu + controls docs
styles.css            system-font only, zero external URLs
src/engine.js         deterministic 60 Hz simulation (DOM-free)
src/echo_ai.js        Reactive Echo Ghost learning + policies (DOM-free)
src/renderer.js       canvas renderer: 3 arenas, fighters, HUD, hitbox overlay
src/app.js            input (keyboard/gamepad/1-button), modes, loop, replay
sw.js                 offline cache (http/https only)
manifest.webmanifest  PWA manifest (inline data: icon)
.nojekyll             0-byte, for GitHub Pages
tests/                deterministic unit tests
scripts/check.js      syntax + hygiene gate
scripts/smoke.js      headless-Chromium QA via CDP (zero npm deps)
```

## License

MIT. Created for Forbidden Finds Jam 1: Fighting Games — see AI-assistance
disclosure above.
