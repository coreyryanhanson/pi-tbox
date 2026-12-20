import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(
	new URL("../scripts/check-dep.mjs", import.meta.url),
);

const tempDirs: string[] = [];

function runGuard(deps?: Record<string, string>) {
	if (deps === undefined) {
		return spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
	}
	const dir = mkdtempSync(join(tmpdir(), "tbox-check-dep-"));
	tempDirs.push(dir);
	const pkgPath = join(dir, "package.json");
	writeFileSync(pkgPath, JSON.stringify({ dependencies: deps }));
	return spawnSync(process.execPath, [SCRIPT, pkgPath], {
		encoding: "utf8",
	});
}

afterEach(() => {
	for (const dir of tempDirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

describe("release dependency guard", () => {
	it("accepts the current package.json dependencies", () => {
		const result = runGuard();
		expect(result.status).toBe(0);
		expect(result.stdout).toContain("all semver ranges");
	});

	it("accepts standard npm semver range syntax", () => {
		const result = runGuard({
			exact: "0.1.0",
			caret: "^2.1.0",
			tilde: "~1.2",
			comparators: ">=1.2.3 <2.0.0",
			"x-range": "1.2.x",
			any: "*",
			hyphen: "1.2.3 - 2.3.4",
			or: "^1.2.3 || ^2.0.0",
		});
		expect(result.status).toBe(0);
	});

	it("rejects non-semver specs", () => {
		const result = runGuard({
			local: "file:../pi-tool-masking",
			git: "git+https://example.com/repo.git",
			workspace: "workspace:*",
			alias: "npm:foo@1.0.0",
			empty: "",
			tag: "latest",
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain("not semver ranges");
		for (const name of ["local", "git", "workspace", "alias", "empty", "tag"]) {
			expect(result.stderr).toContain(`  ${name}:`);
		}
	});
});
