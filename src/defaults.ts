/**
 * /tbox defaults — settings-tier pin management.
 *
 * Leaf operations over pi-tool-masking's toolsetDefaults reader/writer and
 * the effective-defaults apply path:
 * `save` snapshots live tool state as pins — project writes a **full
 * snapshot** (stable per-repo baseline), `--global` writes a **sparse
 * diff against the packaged default** (shared tweak layer); bare input
 * lists pins annotated by scope, `clear` removes a scope's toolsetDefaults
 * block, `restore` applies settings defaults to live state (lifting
 * focus). Command dispatch lives in `index.ts`.
 *
 * Scope default is project; `--global` opts into the shared file — for
 * `save` and `clear` only (the write-scoped subcommands). The bare read
 * and `restore` see both scopes, so `--global` is a usage error there.
 *
 * @module
 */

import type {
	ExtensionAPI,
	SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
	clearToolsetDefaults,
	effectiveEnabled,
	getRegisteredToolsets,
	MalformedSettingsError,
	readMergedToolsetDefaults,
	readToolsetDefaults,
	writeToolsetDefaults,
} from "pi-tool-masking";
import type { Flags } from "pi-input/command";
import { applyEffectiveDefaults } from "./focus.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** The minimal command context defaults handlers need. */
interface DefaultsCtx {
	sessionManager: { getBranch: () => readonly SessionEntry[] };
}

/** A defaults command result: message + notify level. */
export interface DefaultsResult {
	message: string;
	level: "info" | "error";
}

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

/**
 * Resolve the write scope from flags. `--project` is NOT a known flag —
 * project is the default; only `--global` opts into the shared file. The
 * router refuses `--global` on the read-scoped rules (bare input and
 * restore) before any handler runs, so the write-scope resolution here
 * only ever sees the flags its own rule declares.
 */
function resolveScope(flags: Flags): "global" | "project" {
	return flags.get("global") === true ? "global" : "project";
}

// ---------------------------------------------------------------------------
// Leaf handlers
// ---------------------------------------------------------------------------

/**
 * Run a settings write, converting a malformed-settings failure into an
 * error result instead of throwing.
 */
function withMalformed(fn: () => DefaultsResult): DefaultsResult {
	try {
		return fn();
	} catch (err: unknown) {
		if (err instanceof MalformedSettingsError) {
			return { message: `Error: ${err.message}`, level: "error" };
		}
		throw err;
	}
}

/**
 * save — project: full snapshot; --global: tweaks-vs-packaged diff.
 *
 * Project save pins **every** registered toolset to its live on/off, so
 * a later `defaults restore` reproduces the save exactly — immune to
 * subsequent global changes (a sparse diff would leave silent keys open
 * to global override). Global save pins only toolsets whose live state
 * differs from the packaged default (`spec.defaultEnabled ?? true`):
 * global is the shared "tweak vs upstream" layer, so diffing against the
 * merged view would bake project-context state into the shared file.
 * Works during focus: the allowlist selection is captured either way.
 * `writeToolsetDefaults` merges — stale pins from a prior save are
 * `clear`'s job to remove.
 *
 * Pins read intent, not the live snapshot: capturing
 * while a toolset is inert would pin a temporary divergence as a permanent
 * misconfiguration.
 */
export function defaultsSave(
	flags: Flags,
	branch: readonly SessionEntry[],
): DefaultsResult {
	return withMalformed(() => {
		const scope = resolveScope(flags);
		const snapshot = readMergedToolsetDefaults();
		const pins: Record<string, { enabled: boolean }> = {};
		for (const { spec } of getRegisteredToolsets()) {
			const live = effectiveEnabled(spec, branch, snapshot).enabled;
			if (scope === "project" || live !== (spec.defaultEnabled ?? true)) {
				pins[spec.persistKey] = { enabled: live };
			}
		}

		const path = writeToolsetDefaults(pins, scope);
		const count = Object.keys(pins).length;
		return {
			message: `Saved ${count} toolset default${count !== 1 ? "s" : ""} to ${path}.`,
			level: "info",
		};
	});
}

/**
 * bare — pins only, annotated by scope.
 *
 * Merged view + per-scope attribution: a global-only pin shows `[global]`;
 * a project pin shadowing a global pin for the same persistKey shows
 * `[project] (overrides global)`. Rows sorted by persistKey. No mode row —
 * there is no mode settings tier.
 */
export function defaultsRead(): DefaultsResult {
	const merged = readMergedToolsetDefaults();
	const keys = Object.keys(merged).sort();
	if (keys.length === 0) {
		return {
			message:
				"No toolset defaults pinned in settings. Every toolset uses its packaged default (spec.defaultEnabled ?? true).",
			level: "info",
		};
	}

	const globalMap = readToolsetDefaults("global");
	const projectMap = readToolsetDefaults("project");
	const lines = ["Toolset defaults pinned in settings:"];
	for (const key of keys) {
		const pin = merged[key];
		if (!pin) continue;
		const isProject = key in projectMap;
		const status = pin.enabled ? "enabled" : "disabled";
		const override = isProject && key in globalMap ? " (overrides global)" : "";
		lines.push(
			`  ${key}  ${status}  [${isProject ? "project" : "global"}]${override}`,
		);
	}
	return { message: lines.join("\n"), level: "info" };
}

/**
 * clear — remove the toolsetDefaults block from one scope, preserving
 * every other top-level key. Same scope default as save: project unless
 * --global.
 */
export function defaultsClear(flags: Flags): DefaultsResult {
	const scope = resolveScope(flags);
	return withMalformed(() => {
		const path = clearToolsetDefaults(scope);
		return path
			? {
					message: `Cleared toolset defaults from ${path}.`,
					level: "info",
				}
			: {
					message: `No toolsetDefaults block in ${scope} scope — nothing to clear.`,
					level: "info",
				};
	});
}

/**
 * restore — apply settings defaults to live state now; lifts focus.
 *
 * Same tombstone + exclusion + apply mechanism as `focus off`
 * (applyEffectiveDefaults); callable mid-focus as a settings pull.
 */
export function defaultsRestore(
	pi: ExtensionAPI,
	ctx: DefaultsCtx,
): DefaultsResult {
	const count = applyEffectiveDefaults(pi, ctx.sessionManager.getBranch());
	return {
		message: `Restored ${count} toolset${count !== 1 ? "s" : ""} to settings defaults.`,
		level: "info",
	};
}
