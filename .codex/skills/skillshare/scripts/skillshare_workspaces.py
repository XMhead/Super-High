"""Read SuperHigh history and identify only evidenced Skillshare ownership."""
import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path


PROJECT_TARGETS = (".codex/skills", ".agents/skills", ".claude/skills", ".cursor/skills",
                   ".codebuddy/skills", ".gemini/skills", ".grok/skills", ".opencode/skills",
                   ".dsh/skills", ".kimi-code/skills", ".github/skills", ".superhigh/skills",
                   ".pi/skills", ".omp/skills", "skills", ".hermes/skills",
                   ".minimax/skills", ".zcode/skills")
INIT_TARGETS = {"codex": ".codex/skills", "claude": ".claude/skills",
                "opencode": ".opencode/skills", "dsh": ".dsh/skills"}


def project_config(workspace):
    for directory in (".skillshare", "skillshare"):
        config = workspace / directory / "config.yaml"
        if config.is_file():
            return config
    return None


def history_pages(run=None):
    if run is None:
        executable = os.environ.get("SUPERHIGH_CLI") or shutil.which("superhigh-cli")
        if not executable:
            raise RuntimeError("找不到 superhigh-cli，无法读取 SuperHigh 历史工作区。")

        def run(offset):
            result = subprocess.run([executable, "workspace", "list", "--limit", "100",
                                     "--offset", str(offset), "--json"], capture_output=True,
                                    text=True, encoding="utf-8", errors="replace", timeout=90,
                                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if result.returncode:
                raise RuntimeError((result.stderr or result.stdout).strip()[-1500:])
            return json.loads(result.stdout.lstrip("\ufeff"))
    items, seen, offset = [], set(), 0
    while True:
        page = run(offset)
        if page.get("ok") is False or not isinstance(page.get("items"), list):
            raise RuntimeError("SuperHigh 历史工作区返回格式异常。")
        rows = page["items"]
        before = len(seen)
        for item in rows:
            path = item.get("path")
            if not isinstance(path, str) or not Path(path).is_absolute():
                raise RuntimeError("SuperHigh 返回了无效的工作区路径。")
            key = os.path.normcase(os.path.normpath(path))
            if key not in seen:
                seen.add(key)
                items.append(path)
        if not page.get("hasMore"):
            return items
        if not rows or len(seen) == before:
            raise RuntimeError("历史工作区分页未前进，已停止以避免遗漏。")
        offset += len(rows)


def _within(path, roots):
    return any(path == root or root in path.parents for root in roots)


def _checksum(directory):
    files = []
    for root, dirs, names in os.walk(directory, followlinks=False):
        base = Path(root)
        if any((base / name).is_symlink() or getattr(base / name, "is_junction", lambda: False)()
               for name in dirs + names):
            return None
        files.extend((base / name).relative_to(directory).as_posix() for name in names)
    digest = hashlib.sha256()
    for relative in sorted(files):
        digest.update(relative.encode("utf-8") + b"\0")
        digest.update((directory / relative).read_bytes())
        digest.update(b"\0")
    return digest.hexdigest()


def inspect_workspace(workspace, run_skillshare, global_source=None):
    workspace = Path(workspace)
    result = {"path": str(workspace), "exists": workspace.is_dir(), "owned": False,
              "configured": False, "config": None, "managed": [], "issues": []}
    if not result["exists"]:
        return result
    config = project_config(workspace)
    roots = [workspace / name / "skills" for name in (".skillshare", "skillshare")]
    targets = {workspace / target for target in PROJECT_TARGETS}
    if global_source:
        roots.append(Path(global_source))
    if config:
        result.update(configured=True, owned=True, config=str(config))
        try:
            state = run_skillshare(workspace, "status", "-p", "--json", json_result=True)
            source = state.get("source", {}).get("path")
            if source:
                roots.append(Path(source))
            targets.update(Path(target["path"]) for target in state.get("targets", []) if target.get("path"))
        except Exception as error:
            result["issues"].append(str(error))
    roots = [root.resolve() for root in roots if root.is_dir()]
    for target in sorted(targets):
        if not target.is_dir():
            continue
        try:
            candidates = [target] if target.is_symlink() or getattr(target, "is_junction", lambda: False)() else []
            candidates.extend(item for item in target.iterdir()
                              if item.is_symlink() or getattr(item, "is_junction", lambda: False)())
            for item in candidates:
                resolved = item.resolve()
                if _within(resolved, roots) and (item == target or (resolved / "SKILL.md").is_file()):
                    result["managed"].append({"kind": "link", "path": str(item), "source": str(resolved)})
            manifest = target / ".skillshare-manifest.json"
            if manifest.is_file() and not manifest.is_symlink():
                records = json.loads(manifest.read_text(encoding="utf-8-sig"))
                for name, checksum in records.get("managed", {}).items():
                    if (not name or name.startswith(".") or any(c in name for c in "/\\:")
                            or not isinstance(checksum, str) or len(checksum) != 64):
                        continue
                    item = target / name
                    if item.is_symlink() or getattr(item, "is_junction", lambda: False)() or not (item / "SKILL.md").is_file():
                        continue
                    modified = _checksum(item) != checksum
                    result["managed"].append({"kind": "copy", "path": str(item),
                                              "manifest": str(manifest), "modified": modified})
                    if modified:
                        result["issues"].append(f"受管副本已修改，保留待审查：{item}")
        except (OSError, ValueError, TypeError) as error:
            result["issues"].append(f"无法检查 {target}：{error}")
    result["owned"] = bool(config or result["managed"])
    return result


def history(run_skillshare):
    paths = history_pages()
    issues = []
    try:
        global_state = run_skillshare(Path.cwd(), "status", "-g", "--json", json_result=True)
        global_source = global_state.get("source", {}).get("path")
    except Exception as error:
        global_source = None
        issues.append("全局 Skillshare 源探测失败：" + str(error))
    workspaces = [inspect_workspace(path, run_skillshare, global_source) for path in paths]
    return {"ok": True, "historyComplete": True,
            "complete": not issues and not any(row["issues"] for row in workspaces),
            "issues": issues, "workspaces": workspaces}


def initialize(workspace, target_names):
    """Opt in without adopting, moving, overwriting or syncing local skills."""
    workspace = Path(workspace)
    if not workspace.is_absolute() or not workspace.is_dir():
        raise RuntimeError("初始化必须指定现存工作区的绝对路径。")
    if project_config(workspace):
        raise RuntimeError("该工作区已有 Skillshare 配置，请使用现有配置。")
    names = [name.strip() for name in target_names.split(",") if name.strip()]
    if not names or any(name not in INIT_TARGETS for name in names) or len(set(names)) != len(names):
        raise RuntimeError("targets 需为 codex、claude、opencode、dsh 中不重复的名称。")
    hidden = workspace / ".skillshare"
    if hidden.is_symlink() or getattr(hidden, "is_junction", lambda: False)():
        raise RuntimeError(".skillshare 为链接，不能隐式写入其目标。")
    source = hidden / "skills"
    if source.exists() or source.is_symlink():
        raise RuntimeError("已有 .skillshare/skills，请先核对技能源，不能自动接管。")
    hidden.mkdir(exist_ok=True)
    source.mkdir()
    config = hidden / "config.yaml"
    data = {"targets": [{"name": name, "skills": {"path": INIT_TARGETS[name], "mode": "merge"}} for name in names]}
    try:
        with config.open("x", encoding="utf-8", newline="\n") as stream:
            # JSON is a YAML subset; writing it avoids requiring PyYAML on recipients.
            stream.write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    except Exception:
        source.rmdir()
        raise
    return {"ok": True, "scope": "project", "configured": True, "workspace": str(workspace),
            "config": str(config), "source": str(source), "synced": False,
            "targets": names, "message": "已初始化空技能源；原有本地技能保留，尚未同步。"}
