# Echo Bout

Your next opponent learns from you. Round 1 is a normal sparring partner. After every round the game looks at what you did, and the next fighter shifts to beat those habits. Jump a lot, and it starts hitting you out of the air. The screen shows what it learned, so you know which habit to break.

Made in December 2026. Entered in **Forbidden Finds Jam 1: Fighting Games** (itch.io), the **itch.io 2026 Annual Jam**, and **AI Browser Game Jam 6**.

Live at: https://aariv.xyz/echo-bout/

Repo: https://github.com/draarivpatel-ui/echo-bout

## AI-Assistance Disclosure

This is an AI-assisted entry. AI coding tools wrote most of the code and tests. Made in December 2026. All game code is original. No third-party game code, engines, or assets are included.

## The Hook: Reactive Round Ghost

- **Round 1** is a balanced sparring AI.
- **Every round you finish**, your next opponent becomes a **Reactive Echo Ghost** trained deterministically from *your own previous round's input distribution*: attack cadence, spacing habits, jump/block ratios, dash-jab sequences, jump-ins, favorite strike ranges, throw habits, and Echo Surge habits.
- The Echo **actively punishes repeated habits**: jump a lot and it anti-airs you; dash-jab on repeat and it reads the dash with parries and blocks; spam heavies and it crouch-blocks and whiff-punishes; spam throws and it techs or dashes out of grab range; spam Echo Surge and it crouch-blocks the low strike.
- The HUD shows the Echo's learned counter-profile, e.g. `Adapting to: Dash-Jab 42% · Jump-In 28%`.
- The **How Echo Learned You** card (v6) surfaces the full adaptation telemetry in 3 lines after every round: your exact move mix, your top habit with the Echo's hard counter, and the precise counter-weights shifted for the next round. Toggle it any time from the HUD. Since v10.1 it stays hidden while the match-end overlay is open, where the Post-Match Adaptation Breakdown card takes over.
- The title screen runs a **live AI-vs-AI attract-mode skirmish** behind the menu, so the game is alive in the first second. It is silent until your first input and pauses cleanly when you start a match.

## Guided exhibition and portrait framing

- In the Guided Judge Demo, watch Blue land throws, Echo break the repeated grabs, and Blue switch to strikes. The counters come from the same learned profile and combat rules as Arcade. The live throw comparison and results use completed throws and credited escapes in round two. The results screen opens the drill for a linked habit.
- Portrait play follows both fighters, pulling back as they separate. Reduced motion keeps the full stage in view. Arcade opens with movement and attack keys. In short embeds the full results and replay controls fit together. Scored drills use the frame panel space for the goal and progress, with live events below the fighters.

## v17 Highlights

- **Compact single-row mobile HUD (<=480px)**: at 390x844 portrait the 9 HUD buttons previously wrapped to 3 rows (~182px, 21.5% of screen height), squeezing the fighting canvas. The HUD now stays on one row: `#hud-mode` and `#gauntlet-pips` stay fixed on the left while the nav scrolls horizontally inside its own box (`overflow-x: auto`, `min-width: 0`, `flex: 1 1 auto`, hidden scrollbars). Zero document overflow, all touch targets stay >= 44px (WCAG 2.5.5), zero text clipping. Recovers roughly 90-126px of canvas height on mobile portrait.
- **Dynamic fighter presence scale on small canvases**: below 500 CSS px canvas height (the 640x360 itch.io iframe), fighters, strike telegraphs, ECHO READ! rings, and dash trails render up to 1.3x larger anchored at the feet, so the action reads clearly in the embedded player. At >= 500 CSS px (desktop 1280x800, mobile 390x844 portrait) the scale is exactly 1.0: zero visual change. The hitbox overlay (`drawBoxes`) intentionally does NOT scale: it always shows true simulation geometry. The simulation (engine.js, echo_ai.js) never sees `fighterScale`; gameplay determinism is bit-identical. `tests/v17.test.js` (22 tests) pins the CSS structure, the scaling formula, and the simulation-untouched guarantee.
- **SW cache bumped to `echo-bout-v24`** (supersedes `echo-bout-v23`; skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, network-first with cache fallback, and relative iframe-safe paths all preserved).

## v16 Highlights

- **Post-match Adaptation Breakdown leads with positive evidence (stranger-judge fix)**: when the Echo read the player (ECHO READ! fired) but no counter connected, the Match Complete overlay used to open on "Top exploited move: none linked -> no Echo counter connected this match", burying the genuine adaptation evidence on line 2. Since v16, when strict mode has reads > 0 but zero linked counters, lines 1 and 2 swap: the ECHO READ! count leads and a softened "none connected -> Echo read the pattern, vary to break it" note follows. All other cases (linked counter, zero reads, legacy profile-estimate mode) keep their original line order and copy. `tests/v16.test.js` (9 tests) pins the swap, the zero-reads fallback, the linked-counter path, legacy mode, pluralization, zero em/en dashes, and the SW v23 bump.
- **SW cache bumped to `echo-bout-v24`** (supersedes `echo-bout-v22`; skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, network-first with cache fallback, and relative iframe-safe paths all preserved).

