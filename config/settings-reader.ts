/**
 * Tbox's group store — a dedicated global file, not merged settings.
 *
 * Groups are **user data** (named collections the user creates and grows
 * over time), not **config** (how pi behaves). They live in their own file
 * so they follow the user across directories and don't clutter
 * `~/.pi/agent/settings.json` (which holds pi-core config: providers,
 * theme, packages — static wiring, not user-authored collections).
 *
 * Storage location: `${PI_CODING_AGENT_DIR ?? ~/.pi/agent}/pi-tbox/groups.json`, shape:
 *
 * ```jsonc
 * {
 *   "research": { "toolsets": ["portal.web", "portal.learn"] },
 *   "host":     { "toolsets": ["host.api"] }
 * }
 * ```
 *
 * The whole file is tbox's domain — no `tbox` wrapper key, no `groups`
 * wrapper key. One group = `{ toolsets: string[] }` (whole-toolset units
 * only; pi-tool-masking has no per-tool persist primitive, so a `tools[]`
 * field would collapse to `toolsets[]` at actuation and mislead readers).
 *
 * **Scope decision:** groups are **global/user-scoped**, never
 * project-scoped. A repo that wants per-project *actuation defaults*
 * (which groups auto-on in that checkout) would express that in
 * `.pi/settings.json` by *naming* global groups — it never redeclares
 * their definitions, so there's one source of truth and no drift.
 *
 * @module
 */

