# Design

## Context

See `proposal.md` for user outcomes and `specs/round-panel/spec.md` plus `specs/task-doc-format/spec.md` for behavior contracts. Current panel renders as a single narrow right-sidebar column. Host routes already resolve the session workspace, list registered workspaces, inspect document state, run `check`, preview `format`, and save per-document config. Runner config already carries `preset`, `provider`, `model`, `effort`, and `workspace`; the runner passes those values to session creation/model selection. The adjacent OpenSpec pipeline plugin already reads preset, model, and effort catalogs from DSH services.

The current panel also accepts arbitrary workspace paths, falls back to a previously viewed workspace when the current one has no documents, registers a document path before validating it, and formats documents in place. The redesign retains the existing right-sidebar slot and Host theme integration.

## Goals / Non-Goals

**Goals:**

- Make current-conversation workspace following the default while retaining an explicit switch to another DSH-registered workspace.
- Make document validation a distinct, read-only step before registration.
- Add a safe, previewed copy-conversion path that preserves the input document and refuses collisions.
- Make DSH-backed conversation settings discoverable and reusable, with plan-specific settings taking precedence after they are saved.
- Reorder and simplify the narrow panel without changing round-runner state semantics.

**Non-Goals:**

- Move or change the right-sidebar entry point, replace the host application shell, or add a standalone page.
- Change the runner's round completion criteria, prompt semantics, or which directory an existing plan uses for its new sessions.
- Add dependencies or hard-coded model, effort, or preset catalogs.
- Automatically infer checklist items, mark tasks complete, or start a plan when a document is validated or converted.

## Decisions

### 1. Treat the workspace selector as a browsing scope

The Host should resolve the current conversation's workspace whenever the panel has no explicit per-panel selection. An empty current workspace is still the correct result; it should show an empty state instead of falling back to `lastRoot`. The selector should enumerate only `workspaceRegistry` entries. The panel may store an explicit registered workspace selection per session, but switching it must not write `config.workspace` or change where a plan's next session is created. Existing plan configuration remains authoritative; absent an explicit plan workspace, the runner continues to use the task document's directory.

**Alternative considered:** Continue the previous-workspace fallback. This makes a new conversation silently display another repository and conflicts with the user's expectation that the right panel follows the left conversation.

**Migration:** On load, retain a saved panel selection only if it matches a currently registered workspace. Discard legacy arbitrary-path selections and return to conversation-following mode. Keep a visible “跟随当前对话” option to clear a valid manual selection.

### 2. Separate path validation, registration, and conversion

The path input should call the existing read-only check behavior as the user enters a complete absolute path, with a short debounce and cancellation/stale-response guard. A passing `format: 2` document becomes eligible for an explicit “使用此文档” action; only that action writes the plan config. Missing, unreadable, malformed, or legacy `format: 1` input stays unregistered and displays structured errors.

Conversion should have distinct preview and write actions. The preview should calculate output from the source document and any user-supplied checklist without touching either file. If the source has no reusable checklist, preserve the existing human-provided checklist requirement; do not infer work items. On confirmation, create `<source-stem>.round-loop.md` in the source directory. A destination collision is a hard error: do not overwrite it and do not alter the source. Re-read the source before commit so a preview cannot silently apply to content that changed in the meantime. Re-run validation against the produced file, then wait for explicit registration confirmation.

The current `format` path writes back to its input, so the copy operation must have a separate output-path contract rather than changing the meaning of the existing low-level in-place CLI command without a migration plan. The UI should not show a successful result unless the new file exists and passes the same check used for direct validation.

**Alternative considered:** Add a “make a backup, then overwrite” option. It complicates recovery, risks name collisions, and does not match the explicit preference to retain the original.

### 3. Keep current format strict while using old documents as migration input

Only `format: 2` is eligible for panel registration and execution. A `format: 1` document may still be parsed by the conversion path so it can produce a v2 copy, but the old source itself is not run or selected as a current plan. Conversion must not mutate it. This keeps the new panel contract simple while offering a safe route for existing documents.

