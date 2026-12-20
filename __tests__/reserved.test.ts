import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { MockPI, readerOf } from "./mock-pi.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { reservedLiterals } from "pi-input/command";
import { tboxSpec } from "../src/spec.js";
import {
	setGroupsOverrideForTests,
	writeGroup,
} from "../config/settings-reader.js";
import { autoRegisterBuiltinAndOrphans } from "../src/registry.js";
import { getRegisteredToolsets } from "pi-tool-masking";

// ---------------------------------------------------------------------------
// Derived reserved set — the spec is the source of truth
// ---------------------------------------------------------------------------

describe("derived reserved set", () => {
	beforeEach(() => {
		// The gate tests below run against the in-memory override, never
		// the real groups file.
		setGroupsOverrideForTests({});
	});

	afterEach(() => {
		setGroupsOverrideForTests(null);
	});

	// The frozen copy: every word the /tbox grammar can claim. Equality, not
	// a superset — a spec word accidentally declared would otherwise become
	// a silent permanent group-name ban.
	const FROZEN_RESERVED_WORDS = [
		"status",
		"focus",
		"solo",
		"all",
		"list",
		"group",
		"on",
		"off",
		"edit",
		"remove",
		"chars",
		"defaults",
		"release",
		"restore",
		"sync",
		"save",
		"clear",
	];

	it("the spec-derived set equals the frozen copy", () => {
		const derived = reservedLiterals(tboxSpec);
		expect([...derived].sort()).toEqual([...FROZEN_RESERVED_WORDS].sort());
	});

	it("the write gate refuses every reserved name, including overwrites", () => {
		for (const word of FROZEN_RESERVED_WORDS) {
			expect(() => writeGroup(word, { toolsets: [] })).toThrow("reserved word");
		}
		// Overwrites of existing entries pass the same gate.
		setGroupsOverrideForTests({ save: { toolsets: ["portal.web"] } });
		expect(() => writeGroup("save", { toolsets: [] })).toThrow("reserved word");
	});

	it("a non-reserved name still writes", () => {
		expect(() => writeGroup("research", { toolsets: [] })).not.toThrow();
	});
});

// ---------------------------------------------------------------------------
// Dispatch: reserved words hit their subcommand, not a group
// ---------------------------------------------------------------------------

describe("reserved-word dispatch via /tbox", () => {
	let mock: MockPI;
	let pi: ExtensionAPI;

	beforeEach(async () => {
		MockPI.cleanRegistry();
		mock = new MockPI();
		pi = mock as unknown as ExtensionAPI;
		setGroupsOverrideForTests(null);

		// A tool population so list/status have something to render.
		mock.registerTool({
			name: "read",
			description: "Read",
			sourceInfo: {
				path: "b.ts",
				source: "builtin",
				scope: "user",
				origin: "top-level",
			},
		});
		mock.registerTool({
			name: "web-fetch",
			description: "Fetch",
			sourceInfo: {
				path: "p.ts",
				source: "extension",
				scope: "user",
				origin: "top-level",
			},
		});
		mock.defineFakeToolset({
			id: "portal.web",
			names: new Set(["web-fetch"]),
			persistKey: "toolset-state:portal.web",
			defaultEnabled: true,
		});
		autoRegisterBuiltinAndOrphans(pi);
		for (const entry of getRegisteredToolsets())
			entry.toolset.enable(pi, readerOf(mock));

		const mod = await import("../index.js");
		mod.default(pi);
		mock.fireLifecycleEvent("session_start");
		mock.clearUiRecords();
	});

	afterEach(() => {
		setGroupsOverrideForTests(null);
	});

	it("/tbox list on (reserved 'list') does NOT actuate a group — rejects the trailing word", async () => {
		// Even though "on" is a valid action, "list" routes to the list leaf,
		// whose grammar takes no payload — the trailing word is refused.
		await mock.dispatchCommand("list on");

		const notify = mock.getLastNotify();
		expect(notify).toBeDefined();
		// Rejection, not a group-actuation line.
		expect(notify!.level).toBe("error");
		expect(notify!.message).not.toContain("Enabled group");
	});

	it("/tbox focus on refuses at the router — a reserved word cannot fill the subject slot", async () => {
		await mock.dispatchCommand("focus on");
		const notify = mock.getLastNotify();
		expect(notify).toBeDefined();
		// The router's reserved refusal, not the focus handler's no-group
		// notice and never a group actuation.
		expect(notify!.level).toBe("error");
		expect(notify!.message).not.toContain("Enabled group");
		expect(notify!.message).not.toContain("No group matching");
	});
});
