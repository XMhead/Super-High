"""Exercise CLI and MCP against an already running, empty-ADB GPUI fixture."""
import json
import os
from pathlib import Path
import subprocess
import sys

cli, directory = map(Path, sys.argv[1:3])
assert directory.name == "terminal-data" and directory.parent.name.startswith("gpui-workbench-")
environment = {**os.environ, "SUPERHIGH_GPUI_DATA_DIR": str(directory)}
environment.pop("SUPERHIGH_GPUI_FILES_CONTROL", None)


def run(*args, messages=None):
    result = subprocess.run([str(cli), *args], env=environment, text=True, encoding="utf-8",
                            input=messages, capture_output=True, timeout=20,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    assert result.returncode == 0, result.stderr
    return result.stdout


def check(response):
    assert response["ok"], response.get("error")
    result = response["result"]
    assert result["devices"] == [] and result["debug"] == [] and not result["autoConnect"], result


check(json.loads(run("mobile", "status", "--host", "gpui", "--json")))
messages = [
    {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-11-25", "capabilities": {},
        "clientInfo": {"name": "gpui-route-fixture", "version": "1"}}},
    {"jsonrpc": "2.0", "method": "notifications/initialized"},
    {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {
        "name": "mobile_status", "arguments": {"host": "gpui"}}},
]
responses = [json.loads(line) for line in run("mcp", "serve", messages="".join(
    json.dumps(message) + "\n" for message in messages)).splitlines()]
check(next(response for response in responses if response["id"] == 2)["result"]["structuredContent"])
print("GPUI CLI status and MCP handshake/status passed with empty ADB")
