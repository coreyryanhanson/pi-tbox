/**
 * Completions wiring test — drives the `getArgumentCompletions` callback
 * registered on the `/tbox` command, covering tbox-owned wiring: subject
 * suppliers (group names, `+<toolset>` ids), glyph stripping, and post-write
 * group visibility.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { MockPI, readerOf, useTempAgentDir } from "./mock-pi.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { autoRegisterBuiltinAndOrphans } from "../src/registry.js";
import { getRegisteredToolsets } from "pi-tool-masking";
import { writeGroup } from "../config/settings-reader.js";

useTempAgentDir();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setupMock(mock: MockPI, pi: ExtensionAPI): void {
	mock.registerTool({
		name: "read",
		description: "Read files",
		sourceInfo: {
			path: "builtin.ts",
			source: "builtin",
			scope: "user",
			origin: "top-level",
		},
	});
	mock.defineFakeToolset({
		id: "portal.web",
		label: "Portal Web",
		names: new Set(["web-fetch"]),
		persistKey: "toolset-state:portal.web",
		defaultEnabled: true,
	});
	mock.defineFakeToolset({
		id: "portal.learn",
		label: "Portal Learn",
		names: new Set(["web-learn"]),
		persistKey: "toolset-state:portal.learn",
		defaultEnabled: true,
		requires: ["portal.web"],
	});
	mock.defineFakeToolset({
		id: "host.api",
		names: new Set(["host-call"]),
		persistKey: "toolset-state:host.api",
		defaultEnabled: true,
	});
	autoRegisterBuiltinAndOrphans(pi);
	for (const entry of getRegisteredToolsets())
		entry.toolset.enable(pi, readerOf(mock));
	pi.setActiveTools(["read"]);
}

/** The completion values offered for a prefix. */
async function values(mock: MockPI, prefix: string): Promise<string[]> {
	return (await mock.completions(prefix)).map((item) => item.value);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("argument completions", () => {
	let mock: MockPI;
	let pi: ExtensionAPI;

	beforeEach(async () => {
		MockPI.cleanRegistry();
		mock = new MockPI();
		pi = mock as unknown as ExtensionAPI;
		setupMock(mock, pi);
		writeGroup("webgroup", { toolsets: ["portal.web"] });
		writeGroup("portal-tools", { toolsets: ["portal.web", "host.api"] });
		// Load the factory — it registers the /tbox command (and its
		// completions callback) on this mock.
		const mod = await import("../index.js");
		mod.default(pi);
		mock.fireLifecycleEvent("session_start");
	});

	it("root — bare position offers the menu, the choice's fixed word, the bare glyph and group names", async () => {
		expect(await values(mock, "")).toEqual([
			"all ",
			"list ",
			"status ",
			"solo ",
			"focus ",
			"group ",
			"defaults ",
			"chars ",
			"sync ",
			"+",
			"portal-tools ",
			"webgroup ",
			"--help ",
		]);
	});

	it("sub-level positions offer their own fixed vocabulary and group subjects", async () => {
		expect(await values(mock, "solo ")).toEqual(
			expect.arrayContaining([
				"solo +",
				"solo portal-tools ",
				"solo webgroup ",
			]),
		);
		expect(await values(mock, "focus ")).toEqual(
			expect.arrayContaining([
				"focus off ",
				"focus release ",
				"focus +",
				"focus portal-tools ",
				"focus webgroup ",
			]),
		);
		expect(await values(mock, "group ")).toEqual(
			expect.arrayContaining([
				"group list ",
				"group portal-tools ",
				"group webgroup ",
			]),
		);
		expect(await values(mock, "solo w")).toEqual(["solo webgroup "]);
	});

	it("mid-glyph consult reaches the supplier with the stripped partial", async () => {
		expect(await values(mock, "+p")).toEqual([
			"+portal.learn ",
			"+portal.web ",
		]);
		expect(await values(mock, "solo +p")).toEqual([
			"solo +portal.learn ",
			"solo +portal.web ",
		]);
	});

	it("a glyph-complete partial offers the supplier's values alone", async () => {
		expect(await values(mock, "+")).toEqual([
			"+host.api ",
			"+portal.learn ",
			"+portal.web ",
		]);
	});

	it("a group written through the handler is visible to the next supplier call", async () => {
		mock.setCustomKeySequence([mock.keyFor("save")]);
		await mock.dispatchCommand("group newgroup edit");

		expect(await values(mock, "group ")).toContain("group newgroup ");
		expect(await values(mock, "newgr")).toEqual(["newgroup "]);
	});

	it("quotes a space-bearing group name in the emitted value", async () => {
		writeGroup("my group", { toolsets: ["portal.web"] });

		expect(await values(mock, "group my")).toEqual(['group "my group" ']);
		expect(await values(mock, 'group "my')).toEqual(['group "my group" ']);
	});
});
