"""Start an owned PTY fixture without launching any installed Agent CLI."""
import json
import os
import shutil
from pathlib import Path
import subprocess
import sys
import uuid

workspace, data, helper = map(Path, sys.argv[1:])
controller = Path(__file__).with_name("check-agent-host.py")
node = shutil.which("node")
if not node:
    raise RuntimeError("The offline Codex fixture needs Node")
mock = controller.with_name("check-gpui-plugin-card-codex.cjs")
launcher = data / "plugin-card-codex.cmd"
launcher.write_text(
    '@echo off\n'
    'if "%1"=="--remote" (\n'
    f'  "{sys.executable}" -u -c "import time; time.sleep(180)"\n'
    '  exit /b\n'
    ')\n'
    ':find_listen\n'
    'if "%1"=="" exit /b 1\n'
    'if "%1"=="--listen" (\n'
    f'  "{node}" "{mock}" %2\n'
    '  exit /b\n'
    ')\n'
    'shift\n'
    'goto find_listen\n',
    encoding="utf-8",
)
provider = os.environ.get("SUPERHIGH_GPUI_CARD_PROVIDER", "codex")
if provider not in ("claude", "codex"):
    raise ValueError(f"Unknown offline fixture provider: {provider}")
identifier = str(uuid.uuid4())
title = {"claude": "C1", "codex": "C2"}[provider]
directory = data / "agent-hosts" / identifier
directory.mkdir(parents=True)
spec = {
    "session": {
        "id": identifier, "title": title, "providerKind": provider,
        "cwd": str(workspace), "readOnly": False,
    },
    "workspace_id": "plugin-card-test", "project": str(workspace),
    "cwd": str(workspace), "env": {}, "initial_input": None,
    "native_session_id": None, "data_dir": str(data),
    "launch": {
        "program": "cmd.exe" if provider == "codex" else sys.executable,
        "args": ["/d", "/s", "/c", "call", str(launcher)] if provider == "codex"
        else ["-u", "-c", "import time; time.sleep(180)"],
        "title": title, "path_env": None, "superhigh_cli_path": str(helper),
    },
}
subprocess.run(
    [sys.executable, str(controller), "--controller", str(helper), str(directory)],
    input=json.dumps(spec).encode(), check=True, timeout=40,
    creationflags=subprocess.CREATE_NO_WINDOW,
)
