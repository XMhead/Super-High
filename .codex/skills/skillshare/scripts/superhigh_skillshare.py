import argparse
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from skillshare_workspaces import history, initialize, project_config


def run_cli(workspace, *args, json_result=False):
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    executable = shutil.which("skillshare")
    fallback = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "skillshare" / "skillshare.exe"
    if not executable and fallback.is_file():
        executable = str(fallback)
    if not executable:
        raise RuntimeError("找不到 skillshare 命令，请检查安装和 PATH。")
    try:
        result = subprocess.run(
            [executable, *args],
            cwd=str(workspace),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=flags,
            timeout=90,
        )
    except FileNotFoundError as exc:
        raise RuntimeError("找不到 skillshare 命令，请检查安装和 PATH。") from exc
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("skillshare 执行超时，请检查当前同步状态。") from exc
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()
        raise RuntimeError(detail[-2500:] or f"skillshare 执行失败（{result.returncode}）。")
    if json_result:
        try:
            return json.loads(result.stdout.lstrip("\ufeff"))
        except json.JSONDecodeError as exc:
            raise RuntimeError("skillshare 返回了无法识别的结果。") from exc
    return result.stdout.strip()


def option(scope):
    return "-g" if scope == "global" else "-p"


def sync_cli(workspace, args):
    project_requested = "--project" in args or "-p" in args
    configured_project = project_config(workspace) is not None
    if project_requested and not configured_project:
        raise RuntimeError("当前工作区未配置 Skillshare；先显式 init，不能在同步时交互初始化。")
    print(run_cli(workspace, "sync", *args))


def list_skills(workspace, scope):
    result = run_cli(workspace, "list", option(scope), "--json", json_result=True)
    if not isinstance(result, list):
        raise RuntimeError("skillshare 技能列表格式异常。")
    return result


def description(source, relative):
    try:
        file = source.joinpath(*relative.replace("\\", "/").split("/"), "SKILL.md")
        with file.open("r", encoding="utf-8-sig") as stream:
            lines = [stream.readline() for _ in range(60)]
        if not lines or lines[0].strip() != "---":
            return ""
        for line in lines[1:]:
            if line.strip() == "---":
                break
            match = re.match(r"^description:\s*(.+?)\s*$", line)
            if match:
                value = match.group(1).strip().strip('"\'')
                return "" if value in {"|", ">", "|-", ">-"} else value[:400]
    except (OSError, UnicodeError, ValueError):
        pass
    return ""


def load_state(workspace, scope):
    if scope == "project" and project_config(workspace) is None:
        return {"ok": True, "scope": scope, "configured": False, "skills": [], "targets": [], "issues": []}
    arg = option(scope)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        status_job = pool.submit(run_cli, workspace, "status", arg, "--json", json_result=True)
        skills_job = pool.submit(list_skills, workspace, scope)
        diff_job = pool.submit(run_cli, workspace, "diff", arg, "--json", json_result=True)
        status, items, diff = status_job.result(), skills_job.result(), diff_job.result()
    source = Path(status.get("source", {}).get("path", ""))
    if not status.get("source", {}).get("exists"):
        raise RuntimeError("skillshare 技能源不存在，请检查对应范围的配置。")
    skills = []
    for item in items:
        relative = str(item.get("relPath") or item.get("name") or "")
        if not relative:
            continue
        skills.append({
            "name": item.get("name") or relative,
            "path": relative,
            "enabled": not bool(item.get("disabled")),
            "description": description(source, relative),
        })
    targets = [{
        "name": item.get("name", ""),
        "path": item.get("path", ""),
        "mode": item.get("mode", ""),
        "status": item.get("status", ""),
        "filtered": bool(item.get("include") or item.get("exclude")),
    } for item in status.get("targets", [])]
    disabled_names = {skill["name"] for skill in skills if not skill["enabled"]}
    disabled_names.update(skill["path"] for skill in skills if not skill["enabled"])
    issues = []
    for target in diff.get("targets", []):
        for item in target.get("items", []):
            if item.get("is_sync") or (item.get("reason") == "local only" and item.get("name") in disabled_names):
                issues.append({"target": target.get("name", ""), "skill": item.get("name", ""), "reason": item.get("reason", ""), "action": item.get("action", "")})
    return {
        "ok": True,
        "scope": scope,
        "configured": True,
        "source": str(source),
        "workspace": str(workspace),
        "skills": skills,
        "targets": targets,
        "issues": issues,
    }


