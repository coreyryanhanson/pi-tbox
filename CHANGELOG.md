# Changelog

## [Unreleased]

## [1.1.0] - 2026-12-20

### New Features

- **Tab completion across `/tbox`** — typing the command now completes its
  commands, subcommands, flags, and group or `+<toolset>` names as you type,
  instead of requiring the whole invocation from memory.

### Breaking Changes

- **Reserved words can no longer be group names.** Group names may not be any
  `/tbox` command word (`save` and `clear` are newly reserved; `show` is no
  longer) nor empty, whitespace-only, or starting with `--`. Legacy groups named
  after commands remain listed but are unroutable — edit the groups file to fix;
  a reserved word in a subject slot refuses instead of being looked up.
- **Refusal and help wording changed wholesale.** Scripts or tooling matching
  exact text or help layout will need updating.

### Added

- **Command completion.** `/tbox` now completes its whole vocabulary — commands,
  subcommands, flags, and `--help` — and, anywhere a group or `+<toolset>` name
  is expected (bare `/tbox`, `solo`, `focus`, `group`), completes group names
  and toolset ids after `+`. An empty argument also offers bare `+`.

### Changed

- **The `/tbox` command surface now runs on
  [`pi-input`](https://github.com/coreyryanhanson/pi-input)** (new regular
  runtime dependency), a shared command layer for pi extensions handling
  tokenization, dispatch, completion, help, and usage. It owns the surface,
  which is why layout and refusal wording changed:
  - **Help and completion menus lead with the actuation surface**, followed by
    `list`, `status`, `solo`, `focus`, `group`, `defaults`, then diagnostics and
    repair (`chars`, `sync`). Inside `/tbox focus`, the focus rule leads and the
    exit verbs (`off`, `release`) follow.
  - **Quoted group names.** A quoted span counts as one token and quotes are
    stripped, so space-bearing names are creatable and addressable everywhere
    (`/tbox group "my group" edit`). Hints quote only when tokenization needs
    it.
  - **Bare `solo`/`focus`/`group` render generated help**; unknown flags and
    extra arguments refuse, and `list --active --inactive` refuses as mutually
    exclusive.
  - **Malformed input now refuses.** Input consisting only of flags, and bare
    `/tbox +`, return an error instead of a usage or no-match notice.
  - **`/tbox defaults show` is gone** — bare `/tbox defaults` is the read;
    `defaults show` now refuses as unknown input.
- **The published tarball now ships `CHANGELOG.md`** next to the source.

## [1.0.0] - 2026-10-08

### Added

- **Post-start MCP connect poll.** MCP servers connect asynchronously after
  `session_start`; tbox now polls for the first 10s so a server landing in that
  window registers its `tbox.mcp@<server>` toolset and repaints the status slot
  within ~500ms of its connect, instead of waiting for the next prompt or
  `/tbox` command.
- **Drift warnings.** If a foreign `pi.setActiveTools` write leaves the live
  tool set disagreeing with declared toolset state, `/tbox list`, `/tbox chars`,
  and `/tbox status` now show a warning bubble naming the mismatched toolsets,
  the `/tbox sync` remedy, and when each drift class self-heals; the status bar
  shows a warning-colored glyph. Diagnostic only — fires on user-invoked stats
  commands, never per prompt.
- **`/tbox sync` — align the live tool set with declared toolset state.** One
  write per mismatched toolset with the tier-resolved desired state (mode-aware,
  so it acts under focus). Success is claimed only from post-apply observation:
  a member pi refuses to activate is reported as a residual instead of a false
  "aligned". Sync persists nothing — incoherent declared state is a toggle or
  `defaults` fix, and a corrupt focus entry (empty allowlist) is reported with
  its repair path (`focus off` or `defaults restore`, then re-run sync). Takes
  no arguments.

  **`sync` is now a reserved word** and rejected as a group name. A pre-existing
  group named `sync` becomes unreachable while still listed (`/tbox sync on` now
  parses as the subcommand) — re-create it under another name.

### Changed

