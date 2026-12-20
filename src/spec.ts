/**
 * The /tbox command spec — the declarative grammar the command surface is
 * routed, rendered, validated and completed from.
 *
 * Leaf-rule paths are the handler and completion-supplier keys; the
 * summaries and details carry the prose the help blocks render, and every
 * flag's `description` is the per-flag gloss rendered beside it.
 *
 * Imports nothing from the rest of the package: settings-reader and the
 * dispatch site read this module, so it must stay a leaf.
 *
 * @module
 */

import {
	defineCommand,
	defineGroup,
	fixed,
	free,
	glyph,
	type Flag,
} from "pi-input/command";

/** Subject vocabulary shared by every surface accepting a group or toolset. */
const SUBJECT_OPTIONS = [free("group"), glyph("+", "toolset")] as const;

/** The `--global` flag shared by the write-scoped defaults rules. */
const GLOBAL_FLAG: Flag = {
	kind: "bool",
	name: "global",
	description:
		"Operate on the shared global settings file instead of the project's .pi/settings.json",
};

/** /tbox focus — the subject choice owns the level's first token; the two
 * exit verbs stay sibling words rules so both are derivable literals. */
const focus = defineGroup({
	rules: [
		{
			id: "unit",
			match: {
				kind: "choice",
				options: SUBJECT_OPTIONS,
			},
			summary: "Focus on a group or toolset",
		},
		{
			id: "off",
			match: { kind: "words", word: "off" },
			summary: "Exit focus and restore your saved defaults",
		},
		{
			id: "release",
			match: { kind: "words", word: "release" },
			summary: "Exit focus and keep the current selection live",
		},
	],
});

/** /tbox defaults — bare input is the read; --global is a per-rule flag on
 * the write-scoped rules only, so the read and restore refuse it as
 * unknown. */
const defaults = defineGroup({
	rules: [
		{
			id: "bare",
			match: { kind: "bare" },
			summary: "List the saved defaults and where each is set",
		},
		{
			id: "save",
			match: { kind: "words", word: "save" },
			summary: "Snapshot live on/off state into settings",
			details: [
				"Project settings save a full snapshot; --global saves only the diff against the extension's built-in default.",
			],
			flags: [GLOBAL_FLAG],
		},
		{
			id: "clear",
			match: { kind: "words", word: "clear" },
			summary: "Remove the saved defaults from project or global settings",
			flags: [GLOBAL_FLAG],
		},
		{
			id: "restore",
			match: { kind: "words", word: "restore" },
			summary: "Apply the saved defaults, lifting focus",
		},
	],
});

/** /tbox group — list-all is claimed grammar beside a subject-shaped
 * fallback; the subject's optional edit|remove choice closes the rule. */
const group = defineGroup({
	rules: [
		{
			id: "list",
			match: { kind: "words", word: "list" },
			summary: "List all groups with their member toolsets",
		},
		{
			id: "subject",
			match: { kind: "fallback" },
			summary: "Describe, edit, or remove a named group",
			slots: [
				{ kind: "word", name: "name" },
				{
					kind: "choice",
					options: [fixed("edit"), fixed("remove")],
					optional: true,
				},
			],
		},
	],
});

/** The /tbox command. The actuation rule leads the menu; its free option
 * absorbs every first token no literal rule claims, so unknown verbs read
 * as group names and enum-only reserved words refuse at that option. */
export const tboxSpec = defineCommand({
	name: "tbox",
	rules: [
		{
			id: "actuate",
			match: {
				kind: "choice",
				options: [fixed("all"), ...SUBJECT_OPTIONS],
			},
			summary: "Toggle toolsets in and out of the model's context",
			slots: [
				{
					kind: "choice",
					options: [fixed("on"), fixed("off")],
					optional: true,
				},
			],
		},
		{
			id: "list",
			match: { kind: "words", word: "list" },
			summary: "List tools with their owning toolset and active state",
			flags: [
				{
					kind: "bool",
					name: "flat",
					description: "One row per tool instead of grouping by toolset",
				},
				{
					kind: "set",
					label: "Filters",
					flags: [
						{
							kind: "bool",
							name: "active",
							description: "Show only active tools",
						},
						{
							kind: "bool",
							name: "inactive",
							description: "Show only inactive tools",
						},
					],
				},
			],
		},
		{
			id: "status",
			match: { kind: "words", word: "status" },
			summary:
				"Show an at-a-glance overview of toolset state, focus, and context cost",
		},
		{
			id: "solo",
			match: { kind: "words", word: "solo" },
			bareHelp: true,
			summary: "Turn everything off except one group or toolset",
			details: ["Like focus, but no lock — other toggles stay available."],
			slots: [{ kind: "choice", options: SUBJECT_OPTIONS }],
		},
		{
			id: "focus",
			match: { kind: "words", word: "focus" },
			summary: "Turn everything off except one group or toolset, and lock it",
			sub: focus,
		},
		{
			id: "group",
			match: { kind: "words", word: "group" },
			summary: "Manage named tool groups and their member toolsets",
			sub: group,
		},
		{
			id: "defaults",
			match: { kind: "words", word: "defaults" },
			summary: "Save toolset on/off defaults in settings and restore them",
			sub: defaults,
		},
		{
			id: "chars",
			match: { kind: "words", word: "chars" },
			summary: "Show per-toolset context char counts",
		},
		{
			id: "sync",
			match: { kind: "words", word: "sync" },
			summary: "Repair drift between live tool state and the declared toolsets",
		},
	],
});
