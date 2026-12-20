/**
 * pi-tbox — Cross-extension tool manager for Pi
 *
 * Registers the /tbox command, the tbox status slot, and auto-registers
 * pi.builtin + per-source orphan toolsets at load.
 *
 * @module
 */

import type {
	ExtensionAPI,
	ExtensionContext,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
	argumentCompletions,
	describeCommand,
	dispatch,
	renderRoute,
	usageLine,
	type CommandPaths,
	type CompletionSlot,
	type CompletionSuppliers,
	type Handlers,
} from "pi-input/command";
import {
	autoRegisterBuiltinAndOrphans,
	actuateNewToolsets,
	syncMcpToolsets,
	setsEqual,
} from "./src/registry.js";
import {
	wireSlot,
	render,
	clearSlot,
	rerenderSlot,
	setFocusUnit,
	setDriftProvider,
	setFocusModeProvider,
	restoreFocusUnit,
	type SlotCtx,
} from "./src/status-slot.js";
import { formatByChars, formatList, formatStatus } from "./src/list.js";
import { tboxSpec } from "./src/spec.js";
import { isDeclarableMcpTool } from "./src/mcp.js";
import { syncToolsets } from "./src/sync.js";
import {
	computeDrift,
	getRegisteredToolsets,
	isDeferredChild,
	readBranchModeState,
	type DriftFact,
} from "pi-tool-masking";
import {
	actuateGroup,
	describeGroup,
	editGroup,
	listGroups,
	describeToolset,
	actuateToolset,
	toggleAll,
} from "./src/groups.js";
import {
	readGroups,
	removeGroup,
	GroupsFileCorruptError,
} from "./config/settings-reader.js";
import { focusUnit, focusOff, focusRelease, soloUnit } from "./src/focus.js";
import {
	defaultsRead,
	defaultsSave,
	defaultsClear,
	defaultsRestore,
	type DefaultsResult,
} from "./src/defaults.js";

// ---------------------------------------------------------------------------
// Drift warning — stats-command seam copy
// ---------------------------------------------------------------------------

/** Filter clause + durability suffix: one static body regardless of drift
 *  class or branch mode. The filter clause explains the permanent-drift class
 *  on first sight (a member no write can activate); the suffix states only
 *  what the design guarantees — no cause, since a single-shot check cannot
 *  observe one. */
function driftWarningMessage(facts: readonly DriftFact[]): string {
	return (
		`intent mismatch: ${facts.map((f) => f.fact).join(", ")} — run /tbox sync ` +
		"to align now; if sync reports members still inactive after the write, " +
		"your session's --tools filter may be excluding them — if you do " +
		"nothing, leaks and allowlist drift re-heal at the next turn and " +
		"force-removal at the next session start; either way, sync's " +
		"alignment holds only until the next foreign write."
	);
}

/** Stats commands that diagnose drift at the dispatch seam, keyed by route
 *  path. The seam runs for run routes on these paths only; help and error
 *  routes skip it. */
const DRIFT_SEAM_PATHS: ReadonlySet<CommandPaths<typeof tboxSpec>> = new Set([
	"list",
	"chars",
	"status",
]);

// Post-session_start MCP connect retry: pi fires no extension event when a
// server's tools land.
const MCP_RESCAN_INTERVAL_MS = 500;
const MCP_RESCAN_BUDGET_MS = 10_000;

// ---------------------------------------------------------------------------
// Toggle-refusal seam
// ---------------------------------------------------------------------------

/**
 * Map a toggle refusal to its user-facing copy, by error name.
 *
 * Name-based, never instanceof: throwers may come from another physical
 * copy of the library off the shared globalThis registry. Returns
 * undefined for anything that is not a toggle refusal — callers rethrow.
 * Every copy is a fixed literal — the error's message is diagnostic
 * payload, never rendered or matched.
 */
