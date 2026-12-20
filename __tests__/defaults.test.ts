import { describe, it, expect, beforeEach } from "vitest";
import {
	MockPI,
	pinSettingsDefaultsForTests,
	readerOf,
	useTempAgentDir,
} from "./mock-pi.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	readBranchModeState,
	getRegisteredToolsets,
	readToolsetDefaults,
} from "pi-tool-masking";
import {
	defaultsClear,
	defaultsRead,
	defaultsRestore,
	defaultsSave,
} from "../src/defaults.js";
import type { Flags } from "pi-input/command";
import { focusUnit } from "../src/focus.js";
import { setFocusUnit, getFocusUnit } from "../src/status-slot.js";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// ---------------------------------------------------------------------------
// Fixture: three explicit toolsets, no orphan auto-registration
// ---------------------------------------------------------------------------

function registerFixtureTools(mock: MockPI): void {
	mock.registerTool({
		name: "a-tool",
		description: "Alpha tool",
		sourceInfo: {
			path: "alpha.ts",
			source: "alpha",
			scope: "user",
			origin: "top-level",
		},
	});
	mock.registerTool({
		name: "b-tool",
		description: "Beta tool",
		sourceInfo: {
			path: "beta.ts",
			source: "beta",
			scope: "user",
			origin: "top-level",
		},
	});
	mock.registerTool({
		name: "c-tool",
		description: "Gamma tool",
		sourceInfo: {
			path: "gamma.ts",
			source: "gamma",
			scope: "user",
			origin: "top-level",
		},
	});
}

function defineFixtureToolsets(mock: MockPI): void {
	mock.defineFakeToolset({
		id: "alpha.tool",
		names: new Set(["a-tool"]),
		persistKey: "toolset-state:alpha.tool",
		defaultEnabled: true,
	});
	mock.defineFakeToolset({
		id: "beta.tool",
		names: new Set(["b-tool"]),
		persistKey: "toolset-state:beta.tool",
		defaultEnabled: true,
	});
	mock.defineFakeToolset({
		id: "gamma.tool",
		names: new Set(["c-tool"]),
		persistKey: "toolset-state:gamma.tool",
		defaultEnabled: false,
	});
}

/** Enable everything, then drop gamma to its packaged default (off). */
function setupFixture(mock: MockPI, pi: ExtensionAPI): void {
	registerFixtureTools(mock);
	defineFixtureToolsets(mock);
	for (const entry of getRegisteredToolsets())
		entry.toolset.enable(pi, readerOf(mock));
	getRegisteredToolsets()
		.find((e) => e.spec.id === "gamma.tool")!
		.toolset.disable(pi, readerOf(mock));
	mock.clearEntries();
}

const KEY = {
	alpha: "toolset-state:alpha.tool",
	beta: "toolset-state:beta.tool",
	gamma: "toolset-state:gamma.tool",
} as const;

// ---------------------------------------------------------------------------
// Settings tests — real temp settings.json files (see useTempAgentDir)
// ---------------------------------------------------------------------------

// File-wide temp agent dir + cwd: never touches the developer's ~/.pi.
const settings = useTempAgentDir();

