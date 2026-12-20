// Release guard: every published dependency must be a semver range. A
// development spec (`file:../…`, uncommitted) would break every consumer if it
// were ever published. Wired into `prepublishOnly`, which `npm publish` (and
// therefore the fleet release flow, node-repo-tooling release) triggers. Exit
// code is the contract: 0 = safe to publish, 1 = abort.

import { readFileSync } from "node:fs";
import semver from "semver";

// The optional path argument lets the guard run against a temp manifest in tests.
const pkgPath = process.argv[2] ?? new URL("../package.json", import.meta.url);

try {
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

	// The full npm range grammar (carets, tilde, comparators, x-ranges,
	// hyphen ranges, OR/AND) is valid; non-semver specs such as `file:`,
	// git URLs, `workspace:`, and npm aliases are not. Reject the empty
	// string explicitly because `validRange("")` treats it as `*`.
	const deps = Object.entries(pkg.dependencies ?? {});
	const bad = deps.filter(
		([, spec]) =>
			typeof spec !== "string" ||
			spec.trim() === "" ||
			semver.validRange(spec) === null,
	);

	if (bad.length > 0) {
		console.error(
			`\nRelease aborted: these dependencies are not semver ranges:\n` +
				bad
					.map(([name, spec]) => `  ${name}: ${JSON.stringify(spec)}`)
					.join("\n") +
				`\nThe development \`file:\` spec must never be published. Restore the\n` +
				`semver ranges and regenerate package-lock.json before publishing.\n`,
		);
		process.exit(1);
	}

	console.log(
		`dependency specs OK: ${deps.length} ${deps.length === 1 ? "dependency" : "dependencies"}, all semver ranges`,
	);
} catch (err) {
	// An unreadable or malformed package.json is itself an abort condition:
	// npm publish would fail anyway, but the guard names the cause.
	console.error(
		`\nRelease aborted: cannot read package.json — ${err?.message ?? err}\n`,
	);
	process.exit(1);
}