function toggleRefusalMessage(
	err: unknown,
	context: string,
): string | undefined {
	const name = (err as { name?: string })?.name;
	if (name === "AllowlistModeError")
		return `${context} refused — toolset toggles do not operate while allowlist governance is active`;
	if (name === "CycleError")
		return `${context} refused — a requires cycle was detected before any write; nothing changed`;
	if (name === "ContradictionError")
		return `${context} refused — a requires dependency conflict was detected; nothing changed`;
	if (name === "CorruptModeStateError")
		return `${context} refused — the allowlist mode entry is corrupt or empty; use /tbox focus off or /tbox defaults restore to exit focus`;
	return undefined; // not a toggle refusal
}

/**
 * The one catch seam for actuation flows: domain functions throw raw;
 * refusals render here, every other error rethrows to pi's runner.
 */
const runToggle = (context: string, flow: () => string): string => {
	try {
		return flow();
	} catch (err) {
		const refusal = toggleRefusalMessage(err, context);
		if (refusal === undefined) throw err;
		return refusal;
	}
};

// ---------------------------------------------------------------------------
// Handler context + leaf handlers
// ---------------------------------------------------------------------------

/** The context dispatch feeds every handler: the API, the command context,
 *  and the branch snapshot read once per command (after the MCP re-scan —
 *  nothing between the reads appends a SessionEntry, so one read serves the
 *  describe surfaces too). */
interface TboxCtx {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	branch: readonly SessionEntry[];
}

function notifyDefaults(x: TboxCtx, result: DefaultsResult): void {
	x.ctx.ui.notify(result.message, result.level);
}

/** The completions supplier for every free-form subject position: toolset
 * ids under the `+<toolset>` glyph option, group names everywhere else —
 * including the contested fallback call, which carries no option identity.
 * Toolset ids are an in-memory registry read; group names read the store. */
const subjectSupplier = (partial: string, slot: CompletionSlot): string[] => {
	const names =
		slot.option === "toolset"
			? getRegisteredToolsets().map((entry) => entry.spec.id)
			: Object.keys(readGroups());
	return names
		.filter((name) => name.startsWith(partial))
		.sort((a, b) => a.localeCompare(b));
};

/** Suppliers keyed by leaf-rule path — the same keys the `Handlers` record
 * uses — at the four free-form-bearing paths; the typed annotation makes a
 * typo'd key a compile error. */
const subjectSuppliers: CompletionSuppliers<typeof tboxSpec> = {
	actuate: subjectSupplier,
	solo: subjectSupplier,
	"focus/unit": subjectSupplier,
	"group/subject": subjectSupplier,
};

/** The leaf handlers, keyed by route path — the dispatch site's total
 *  lookup. Toggle-refusal rendering stays in `runToggle`. */