## v13.3 Highlights

- **Personal-name-free AI disclosure (P1-1)**: the menu disclosure, README AI-Assistance Disclosure, and the paste-ready itch.io description now read "AI coding tools wrote most of the code and tests." with no personal name and no AI vendor names, so the entry stays safe for anonymous or judge-blind review. `tests/v133.test.js` pins the unified wording and scans the disclosure for personal names.
- **Network-first service worker (P2-2)**: `sw.js` previously used a cache-first strategy, so a judge who visited before an update could be served a stale build on their first return visit. All GET requests now try the network first, every 200 response updates the cache, and the cache is only used as a fallback when the network fails (page navigations fall back to the cached HTML shell; other misses get a real network error). SW cache bumped to `echo-bout-v19`. Offline play is unchanged: `tests/v133.test.js` runs the real `sw.js` in a sandboxed harness and verifies an offline reload still serves all 9 precached assets and that fresh network responses win and update the cache when online.

## v13.2 Highlights

- **Pause button label stays truthful**: pausing and then choosing Restart or Main Menu used to leave the HUD button reading "Resume" while the next bout was running. Every bout now starts with "Pause". SW cache bumped to `echo-bout-v18`.

## v13.1 Highlights

- **Truthful vendor-free AI disclosure (P1)**: the menu disclosure now reads "AI coding tools wrote most of the code and tests.", unified with the README's AI-Assistance Disclosure section, and every AI vendor or model name was purged from the repo (runtime files, tests, scripts, and docs). A repo-wide scan test re-verifies zero hits on every `npm test`.
- **Combo rank callout clears the drill goal box (P2-1)**: the v13 combo rank pill sat exactly where the v11 drill goal box paints (full width, just below the HUD strip, drawn last), so it was hidden during counter-habit drills. `Renderer.prototype.drillGoalRect(t)` now exposes the drill box geometry (pinned against the box actually painted by unit tests), and `drawComboRank` moves the pill to a stable slot below the box (falling back above it on very short canvases) so both stay readable with zero overlap at any canvas size.
- **Reduced-motion moving sparks fully suppressed (P2-2)**: `addImpactSparks` used to spawn half sparks and `drawImpactSparks` drew every 2nd spark under `prefers-reduced-motion: reduce`, contradicting the README's "suppressed" claim. Both now fully suppress moving impact sparks (zero spawned, nothing drawn, including in-flight sparks when the preference toggles mid-bout); engine hit-spark particles and dust stay thinned. Simulation determinism is untouched (pinned by a snapshot-parity test).
- **Regression tests**: `tests/v131.test.js` (15 tests) pins the drill-box geometry mirror, combo pill non-overlap across canvas sizes and the whole callout lifetime, on-canvas clamping, zero spark spawn/draw under reduced motion, simulation parity with renderer FX interleaved, the repo-wide vendor-name scan, and the unified disclosure wording.

## v13 Highlights

