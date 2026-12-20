import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { MockPI, branchOf, readerOf, useTempAgentDir } from "./mock-pi.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getRegisteredToolsets } from "pi-tool-masking";
import { defaultsRestore, defaultsSave } from "../src/defaults.js";
import type { Flags } from "pi-input/command";
import { focusUnit, focusOff } from "../src/focus.js";
import { toggleAll } from "../src/groups.js";
import { setFocusUnit } from "../src/status-slot.js";
import { setGroupsOverrideForTests } from "../config/settings-reader.js";
import { writeFileSync } from "node:fs";

// File-wide temp settings dirs — never touches the developer's ~/.pi.
const settings = useTempAgentDir();

// Scenario:
//   /tbox focus web
//   /tbox defaults save
//   /tbox focus off
//   /tbox defaults restore
//   /tbox all off
//   /tbox defaults save --global
//   /tbox defaults restore
// Expected: web + search both enabled at the end. The project save pins
// every registered toolset explicitly, so a toolset matching its packaged
// default at save time cannot be turned off by a later global pin.

const WEB = "pi-lean-dimension.web";
const SEARCH = "pi-lean-dimension.search";
const KEY = {
	web: "toolset-state:pi-lean-dimension.web",
	search: "toolset-state:pi-lean-dimension.search",
} as const;

function defineToolsets(mock: MockPI): void {
	mock.registerTool({
		name: "web-fetch",
		description: "web fetch",
		sourceInfo: {
			path: "x.ts",
			source: "extension",
			scope: "user",
			origin: "top-level",
		},
	});
	mock.registerTool({
		name: "browser-navigate",
		description: "nav",
		sourceInfo: {
			path: "x.ts",
			source: "extension",
			scope: "user",
			origin: "top-level",
		},
	});
	mock.registerTool({
		name: "web-search",
		description: "search",
		sourceInfo: {
			path: "x.ts",
			source: "extension",
			scope: "user",
			origin: "top-level",
		},
	});
	mock.defineFakeToolset({
		id: WEB,
		names: new Set(["web-fetch", "browser-navigate"]),
		persistKey: KEY.web,
		defaultEnabled: false,
	});
	mock.defineFakeToolset({
		id: SEARCH,
		names: new Set(["web-search"]),
		persistKey: KEY.search,
		defaultEnabled: true,
	});
}

describe("drift repro: focus web → save → off → restore → all off → save --global → restore", () => {
	let mock: MockPI;
	let pi: ExtensionAPI;

	beforeEach(() => {
		MockPI.cleanRegistry();
		mock = new MockPI();
		pi = mock as unknown as ExtensionAPI;
		setFocusUnit(null);

		// Inject a "web" group containing both search + web (matches the user's
		// groups.json) via the test override — never touches the real file.
		setGroupsOverrideForTests({ web: { toolsets: [SEARCH, WEB] } });

		defineToolsets(mock);
		// Seed live state to effective defaults by firing the library's
		// session_start restore handler (what a real fresh session does).
		mock.clearEntries();
		mock.fireLifecycleEvent("session_start");
	});

	afterEach(() => {
		setGroupsOverrideForTests(null);
	});

	function ctx() {
		return mock.createCommandContext();
	}
	const globalFlags = (): Flags => new Map([["global", true as const]]);
	const saveDefaults = (flags: Flags = new Map()) =>
		defaultsSave(flags, ctx().sessionManager.getBranch());
	const restoreDefaults = () => defaultsRestore(pi, ctx());
	const globalPath = () => settings.globalSettings;
	const projectPath = () => settings.projectSettings;
	function live(id: string): boolean {
		return getRegisteredToolsets()
			.find((e) => e.spec.id === id)!
			.toolset.isEnabled(pi);
	}

	it("project full-snapshot save keeps the focus selection stable against later global changes", () => {
		// Fresh settings — no global or project pins; packaged defaults rule
		// (web off, search on). Mirrors the user's pre-save state.
		writeFileSync(globalPath(), "{}\n");
		writeFileSync(projectPath(), "{}\n");

		// The sequence mirrors the user's drift report, each step commented.

		// 1. /tbox focus web → allowlist [search, web], both ON.
		focusUnit(pi, "web");

		// 2. /tbox defaults save (project scope) — full snapshot pins web AND search.
		saveDefaults();

		// 3. /tbox focus off
		focusOff(pi, branchOf(mock));

		// 4. /tbox defaults restore
		restoreDefaults();

		// 5. /tbox all off
		toggleAll(pi, false, readerOf(mock));

		// 6. /tbox defaults save --global
		saveDefaults(globalFlags());

		// 7. /tbox defaults restore
		restoreDefaults();

		// The regression: web and search must BOTH stay enabled at the end —
		// the project full snapshot pins search on, so the global off-pin
		// from step 6 cannot turn it off.
		expect(live(WEB)).toBe(true);
		expect(live(SEARCH)).toBe(true);
	});
});
