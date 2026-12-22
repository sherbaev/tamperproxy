# Debug API calls with AI: MCP server for Claude Code, Cursor and Copilot

[← Back to the README](../README.md)

Let an AI assistant read the captured traffic, find the failing call, mock it and switch the app between test states.

## MCP server

`lib/mcp_server.py` (Python standard library only) lets an assistant work with the running proxy,
like Proxyman's MCP: read the captured traffic, find the failing request, explain it, and repeat it
with a fix; create cases and scenarios, switch the app to a scenario, add or change rules. Every
change appears live in the panel, labelled *Agent*. Auth and cookie headers are hidden and secrets
in bodies are scrubbed before anything reaches the assistant.

```bash
claude mcp add tamper-proxy -- python3 /path/to/tamperproxy/lib/mcp_server.py
```

Tools: `status`, `list_traffic`, `get_request`, `repeat_request`, `list_cases`, `create_case`,
`add_scenario`, `activate_scenario`, `deactivate_cases`, `import_spec_as_scenario`, `list_rules`,
`add_rule`, `update_rule`, `set_rule_enabled`, `create_group`, `solo_group`, and more. The proxy
must be running with its panel (it finds it through `~/.cache/tamper-proxy/panel.json`, readable
only by you).

## Skill

[`SKILL.md`](../SKILL.md) teaches Claude Code, and through [`AGENTS.md`](../AGENTS.md) other coding
assistants (Copilot, Cursor…), to use tamper-proxy instead of Charles: start it, find the
endpoint, write the rule, change settings, then prove the mock was served from
`logs/served.jsonl`. Everything an assistant does shows up live in the panel.

To install it as a Claude Code skill, link the repo into `~/.claude/skills/tamper-proxy`.