- **Readable strike telegraph arcs**: when any fighter is in the startup frames of an attack (before the hitbox goes active), a clean directional arc is drawn in front of them via `Engine.strikeTelegraphInfo(f)`. The arc tightens (radius shrinks, alpha rises, warning pip blinks faster) as the strike approaches its active frame, so first-time players can read incoming timing visually. Gold for strikes, cyan for Echo Surge, soft orange for throws. Static (non-pulsing) under `prefers-reduced-motion: reduce`.
- **Crisp golden parry-stance ring**: the existing parry shimmer ring is upgraded to use `Engine.parryWindowInfo(f)`, drawing a full outer gold ring plus an inner depleting arc that shrinks across the exact active parry frames (first 8 dash frames). First-time players see precisely how long the parry stance stays live. Static full ring under reduced motion.
- **Impact hit-flash and directional spark bursts**: clean hits and perfect parries trigger a 3-frame radial hit-flash at the contact point plus renderer-side directional spark streaks that fly along the strike vector (`addImpactSparks` / `triggerHitFlash`). Gold sparks on lights, orange on heavies, cyan on Echo Surge, double-sided gold/white on parries. Purely visual: the engine's deterministic hitstop counter drives timing, the simulation is never touched, and all effects are suppressed or thinned under reduced motion.
- **Glowing echo afterimage ribbon**: dashing fighters leave a glowing translucent ribbon trail (`drawDashTrail`) built from position history recorded in `updateFx`. The Echo Ghost's trail glows cyan; P1 trails blue; P2 trails purple. A single static afterimage is drawn under reduced motion.
- **Escalating combo rank callout**: combo milestones now also trigger an arena-margin rank callout via `Engine.comboRankTier(count)`: `CLEAN` (2 hits), `SHARP` (3), `PHANTOM` (4-5), `UNTOUCHABLE` (6+). Drawn centered just below the 1-row HUD strip on a dark backing pill (>= 7:1 contrast), never colliding with the HUD or shrinking canvas height. Color escalates gold -> orange -> cyan with rank.
- **Metallic parry clang and combo chime**: new procedural Web Audio effects. `parryClang` layers inharmonic square partials (2637/3951/5274 Hz) with a highpass noise transient for a bright metallic strike. `comboChime(tier)` escalates pitch and tone count across the four rank tiers (A5 -> C6 -> E6 -> A6 base, adding a fifth, octave, and major third at higher tiers). Both respect mute, use fixed frequencies (zero Math.random), and keep gains modest to avoid clipping.
- **Pure engine helpers, zero simulation impact**: `comboRankTier`, `strikeTelegraphInfo`, and `parryWindowInfo` are pure DOM-free functions exported from `engine.js`. They only read state and never mutate the simulation, so determinism and replays stay bit-exact. The fighter snapshot gains two additive fields (`hitConnected`, `dashFrame`) needed by the helpers.
- **Regression tests**: `tests/v13.test.js` (38 tests) pins the combo rank tier thresholds, telegraph startup detection and progress monotonicity, parry stance frame countdown, reduced-motion guards on every new renderer method, audio export presence, app wiring, the SW v17 bump, and end-to-end simulation determinism (same seed produces identical snapshot sequences).
- **SW cache bumped to `echo-bout-v17`** (supersedes `echo-bout-v16`; skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, and relative iframe-safe paths all preserved).

## v12 Highlights

- **Desktop iframe canvas-height fix (P2-1)**: the v11 touch-row media query `@media (pointer: coarse), (max-width: 820px)` ignored pointer type and viewport height, so a desktop 640x360 itch.io iframe (fine pointer, short landscape) showed the 152px touch row unconditionally, squeezing the canvas to ~640x72. The query is now `@media (pointer: coarse), (max-width: 820px) and (min-height: 500px)`: desktop short-landscape iframes (640x360, 960x540, 1280x800) with a fine pointer keep the FULL canvas height (>= 260px at 640x360), while mobile portrait phones (320x700, 390x844) and coarse-pointer devices still get the dedicated non-overlapping touch row. A JS fallback in `boot()` adds `.touch-on` to `#app` when `maxTouchPoints > 0`, `ontouchstart` exists, or the user taps with `pointerType === 'touch'`, covering hybrid devices the CSS misses; matching `.touch-on` CSS rules mirror the media-query layout with responsive height variants at the 480px/380px breakpoints.
- **Regression tests**: `tests/v12.test.js` (12 tests) pins the new media query, the `.touch-on` CSS rules, the JS touch detection, the SW v15 bump, and that all 6 v11 independent judge fixes remain intact. The headless-Chromium smoke suite gains a 640x360 desktop fine-pointer suite proving the touch row stays hidden and the canvas renders >= 260px tall.
- **SW cache bumped to `echo-bout-v15`** (supersedes `echo-bout-v14`; skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, and relative iframe-safe paths all preserved).

## v11 Highlights

