# Echo Bout

**A zero-dependency, offline-capable HTML5 Canvas fighting game where your next opponent is a Reactive Echo Ghost trained on your own habits.**

Built for **Forbidden Finds Jam 1: Fighting Games** (itch.io).

Live at: https://aariv.xyz/echo-bout/

Repo: https://github.com/draarivpatel-ui/echo-bout

## AI-Assistance Disclosure

This is an AI-assisted entry. All game code in this repo is original and written for this jam. No third-party game code, engines, or assets are included. The simulation, AI, renderer, audio, tests, and tooling are all first-party, zero-dependency JavaScript.

## The Hook: Reactive Round Ghost

- **Round 1** is a balanced sparring AI.
- **Every round you finish**, your next opponent becomes a **Reactive Echo Ghost** trained deterministically from *your own previous round's input distribution*: attack cadence, spacing habits, jump/block ratios, dash-jab sequences, jump-ins, and favorite strike ranges.
- The Echo **actively punishes repeated habits**: jump a lot and it anti-airs you; dash-jab on repeat and it reads the dash with parries and blocks; spam heavies and it crouch-blocks and whiff-punishes.
- The HUD shows the Echo's learned counter-profile, e.g. `Adapting to: Dash-Jab 42% · Jump-In 28%`.

## Modes

| Mode | What it is |
|---|---|
| **Echo Arcade** | 3 escalating rounds across 3 arenas: *Sunlit Courtyard*, *Neon Dojo*, *Clockwork Rooftop*. Round 2+ is the Echo trained on your previous round. |
| **Training Lab** | Color-coded hurtboxes (blue/red) and hitboxes (yellow), live frame-data readout (startup/active/recovery, on-block advantage), and instant **slow-mo replay** (press `R`). |
| **Guided Judge Demo** | One click runs a fully deterministic AI-vs-Echo exhibition bout. Same result every time, ideal for judges. |

## Controls

| Action | Keyboard | Gamepad (HTML5 Gamepad API) | Touch (mobile) |
|---|---|---|---|
| Move | `A`/`D` or `←`/`→` | D-pad / left stick | D-pad ◀ / ▶ |
| Jump | `W` or `↑` | D-pad up / `Y` | D-pad ▲ |
| Crouch-block (stops **all** strikes) | `S` or `↓` | D-pad down | D-pad ▼ |
| Standing guard (hold back; stops lights, **loses to heavies**) | hold away | hold away | hold away on D-pad |
| Light Strike | `J` or `Z` | `A` (button 0) | `L` button |
| Heavy Strike | `K` or `X` | `B` (button 1) | `H` button |
| Dash / Parry (parry window: first 8 frames) | `L` or `C` | `X` (button 2) | `D` button |
| Pause / Resume | `P` | - | HUD Pause button |
| Replay / Restart | `R` | - | HUD Replay button |
| Mute / Unmute | `M` | - | HUD Sound button |
| Menu | `Esc` | - | HUD Menu button |

**Touch controls** appear automatically on coarse-pointer devices and narrow viewports (under 820px). The left thumb drives a 4-way D-pad (move, jump, crouch-block); the right thumb drives Light, Heavy, and Dash buttons. Multi-touch is fully supported: hold a direction with one finger while tapping attacks with another. Touch input feeds the exact same deterministic input state as keyboard and gamepad, so replays and Echo Ghost recording work identically across all input methods.

**Accessible 1-Button Mode** (toggle in the HUD): one button + direction.
Button = light, forward+button = heavy, down+button = dash/parry, up = jump,
hold back = standing guard, hold down = crouch-block.

### Guard rock-paper-scissors

- **Light (high)**: stopped by any guard.
- **Heavy (low)**: blows through standing guard; only crouch-block or a parry stops it.
- **Parry**: dash within 8 frames of an incoming strike to negate it and put the attacker in 26 frames of punish recovery.

## Features

- Deterministic 60 Hz fixed-timestep simulation, fully unit-tested headlessly
- Reactive Echo Ghost AI trained from your own play patterns between rounds
- Hitstop impact freeze frames (5f light / 8f heavy / 3f block) for weighty combat
- Deterministic radial hit-spark particles: bright bursts on hit, cyan guard sparks on block
- Screen shake on impacts, scaled by move weight
- Arcade-style round intro: `ROUND 1` then `READY` then `FIGHT!` with the timer pinned at 60
- Three visually distinct arenas with parallax decor and particles
- Training Lab with live hitbox/hurtbox overlay and frame-data readout
- Slow-mo replay in Training, one-click restart in Arcade/Demo
- Pause/Resume with overlay (P or Escape), Restart, and Menu buttons
- Procedural Web Audio retro SFX: hits, blocks, parries, KO, bell, menu clicks
- Mute/Unmute toggle (M or HUD button)
- Accessible 1-Button Mode for motor accessibility
- Canvas HUD text on dark translucent backing strips: >= 7:1 contrast on every arena, including the light Sunlit Courtyard
- Screen-reader `aria-live="polite"` status region announcing match start, round transitions, round wins, match winner, and pause/mute toggles
- `prefers-reduced-motion` support: screen shake suppressed and hit-spark particles thinned (simulation stays fully deterministic)
- HUD buttons >= 44x44px touch targets on mobile with >= 3.5:1 border contrast and visible focus outlines
- HTML5 Gamepad API support
- Multi-touch virtual controls on mobile (D-pad + action buttons)
- PWA: offline-capable via service worker, installable manifest
- Zero external URLs, zero CDN dependencies, zero npm dependencies

## Run It

No build step, no dependencies, no network:

- Open `index.html` directly (`file://` works, classic scripts, no modules), or
- Serve the folder over HTTP (e.g. GitHub Pages, subpath-safe, all paths relative). `sw.js` adds an offline cache when served over http(s).

## Develop

```sh
npm test        # 156 deterministic unit tests (node --test tests/)
npm run check   # syntax check all JS + static hygiene (0 external URLs, 0 em/en dashes, .nojekyll, LICENSE)
npm run smoke   # headless-Chromium QA (boot, combat, modes, pause, replay, overflow, console errors)
```

The simulation (`src/engine.js`, `src/echo_ai.js`) is pure deterministic
fixed-timestep (60 Hz) code with **zero DOM dependencies**. The same files run
in the browser (UMD global) and in Node (CommonJS), so entire bouts are unit
tested headlessly and replay identically everywhere.

## Files

```
index.html            shell + menu + controls docs + pause overlay + touch controls
styles.css            system-font only, zero external URLs, touch control media queries
src/engine.js         deterministic 60 Hz simulation (DOM-free): hitstop, particles, READY cue
src/echo_ai.js        Reactive Echo Ghost learning + policies (DOM-free)
src/audio.js          procedural Web Audio SFX (DOM-free, lazy init)
src/renderer.js       canvas renderer: 3 arenas, fighters, HUD, hit-sparks, screen shake
src/app.js            input (keyboard/gamepad/touch/1-button), modes, loop, replay, pause
sw.js                 offline cache (http/https only, navigation-only fallback)
manifest.webmanifest  PWA manifest (inline data: icon)
LICENSE               MIT License
.nojekyll             0-byte, for GitHub Pages
tests/                deterministic unit tests (engine, echo AI, app, hygiene, accessibility)
scripts/check.js      syntax + hygiene gate (includes zero-dash scan)
scripts/smoke.js      headless-Chromium QA via CDP (zero npm deps)
```

## License

MIT. See LICENSE file. Created for Forbidden Finds Jam 1: Fighting Games.