def ensure_syncable(state):
    if not state.get("configured"):
        raise RuntimeError("当前工作区没有 .skillshare/config.yaml，不能管理项目技能。")
    linked = [target["name"] for target in state["targets"] if target["mode"] == "symlink"]
    if linked:
        raise RuntimeError("这些目标采用整目录链接，无法按技能禁用：" + "、".join(linked) + "。请先将它们改为 merge 模式。")


def snapshot(path):
    return path.read_bytes() if path.exists() else None


def restore(path, data):
    if data is None:
        if path.exists():
            path.unlink()
    else:
        path.write_bytes(data)


def states(items):
    return {str(item.get("relPath") or item.get("name")): not bool(item.get("disabled")) for item in items}


def set_skill(workspace, scope, state, relative, enabled):
    ensure_syncable(state)
    relative = relative.replace("\\", "/")
    if not relative or any(part in {"", ".", ".."} for part in relative.split("/")) or re.search(r"[\x00-\x1f*?\[\]!]", relative) or ":" in relative:
        raise RuntimeError("技能路径不能安全地作为精确名称处理。")
    before = {item["path"]: item["enabled"] for item in state["skills"]}
    if relative not in before:
        raise RuntimeError("技能列表已变化，请刷新后重试。")
    ignore = Path(state["source"]) / ".skillignore"
    original = snapshot(ignore)
    try:
        if before[relative] != enabled:
            run_cli(workspace, "enable" if enabled else "disable", relative, option(scope))
            after = states(list_skills(workspace, scope))
            if enabled and not after.get(relative, False):
                contents = ignore.read_bytes() if ignore.exists() else b""
                separator = b"" if not contents or contents.endswith((b"\n", b"\r")) else b"\n"
                ignore.write_bytes(contents + separator + ("!/" + relative + "\n").encode("utf-8"))
                after = states(list_skills(workspace, scope))
            if set(after) != set(before) or after.get(relative) != enabled or any(after[key] != value for key, value in before.items() if key != relative):
                raise RuntimeError("现有忽略规则无法安全地单独切换此技能，请检查 .skillignore。")
    except Exception:
        restore(ignore, original)
        raise
    try:
        sync = run_cli(workspace, "sync", option(scope), "--json", json_result=True)
    except Exception as exc:
        raise RuntimeError("技能状态已保存，但同步未完成：" + str(exc)) from exc
    state = load_state(workspace, scope)
    state["sync"] = {key: sync.get(key, 0) for key in ("linked", "pruned", "updated", "local")}
    return state


def main():
    workspace = Path.cwd().resolve()
    if sys.argv[1:2] == ["--sync-cli"]:
        sync_cli(workspace, sys.argv[2:])
        return
    parser = argparse.ArgumentParser(description="管理 Skillshare 技能同步、历史工作区归属与显式初始化。")
    parser.add_argument("--operation", choices=("state", "set", "sync", "history", "init"), required=True)
    parser.add_argument("--scope", choices=("global", "project"))
    parser.add_argument("--workspace", help="精确工作区绝对路径；init 必填，其他操作默认当前目录。")
    parser.add_argument("--targets", default="codex,claude,opencode", help="init 的 merge 目标，用逗号分隔；DSH 需显式选择。")
    parser.add_argument("--skill", default="")
    parser.add_argument("--enabled", choices=("true", "false"))
    args = parser.parse_args()
    if args.operation == "history":
        if args.workspace or args.scope:
            parser.error("history 读取全部历史工作区，不接受 workspace 或 scope。")
        print(json.dumps(history(run_cli), ensure_ascii=False))
        return
    if args.workspace:
        workspace = Path(args.workspace).expanduser()
        if not workspace.is_absolute():
            parser.error("workspace 必须为绝对路径。")
        workspace = workspace.resolve()
    if args.operation == "init":
        if not args.workspace or args.scope not in (None, "project"):
            parser.error("init 需要显式 workspace，且仅适用于 project。")
        print(json.dumps(initialize(workspace, args.targets), ensure_ascii=False))
        return
    if args.scope is None:
        parser.error("state、set 和 sync 需要 scope。")
    if not workspace.is_dir():
        raise RuntimeError("当前工作区不存在。")
    state = load_state(workspace, args.scope)
    if args.operation == "set":
        if not args.skill or args.enabled is None:
            raise RuntimeError("切换技能需要指定 skill 和 enabled。")
        state = set_skill(workspace, args.scope, state, args.skill, args.enabled == "true")
    elif args.operation == "sync":
        ensure_syncable(state)
        sync = run_cli(workspace, "sync", option(args.scope), "--json", json_result=True)
        state = load_state(workspace, args.scope)
        state["sync"] = {key: sync.get(key, 0) for key in ("linked", "pruned", "updated", "local")}
    print(json.dumps(state, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        sys.exit(1)
