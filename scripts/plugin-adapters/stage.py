"""Create new project or isolated GPUI plugin copies from checked upstream packages."""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

PLUGINS = ("aizzzapi-balance", "subagent-model-guard")


def stage(source, target):
    here = Path(__file__).resolve().parent
    source, target = source.resolve(), target.resolve()
    if source == target or source in target.parents:
        raise ValueError("Choose a separate plugin destination")
    for name in PLUGINS:
        if (target / name).exists():
            raise ValueError(f"Destination already exists: {target / name}")
    target.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".prepare-", dir=target) as work:
        work = Path(work)
        for name in PLUGINS:
            original = source / name
            manifest = json.loads((original / "plugin.json").read_text(encoding="utf-8-sig"))
            if (manifest["id"], manifest["version"], manifest["main"]) != (name, "1.1.0", "main.js"):
                raise ValueError(f"Unsupported upstream manifest: {original}")
            copy = work / name
            shutil.copytree(original, copy, ignore=shutil.ignore_patterns(".git", "__pycache__"))
            entry = copy / "main.js"
            entry.write_bytes(entry.read_bytes().replace(b"\r\n", b"\n"))
            patch = (here / f"{name}.patch").read_bytes().replace(b"\r\n", b"\n")
            subprocess.run(["git", "apply", "--check", "-"], cwd=work, input=patch, check=True)
            subprocess.run(["git", "apply", "-"], cwd=work, input=patch, check=True)
            embedded = (here / f"{name}.js").read_bytes().replace(b"\r\n", b"\n")
            if entry.read_bytes().replace(b"\r\n", b"\n") != embedded:
                raise ValueError(f"Embedded adapter does not match patched upstream: {name}")
        for name in PLUGINS:
            (work / name).rename(target / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Upstream plugins directory")
    parser.add_argument("target", type=Path, help="Separate directory for new adapted copies")
    args = parser.parse_args()
    stage(args.source, args.target)