- **Uniform invocation rules for every `/tbox` subcommand.** `--help` now serves
  a usage reply on every surface (toggle commands previously ignored it), and
  unknown flags or trailing words are rejected with an error notify instead of
  being silently ignored. Bare `/tbox` remains a help surface; well-formed
  commands are unaffected.
- **`/tbox status --help` and `/tbox chars --help` now print a one-line usage
  reply** instead of falling through to the full output, like `list --help` and
  `sync --help` do.
- **`pi-tool-masking` dependency updated from 2.0.1 to 2.1.0** for the drift
  predicate (`computeDrift`, `getActuatableNames`).
- **`/tbox list` footer char totals now always show the full active context**
  (same numbers as `/tbox status` and `/tbox chars`), instead of only the
  visible subset when `--active`/`--inactive` filtering is in effect. Row counts
  per group are unchanged.

### Fixed

- **Focus display reads the branch, not just the mirror.** A foreign masking
  consumer can hold the branch in allowlist mode without ever touching tbox's
  focus mirror; `/tbox status` showed `Focus: off` and the slot showed a plain
  count while every toggle was refused by the guard. Both displays now also
  treat the branch mode as a focus signal: the status line shows
  `Focus: on (allowlist)` and the slot renders a focus state when the branch is
  governed but the mirror is unset.
- **Picker refusals are atomic.** When a toggle or enable-all is refused by a
  `requires` cycle, the selection is now left untouched — previously the
  checkboxes flipped even though the cue reported the refusal, and Ctrl+S could
  persist a group that is not a closed set under the dependency graph. Clear-all
  was already atomic.
- **Grouped-list footer now counts inactive builtins.** The
  `Total: N active, M inactive` line under `/tbox list` skipped inactive
  `pi.builtin` tools while the section itself rendered an `(inactive)` row for
  each — two visible rows could report `1 inactive`.
- **Orphan toolsets no longer claim non-declarable extension tools.** The orphan
  scan swept every unclaimed extension tool into a `tbox.tool@<source>` toolset
  and actuated it at session start — for a tool its author registered
  `codemode`/`deferred`, activation then declared it to the model anyway,
  overriding the exposure choice, and `hidden` tools got a bogus togglable
  toolset with inflated counts. The scan now claims only declarable
  (`direct`/`model-only`) tools. An active non-declarable extension tool —
  explicit activation or `tool_search` loading — renders read-only under
  `pi-managed` with its chars booked to `core`; inactive ones show nowhere.
  Persistent control remains the extension's exposure choice.

## [0.9.1] - 2026-10-07

### Fixed

- **`focus release` now routes through the masking planner** instead of
  raw-appending one `{enabled}` entry per toolset. Release immediately
  reconciles the live tool set (no more waiting for `/reload`), writes branch
  entries only for drifted toolsets so settings pins still apply afterward, and
  emits per-toolset `changed` events. It refuses — with the pre-release mode
  entry and focus unit restored — on a non-closure-complete allowlist
  (`ContradictionError`) or a dormant `requires` cycle (`CycleError`); a
  corrupt/empty allowlist entry refuses up-front with `CorruptModeStateError`
  before any mutation (recover with `focus off` or `/tbox defaults restore`).

## [0.9.0] - 2026-10-05

### Added

- **MCP tools are now visible and togglable.** Each MCP server gets one toolset,
  id `tbox.mcp@<server>` (picker label `mcp__<server>`), covering the server's
  _declarable_ (`direct`-exposure) tools only — the tools pi declares to the
  model on every request. `codemode`/`deferred` MCP tools are managed by pi's
  `/mcp` surface and are never toggled here; toggling is context hygiene, not a
  security boundary (non-declarable MCP tools stay script-callable while off).
  MCP servers connect asynchronously after `session_start`, so toolsets are kept
  in sync by a re-scan on every prompt submission, at the top of every `/tbox`
  command, and on `session_start`/`session_tree`, making command surfaces
  deterministic instead of prompt-timing dependent. Membership changes sync the
  live registry entry in place; a server draining to zero declarable members
  (disabled or disconnected) keeps its hidden members so toggles recorded while
  it's away still hold when it returns. Known residual: a declarable tool
  registered mid-dispatch (first-prompt connect, lazy connect, OAuth reconnect)
  is declared until the next prompt boundary, then removed by tbox's reconcile.
