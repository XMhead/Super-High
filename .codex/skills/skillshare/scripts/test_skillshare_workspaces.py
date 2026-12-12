import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from skillshare_workspaces import _checksum, history_pages, initialize, inspect_workspace


class OwnershipTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="superhigh-skillshare-test-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)

    def skill(self, relative):
        folder = self.root / relative
        folder.mkdir(parents=True)
        (folder / "SKILL.md").write_text("---\nname: demo\n---\n", encoding="utf-8")
        return folder

    def test_plain_codex_skills_are_not_owned(self):
        self.skill(".codex/skills/demo")
        cli = Mock(side_effect=AssertionError("Unconfigured project must not start skillshare"))
        result = inspect_workspace(self.root, cli)
        self.assertFalse(result["owned"])
        self.assertEqual(result["managed"], [])
        cli.assert_not_called()

    def test_link_must_point_to_a_skillshare_source(self):
        source = self.skill(".skillshare/skills/demo")
        foreign = self.skill("unrelated/demo")
        target = self.root / ".codex/skills"
        target.mkdir(parents=True)
        try:
            (target / "demo").symlink_to(source, target_is_directory=True)
            (target / "foreign").symlink_to(foreign, target_is_directory=True)
        except OSError as error:
            self.skipTest(str(error))
        result = inspect_workspace(self.root, Mock())
        self.assertTrue(result["owned"])
        self.assertEqual([row["path"] for row in result["managed"]], [str(target / "demo")])

    def test_copy_manifest_preserves_modified_copy_evidence(self):
        copy = self.skill(".codex/skills/demo")
        checksum = _checksum(copy)
        (copy.parent / ".skillshare-manifest.json").write_text(
            json.dumps({"managed": {"demo": checksum, "../escape": checksum}}), encoding="utf-8")
        result = inspect_workspace(self.root, Mock())
        self.assertTrue(result["owned"])
        self.assertFalse(result["managed"][0]["modified"])
        (copy / "SKILL.md").write_text("edited", encoding="utf-8")
        result = inspect_workspace(self.root, Mock())
        self.assertTrue(result["owned"])
        self.assertTrue(result["managed"][0]["modified"])
        self.assertEqual(len(result["managed"]), 1)
        self.assertEqual(len(result["issues"]), 1)

    def test_global_source_links_are_owned_but_system_skill_links_are_not(self):
        global_source = self.root / "global-skillshare/skills"
        source = self.skill("global-skillshare/skills/demo")
        builtin = self.skill("app-data/system-skills/builtin")
        workspace = self.root / "workspace"
        target = workspace / ".codex/skills"
        target.mkdir(parents=True)
        try:
            (target / "demo").symlink_to(source, target_is_directory=True)
            (target / "builtin").symlink_to(builtin, target_is_directory=True)
        except OSError as error:
            self.skipTest(str(error))
        result = inspect_workspace(workspace, Mock(), global_source)
        self.assertTrue(result["owned"])
        self.assertFalse(result["configured"])
        self.assertEqual([item["source"] for item in result["managed"]], [str(source)])

    def test_sync_never_registers_targets_or_initializes_project(self):
        from superhigh_skillshare import sync_cli
        with patch("superhigh_skillshare.run_cli", return_value="synced") as cli:
            sync_cli(self.root, ["--global"])
            cli.assert_called_once_with(self.root, "sync", "--global")
            cli.reset_mock()
            with self.assertRaises(RuntimeError):
                sync_cli(self.root, ["--project"])
            cli.assert_not_called()

    def test_history_reads_all_pages_and_rejects_stalled_pages(self):
        paths = [str(self.root / str(index)) for index in range(3)]
        pages = Mock(side_effect=[{"items": [{"path": paths[0]}, {"path": paths[1]}], "hasMore": True},
                                  {"items": [{"path": paths[2]}], "hasMore": False}])
        self.assertEqual(history_pages(pages), paths)
        self.assertEqual([call.args[0] for call in pages.call_args_list], [0, 2])
        stalled = Mock(return_value={"items": [{"path": paths[0]}], "hasMore": True})
        with self.assertRaises(RuntimeError):
            history_pages(stalled)

    def test_init_keeps_existing_skills_and_requires_empty_source(self):
        local = self.skill(".codex/skills/local")
        original = (local / "SKILL.md").read_bytes()
        result = initialize(self.root, "codex,dsh")
        self.assertFalse(result["synced"])
        self.assertEqual((local / "SKILL.md").read_bytes(), original)
        self.assertEqual(list((self.root / ".skillshare/skills").iterdir()), [])
        with self.assertRaises(RuntimeError):
            initialize(self.root, "codex,dsh")

    def test_initialized_config_is_read_by_installed_skillshare(self):
        from superhigh_skillshare import run_cli
        try:
            initialize(self.root, "codex,dsh")
            result = run_cli(self.root, "status", "-p", "--json", json_result=True)
        except RuntimeError as error:
            if "找不到 skillshare" in str(error):
                self.skipTest(str(error))
            raise
        self.assertEqual(Path(result["source"]["path"]), self.root / ".skillshare/skills")
        self.assertEqual({target["name"] for target in result["targets"]}, {"codex", "dsh"})


if __name__ == "__main__":
    unittest.main()
