"""MCP server for tamper-proxy (stdio, JSON-RPC 2.0; Python standard library only).

An AI assistant uses it to read the traffic the proxy captures, find the failing request, explain
it and repeat it with a fix, and to switch rules and rule groups. It drives the running proxy's
panel, so every change shows up live in the open panel, marked as made by the agent.

    claude mcp add tamper-proxy -- python3 /path/to/tamper-proxy/lib/mcp_server.py

The proxy must be running (./proxy.sh, panel on). Tools: see mcp_tools.TOOLS.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mcp_tools  # noqa: E402

SERVER_INFO = {"name": "tamper-proxy", "version": "1.0.0"}
SUPPORTED_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
INSTRUCTIONS = ("tamper-proxy mocks and changes a mobile app's HTTP(S) calls. Call `status` first. To debug, "
                "`list_traffic` with filter=errors, then `get_request`, then `repeat_request` with the fix. "
                "Groups hold one test state each: `solo_group` switches the app to a state. First matching active "
                "rule wins. Everything you change appears live in the human's panel.")
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
PARSE_ERROR = -32700


def _result(message_id, result):
    return {"jsonrpc": "2.0", "id": message_id, "result": result}


def _error(message_id, code, text):
    return {"jsonrpc": "2.0", "id": message_id, "error": {"code": code, "message": text}}


def _initialize(params):
    asked = params.get("protocolVersion")
    return {"protocolVersion": asked if asked in SUPPORTED_VERSIONS else SUPPORTED_VERSIONS[0],
            "capabilities": {"tools": {"listChanged": False}}, "serverInfo": SERVER_INFO, "instructions": INSTRUCTIONS}


def _call(params, panel_factory):
    if not isinstance(params.get("name"), str):
        return None
    result, is_error = mcp_tools.call_tool(params["name"], params.get("arguments") or {}, panel_factory)
    text = result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2)
    return {"content": [{"type": "text", "text": text}], "isError": is_error}


def handle(message, panel_factory=mcp_tools.Panel):
    """One JSON-RPC message in, the response out (None for notifications)."""
    if not isinstance(message, dict):
        return _error(None, INVALID_PARAMS, "expected a JSON-RPC object")
    message_id, method = message.get("id"), message.get("method")
    params = message.get("params") or {}
    if message_id is None:
        return None  # notification (e.g. notifications/initialized): nothing to answer
    if method == "initialize":
        return _result(message_id, _initialize(params))
    if method == "ping":
        return _result(message_id, {})
    if method == "tools/list":
        return _result(message_id, {"tools": mcp_tools.tool_list()})
    if method == "tools/call":
        result = _call(params, panel_factory)
        return _result(message_id, result) if result else _error(message_id, INVALID_PARAMS, "tools/call needs a name")
    return _error(message_id, METHOD_NOT_FOUND, f"method not found: {method}")


def serve(stdin=sys.stdin, stdout=sys.stdout):
    """Newline-delimited JSON-RPC on stdin/stdout; logs go to stderr only."""
    for line in stdin:
        if not line.strip():
            continue
        try:
            response = handle(json.loads(line))
        except json.JSONDecodeError as exc:
            response = _error(None, PARSE_ERROR, f"invalid JSON: {exc}")
        except Exception as exc:  # noqa: BLE001 - one bad call must not end the session
            print(f"tamper-proxy mcp: {type(exc).__name__}: {exc}", file=sys.stderr)
            response = _error(None, INVALID_PARAMS, str(exc))
        if response is not None:
            stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            stdout.flush()


if __name__ == "__main__":
    serve()