- **`pi-managed` display group** in `/tbox list` and `/tbox status`: a read-only
  home for MCP tools tbox cannot toggle — the three shared resource tools
  (`list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`; no
  namespace, no per-server owner) and active per-server MCP tools no toolset
  claims (loaded mid-session by `tool_search`). The resource tools' chars are
  booked to `core`; a freshly loaded declarable per-server tool books to
  `extension` until the next re-scan claims it. An inactive resource tool
  renders as `name (inactive)` at zero chars. The group renders only when it has
  members. Persistent control for these is the server's `toolExposure` config.
- **Static codemode note on the char surfaces.** When the `codemode` tool is
  active, `/tbox status`'s char line and `/tbox chars` (including its
  empty-budget early return) append a static note: codemode rewrites tool
  declarations at request time (the catalog is budgeted by
  `codemode.inlineBudget`, default 3000 est. tokens, and every declared callable
  gains a signature line), so the count does not measure codemode's full context
  footprint. No `≥`/`≤` qualifier — no qualifier is sound in all codemode modes,
  and a printed numeric range would rot on a pi update.

### Changed

- **`pi-tool-masking` dependency updated from 1.3.0 to 2.0.1 for the pi 1.0.3
  adaptation.** tbox now consumes the library's batch actuation (`toggleBatch`,
  one branch read per command), branch-aware intent reads (`effectiveEnabled`),
  the `forceToolsetEnabled` no-cascade apply path, and name-matched toggle
  refusals (`AllowlistModeError`/`CycleError`, resolved at tbox's dispatch
  seam). Multi-op flows no longer loop over per-toolset toggles, and tbox's
  hand-rolled cascade and branch-snapshot logic is deleted in favor of the
  library. Toggle paths also dropped their live "already enabled/disabled"
  pre-checks: the library's delta gate no-ops redundant toggles, repairs a
  clobbered loadout, and persists intent-off toggles on inert toolsets.
- **Togglability classification now covers MCP tools.** A new shared predicate
  (`isTogglableTool` = extension tools + declarable MCP tools) is applied at
  every classification site: the `core`/`extension` char-count split, the status
  bar's masked counts, `/tbox list`'s char totals, and `/tbox status`'s
  `pi.builtin` row (which now excludes every per-server `mcp__*` tool and the
  resource tools — they render in their toolset rows or under `pi-managed`,
  never double-listed). Previously MCP tools counted as `core` everywhere: they
  were invisible to every count and toggle. `pi.builtin`'s floor is now exactly
  the pi-core builtins (plus host `sdk` tools, as before).
- **Display sites read persisted intent, not live observation.**
  `describeToolset`'s state line, the toolset glyph in `/tbox status`, and
  `defaults save` now read `effectiveEnabled` (branch-aware) instead of
  `isEnabled()`: an inert toolset (members hidden, or an MCP server not yet
  connected) shows the state the user toggled instead of freezing a temporary
  divergence as a pin.