- **Truthful reads and breakdown (independent judge fix 1)**: the habit recorder now counts ONLY accepted moves, driven by the engine's per-frame events, so a rejected input (the classic zero-meter Echo Surge press) can never produce a false "Surge-Spam 100%" diagnosis. An attempted `ECHO READ!` is signaled only when the Echo actually starts the counter action (a swallowed input never fires), each read carries the tracked habit behind it, and "exploited" in the post-match breakdown is reserved strictly for counters that LINKED (a hit, block, tech or parry connected). Displayed counter odds are computed from the active AI level (level 1 rolls 55%, not a promised 95%), and the final round's profile is appended to the adaptation shift separately from the profile that trained the last opponent (R1 -> R2 -> R3 all shown).
- **Safe centering and fullscreen (fix 2)**: every `.screen` overlay uses `justify-content: safe center` with a start-aligned fallback and `flex-shrink: 0` children, so at `scrollTop: 0` the title never clips above y=0 on 640x360, 960x540, 390x844 or 320x700 iframes. Duplicate breakdown lines are combined (the post-match card keeps only the unique measured-stats line; the overlay sub keeps only the final score), and a HUD Fullscreen button toggles fullscreen cleanly with a renderer resize on `fullscreenchange`.
- **Combat gets its own space (fix 3)**: the Echo Card auto-collapses when combat resumes (the FIGHT event), so it never covers the clock, round pips or combat calls. On coarse-pointer/narrow viewports the touch controls get a dedicated reserved row BELOW the canvas instead of overlaying it, so the pad never covers Habit Lock or the profile bar. A ResizeObserver keeps the canvas buffer synced to the actual rendered box, and the ECHO READ cue is now one crisp screen-space label above the fighter (12 CSS px floor, readable on a 320px canvas) while the cyan ring stays in world space.
- **Train Counter-Habit is a real scored test (fix 4)**: the drill keeps a wrapped goal visible every frame (READY/FIGHT banners can never overwrite it), scores 3 successful counter actions (a clean hit, completed throw or parry within 120 frames after baiting an Echo read, e.g. delayed strikes or throws after baiting the dash response), shows live `0/3 -> 3/3` progress plus a HUD Retry Drill button, and clears all previous match history on start so idling for three rounds never earns progress or replays old shift percentages.
- **1-Button Mode restored (fix 5)**: the desktop aliases J / Z / Space (and Enter) route through `__one` BEFORE the normal key mapping, including release, so they no longer fall into the light action and leave P1 idle; a clearly marked gold `1` touch button (visible only while the mode is on) and every touch action button route through `__one` as well, including pointercancel/leave. The Hitboxes button label syncs with the real renderer state, so a cold start reads OFF.
- **Lead with the mirror (fix 6)**: Echo Arcade is now the FIRST main-menu button with the action prompt "Repeat a move. Fight its counter." (zero eyebrow/tagline clutter on the title), and banner/callout durations are driven from simulation ticks (`renderer.tickSim()` once per `stepSimulation`) instead of paint counts, so capture and reduced-motion timing is deterministic.
- **SW cache bumped to `echo-bout-v14`** (supersedes `echo-bout-v13`; skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, and relative iframe-safe paths all preserved).

## v10.1 Highlights

