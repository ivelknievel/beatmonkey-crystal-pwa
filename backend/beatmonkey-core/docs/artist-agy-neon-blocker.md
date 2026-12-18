# WL Report Artist Inference Blocker — AGY Gemini 4 Neon (Medium)

## Summary

`app/artist_worker.py` has replaced all paid HTTP inference transports (direct Gemini API and OpenAI-compatible gateways) and removed standalone Telegram bot polling (Hermes `Mailbox` only). It is pinned exclusively to `ARTIST_INFERENCE=agy` and exact `Gemini 4 Neon (Medium)` (`gemini-4-neon-medium`).

Live dispatch to `agy` is **blocked and fails closed** (`InferenceError("tool_free_inference_unavailable")`) with **zero metadata dispatch**.

## Inspected Installed AGY Capabilities

Inspected on host Beelink environment:

- Binary: `/home/ivo/.local/bin/agy`
- Version: `1.6.0`
- Confirmed model availability (`agy models`): `gemini-4-neon-medium` (`Gemini 4 Neon (Medium)`)
- Custom agents (`agy agents`): none configured

### Why No Provable Tool-Free Isolated Mode Exists in `agy 1.6.0`

1. **No CLI flag to disable all tools**: `agy --help` exposes no `--tools`, `--no-tools`, `--allowed-tools`, `--disallowed-tools`, or stateless completion flag.
2. **`--sandbox` is not tool-free**: `--sandbox` only enables terminal command restrictions; the agent loop still runs with non-terminal tools and workspace context.
3. **`--mode plan` is not tool-free**: All `--mode` values (`accept-edits`, `auto`, `plan`) execute inside an agent loop with tools (including read-only inspection tools).
4. **`--disable-slash-commands` does not disable tools**: It only disables slash command and skill expansion in print mode.
5. **No documented zero-tool `--agent` guarantee**: Built-in documentation (`migrate-agent-settings/SKILL.md`) explicitly notes that omitted `tools` still grants a read-only default tool set, and no documented contract guarantees zero built-in/MCP/workspace tools for an empty list.
6. **`PreToolUse` hooks are not a security boundary**: Built-in hook documentation (`agy-customizations/docs/hooks.md`) states that user/workspace `PreToolUse` hooks **fail open** on error, timeout, or invalid JSON, and tools remain declared to the model.

## Fail-Closed Runtime Behavior

- `artist_worker.analyse(src)` validates `_minimal_payload(src)` first (returning `{}` for malformed/sensitive inputs), validates `_agy_config()` (accepting only `ARTIST_INFERENCE=agy` and exact `gemini-4-neon-medium` / `Gemini 4 Neon (Medium)`), and then immediately raises `InferenceError("tool_free_inference_unavailable")` before spawning any subprocess or touching any network/API.
- `Queue.step()` records `result="inference_error:tool_free_inference_unavailable"` and leaves the job in `state="queued"` with no artist proposal and no ID3 modification.
- `artist_worker.main()` fails closed on startup (`disabled` when `ARTIST_REPORTS != "1"`, `invalid review transport` when `ARTIST_REVIEW_TRANSPORT != "hermes"`, or `tool_free_inference_unavailable` when enabled).
- `artist_bridge.register(ctx)` is default-disabled unless `ARTIST_REPORTS=1`.
- No fallback to paid APIs (`GEMINI_API_KEY`, `GOOGLE_API_KEY`, `ARTIST_API_BASE`, `ARTIST_API_KEY` are ignored/unused).

## What Is Needed to Unblock

An upstream `agy` release providing a documented, hard-enforced tool-free stateless inference mode (e.g., a CLI flag or API mode that declares zero tools to the model, disables MCP/hooks/workspace discovery, and fails closed if any tool call is attempted). Once available, `_parse_agy_response()` and `_parse_model_json()` are already implemented and unit-tested offline.