import {
	existsSync,
	readFileSync,
	writeFileSync,
	mkdirSync,
	renameSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { reservedLiterals } from "pi-input/command";
import { tboxSpec } from "../src/spec.js";

// ---------------------------------------------------------------------------
// Config path
// ---------------------------------------------------------------------------

/**
 * The single global path where user groups are stored. Deliberately not
 * derived from `process.cwd()` — groups follow the user, not the repo.
 *
 * Base agent dir honors `PI_CODING_AGENT_DIR`, matching how the rest of
 * pi state (incl. the pi-tool-masking settings tier) resolves its dir, so
 * groups.json never lands in a different tree than settings-tier pins.
 */
export function getGroupsFilePath(): string {
	const agentDir =
		process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");
	return join(agentDir, "pi-tbox", "groups.json");
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A user group: addressable units = whole toolsets. */
export interface GroupSpec {
	toolsets: string[];
}

// ---------------------------------------------------------------------------
// Test-injectable override
// ---------------------------------------------------------------------------

// ponytail: a module-level override lets tests inject the groups table
// without touching real disk. Null in production — readGroups() falls
// through to the file read. One small hook beats per-test fs mocks.
let _override: Record<string, GroupSpec> | null = null;

/**
 * Inject (or clear) the groups table for tests. Pass `null` to restore
 * the disk-read path. Production code never calls this.
 *
 * @internal
 */
export function setGroupsOverrideForTests(
	groups: Record<string, GroupSpec> | null,
): void {
	_override = groups;
}

// ---------------------------------------------------------------------------
// Reader
// ---------------------------------------------------------------------------

/**
 * Thrown when the groups file exists but cannot be parsed as a groups
 * table. Writers refuse to proceed so a corrupt file is never overwritten
 * (that would silently destroy every user-defined group); read paths catch
 * this and degrade to an empty table.
 */
export class GroupsFileCorruptError extends Error {}

/**
 * Read and parse the groups file. Returns {} when the file is missing or
 * empty. Throws `GroupsFileCorruptError` when the file exists but is not a
 * valid groups table — callers must never write over such a file.
 */
function readGroupsFile(
	path: string = getGroupsFilePath(),
): Record<string, GroupSpec> {
	if (!existsSync(path)) return {};
	const raw = readFileSync(path, "utf-8");
	// An empty (zero-byte) file is indistinguishable from "no groups yet" —
	// treat it as absent rather than blocking writes on a `touch`ed file.
	if (!raw.trim()) return {};

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (err) {
		throw new GroupsFileCorruptError(
			`Groups file at ${path} is not valid JSON; refusing to overwrite it. Fix or delete the file, then retry.`,
			{ cause: err },
		);
	}
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw new GroupsFileCorruptError(
			`Groups file at ${path} is not a groups table (expected a JSON object); refusing to overwrite it.`,
		);
	}

	// Per-entry normalization is lenient, not strict: malformed entries are
	// dropped, never fatal — the table-level checks above already refused
	// anything that isn't a plain object.
	const groups: Record<string, GroupSpec> = {};
	for (const [name, val] of Object.entries(parsed as Record<string, unknown>)) {
		if (!val || typeof val !== "object" || Array.isArray(val)) continue;
		const g = val as Record<string, unknown>;
		const toolsets = Array.isArray(g["toolsets"])
			? g["toolsets"].filter((s): s is string => typeof s === "string")
			: [];
		groups[name] = { toolsets };
	}
	return groups;
}

/**
 * Read the user's group definitions from the global store.
 *
 * In test mode (when `setGroupsOverrideForTests` has set an override),
 * returns the injected table. In production, reads the global groups
 * file (see {@link getGroupsFilePath}).
 */
export function readGroups(
	path: string = getGroupsFilePath(),
): Record<string, GroupSpec> {
	if (_override !== null) return { ..._override };
	try {
		return readGroupsFile(path);
	} catch (err) {
		if (err instanceof GroupsFileCorruptError) return {};
		throw err;
	}
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------

/**
 * Return why a group name is invalid, or undefined if valid. Rejects names
 * the /tbox grammar or tokenizer cannot address: empty or whitespace-only,
 * `--`-prefixed (flag namespace), spec-reserved words, and names containing
 * `+` (the toolset-addressing prefix).
 */
export function groupNameProblem(name: string): string | undefined {
	if (name.trim() === "")
		return "Group name must not be empty or whitespace-only.";
	if (name.startsWith("--"))
		return `Group name "${name}" must not start with "--" (reserved for flag syntax).`;
	if (reservedLiterals(tboxSpec).has(name)) {
		return `"${name}" is a reserved word and cannot be used as a group name.`;
	}
	if (name.includes("+")) {
		return `Group name "${name}" must not contain "+" (reserved for toolset addressing).`;
	}
	return undefined;
}

/**
 * Validate a group name. Unconditional: every write — create and overwrite —
 * passes through here.
 */
function validateGroupName(name: string): void {
	const problem = groupNameProblem(name);
	if (problem !== undefined) throw new TypeError(problem);
}

/**
 * Write (or overwrite) a group in the global store, preserving all other
 * groups in the file.
 *
 * Throws `TypeError` if `name` is invalid (see {@link groupNameProblem}).
 *
 * In test mode (when `setGroupsOverrideForTests` has set an override),
 * updates the override in place. In production, writes to the global
 * groups file (see {@link getGroupsFilePath}).
 */
export function writeGroup(
	name: string,
	spec: GroupSpec,
	path: string = getGroupsFilePath(),
): void {
	validateGroupName(name);

	if (_override !== null) {
		// Test mode: update the override object in place.
		_override[name] = { toolsets: [...spec.toolsets] };
		return;
	}

	// Production: read-merge-write the global groups file. readGroupsFile
	// throws GroupsFileCorruptError on an unparseable file, refusing to
	// clobber user data — callers surface the error.
	const current = readGroupsFile(path);
	current[name] = { toolsets: [...spec.toolsets] };
	writeGroupsFile(path, current);
}

/**
 * Remove a group from the global store, preserving all other groups.
 *
 * In test mode (when `setGroupsOverrideForTests` has set an override),
 * removes from the override in place. In production, writes to the
 * global groups file (see {@link getGroupsFilePath}).
 *
 * Returns `true` if the group existed and was removed, `false` if it
 * didn't exist.
 */
export function removeGroup(
	name: string,
	path: string = getGroupsFilePath(),
): boolean {
	if (_override !== null) {
		if (!(name in _override)) return false;
		delete _override[name];
		return true;
	}

	const current = readGroupsFile(path);
	if (!(name in current)) return false;
	delete current[name];
	writeGroupsFile(path, current);
	return true;
}

/**
 * Atomically replace the groups file: write to a temp sibling, then rename
 * over the target. A crash mid-write can no longer truncate the real file
 * (the failure mode that corrupts it in the first place).
 */
function writeGroupsFile(
	path: string,
	groups: Record<string, GroupSpec>,
): void {
	mkdirSync(dirname(path), { recursive: true });
	// pid suffix: two pi sessions share this file; a fixed name lets session
	// B truncate session A's in-flight temp and get renamed over the real file.
	// Crash leaves a stale .tmp.<pid> litter — acceptable vs. clobbering groups.
	// ponytail: read-merge-write in writeGroup/removeGroup has a lost-update
	// window if two sessions save simultaneously (later rename drops the
	// earlier write). Single human driving saves makes this unreachable in
	// practice; add an mtime re-check before rename if that ever changes.
	const tmp = `${path}.tmp.${process.pid}`;
	writeFileSync(tmp, JSON.stringify(groups, null, 2) + "\n");
	renameSync(tmp, path);
}