describe("/tbox defaults (settings)", () => {
	let mock: MockPI;
	let pi: ExtensionAPI;

	beforeEach(() => {
		MockPI.cleanRegistry();
		mock = new MockPI();
		pi = mock as unknown as ExtensionAPI;
		setFocusUnit(null);
		setupFixture(mock, pi);
	});

	function ctx() {
		return mock.createCommandContext();
	}

	const globalFlags = (): Flags => new Map([["global", true as const]]);
	const readDefaults = () => defaultsRead();
	const saveDefaults = (flags: Flags = new Map()) =>
		defaultsSave(flags, ctx().sessionManager.getBranch());
	const clearDefaults = (flags: Flags = new Map()) => defaultsClear(flags);
	const restoreDefaults = () => defaultsRestore(pi, ctx());

	describe("save", () => {
		it("project save writes a full snapshot; global save writes a sparse diff", () => {
			// Everything at its packaged default → project pins all three to
			// live state (full snapshot, not a diff).
			let result = saveDefaults();
			expect(result.level).toBe("info");
			expect(result.message).toContain("Saved 3 toolset defaults");
			expect(readToolsetDefaults("project")).toEqual({
				[KEY.alpha]: { enabled: true },
				[KEY.beta]: { enabled: true },
				[KEY.gamma]: { enabled: false },
			});

			// Toggle beta off → the project snapshot reflects it; the global
			// diff only pins beta (alpha/gamma still match their packaged
			// defaults).
			getRegisteredToolsets()
				.find((e) => e.spec.id === "beta.tool")!
				.toolset.disable(pi, ctx().sessionManager);
			result = saveDefaults();
			expect(result.message).toContain("Saved 3 toolset defaults");
			expect(result.message).toContain(".pi/settings.json");
			expect(readToolsetDefaults("project")).toEqual({
				[KEY.alpha]: { enabled: true },
				[KEY.beta]: { enabled: false },
				[KEY.gamma]: { enabled: false },
			});

			result = saveDefaults(globalFlags());
			expect(result.message).toContain("Saved 1 toolset default");
			expect(readToolsetDefaults("global")).toEqual({
				[KEY.beta]: { enabled: false },
			});
		});

		it("scope: bare → project, --global → global", () => {
			getRegisteredToolsets()
				.find((e) => e.spec.id === "beta.tool")!
				.toolset.disable(pi, ctx().sessionManager);

			saveDefaults();
			expect(readToolsetDefaults("project")).toEqual({
				[KEY.alpha]: { enabled: true },
				[KEY.beta]: { enabled: false },
				[KEY.gamma]: { enabled: false },
			});
			expect(readToolsetDefaults("global")).toEqual({});

			const globalResult = saveDefaults(globalFlags());
			expect(globalResult.level).toBe("info");
			expect(readToolsetDefaults("global")).toEqual({
				[KEY.beta]: { enabled: false },
			});
		});

		it("during focus captures the allowlist selection as pins (not refused)", () => {
			// Focus gamma (packaged default off) → gamma on, alpha/beta off.
			focusUnit(pi, "+gamma.tool");

			const result = saveDefaults();

			expect(result.level).toBe("info"); // no focus-guard refusal
			expect(result.message).toContain("Saved 3 toolset defaults");
			// Full snapshot of the allowlist selection: gamma on, alpha/beta off.
			expect(readToolsetDefaults("project")).toEqual({
				[KEY.gamma]: { enabled: true },
				[KEY.alpha]: { enabled: false },
				[KEY.beta]: { enabled: false },
			});
		});

		it("during focus honors --global: diff vs packaged default, routed to the global writer", () => {
			// Focus gamma → live gamma on, alpha/beta off. Every toolset
			// differs from its packaged default, so all three get pinned.
			focusUnit(pi, "+gamma.tool");

			const result = saveDefaults(globalFlags());

			expect(result.level).toBe("info");
			expect(result.message).toContain("Saved 3 toolset defaults");
			expect(readToolsetDefaults("global")).toEqual({
				[KEY.gamma]: { enabled: true },
				[KEY.alpha]: { enabled: false },
				[KEY.beta]: { enabled: false },
			});
			expect(readToolsetDefaults("project")).toEqual({});
		});
	});

	describe("read (bare input)", () => {
		it("empty state prints the no-pins message", () => {
			const result = readDefaults();
			expect(result.level).toBe("info");
			expect(result.message).toContain(
				"No toolset defaults pinned in settings",
			);
		});

		it("bare /tbox defaults lists the pins", () => {
			pinSettingsDefaultsForTests({ [KEY.alpha]: { enabled: false } });
			const result = readDefaults();
			expect(result.message).toContain("Toolset defaults pinned in settings");
			expect(result.message).toContain(KEY.alpha);
		});

		it("lists pins with enabled/disabled words, sorted by persistKey", () => {
			pinSettingsDefaultsForTests({
				[KEY.beta]: { enabled: false },
				[KEY.alpha]: { enabled: true },
			});
			const result = readDefaults();
			expect(result.level).toBe("info");
			expect(result.message.indexOf(KEY.alpha)).toBeLessThan(
				result.message.indexOf(KEY.beta),
			);
			expect(result.message).toContain("enabled");
			expect(result.message).toContain("disabled");
		});
	});

	describe("clear", () => {
		it("removes the block with true/false wording, honoring --global", () => {
			settings.writeJson(settings.globalSettings, {
				toolsetDefaults: { [KEY.alpha]: { enabled: false } },
			});

			let result = clearDefaults(globalFlags());
			expect(result.level).toBe("info");
			expect(result.message).toContain("Cleared toolset defaults from");
			expect(readToolsetDefaults("global")).toEqual({});

			result = clearDefaults();
			expect(result.message).toContain("No toolsetDefaults block in");
			expect(result.message).toContain("project scope");
			expect(result.message).toContain("— nothing to clear.");
		});
	});

	describe("restore", () => {
		it("tombstones stale entries, applies defaults, lifts focus", () => {
			// Pre-focus manual toggle: beta off (branch entry {enabled:false}).
			getRegisteredToolsets()
				.find((e) => e.spec.id === "beta.tool")!
				.toolset.disable(pi, ctx().sessionManager);
			focusUnit(pi, "+gamma.tool");
			expect(
				readBranchModeState(ctx().sessionManager.getBranch()).allowlist,
			).toEqual(["gamma.tool"]);

			const result = restoreDefaults();

			expect(result.level).toBe("info");
			expect(result.message).toBe("Restored 3 toolsets to settings defaults.");
			expect(readBranchModeState(ctx().sessionManager.getBranch()).mode).toBe(
				"exclusion",
			);
			expect(getFocusUnit()).toBeNull();

			// Live state back to effective defaults: alpha on, beta on, gamma off.
			const active = new Set(pi.getActiveTools());
			expect(active.has("a-tool")).toBe(true);
			expect(active.has("b-tool")).toBe(true);
			expect(active.has("c-tool")).toBe(false);

			// beta's stale {enabled:false} entry is tombstoned to null.
			const betaEntries = mock.getEntries(KEY.beta);
			expect(betaEntries.at(-1)?.data).toBeNull();
		});

		it("repeat restore with no intervening toggle writes zero tombstones", () => {
			restoreDefaults();
			expect(mock.getEntries(KEY.alpha)).toHaveLength(0);
			expect(mock.getEntries(KEY.beta)).toHaveLength(0);

			restoreDefaults();
			expect(mock.getEntries(KEY.alpha)).toHaveLength(0);
			expect(mock.getEntries(KEY.beta)).toHaveLength(0);
		});
	});

	describe("flags + help (router-owned — outcome assertions)", () => {
		beforeEach(async () => {
			const mod = await import("../index.js");
			mod.default(pi);
			mock.fireLifecycleEvent("session_start");
			mock.clearUiRecords();
		});

		it("--help serves the rule page before any other check", async () => {
			await mock.dispatchCommand("defaults save --help");
			expect(mock.getLastNotify()!.level).toBe("info");
			// --help wins over the would-be save write: nothing was written.
			expect(readToolsetDefaults("project")).toEqual({});
		});

		it("--help stays info-level, ahead of trailing-word rejection", async () => {
			await mock.dispatchCommand("defaults save extra --help");
			expect(mock.getLastNotify()!.level).toBe("info");
		});

		it("--project is rejected at error, writing nothing", async () => {
			const before = {
				global: readToolsetDefaults("global"),
				project: readToolsetDefaults("project"),
			};
			await mock.dispatchCommand("defaults save --project");
			expect(mock.getLastNotify()!.level).toBe("error");
			expect(readToolsetDefaults("global")).toEqual(before.global);
			expect(readToolsetDefaults("project")).toEqual(before.project);
		});

		it("--global is refused on the bare read and restore at the router; accepted on save and clear", async () => {
			await mock.dispatchCommand("defaults --global");
			expect(mock.getLastNotify()!.level).toBe("error");
			await mock.dispatchCommand("defaults restore --global");
			expect(mock.getLastNotify()!.level).toBe("error");

			const save = saveDefaults(globalFlags());
			expect(save.level).toBe("info");
			const clear = clearDefaults(globalFlags());
			expect(clear.level).toBe("info");
		});
	});

	describe("command dispatch", () => {
		beforeEach(async () => {
			const mod = await import("../index.js");
			mod.default(pi);
			mock.fireLifecycleEvent("session_start");
			mock.clearUiRecords();
		});

		it("/tbox defaults restore routes through the command handler", async () => {
			focusUnit(pi, "+alpha.tool");
			await mock.dispatchCommand("defaults restore");

			const notify = mock.getLastNotify();
			expect(notify).toBeDefined();
			expect(notify!.message).toContain("Restored 3 toolsets");
			expect(readBranchModeState(ctx().sessionManager.getBranch()).mode).toBe(
				"exclusion",
			);
			expect(getFocusUnit()).toBeNull();
		});

		it("/tbox focus release dispatches to focusRelease", async () => {
			focusUnit(pi, "+alpha.tool");
			await mock.dispatchCommand("focus release");

			const notify = mock.getLastNotify();
			expect(notify).toBeDefined();
			expect(notify!.message).toContain("Focus released");
			expect(readBranchModeState(ctx().sessionManager.getBranch()).mode).toBe(
				"exclusion",
			);
			const active = new Set(pi.getActiveTools());
			expect(active.has("a-tool")).toBe(true);
			expect(active.has("b-tool")).toBe(false);
		});
	});
});