The format compatibility change affects core checking and runner admission, not just the UI: otherwise an old registered document could continue to start through the ticker after the panel rejects it. Preserve unrelated CLI conversion behavior unless implementation testing shows it cannot safely coexist with the stricter runtime check.

**Alternative considered:** Continue to treat v1 as current and offer an optional upgrade. The user explicitly chose to move old documents to the new format rather than keep a direct legacy path.

### 4. Use DSH services for catalogs; keep template persistence local to the plugin

The Host should expose a small read-only settings catalog for `agentPresets` and `llm` provider/model listings, plus a model-info lookup for the selected provider/model. Reuse the adjacent pipeline plugin's established pattern: discover names from the Host, and ask the Host for the selected model's reasoning efforts. Optional catalog failures should produce explanatory empty states and must not block document browsing or round actions.

Store global named templates and the default-template id in one plugin-owned settings file under the existing `~/.dsh/round-loop/` directory. Keep per-plan selections and customized values in the existing path-hashed plan configuration. Applying a template copies its values into that plan. The plan config should record whether session settings have been intentionally saved; a saved plan value, including an intentionally blank “follow host default,” wins over global defaults. A global default applies only when no saved plan-specific settings exist. Updating a template or default never rewrites plans that already saved settings.

For existing config files without the new marker, treat non-empty legacy session fields as plan-specific values; treat empty legacy fields as unset so they can use the configured global default. This avoids silently replacing an existing explicit model or mode.

**Alternative considered:** Store every plan's template reference only and resolve it live on each open. That makes editing a shared template unexpectedly change existing plans, contrary to the requested plan-specific persistence.

### 5. Preserve the single-column host panel, but change its information hierarchy

Keep the existing slot, session isolation, Host tokens, locale flow, and one-column scroll. Recompose the page into a short header and ordered groups: workspace, document path/check status, selected document and round state, primary controls, new-session settings, task instructions. Keep the opening and closing templates visible in the instruction area. Put granularity, final verification command, and round cap in a clearly named secondary section. Use the host theme's border, surface, state, and brand tokens; use textual labels alongside state badges; allow controls to wrap into one column at narrow widths. Do not add a second navigation layer or horizontal scrolling.

**Alternative considered:** A multi-column dashboard. The destination is a narrow right sidebar; columns would reduce readable width and hide the primary path through the flow.

## Risks / Trade-offs

- [A document can change between preview and write] → Re-read and compare source content at commit time; refuse stale previews and ask for a new preview.
- [A generated filename already exists] → Use exclusive create-if-absent behavior and show the existing target; never fall back to overwrite or auto-number without user confirmation.
- [A file is only partly written if interrupted] → Write through a same-directory temporary file and use a platform-safe no-replace commit; remove temporary output on failure. Verify Windows behavior in tests before shipping.
- [DSH service APIs can be absent during startup or in some profiles] → Treat catalogs as optional, display the error, preserve default-following selections, and keep all other panel operations usable.
- [Legacy plan configs may contain explicit settings without a provenance marker] → Infer saved settings only from non-empty legacy session fields; add tests for both explicit and empty legacy values.
- [Strictly rejecting format v1 can pause an already registered plan] → Block its next new round with an actionable message to create a v2 copy; do not mutate or delete its source file.
- [The sidebar may be narrower than expected] → Verify at narrow widths, keep one column, and check that long paths wrap without horizontal overflow.

## Migration Plan

1. Add schema-aware loading for global templates while retaining the existing per-plan JSON format and all existing values.
2. Make the panel follow the current conversation by default; discard saved manual paths that are not registered workspaces.
3. Add read-only document validation and explicit registration; existing registered plans remain in the list.
4. Add previewed, collision-safe copy conversion. Use the existing converter for output generation while targeting a new file; never rewrite the source in this flow.
5. Reject legacy v1 documents as active plans and provide conversion to v2 copies. Existing v1 files remain on disk unchanged.
6. Rollback is a plugin code/config rollback only. Do not delete user documents, generated copies, plan configuration, or named templates during rollback.

## Open Questions

None that change the agreed behavior. The implementation may select the exact safe no-replace file primitive after verifying it on supported platforms.