- **Echo Card overlap fix (caught on the live match-end screen)**: with `Echo Card: ON`, the floating "How Echo Learned You" card painted above the Match Complete overlay and obscured the first line ("Top exploited move: ...") of the Post-Match Adaptation Breakdown card. Fixed on two layers: every `.screen` overlay now stacks cleanly above the floating card in CSS (`z-index: 30` vs the card's `20`), and `src/app.js` routes the card's DOM visibility through `syncEchoCardDom`, which keeps the card hidden whenever the main menu or the match-end / gauntlet summary overlay is open. Normal visibility during active fighting and training is unchanged (the card still auto-shows at round end and stays HUD-toggleable).
- **Regression tests**: `tests/v10.test.js` gained 7 v10.1 tests pinning the CSS z-index stacking order and the JS hide-on-overlay logic, including that `onMatchEnd` no longer force-shows the floating card and that round-end auto-show is preserved.
- **SW cache bumped to `echo-bout-v13`** (supersedes `echo-bout-v12`; skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, and relative iframe-safe paths all preserved).

## v10 Highlights

- **Post-Match Adaptation Breakdown card**: the Match Complete overlay now shows a crisp 4-line move-adaptation summary (pure deterministic engine function, `textContent` only, zero `innerHTML`): your **top exploited move** with the exact Echo counter that punished it, how many times the Echo AI triggered **`ECHO READ!`** this match, the **adaptation shift across rounds** (top locked-on habit per recorded round, e.g. `R1 Dash-Jab 40% -> R2 Jump-In 35%`), and the drill call-to-action. "Exploited" means past the Echo's real adaptation thresholds (the same ones behind the Habit-Lock HUD), so the summary never claims a read the AI did not actually make.
- **One-click "Train Counter-Habit" button (Break the Mirror drill)**: launches Training Lab pre-configured against the *exact exploited pattern* (an Echo Ghost carrying your own top-habit profile at the deterministic drill seed), so a judge immediately feels the loop between fighting the adaptive mirror and breaking their own habit. The drill banner shows the habit and a concrete counter-habit goal (e.g. vary dash timing so the parry read whiffs). Restarting inside the drill relaunches the same preset; the button only appears when a habit was genuinely exploited.
- **3-jam metadata parity**: `index.html` (meta description + AI disclosure), `package.json`, the `src/app.js` share text, and this README all cleanly name **Forbidden Finds Jam 1: Fighting Games**, the **itch.io 2026 Annual Jam**, and **AI Browser Game Jam 6**, with the AI-assistance disclosure present on every surface.
- **Automated docs parity gate**: `tests/hygiene.test.js` now verifies the README per-file test counts and total against the actual test files on every `npm test`, so the docs can never drift again.
- **SW cache bumped to `echo-bout-v12`** (skipWaiting, clients.claim, scoped `echo-bout-` cleanup, synchronous `waitUntil`, and relative iframe-safe paths all preserved; superseded by `echo-bout-v13` in v10.1).

## v9 Highlights

- **Live `ECHO READ!` counter-telegraph**: when the Echo Ghost executes an adapted counter triggered by a learned habit weight (anti-airing a Jump-In habit, parrying a repeated Dash-Jab, crouch-blocking a Heavy spammer, teching a Throw spammer), a deterministic `echoRead` event fires in the engine snapshot. A crisp cyan pulse ring expands around the Echo Ghost and an unmistakable `ECHO READ: <COUNTER>` callout appears on a dark translucent strip (>= 7:1 contrast). A short, distinct procedural Web Audio chime (ascending sine ping) plays. Fully suppressed under `prefers-reduced-motion: reduce` (static ring, no rise). A deterministic 45-frame cooldown prevents consecutive-frame spam.
- **Live Habit-Lock indicator**: a compact `HABIT LOCK: <habit> <strength>%` readout on the canvas HUD shows the top tracked habit and live counter-strength percentage whenever the Echo Ghost has active learned counter-weights, so judges see adaptation in real time.
- **`Echo Reads` in post-match breakdown and share summary**: the real measured `echoReads` count surfaces in the Post-Match Habit & Counter Breakdown card and the 1-click Copy Share Summary text (pure `textContent`, zero `innerHTML`).
- **SW cache bumped to `echo-bout-v11`** (superseded by `echo-bout-v12` in v10, then `echo-bout-v13` in v10.1).

## v8 Highlights

- **3-Stage Arcade Gauntlet mode**: a deterministic ladder of 3 distinct opponents selectable from the title screen. Stage 1 is the **Rushdown Striker** (relentless pressure, dash-ins and light strings), Stage 2 is the **Iron Counter** (patient defense, punishes predictable strings and techs throws), and Stage 3 is the **Echo Boss** (full adaptive Mirror AI carrying forward learned habits from stages 1-2 so the final boss actually knows how you fight).
- **Stage progress pips on the HUD**: a compact `Stage 1/3 -> 2/3 -> 3/3` indicator with >= 44px touch targets on mobile.
- **End-of-gauntlet Run Summary card**: shows total stages cleared, rounds won, best combo, the top habit the Echo learned, a deterministic `S/A/B/C` grade, and a localStorage-backed Best Gauntlet record (safe fallback when storage is blocked).
- **Per-stage arena tints and pre-bout tell lines**: each stage has a distinct arena and a 1-line tell so judges know what to expect.
- **SW cache bumped to `echo-bout-v10`** (superseded by `echo-bout-v11` in v9).

## v7 Highlights

- **Dramatic deterministic KO slow-motion finish**: every round-winning KO blow triggers a crisp 18-frame (0.3s) slow-motion sequence where physics steps at 1/3 speed, with a subtle canvas impact flash and expanding ring at the knockout contact point. Fully deterministic (pure frame counter, zero `Math.random()`), bypassed entirely under `prefers-reduced-motion: reduce` (round ends immediately at full speed), and cleanly reset on the next round.
- **Post-Match Habit & Counter Breakdown card**: the Match Complete overlay now shows a scannable 3-line breakdown with exact measured stats from the engine (strikes landed, parries, throws/techs, Echo Surges, blocks), the top detected player habit and how the Echo adapted to punish it, and the match result with final score.
- **1-click Copy Match Seed / Share Summary button**: copies a plain-text summary (result, final score, match seed, key stats) to the clipboard using pure `textContent` (zero `innerHTML`, zero em/en dashes). WCAG AA `.copied` state (#0b1026 on #39e6ff, ~10.4:1) confirms the copy for 1.6s.
- **Per-match stats tracking**: the engine now tracks strikes, parries, throws, techs, surges, and blocks per fighter across all rounds, exposed via the snapshot for the breakdown card and share summary.
- **SW cache bumped to `echo-bout-v9`** with prefix-scoped cleanup, synchronous `waitUntil`, and `ignoreSearch`.

## v6 Highlights

- **Crisp deterministic hit-stop**: retuned to 2f light / 4f heavy / 4f parry / 5f Echo Surge / 0f whiff. Every landing strike and parry freezes the action for a punchy, readable impact.
- **Directional micro-screen-shake**: the engine snapshot now carries a `shakeDir` vector from each impact. The renderer pushes the camera along the strike direction with damped decay, fully suppressed under `prefers-reduced-motion: reduce`.
- **How Echo Learned You card**: a 3-line post-round/post-match breakdown (HUD-toggleable) showing observed move mix percentages, the top habit and its hard counter, and the exact Echo counter-weights for the next round. Makes the adaptive mirror opponent visible to judges in 5 seconds.
- **SW cache bumped to `echo-bout-v8`** with prefix-scoped cleanup, synchronous `waitUntil`, and `ignoreSearch`.

## Modes

| Mode | What it is |
|---|---|
| **Echo Arcade** | 3 escalating rounds across 3 arenas: *Sunlit Courtyard*, *Neon Dojo*, *Clockwork Rooftop*. Round 2+ is the Echo trained on your previous round. Lead mode: repeat a move, fight its counter. |
| **Arcade Gauntlet** | 3-stage ladder: *Rushdown Striker* (aggressive pressure), *Iron Counter* (patient defense, techs throws), then the *Echo Boss* (adaptive mirror carrying your habits from stages 1-2). Single-round stages, S/A/B/C grade, best record saved locally. |
| **Training Lab** | Color-coded hurtboxes (blue/red) and hitboxes (yellow), live frame-data readout (startup/active/recovery, true on-block advantage, effective reach notes: Throw ~60px, Echo Surge ~95px with lunge, live parry-active timing), and instant **slow-mo replay** (press `R`). Also hosts the v10 **Train Counter-Habit drill**: one click from the Match Complete overlay relaunches it against the exact pattern the Echo exploited; since v11 it is a scored test (3 counters after baiting a read, live 0/3 -> 3/3 progress, Retry Drill button, wrapped persistent goal). |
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
| Dash / Parry (parry stance: first 8 dash frames; a strike's startup eats into the window, so vs a 4f-startup Light dash within ~4f) | `L` or `C` | `X` (button 2) | `D` button |
| **Throw** (unblockable grab; true 6-frame tech window after grab contact, frames 0-5; effective reach ~60px) | `E` or `U` | `LB` (button 4) | `T` button |
| **Echo Surge** (costs 50% Echo Meter; effective reach ~95px with lunge drift) | `Q` or `I` | `RB` (button 5) | `S` button |
| Pause / Resume | `P` | `Start` (button 9) | HUD Pause button |
| Replay / Restart | `R` | `Select` (button 8, on match-end screen) | HUD Replay button |
| Mute / Unmute | `M` | - | HUD Sound button |
| Menu | `Esc` | - | HUD Menu button |

**Touch controls** appear automatically on coarse-pointer devices and narrow viewports (under 820px). The left thumb drives a 4-way D-pad (move, jump, crouch-block); the right thumb drives a 5-button pad: Light, Heavy, Dash on the bottom row, Throw and Echo Surge on the top row. Every target is at least 44x44px and the pad fits a 390x844 viewport with zero overflow. Multi-touch is fully supported: hold a direction with one finger while tapping attacks with another. Touch input feeds the exact same deterministic input state as keyboard and gamepad, so replays and Echo Ghost recording work identically across all input methods.

**Accessible 1-Button Mode** (toggle in the HUD): one button + direction.
Button (touch `1`, or keyboard `J` / `Z` / `Space`) = light, forward+button = heavy,
down+button = dash/parry, up = jump,
hold back = standing guard, hold down = crouch-block. Since v11 the aliases route
through the one-button input before the normal key mapping (including release),
and a clearly marked gold `1` touch button appears while the mode is on.

### Guard rock-paper-scissors

- **Light (high)**: stopped by any guard.
- **Heavy (low)**: blows through standing guard; only crouch-block or a parry stops it.
- **Parry**: dash within 8 frames of an incoming strike to negate it and put the attacker in 26 frames of punish recovery. The parry stance covers the first 8 dash frames, but the attacker's startup consumes part of that window: against a Light (4f startup) you must dash within roughly 4 frames of the strike, and against a Heavy (10f startup) even earlier. The Training Lab readout shows `parry ACTIVE` while the stance is live.
- **Throw**: unblockable close-range grab. Beats standing guard, crouch-block, and parry stance (the parry punish never triggers against a throw). Whiffs on airborne opponents and on late (post-parry) dash frames. On contact the throw enters a **true 6-frame grab lock** (frames 0-5 after contact): if the defender presses Throw at any point in that window the throw **techs** cleanly (zero damage, mutual pushback, `THROW TECH!` callout); if the window expires the throw completes with full damage, knockback, and Echo Meter gain. Nominal box reach is 44px, but the defender's hurtbox overlap makes the effective reach ~60px.
- **Echo Surge**: lunging low signature strike (8/4/16, 18 damage, 5f impact hitstop). Costs 50% of the Echo Meter; crouch-block stops it (4 chip), standing guard loses to it. Nominal reach is 78px, but the startup lunge drift extends the effective reach to ~95px.

### Echo Meter and combos

- The **Echo Meter** (0-100, shown under each health bar with a 50% surge tick) builds deterministically from landing hits, blocking, parrying, and even whiffing. At 50%+ the label pulses `SURGE READY` and Echo Surge becomes available. Meter resets each round.
- **Combo damage scaling** is deterministic: `1.0, 0.85, 0.72, 0.60`, minimum `0.50` for every later hit. The combo drops when the defender recovers, blocks, or is thrown.
- **On-canvas callouts**: `2 HIT`, `3 HIT!`, `COUNTER!` (hitting an attacking opponent), `PARRY!`, `THROW TECH!`, and `ECHO SURGE!`, plus persistent `N HIT COMBO` counters beside each health bar.

## Features

- Deterministic 60 Hz fixed-timestep simulation, fully unit-tested headlessly
- Reactive Echo Ghost AI trained from your own play patterns between rounds, now including throw and Echo Surge habits
- Throw (unblockable command grab with a true 6-frame post-grab tech window, frames 0-5 after contact) and Echo Surge special (50% meter cost, lunging low strike, big hitstop)
- Deterministic Echo Meter built from attacks, blocks, and parries
- Deterministic combo damage scaling with on-canvas combo counters and event callouts
- Crisp deterministic hit-stop impact freeze frames (2f light / 4f heavy / 4f parry / 5f surge / 7f throw / 3f block / 0f whiff) for weighty combat
- Directional micro-screen-shake impulse driven by the engine snapshot: the camera pushes along the strike vector, damped over frames, fully suppressed under `prefers-reduced-motion: reduce`
- **How Echo Learned You** adaptation card: a 3-line breakdown after every round (toggleable from the HUD; hidden while the match-end overlay is open since v10.1, and auto-collapsed when combat resumes since v11) showing your exact observed move mix (Light/Heavy/Throw/Surge/Jump percentages, accepted moves only), your top habit and the Echo's hard counter, and the precise counter-weights the Echo Ghost will apply next round at its active level
- **Dramatic deterministic KO slow-motion finish** (v7): every round-winning KO blow triggers an 18-frame (0.3s) slow-motion sequence at 1/3 physics speed with a subtle canvas impact flash and expanding ring. Zero `Math.random()`, bypassed under `prefers-reduced-motion`, cleanly reset each round
- **Post-Match Habit & Counter Breakdown** (v7): a scannable 3-line card on the Match Complete overlay with exact measured stats (strikes, parries, throws/techs, surges, blocks), top detected habit + Echo counter, and match result. Includes a 1-click Copy Match Seed / Share Summary button (pure `textContent`, WCAG AA `.copied` state)
- **Post-Match Adaptation Breakdown + Train Counter-Habit drill** (v10, scored since v11): a 4-line card showing the top exploited move (strictly counters that linked since v11), the `ECHO READ!` count, and the adaptation shift across rounds, plus a one-click button that launches Training Lab against an Echo Ghost pre-loaded with the exact exploited pattern (Break the Mirror drill: 3 scored counters, live progress, Retry button)
- Deterministic radial hit-spark particles: bright bursts on hit, cyan guard sparks on block
- Readable strike telegraph arcs (v13): directional warning arc during attack startup frames that tightens as the strike approaches, derived from pure `Engine.strikeTelegraphInfo`; static under reduced motion
- Crisp golden parry-stance ring (v13): full gold ring plus depleting inner arc across the exact 8-frame parry stance via `Engine.parryWindowInfo`; static under reduced motion
- Impact hit-flash and directional spark streaks (v13): 3-frame radial flash plus renderer-side directional sparks on clean hits and perfect parries; suppressed under reduced motion
- Glowing echo afterimage ribbon (v13): translucent trail behind dashing fighters from position history; single static afterimage under reduced motion
- Escalating combo rank callout (v13): `CLEAN`/`SHARP`/`PHANTOM`/`UNTOUCHABLE` drawn in the arena margin below the HUD strip via `Engine.comboRankTier`
- Metallic parry clang and escalating combo chime (v13): procedural Web Audio inharmonic partials for parries and tier-pitched chimes for combo milestones; zero clipping, respects mute
- Stylized layered martial-arts fighters: gi torso with belt and lapels, articulated limbs, headband ribbons trailing from position history, crescent strike smears on active frames, Echo Ghost cyan aura with afterimages, ground dust on dash/land, and victory/KO poses
- Live attract-mode AI skirmish behind the title overlay (silent until first input)
- Screen shake on impacts, scaled by move weight
- Arcade-style round intro: `ROUND 1` then `READY` then `FIGHT!` with the timer pinned at 60
- Three visually distinct arenas with parallax decor and particles
- Training Lab with live hitbox/hurtbox overlay and true frame-data readout (Light `-2f`, Heavy `-8f`, Echo Surge `-4f` on block at first active frame)
- Slow-mo replay in Training, one-click restart in Arcade/Demo
- Pause/Resume with overlay (P or Escape), Restart, and Menu buttons
- Procedural Web Audio retro SFX with a deterministic seeded PRNG (mulberry32, zero Math.random): hits, blocks, parries, whiffs (only on true whiffs), throws, techs, surges, combos, KO, bell, menu clicks
- Mute/Unmute toggle (M or HUD button)
- Accessible 1-Button Mode for motor accessibility
- Canvas HUD text on dark translucent backing strips: >= 7:1 contrast on every arena, including the light Sunlit Courtyard
- Screen-reader `aria-live="polite"` status region announcing match start, round transitions, round wins, match winner, throw techs, surges, and pause/mute toggles
- `prefers-reduced-motion` support: screen shake suppressed, directional impact spark streaks fully suppressed (v13.1), hit-spark particles and dust thinned, ribbon flutter and callout rise stilled (simulation stays fully deterministic)
- HUD buttons and all 9 touch controls >= 44x44px on mobile with >= 3.5:1 border contrast and visible focus outlines
- HTML5 Gamepad API support (including LB throw / RB surge)
- Multi-touch virtual controls on mobile (D-pad + 5-button action pad)
- PWA: offline-capable via service worker (`echo-bout-v27` cache, network-first with cache fallback, synchronous `waitUntil` cache writes, navigation-only HTML fallback), installable manifest
- Fullscreen toggle from the HUD (renderer resizes on `fullscreenchange`)
- Safe-centered overlays: titles never clip above y=0 at scrollTop 0 on short iframes or narrow phones (v11)
- Zero external URLs, zero CDN dependencies, zero npm dependencies

## Run It

No build step, no dependencies, no network:

- Open `index.html` directly (`file://` works, classic scripts, no modules), or
- Serve the folder over HTTP (e.g. GitHub Pages, subpath-safe, all paths relative). `sw.js` adds an offline cache when served over http(s).

## Develop

```sh
npm test        # deterministic unit tests (node --test tests/)
npm run check   # syntax check all JS + static hygiene (0 external URLs, 0 em/en dashes, .nojekyll, LICENSE)
npm run smoke   # headless-Chromium QA (boot, attract mode, combat, throw/surge, frame data, modes, pause, replay, touch targets, overflow, console errors)
npm run smoke -- --http   # same, served from an HTTP subpath (verifies manifest + service worker)
```

Test breakdown: `tests/engine.test.js` 86, `tests/app.test.js` 95, `tests/v8.test.js` 77, `tests/v7.test.js` 56, `tests/v14.test.js` 48, `tests/v10.test.js` 46, `tests/v11.test.js` 42, `tests/v13.test.js` 38, `tests/v6.test.js` 36, `tests/v9.test.js` 36, `tests/echo.test.js` 33, `tests/a11y.test.js` 22, `tests/v17.test.js` 22, `tests/v121.test.js` 20, `tests/v131.test.js` 15, `tests/hygiene.test.js` 15, `tests/v12.test.js` 12, `tests/v133.test.js` 10, `tests/v134.test.js` 10, `tests/v16.test.js` 9, `tests/v15.test.js` 5, `tests/judge.test.js` 13, `tests/touchhints.test.js` 7 (753 total). An automated parity check in `tests/hygiene.test.js` re-verifies these per-file counts and the total on every `npm test`.

The simulation (`src/engine.js`, `src/echo_ai.js`) is pure deterministic
fixed-timestep (60 Hz) code with **zero DOM dependencies**. The same files run
in the browser (UMD global) and in Node (CommonJS), so entire bouts are unit
tested headlessly and replay identically everywhere.

## Files

```
index.html            shell + menu + controls docs + pause overlay + touch controls
styles.css            system-font only, zero external URLs, touch control media queries
src/engine.js         deterministic 60 Hz simulation (DOM-free): hitstop, KO slow-mo, particles, throw/surge/meter/combo, match stats, ECHO READ! events
src/echo_ai.js        Reactive Echo Ghost learning + policies (DOM-free), throw/surge adaptation, habit-lock status, counter signaling
src/audio.js          procedural Web Audio SFX (seeded mulberry32 noise, lazy init)
src/renderer.js       canvas renderer: 3 arenas, layered fighters, HUD + Echo Meter, callouts, FX
src/app.js            input (keyboard/gamepad/touch/1-button), modes, attract mode, loop, replay, pause
sw.js                 offline cache echo-bout-v27 (http/https only, network-first with cache fallback, navigation-only HTML fallback)
manifest.webmanifest  PWA manifest (inline data: icon)
LICENSE               MIT License
.nojekyll             0-byte, for GitHub Pages
tests/                deterministic unit tests (engine, echo AI, app, hygiene, accessibility)
scripts/check.js      syntax + hygiene gate (includes zero-dash scan)
scripts/smoke.js      headless-Chromium QA via CDP (zero npm deps)
```

## License

MIT. See LICENSE file. Made in December 2026.