// ---------------------------------------------------------------------------
// Disk round-trips — attribution needs per-scope reads the merged reader collapses
// ---------------------------------------------------------------------------

describe("/tbox defaults (disk round-trips)", () => {
	let mock: MockPI;
	let pi: ExtensionAPI;

	beforeEach(() => {
		MockPI.cleanRegistry();
		mock = new MockPI();
		pi = mock as unknown as ExtensionAPI;
		setFocusUnit(null);
		setupFixture(mock, pi);
	});

	function ctx() {
		return mock.createCommandContext();
	}
	const readDefaults = () => defaultsRead();
	const saveDefaults = (flags: Flags = new Map()) =>
		defaultsSave(flags, ctx().sessionManager.getBranch());
	const clearDefaults = (flags: Flags = new Map()) => defaultsClear(flags);

	const globalPath = () => settings.globalSettings;
	const projectPath = () => settings.projectSettings;

	it("read attributes a global-only pin as [global]", () => {
		writeFileSync(
			globalPath(),
			JSON.stringify({ toolsetDefaults: { [KEY.alpha]: { enabled: false } } }) +
				"\n",
		);

		const result = readDefaults();
		expect(result.level).toBe("info");
		expect(result.message).toContain("[global]");
		expect(result.message).not.toContain("(overrides global)");
	});

	it("a project pin shadowing a global pin shows [project] (overrides global)", () => {
		writeFileSync(
			globalPath(),
			JSON.stringify({ toolsetDefaults: { [KEY.alpha]: { enabled: true } } }) +
				"\n",
		);
		writeFileSync(
			projectPath(),
			JSON.stringify({ toolsetDefaults: { [KEY.alpha]: { enabled: false } } }) +
				"\n",
		);

		const result = readDefaults();
		expect(result.message).toContain("disabled");
		expect(result.message).toContain("[project] (overrides global)");
	});

	it("save (bare → project) then read attributes the new pin [project]", () => {
		getRegisteredToolsets()
			.find((e) => e.spec.id === "beta.tool")!
			.toolset.disable(pi, ctx().sessionManager);

		const save = saveDefaults();
		expect(save.level).toBe("info");
		expect(save.message).toContain(projectPath());
		expect(existsSync(projectPath())).toBe(true);

		const read = readDefaults();
		expect(read.message).toContain(KEY.beta);
		expect(read.message).toContain("[project]");
		expect(read.message).not.toContain("(overrides global)");
	});

	it("clear removes only the toolsetDefaults block, preserving other keys", () => {
		writeFileSync(
			projectPath(),
			JSON.stringify({
				provider: "mistral",
				toolsetDefaults: { [KEY.alpha]: { enabled: false } },
			}) + "\n",
		);

		const result = clearDefaults();
		expect(result.level).toBe("info");
		expect(result.message).toContain("Cleared toolset defaults from");
		expect(result.message).toContain(projectPath());

		const parsed = JSON.parse(readFileSync(projectPath(), "utf-8")) as Record<
			string,
			unknown
		>;
		expect(parsed.provider).toBe("mistral");
		expect("toolsetDefaults" in parsed).toBe(false);
	});

	it("save with a corrupt settings.json surfaces the error as an error notify, no crash", () => {
		writeFileSync(projectPath(), "{ not json !!");

		const result = saveDefaults();
		expect(result.level).toBe("error");
		expect(result.message).toContain(projectPath());
		expect(result.message).toContain("Refusing to overwrite");
		// The corrupt file is never overwritten.
		expect(readFileSync(projectPath(), "utf-8")).toBe("{ not json !!");
	});

	it("clear with a non-object settings.json surfaces the error and never overwrites it", () => {
		writeFileSync(projectPath(), JSON.stringify([1, 2, 3]));

		const result = clearDefaults();
		expect(result.level).toBe("error");
		expect(result.message).toContain(projectPath());
		expect(readFileSync(projectPath(), "utf-8")).toBe(
			JSON.stringify([1, 2, 3]),
		);
	});
});