- **Deferring subagent children get no tbox surface.** When a parent session
  spawns a deferring child (pi-tool-masking's default `childPolicy: "defer"`),
  both of tbox's entry points gate on the library's shared `isDeferredChild()`:
  the `/tbox` command answers with "tbox is governed by the parent session" and
  performs nothing — this is also the only protection for the settings-writer
  flows (`defaults save`/`clear`/ `restore`), which the library's defer rule
  deliberately leaves live — and the session-start path silently skips
  registration, actuation, MCP sync, focus restore, and slot rendering. Sessions
  spawned by subagent plugins configure their own tools; see "Subagent
  integration" in the README.
- **Orphan toolsets from version-pinned npm plugins no longer carry the version
  in their name.** When a plugin is pinned by version in settings (e.g.
  `npm:pi-foo@1.2.3`), the raw source string previously became the orphan
  toolset id, so it surfaced as `tbox.tool@npm:pi-foo@1.2.3` in `/tbox list`,
  the picker, and groups — and worse, bumping the pin created a _new_ toolset
  identity and orphaned the old on/off state. The version suffix is now stripped
  (mirroring pi's own `parseNpmSpec`, including scoped names, dist-tags like
  `@next`, and whitespace after the `npm:` prefix), so the toolset is
  `tbox.tool@npm:pi-foo` — matching pi's own package identity, and re-pinning
  now keeps toggle state.

  **One-line remediation: re-toggle the toolset under its new name, and update
  any `/tbox group` entries that reference the old `@version` name (dangling
  members are inert but should be re-added).** Notes:
  - Per-toolset toggle state and settings pins written under the old versioned
    id are not migrated and are never cleaned by tbox; old settings pins linger
    as zombie rows in `/tbox defaults show` until the next `/tbox defaults save`
    overwrites that scope.
  - A focus allowlist captured before the upgrade contains the versioned id, so
    on replay the renamed toolset is not in the allowlist and gets focused-off;
    this self-heals on the next `focus off` / `defaults restore`.

## [0.2.3] - 2026-09-03

### Changed

- `/tbox status` now lists user groups alphabetically, matching
  `/tbox group list` (previously file order from `groups.json`).
- **The groups file now honors `PI_CODING_AGENT_DIR`.** `groups.json` was
  hardcoded to `~/.pi/agent/pi-tbox/groups.json`, while settings-tier defaults
  (`/tbox defaults save`) resolve their base dir from
  `PI_CODING_AGENT_DIR ?? ~/.pi/agent` — so a user with a relocated agent dir
  got their groups and their defaults pins written into two different trees, and
  `/tbox status`'s "User Groups" wouldn't match the settings tbox had just
  written. The path is now
  `${PI_CODING_AGENT_DIR ?? ~/.pi/agent}/pi-tbox/groups.json`, matching the
  library. Default installs resolve to the identical path — no action needed. If
  you set `PI_CODING_AGENT_DIR` and already have groups, move the old
  `groups.json` into the new location once.
- Bumped `pi-tool-masking` from 1.2.3 to 1.3.0.

### Fixed

- **`/tbox solo` during focus now reports the focus refusal instead of a
  unit-resolution error.** `soloUnit` resolved the unit before the focus guard,
  so `/tbox solo <bad-unit>` while focus was active answered
  `No toolset matching ...` and hid the actual problem. The guard now runs
  first, matching every other actuation path.
- **Focus state no longer survives branch navigation to a pre-focus leaf.**
  `restoreFocusUnit` only assigned the focus label when the branch had a
  `tbox-focus-state` entry; it never reset the in-memory label when the entry
  was absent. `session_tree` fires in-process on `/tree` navigation, so focusing
  a unit on branch A and then navigating to a leaf created before the focus
  entry left tbox's status slot showing `● focus:<unit>` with the actuation
  guard refusing every command — while the library's `doRestore` (same event)
  had already lifted the allowlist, and `focus release` answered "Focus is not
  active". The two states now agree: absence of a focus entry on the branch is
  treated as a focus fact and resets the label. Navigating to a leaf _after_ the
  focus entry still replays focus correctly.
- **A `requires` cycle no longer crashes the TUI when hit from the group-edit
  picker.** `forwardClosure`/`reverseClosure` deliberately throw on cyclic
  toolset specs, but nothing in the picker caught that throw — pi's TUI dispatch
  calls `handleInput` bare, so pressing Enter (or Ctrl+A/Ctrl+X as the first
  interaction) on a cyclic registry bubbled an uncaught exception out of the key
  handler and killed the whole pi session (`process.exit(1)`).
  `GroupEditorComponent.handleInput` now catches, logs, and surfaces the cycle
  path in the picker footer cue instead. The throw contract itself is unchanged;
  the `/tbox` command paths were already safe (pi's host catches command-handler
  rejections).
- **A corrupt `groups.json` is no longer silently overwritten.** Parse errors in
  `readGroupsFile` previously degraded to an empty table, so the next group
  save/remove wrote that empty table over the file — one malformed write (e.g. a
  crash-truncated file) destroyed the user's entire groups table. Reads
  (`/tbox list`, describe) still degrade to an empty table (zero-byte files are
  treated as absent, so `touch`ed files don't block writes), but write paths now
  throw `GroupsFileCorruptError`, and `/tbox group edit`'s save and
  `/tbox group <name> remove` surface it at the `"error"` level instead of
  proceeding. Writes are also atomic now (`.tmp` + `renameSync`), so a mid-write
  crash can't truncate the file in the first place.

## [0.2.2] - 2026-08-29

### Added

- **`/tbox solo <group>` / `solo +<toolset>`** — lockless single-unit mode:
  equivalent to `all off` followed by enabling the unit (its `requires` deps
  come along via the library's forward cascade). Persists as ordinary
  per-toolset entries — no allowlist mode, no lock, no exit command;
  `/tbox all on` or `/tbox defaults restore` undoes it, and `/reload` replays
  it. Refused while focus is active, like every other actuation path. `solo`
  joins the reserved-word list.

## [0.2.1] - 2026-08-04

### Changed

- Bumped `pi-tool-masking` from 1.2.2 to 1.2.3, extending the turn-boundary leak
  re-assert to exclusion and inclusion modes (not just allowlist) so a disabled
  toolset can no longer leak back into the turn via another extension's
  `pi.setActiveTools` reconciler.

## [0.2.0] - 2026-08-03

### Added

- **`/tbox defaults` — settings-tier pin management.** A new subcommand surface
  for pinning toolset on/off state into Pi's settings tier, so a baseline
  survives `/reload`, resume, and global changes. `save` snapshots live state:
  project scope writes a **full snapshot** (every registered toolset pinned to
  its live on/off — a stable per-repo baseline immune to later global drift),
  `--global save` writes a **sparse diff against the packaged default**
  (`spec.defaultEnabled ?? true`) so the shared file only records tweaks vs
  upstream. `show` lists pins from both scopes with per-row attribution
  (`[global]`, or `[project] (overrides global)` where project shadows a global
  pin for the same key), and is the default when `/tbox defaults` is run with no
  subcommand. `clear` removes a scope's `toolsetDefaults` block. `restore`
  applies the merged settings defaults to live state now and lifts focus.
  `--global` is a write-scope flag (save/clear only); `show` reads both scopes
  and `restore` applies the merged view, so `--global` is a usage error there.
  Save works during focus — the allowlist selection is captured either way.
  Backed by `pi-tool-masking`'s `readMergedToolsetDefaults` /
  `writeToolsetDefaults` / `clearToolsetDefaults`; tbox adds the scope rules and
  CLI, no new state.
- **`/tbox focus release` — exit focus while keeping the live selection.** The
  counterpart to `focus off`: instead of restoring every toolset to its
  effective default, `release` flushes the current allowlist to per-toolset
  branch entries (`{enabled:true}` for allowlist members, `{enabled:false}` for
  the rest) and switches back to exclusion mode — live state is untouched, so
  what you see is what you keep, and a later `/reload` replays the flushed
  entries. Guarded: with no active focus, returns a hint instead of flushing
  everything off.
- **Reserved words `defaults`, `release`, `restore`.** Added to the
  reserved-wordlist so they can never be group names; bare `/tbox restore` (a
  likely typo for `/tbox defaults restore`) hits the reserved-word guard instead
  of falling through to the group fallback. Bare help and the USAGE line now
  advertise `defaults`.

### Changed

- **`focus off` now tombstones stale per-toolset branch entries.** Previously
  `focus off` only re-applied defaults to live state; stale branch entries from
  pre-focus manual toggles survived, so a `/reload` after `off` could re-enable
  a toolset the user had toggled off before focusing. `applyEffectiveDefaults`
  now calls `clearAllToolsetEntries` (dedup'd) before re-actuating, so `/reload`
  after `off` falls through to settings → exclusion floor → `defaultEnabled`,
  matching the live state `off` just produced. `/tbox defaults restore` shares
  the same tombstone-and-apply mechanism.
- **Focus now uses `allowlist` mode instead of the deprecated `inclusion`
  mode.** Focus was previously built on `pi-tool-masking`'s `"inclusion"`
  resolution mode — an unbounded floor where unknown toolsets default off, which
  could not actually guarantee focus's contract: a toolset registered _after_
  focus was entered had no record to keep it off and could leak on. tbox now
  sets `"allowlist"` mode, backed by a finite, branch-persisted array of toolset
  ids (introduced in `pi-tool-masking` 1.2.0, now the minimum version). The
  array is a top-tier set-level override, so toolsets registered mid-focus stay
  off by construction, and stale per-toolset branch entries / settings pins
  can't bypass it. The exit commands (`focus off`, `focus release`) and
  `/tbox defaults restore` all switch back to `"exclusion"` mode as before.

### Fixed

- **Status slot now re-renders on `before_agent_start` to reflect the live
  active-tool count.** The slot previously only refreshed on `session_start` /
  `session_tree` and on `TOOLSET_EVENTS` fanout, so a third-party reconciler (or
  any plugin) calling `pi.setActiveTools` directly — without emitting
  `TOOLSET_EVENTS` — left the slot showing a pre-leak snapshot until the next
  toolset event. The rerender is registered from `session_start` (after all
  factories load) so it runs _after_ factory-registered `before_agent_start`
  reconcilers and shows the true post-reconciler state. Complements
  `pi-tool-masking@1.2.1`'s allowlist re-assertion (Option A): when A wins the
  race the count stays correct, and when A loses the slot now shows the real
  leaked count instead of lying.
- **`/tbox group <reserved> edit` now refuses before opening the picker.** The
  reserved-word guard previously fired only inside `writeGroup`'s save callback,
  so editing a reserved name (e.g. `list`, `status`) or a `+`-prefixed name
  opened the picker and then threw inside the save callback. `editGroup` now
  rejects reserved / `+`-containing names up front.
- **Picker `Ctrl+X` (clear all) now reverse-cascades.** Bulk deselect unchecks
  hidden dependents via `reverseClosure`, matching single-item uncheck, so a
  saved group never retains a check on a toolset whose required dependency is
  unchecked.

## [0.1.1] - 2026-07-29

### Fixed

- **`/tbox focus` no longer enables dependents the user didn't select.**
  `resolveFocusUnit` was building the focus allowlist from the union of the
  forward `requires` closure _and_ the reverse dependents closure, justified by
  a comment claiming the library's enable cascade runs both directions. It does
  not — `pi-tool-masking`'s `_enableToolset` recurses into `spec.requires` only;
  the reverse walk (`_disableDependents`) runs exclusively on `disable()`. The
  spurious reverse closure pulled any toolset that transitively `requires` a
  focused toolset into the allowlist, and focus's enable pass then turned those
  dependents on — diverging from `/tbox <group> on` and `/tbox +<toolset> on`,
  which only enable the declared toolsets and let the library cascade forward
  deps. The fix drops `reverseClosure` from the allowlist in both the
  `+<toolset>` and bare-group branches; the second pass already disables any
  non-allowlisted toolset directly, so dependents are now turned off, not on.
  Tests that encoded the old both-directions assumption were corrected.

## [0.1.0] - 2026-07-27

### Added

- **Initial release of `pi-tbox`** — one `/tbox` command surface that lists,
  toggles, groups, and focuses tools from every installed Pi extension. tbox
  sits _across_ extensions rather than inside any one of them: it discovers
  toolsets from any registered extension automatically and operates at the
  toolset granularity their author declared, so per-extension digging is
  replaced by a single addressable surface. Per-toolset on/off memory, the
  `requires` cascade, and the inclusion/exclusion default-resolution mode that
  makes focus drift-free are owned by the
  [`pi-tool-masking`](https://www.npmjs.com/package/pi-tool-masking) dependency;
  tbox layers on top of that library's events and reaches no extension
  internals.
- **`/tbox list` enumerates every tool across every extension** — grouped by
  toolset by default, with a `--flat` view (one row per tool, no grouping) and
  `--active` / `--inactive` filters. The grouped view resolves overlapping
  toolsets by smallest-toolset-wins: each tool appears once under its most
  specific containing toolset, no duplication. Tools unclaimed by any toolset
  are grouped per-source, so a plugin that only registers tools shows up as one
  focusable unit just like one that declares toolsets. Builtin tools and
  `sdk`-source (host `customTools`) tools appear as read-only rows in `--flat`
  only — they are out of tbox's scope and never togglable.
- **Toolset toggling at the declared boundary** — `/tbox +<toolset> on` / `off`
  flips a whole toolset, and `/tbox all on` / `off` hits every non-builtin
  toolset at once. State persists per-toolset across reloads and resume via
  `pi-tool-masking`.
- **Named groups of toolsets** — `/tbox group <name> edit` opens a
  keyboard-driven TUI picker (windowed 8 rows, fuzzy search,
  `Enter`/`Ctrl+A`/`Ctrl+X`/`Ctrl+S`/`Esc` shortcuts, all remappable) to curate
  a collection of toolsets. Groups are stored globally in
  `~/.pi/agent/pi-tbox/groups.json` as a bare `{ toolsets: string[] }` table —
  defined once, usable from any directory. The `requires` dependency closure is
  auto-maintained in both directions while editing, so a group is always a
  coherent closed set: inline footer cues report auto-checked dependencies and
  auto-unchecked dependents as you toggle. `/tbox group <name>` describes a
  group, `/tbox group list` enumerates them, `/tbox group <name> remove` deletes
  one. `/tbox <group> on` / `off` actuates every toolset in a group.
- **Focus mode** — `/tbox focus <group>` (or `focus +<toolset>`) flips the
  underlying library into inclusion mode so only the focused unit's allowlist
  plus Pi's builtins is active, and unknown toolsets default off. The choice
  persists in chat state, so it survives reloads, resume, and installing new
  extensions without drifting. While focus is active, the actuation commands
  (`all on|off`, `<group> on|off`, `+<toolset> on|off`) are refused — the slot
  advertises a known working set and toggling underneath it would break that
  promise. `focus off` restores defaults.
- **`/tbox status` and the status-bar slot** — `/tbox status` reports toolsets,
  groups, focus, and a serialized character-count split into a `core` floor
  (builtins — immutable overhead) and an `extension` budget (what `/tbox` can
  actually move), turning the count into a decision tool. The bar slot renders
  four live states: `○ tbox` (pristine), `● tbox n masked` (exclusion-mode
  count), `● focus:<unit> (n)` (focused), and `● focus:∅` (focus on but
  allowlist left nothing active — broken). The slot syncs on `session_start` and
  `session_tree` so it stays correct through conversation-tree navigation.
- **`/tbox chars` budget view** — flat list of toolsets ranked by serialized
  character count descending (most expensive first). Builtins are excluded as
  the non-togglable floor; toolsets with no active members (charging +0 chars)
  are omitted. Each line reports the toolset's active/inactive split and its
  +chars cost.
- **Addressability rules and reserved-word guard** — a `+` prefix means a
  toolset, a bare name means a group, so `+find` is always the toolset and
  `find` is always the group even when they share a name. Reserved words
  (`status`, `focus`, `all`, `list`, `group`, `on`, `off`, `edit`, `remove`,
  `chars`) are rejected as group names, so bare `/tbox <group> on|off` always
  parses unambiguously.
- **Dependency graph for picker display** — `src/requires-graph.ts` provides the
  local view of the `requires` closure used by the picker for auto-check/uncheck
  cues; the source of truth for actuation lives in `pi-tool-masking`.
- **Test suite** — Vitest against a hand-rolled `MockPI` stub backed by
  `node:events`, exercising the real `tboxFactory` across registry, groups,
  focus, list, chars, status-slot, picker, restore, and the `session_tree`
  re-sync path. `MockPI.cleanRegistry()` is called in `beforeEach` because the
  `pi-tool-masking` registry is process-global.