const handlers: Handlers<typeof tboxSpec, TboxCtx> = {
	list: async (x, input) => {
		x.ctx.ui.notify(
			formatList(x.pi, {
				flat: input.flags.get("flat") === true,
				active: input.flags.get("active") === true,
				inactive: input.flags.get("inactive") === true,
			}),
			"info",
		);
	},
	status: async (x) => {
		x.ctx.ui.notify(formatStatus(x.pi, x.branch), "info");
	},
	chars: async (x) => {
		x.ctx.ui.notify(formatByChars(x.pi), "info");
	},
	sync: async (x) => {
		// No checkFocusGuard — sync's desired state is derived from focus
		// itself (mode-aware effectiveEnabled), the same principle that
		// exempts focusRelease. Not a toggle flow: no refusal surface, so
		// no runToggle seam.
		const result = syncToolsets(x.pi, x.branch);
		x.ctx.ui.notify(result.message, result.level);
		// The no-op path writes nothing, so no changed event fires —
		// repaint here for a stale drift marker to clear, like the stats
		// seam does.
		rerenderSlot(x.pi);
	},
	solo: async (x, input) => {
		x.ctx.ui.notify(
			runToggle("/tbox solo", () =>
				soloUnit(x.pi, input.args[0]!, x.ctx.sessionManager),
			),
			"info",
		);
	},
	"focus/off": async (x) => {
		x.ctx.ui.notify(focusOff(x.pi, x.branch), "info");
	},
	"focus/release": async (x) => {
		x.ctx.ui.notify(
			runToggle("/tbox focus release", () =>
				focusRelease(x.pi, x.ctx.sessionManager),
			),
			"info",
		);
	},
	"focus/unit": async (x, input) => {
		x.ctx.ui.notify(
			runToggle("/tbox focus", () => focusUnit(x.pi, input.args[0]!)),
			"info",
		);
	},
	"defaults/bare": async (x) => {
		notifyDefaults(x, defaultsRead());
	},
	"defaults/save": async (x, input) => {
		notifyDefaults(x, defaultsSave(input.flags, x.branch));
	},
	"defaults/clear": async (x, input) => {
		notifyDefaults(x, defaultsClear(input.flags));
	},
	"defaults/restore": async (x) => {
		notifyDefaults(x, defaultsRestore(x.pi, x.ctx));
	},
	"group/list": async (x) => {
		x.ctx.ui.notify(listGroups(), "info");
	},
	"group/subject": async (x, input) => {
		const name = input.args[0]!;
		const action = input.args[1];
		if (action === "edit") {
			x.ctx.ui.notify(await editGroup(name, x.ctx), "info");
			return;
		}
		if (action === "remove") {
			try {
				x.ctx.ui.notify(
					removeGroup(name)
						? `Group "${name}" removed.`
						: `No group named "${name}".`,
					"info",
				);
			} catch (err) {
				// Corrupt groups file: refuse loudly instead of
				// silently overwriting user data.
				x.ctx.ui.notify(
					err instanceof GroupsFileCorruptError
						? err.message
						: `Failed to remove group: ${String(err)}`,
					"error",
				);
			}
			return;
		}
		x.ctx.ui.notify(describeGroup(name), "info");
	},
	actuate: async (x, input) => {
		const unit = input.args[0]!;
		const verb = input.args[1];
		if (unit === "all") {
			if (verb !== undefined) {
				x.ctx.ui.notify(
					runToggle("/tbox all", () =>
						toggleAll(x.pi, verb === "on", x.ctx.sessionManager),
					),
					"info",
				);
			} else {
				// Bare `/tbox all` prints the actuate usage line plus prose.
				x.ctx.ui.notify(
					`${usageLine(tboxSpec, "actuate")} — enable or disable all toolsets.`,
					"info",
				);
			}
			return;
		}
		if (unit.startsWith("+")) {
			// The router does not strip the glyph — the raw token arrives
			// and is stripped here.
			const toolsetId = unit.slice(1);
			if (verb !== undefined) {
				x.ctx.ui.notify(
					runToggle(`/tbox ${unit}`, () =>
						actuateToolset(
							x.pi,
							toolsetId,
							verb === "on",
							x.ctx.sessionManager,
						),
					),
					"info",
				);
			} else {
				x.ctx.ui.notify(describeToolset(toolsetId, x.branch), "info");
			}
			return;
		}
		if (verb !== undefined) {
			x.ctx.ui.notify(
				runToggle(`/tbox ${unit}`, () =>
					actuateGroup(x.pi, unit, verb === "on", x.ctx.sessionManager),
				),
				"info",
			);
		} else {
			x.ctx.ui.notify(describeGroup(unit), "info");
		}
	},
};

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Default extension factory — called by pi's loader.
 *
 * Registers:
 *   - /tbox command
 *   - tbox status slot (wired to lifecycle events)
 *   - Auto-registration of pi.builtin + per-source orphan toolsets on session_start
 */
