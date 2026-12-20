import { describe, it, expect, beforeEach } from "vitest";
import { MockPI } from "./mock-pi.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { route } from "pi-input/command";
import { tboxSpec } from "../src/spec.js";

// The spec-shape table pins tbox's declared vocabulary: every leaf path's
// routed args shape, bare help routes, one refusal outcome per family, and
// every declared flag/set. Router refusal prose and help rendering are
// pi-input's suite's to pin; the dispatch block below only proves the
// factory's handler is wired through the router for each outcome level.

describe("spec shape (routed via the spec)", () => {
	// One row per leaf path: the routed args shape the handler receives.
	const runs: [string, { path: string; args: string[] }][] = [
		["list", { path: "list", args: [] }],
		["status", { path: "status", args: [] }],
		["chars", { path: "chars", args: [] }],
		["sync", { path: "sync", args: [] }],
		["solo mygroup", { path: "solo", args: ["mygroup"] }],
		["solo +portal.web", { path: "solo", args: ["+portal.web"] }],
		["focus off", { path: "focus/off", args: [] }],
		["focus release", { path: "focus/release", args: [] }],
		["focus mygroup", { path: "focus/unit", args: ["mygroup"] }],
		["focus +portal.web", { path: "focus/unit", args: ["+portal.web"] }],
		["defaults", { path: "defaults/bare", args: [] }],
		["defaults save", { path: "defaults/save", args: [] }],
		["defaults clear", { path: "defaults/clear", args: [] }],
		["defaults restore", { path: "defaults/restore", args: [] }],
		["group list", { path: "group/list", args: [] }],
		["group mygrp", { path: "group/subject", args: ["mygrp"] }],
		["group mygrp edit", { path: "group/subject", args: ["mygrp", "edit"] }],
		[
			"group mygrp remove",
			{ path: "group/subject", args: ["mygrp", "remove"] },
		],
		[
			'group "my group" edit',
			{ path: "group/subject", args: ["my group", "edit"] },
		],
		['"my group" on', { path: "actuate", args: ["my group", "on"] }],
		['solo "my group"', { path: "solo", args: ["my group"] }],
		['focus "my group"', { path: "focus/unit", args: ["my group"] }],
		["all on", { path: "actuate", args: ["all", "on"] }],
		["mygroup off", { path: "actuate", args: ["mygroup", "off"] }],
		["+portal.web", { path: "actuate", args: ["+portal.web"] }],
		["+portal.web on", { path: "actuate", args: ["+portal.web", "on"] }],
	];
	for (const [cmd, expected] of runs) {
		it(`/tbox ${cmd} routes to ${expected.path}`, () => {
			const r = route(tboxSpec, cmd);
			expect(r.kind).toBe("run");
			if (r.kind !== "run") return;
			expect(r.path).toBe(expected.path);
			expect(r.args).toEqual(expected.args);
		});
	}

	// Bare inputs that render help, not runs.
	const helpRoutes: [string, string][] = [
		["", ""],
		["solo", "solo"],
		["focus", "focus"],
		["group", "group"],
	];
	for (const [cmd, path] of helpRoutes) {
		it(`/tbox ${cmd || "(bare)"} renders help at ${path || "the root"}`, () => {
			const r = route(tboxSpec, cmd);
			expect(r).toMatchObject({ kind: "help", path });
		});
	}

	// One refusal outcome per tbox spec shape.
	const refusals: [string, string][] = [
		["--bogus", "unknown-flag"],
		["+", "incomplete-glyph"],
		["restore", "reserved"],
		["solo on", "reserved"],
		["group status edit", "reserved"],
		["all onn", "enum"],
		["group mygrp junksub", "enum"],
		["defaults frobnicate", "unknown-input"],
		["defaults --global", "unknown-flag"],
		["all on extra", "arity"],
		["group list junk", "arity"],
	];
	for (const [cmd, reason] of refusals) {
		it(`/tbox ${cmd} refuses (${reason})`, () => {
			const r = route(tboxSpec, cmd);
			expect(r).toMatchObject({ kind: "error", reason });
		});
	}

	// One row per declared flag/set.
	it("list resolves --flat and the --active|--inactive set", () => {
		const r = route(tboxSpec, "list --flat --inactive");
		expect(r).toMatchObject({ kind: "run", path: "list" });
		if (r.kind !== "run") return;
		expect(r.flags.get("flat")).toBe(true);
		expect(r.flags.get("inactive")).toBe(true);
		expect(r.flags.get("active")).toBeUndefined();
	});

	it("list refuses --active together with --inactive", () => {
		const r = route(tboxSpec, "list --active --inactive");
		expect(r).toMatchObject({
			kind: "error",
			reason: "exclusive",
			names: ["active", "inactive"],
		});
	});

	it("--global is declared on defaults save and clear only", () => {
		for (const cmd of ["defaults save --global", "defaults clear --global"]) {
			const r = route(tboxSpec, cmd);
			expect(r).toMatchObject({ kind: "run" });
			if (r.kind !== "run") return;
			expect(r.flags.get("global")).toBe(true);
		}
	});
});

describe("/tbox CLI consistency via dispatch", () => {
	let mock: MockPI;
	let pi: ExtensionAPI;

	beforeEach(async () => {
		MockPI.cleanRegistry();
		mock = new MockPI();
		pi = mock as unknown as ExtensionAPI;

		const mod = await import("../index.js");
		mod.default(pi);
		mock.fireLifecycleEvent("session_start");
		mock.clearUiRecords();
	});

	it("--help serves info through the handler", async () => {
		await mock.dispatchCommand("all --help");
		const notify = mock.getLastNotify();
		expect(notify).toBeDefined();
		expect(notify!.level).toBe("info");
		expect(notify!.message.length).toBeGreaterThan(0);
	});

	it("rejects unknown flags at error", async () => {
		await mock.dispatchCommand("list --bogus");
		expect(mock.getLastNotify()!.level).toBe("error");
	});

	it("rejects trailing words at error", async () => {
		await mock.dispatchCommand("all on extra");
		expect(mock.getLastNotify()!.level).toBe("error");
	});

	it("rejects invalid operands at error", async () => {
		await mock.dispatchCommand("all onn");
		expect(mock.getLastNotify()!.level).toBe("error");
	});
});
