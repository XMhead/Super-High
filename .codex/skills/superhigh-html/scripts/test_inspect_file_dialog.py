"""Exercise native Windows file dialogs owned by isolated PowerShell fixtures."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name('inspect-file-dialog.ps1')
TMP_ROOT = None
ENGINE = None


@unittest.skipUnless(os.name == 'nt', 'Windows UIAutomation required')
class FileDialogTests(unittest.TestCase):
    def inspect(self, pid, *args):
        if ENGINE:
            options = dict(pid=pid)
            mapping = {'-ExpectedDirectory': 'expected_directory', '-TimeoutSeconds': 'timeout', '-SelectPathsJson': 'select_paths'}
            index = 0
            while index < len(args):
                if args[index] == '-Cancel':
                    options['cancel'] = True
                    index += 1
                else:
                    key = mapping[args[index]]
                    value = args[index + 1]
                    options[key] = int(value) if key == 'timeout' else json.loads(value) if key == 'select_paths' else value
                    index += 2
            run = subprocess.run([sys.executable, '-B', str(ENGINE), 'call', '--skill', str(SCRIPT.parent.parent),
                                  '--workspace', str(Path.cwd()), '--name', 'native_file_dialog_inspect',
                                  '--args-json', json.dumps(options)], capture_output=True, encoding='utf-8', timeout=25,
                                 creationflags=subprocess.CREATE_NO_WINDOW)
            response = json.loads(run.stdout)
            self.assertIn('result', response, response)
            return run.returncode, response['result']['stdout']
        run = subprocess.run(['pwsh', '-NoProfile', '-File', str(SCRIPT), '-ProcessId', str(pid), *args],
                             capture_output=True, encoding='utf-8', timeout=25, creationflags=subprocess.CREATE_NO_WINDOW)
        return run.returncode, json.loads(run.stdout)

    def fixture(self, root, save=False):
        # Only this test process owns the dialog. No application state is touched.
        self.assertTrue(root.resolve().is_relative_to(TMP_ROOT.resolve()), root)
        directory = str(root).replace("'", "''")
        kind = 'SaveFileDialog' if save else 'OpenFileDialog'
        multiple = '' if save else '$dialog.Multiselect = $true; '
        source = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " \
                 "Add-Type -AssemblyName System.Windows.Forms; " \
                 f"$dialog = New-Object System.Windows.Forms.{kind}; " \
                 f"$dialog.InitialDirectory = '{directory}'; " \
                 + multiple + "try { $answer = $dialog.ShowDialog(); " \
                 "if ($answer.ToString() -eq 'OK') { @{ result = 'OK'; files = @($dialog.FileNames) } | ConvertTo-Json -Compress } " \
                 "else { $answer.ToString() } } finally { $dialog.Dispose() }"
        fixture = subprocess.Popen(['powershell', '-NoProfile', '-STA', '-Command', source],
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   creationflags=subprocess.CREATE_NO_WINDOW)
        self.addCleanup(self.close_fixture, fixture)
        return fixture

    @staticmethod
    def close_fixture(fixture):
        if fixture.poll() is None:
            fixture.kill()
        fixture.communicate(timeout=5)

    def test_reads_without_closing_then_cancels_the_button(self):
        with tempfile.TemporaryDirectory(dir=TMP_ROOT, prefix='native-dialog-') as folder:
            root = Path(folder) / 'Folder with spaces'
            root.mkdir()
            for name in ('child-a', 'child-b', 'child-c'):
                (root / name).mkdir()
            fixture = self.fixture(root)
            code, snapshot = self.inspect(fixture.pid, '-ExpectedDirectory', root.as_posix())
            self.assertEqual((code, snapshot['ok'], snapshot['directoryMatches']), (0, True, True), snapshot)
            self.assertFalse(snapshot['cancelled'])
            self.assertIsNone(fixture.poll())
            code, snapshot = self.inspect(fixture.pid, '-ExpectedDirectory', root.as_posix(), '-Cancel')
            self.assertEqual((code, snapshot['cancelled'], snapshot['closed']), (0, True, True), snapshot)
            stdout, stderr = fixture.communicate(timeout=5)
            self.assertEqual(fixture.returncode, 0, stderr)
            self.assertEqual(stdout.decode().strip(), 'Cancel')

    def test_mismatched_directory_fails_and_explicit_cancel_still_closes(self):
        with tempfile.TemporaryDirectory(dir=TMP_ROOT, prefix='native-dialog-') as folder:
            root = Path(folder)
            fixture = self.fixture(root)
            code, snapshot = self.inspect(fixture.pid, '-ExpectedDirectory', str(root / 'other'), '-Cancel')
            if fixture.poll() is not None:
                stdout, stderr = fixture.communicate(timeout=5)
                self.assertEqual(fixture.returncode, 0, (stdout, stderr))
            self.assertEqual((code, snapshot['directoryMatches'], snapshot['closed']), (1, False, True), snapshot)
            fixture.communicate(timeout=5)

    def test_missing_dialog_fails_without_action(self):
        code, snapshot = self.inspect(os.getpid(), '-TimeoutSeconds', '1')
        self.assertEqual(code, 1)
        self.assertFalse(snapshot['cancelled'])
        self.assertIsNone(snapshot['directory'])

    def test_submits_multiple_files_with_spaces_and_unicode_once(self):
        with tempfile.TemporaryDirectory(dir=TMP_ROOT, prefix='native-select-') as folder:
            root = Path(folder) / 'Folder with spaces'
            root.mkdir()
            paths = [root / 'config 配置.yml', root / 'report notes.txt']
            for path in paths:
                path.write_text('fixture', encoding='utf-8')
            fixture = self.fixture(root)
            code, snapshot = self.inspect(fixture.pid, '-ExpectedDirectory', str(root),
                                          '-SelectPathsJson', json.dumps([str(path) for path in [*paths, paths[0]]]))
            self.assertEqual((code, snapshot['ok'], snapshot['submittedCount'], snapshot['closed']), (0, True, 2, True), snapshot)
            stdout, stderr = fixture.communicate(timeout=5)
            self.assertEqual(fixture.returncode, 0, stderr)
            selected = json.loads(stdout.decode('utf-8-sig'))
            self.assertEqual(selected['result'], 'OK')
            self.assertEqual({Path(path) for path in selected['files']}, set(paths))

    def test_submits_one_file_as_an_array(self):
        with tempfile.TemporaryDirectory(dir=TMP_ROOT, prefix='native-single-') as folder:
            root = Path(folder)
            path = root / 'one.txt'
            path.write_text('fixture')
            fixture = self.fixture(root)
            code, snapshot = self.inspect(fixture.pid, '-ExpectedDirectory', str(root), '-SelectPathsJson', json.dumps([str(path)]))
            self.assertEqual((code, snapshot['submittedCount'], snapshot['closed']), (0, 1, True), snapshot)
            stdout, stderr = fixture.communicate(timeout=5)
            self.assertEqual(fixture.returncode, 0, stderr)
            self.assertEqual([Path(value) for value in json.loads(stdout.decode('utf-8-sig'))['files']], [path])

    def test_mismatched_directory_blocks_selection_and_leaves_dialog_open(self):
        with tempfile.TemporaryDirectory(dir=TMP_ROOT, prefix='native-wrong-dir-') as folder:
            root = Path(folder)
            path = root / 'one.txt'
            path.write_text('fixture')
            fixture = self.fixture(root)
            code, snapshot = self.inspect(fixture.pid, '-ExpectedDirectory', str(root / 'other'), '-SelectPathsJson', json.dumps([str(path)]))
            self.assertEqual((code, snapshot['directoryMatches'], snapshot['submittedCount'], snapshot['closed']), (1, False, 0, False), snapshot)
            self.assertIsNone(fixture.poll())
            self.inspect(fixture.pid, '-Cancel')

    def test_save_dialog_is_not_used_for_file_selection(self):
        with tempfile.TemporaryDirectory(dir=TMP_ROOT, prefix='native-save-') as folder:
            root = Path(folder)
            path = root / 'keep.txt'
            path.write_text('unchanged')
            fixture = self.fixture(root, save=True)
            code, snapshot = self.inspect(fixture.pid, '-TimeoutSeconds', '1', '-SelectPathsJson', json.dumps([str(path)]))
            self.assertEqual((code, snapshot['submittedCount'], snapshot['closed']), (1, 0, False), snapshot)
            self.assertIsNone(fixture.poll())
            self.assertEqual(path.read_text(), 'unchanged')
            self.inspect(fixture.pid, '-Cancel')

    def test_rejects_invalid_selection_arguments_before_dialog_action(self):
        for paths in ([], 'not an array', ['relative.txt']):
            if ENGINE and (not isinstance(paths, list) or not paths):
                continue  # The engine rejects type/min_items before starting the script.
            code, snapshot = self.inspect(os.getpid(), '-SelectPathsJson', json.dumps(paths))
            self.assertEqual((code, snapshot['submittedCount']), (1, 0), snapshot)
        code, snapshot = self.inspect(os.getpid(), '-Cancel', '-SelectPathsJson', json.dumps([str(SCRIPT)]))
        self.assertEqual((code, snapshot['cancelled'], snapshot['submittedCount']), (1, False, 0), snapshot)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tmp-root', type=Path, required=True)
    parser.add_argument('--engine', type=Path, help='Also exercise the registered skill-engine method instead of direct invocation.')
    args, remaining = parser.parse_known_args()
    TMP_ROOT = args.tmp_root.resolve()
    ENGINE = args.engine.resolve() if args.engine else None
    TMP_ROOT.mkdir(parents=True, exist_ok=True)
    unittest.main(argv=[__file__, *remaining])