export default function tboxFactory(pi: ExtensionAPI) {
	// --- Capture the session context so TOOLSET_EVENTS can re-render ---
	let lastCtx: SlotCtx | null = null;
	let mcpRescanTimer: ReturnType<typeof setTimeout> | undefined;
	// Parallel raw capture (the _getCtx/setFocusUnit pattern): the drift
	// predicate resolves intent through masking's effectiveEnabled, which
	// needs a branch snapshot — pi's API object carries no branch accessor,
	// and lastCtx stays typed SlotCtx ({ui} only) and is not widened.
	let rawCtx: ExtensionContext | null = null;
	let rerenderWired = false;

	// --- Register /tbox command handler ---
	pi.registerCommand("tbox", {
		description: describeCommand(tboxSpec),
		getArgumentCompletions: argumentCompletions(tboxSpec, subjectSuppliers),
		handler: async (args, ctx) => {
			// Defer gate — a deferring child gets no tbox command surface at
			// all: every governance-writing flow is reachable only through
			// this handler, so one message-producing gate covers them all,
			// including the settings-writer flows the library's defer rule
			// leaves live. Before the MCP re-scan: the child must not run it
			// (registering toolsets serves a surface the child does not
			// render), and any flow added below inherits the gate.
			if (isDeferredChild()) {
				ctx.ui.notify("tbox is governed by the parent session", "info");
				return;
			}
			// Hook 2 — the command-path MCP re-scan. Command invocations never
			// pass through before_agent_start, so a user who starts a session,
			// waits for servers to connect, and runs /tbox would otherwise see
			// the pre-MCP world until they submit a prompt. Idempotent.
			// One branch read per command: the MCP re-scan and the describe
			// surfaces below read the same branch — nothing between the reads
			// appends a SessionEntry (defineToolset is registration-only), so
			// re-reading would return the same state.
			const branch = ctx.sessionManager.getBranch();
			syncMcpToolsets(pi, branch, ctx.ui.notify);

			const route = await dispatch(
				tboxSpec,
				handlers,
				{ pi, ctx, branch },
				args,
			);
			// The notice render: help and error routes carry the router's prose
			// (renderRoute is the default renderer — refusal wording lives with
			// the guard, in pi-input), the run routes' copy is the handlers'
			// own.
			if (route.kind !== "run") {
				ctx.ui.notify(renderRoute(tboxSpec, route), route.level);
			}

			// Drift seam — stats run routes only (see DRIFT_SEAM_PATHS).
			// Runs after the stats output's own notify; the predicate runs
			// twice per invocation (here for the bubble, again inside the
			// repaint's provider check).
			if (route.kind === "run" && DRIFT_SEAM_PATHS.has(route.path)) {
				const facts = computeDrift(pi, branch);
				if (facts.length > 0) {
					ctx.ui.notify(driftWarningMessage(facts), "warning");
				}
				rerenderSlot(pi);
			}
		},
	});

	// --- Session handlers ---

	/**
	 * Bounded post-start MCP re-scan. Polls until the budget expires, re-syncing only when the
	 * declarable MCP tool-name set changed since the last sync — a name-set
	 * diff, so later-connecting servers stay covered within the window. Spawned
	 * by captureAndRender (beneath its defer gate); reuses syncMcpToolsets.
	 */
	const scheduleMcpConnectRescan = (ctx: ExtensionContext) => {
		clearTimeout(mcpRescanTimer);
		mcpRescanTimer = undefined;
		const declarableMcpNames = () => {
			const names = new Set<string>();
			for (const tool of pi.getAllTools())
				if (isDeclarableMcpTool(tool)) names.add(tool.name);
			return names;
		};
		let syncedNames = declarableMcpNames();
		const deadline = Date.now() + MCP_RESCAN_BUDGET_MS;
		const tick = () => {
			mcpRescanTimer = undefined;
			// Bare setTimeout callback — outside pi's handler error containment
			// (syncMcpToolsets rethrows raw), so swallow and keep the reschedule
			// unconditional rather than let a tick kill the poll or the process.
			try {
				const names = declarableMcpNames();
				// Change check first: an idle tick must not pay syncMcpToolsets'
				// settings-file reads — poll cost is then one getAllTools pass.
				// Baseline updates only after a successful sync, so a tick that
				// throws (before or mid-scan) is retried, not skipped, next tick.
				if (!setsEqual(names, syncedNames)) {
					syncMcpToolsets(pi, ctx.sessionManager.getBranch(), ctx.ui.notify);
					rerenderSlot(pi);
					syncedNames = names;
				}
			} catch {
				// Contained; the next tick retries (or the budget expires).
			}
			if (Date.now() < deadline)
				mcpRescanTimer = setTimeout(tick, MCP_RESCAN_INTERVAL_MS);
		};
		mcpRescanTimer = setTimeout(tick, MCP_RESCAN_INTERVAL_MS);
	};

	const captureAndRender = (ctx: ExtensionContext) => {
		// Defer gate — silent: a deferring child gets no tbox surface at all
		// (no registration, actuation, MCP sync, focus restore, slot render,
		// per-prompt re-scan), matching the library's dispatcher policy.
		if (isDeferredChild()) return;
		const branch = ctx.sessionManager.getBranch();
		const newIds = autoRegisterBuiltinAndOrphans(pi);
		actuateNewToolsets(pi, newIds, branch);
		// MCP re-scan — idempotent. At session_start servers haven't connected
		// yet, so this is usually a no-op; on session_tree (branch switch) and
		// after /reload, connected servers' toolsets are synced here, and the
		// unconditional defineToolset inside reinstalls masking's restore/re-
		// assert handlers on a fresh pi for a registry holding only MCP toolsets.
		syncMcpToolsets(pi, branch, ctx.ui.notify);
		scheduleMcpConnectRescan(ctx);
		// SAFETY: SlotCtx is a structural subset of ExtensionContext (ui + sessionManager);
		// every field SlotCtx reads exists on the real context.
		lastCtx = ctx as unknown as SlotCtx;
		rawCtx = ctx;
		restoreFocusUnit(ctx);
		render(pi, lastCtx);

		// Re-render the slot at every turn boundary so the count reflects the
		// live active set, not whatever the last TOOLSET_EVENTS fanout left.
		// Registered from session_start (not the factory body) so it runs AFTER
		// factory-registered before_agent_start reconcilers and shows the true
		// post-reconciler state, not a pre-leak snapshot.
		// ponytail: a pi-core TOOLSET_EVENTS emit on every setActiveTools call
		// would make this redundant; drop this handler if that ever ships.
		if (!rerenderWired) {
			// Hook 1 — the per-prompt MCP re-scan + slot re-render. Fires once per
			// prompt submission; mid-session MCP tool-list changes (list_changed
			// notifications) fire no extension event, so this re-scan is the only
			// observation point. Runs after masking's re-assert in the dispatch
			// order (orphan defineToolsets above register first), so the scan's
			// intent reconcile closes the one-prompt leak the re-assert misses.
			pi.on("before_agent_start", (_event, ctx) => {
				syncMcpToolsets(pi, ctx.sessionManager.getBranch(), ctx.ui.notify);
				rerenderSlot(pi);
			});
			rerenderWired = true;
		}
	};

	pi.on("session_start", (_event, ctx) => captureAndRender(ctx));
	pi.on("session_tree", (_event, ctx) => captureAndRender(ctx));

	pi.on("session_shutdown", (_event, ctx: ExtensionContext) => {
		clearTimeout(mcpRescanTimer);
		mcpRescanTimer = undefined;
		clearSlot(
			// SAFETY: clearSlot only touches ctx.ui.setStatus, guaranteed on ExtensionContext.
			ctx as unknown as {
				ui: { setStatus: (slot: string, text: string) => void };
			},
		);
		setFocusUnit(null);
		lastCtx = null;
		rawCtx = null;
	});

	// --- Wire slot to toolset events ---
	wireSlot(pi, () => lastCtx);

	// --- Install the slot's drift provider (the warning glyph) ---
	// Contract (freshness, totality, diagnostic-only): status-slot.ts. Site facts:
	// false before capture; each render pays one getAllTools pass + branch walk
	// (+ merged-defaults read in exclusion mode) — accepted, not memoized.
	setDriftProvider(() => {
		if (!rawCtx) return false;
		try {
			return computeDrift(pi, rawCtx.sessionManager.getBranch()).length > 0;
		} catch {
			return false;
		}
	});

	// --- Install the slot's focus-mode provider (the branch read) ---
	// Contract: status-slot.ts (same freshness/totality/diagnostic-only shape
	// as the drift provider). The guard reads the branch; the display must
	// agree with it even when a foreign consumer entered allowlist mode
	// without tbox's mirror.
	setFocusModeProvider(() => {
		if (!rawCtx) return false;
		try {
			return (
				readBranchModeState(rawCtx.sessionManager.getBranch()).mode ===
				"allowlist"
			);
		} catch {
			return false;
		}
	});
}
