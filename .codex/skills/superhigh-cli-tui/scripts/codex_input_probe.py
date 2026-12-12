"""Measure submission through Windows ConPTY using an isolated real Codex session."""

import argparse
import json
from pathlib import Path
import socket
import subprocess
import time
import uuid


def native_messages(home):
    for rollout in (home / 'sessions').glob('**/*.jsonl'):
        typed = []
        legacy = []
        for line in rollout.read_text(encoding='utf-8', errors='replace').splitlines():
            try:
                event = json.loads(line)
            except json.JSONDecodeError:
                continue
            payload = event.get('payload', {})
            if event.get('type') != 'event_msg':
                continue
            # Codex 0.174 records input as a completed UserMessage item.
            if payload.get('type') == 'item_completed':
                item = payload.get('item', {})
                if item.get('type') == 'UserMessage':
                    typed.append(''.join(part['text'] for part in item['content'] if part.get('type') == 'text'))
            elif payload.get('type') == 'user_message' and isinstance(payload.get('message'), str):
                legacy.append(payload['message'])
        yield from typed or legacy


def record_submission(host, record, home, prompt, args):
    paste = '\x1b[200~' + prompt + '\x1b[201~'
    client_id = str(uuid.uuid4()) if args.strategy == 'native-rpc' else None
    start = time.monotonic()
    if client_id:
        receipt = host.rpc(record, 'codex_chat_action', kind='send', clientId=client_id, text=prompt)
        if receipt['state'] != 'accepted':
            raise RuntimeError(f'Native submission was not accepted: {receipt}')
    elif args.strategy == 'delayed-enter':
        host.rpc(record, 'input', input=paste)
        time.sleep(.25)
        host.rpc(record, 'input', input='\r')
    else:
        host.rpc(record, 'input', input=paste + '\x1b[F\r')
    written = time.monotonic()
    first_receipt = None
    deadline = start + args.timeout
    while time.monotonic() < deadline:
        if list(native_messages(home)):
            first_receipt = time.monotonic()
            # Count all submissions observed in the same window as the baseline.
            time.sleep(max(0, deadline - first_receipt))
            break
        time.sleep(.05)
    received = list(native_messages(home))
    result = {
        'strategy': args.strategy,
        'promptCharacters': len(prompt),
        'writeReturnedMs': round((written - start) * 1000),
        'firstNativeReceiptMs': round((first_receipt - start) * 1000) if first_receipt else None,
        'observationMs': round((time.monotonic() - start) * 1000),
        'nativeMessages': len(received),
        'exactMatches': received.count(prompt),
    }
    if client_id:
        page = host.rpc(record, 'chat_page', revision=None, limit=3, known={})
        messages = [
            item for turn in page['transcript']['turns'] if turn['id'] == receipt['turnId']
            for item in turn.get('userMessages', [])
        ]
        result['clientIdMatches'] = sum(item.get('clientId') == client_id and item['text'] == prompt for item in messages)
        result['nativeStatus'] = page['transcript']['codexRuntime']['status']
    return result


def run_probe(host, area, home, prompt, args):
    directory = area / 'host'
    directory.mkdir()
    session_id = str(uuid.uuid4())
    title = 'Codex input probe'
    spec = {
        'session': {'id': session_id, 'title': title, 'providerKind': 'codex',
                    'cwd': str(area), 'readOnly': False},
        'workspace_id': 'input-probe', 'project': str(area), 'cwd': str(area),
        'env': {'CODEX_HOME': str(home), 'NO_PROXY': '127.0.0.1'},
        'initial_input': None, 'native_session_id': None, 'data_dir': str(area / 'data'),
        'launch': {'program': str(args.codex.resolve()),
                   'args': ['--sandbox', 'read-only', '--ask-for-approval', 'never'],
                   'title': title, 'path_env': None, 'superhigh_cli_path': str(args.cli.resolve())},
    }
    worker = subprocess.Popen([str(args.cli.resolve()), '__agent-host', str(directory)],
                              stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    record = None
    try:
        worker.stdin.write(json.dumps(spec).encode())
        worker.stdin.close()
        host.wait_for(lambda: (directory / 'state.json').exists() or worker.poll() is not None, 20)
        if worker.poll() is not None:
            raise RuntimeError('Agent Host exited before publishing its state')
        record = json.loads((directory / 'state.json').read_text(encoding='utf-8'))
        if record['process'] != host.identity(worker.pid):
            raise RuntimeError('Agent Host process identity changed')
        host.wait_for(lambda: '›' in host.rpc(record, 'buffer')['buffer'], 20)
        result = record_submission(host, record, home, prompt, args)
    finally:
        owned = host.descendants(worker.pid)
        if worker.poll() is None and record and record['process'] == host.identity(worker.pid):
            host.rpc(record, 'terminate')
        elif worker.poll() is None:
            worker.terminate()
        worker.wait(timeout=20)
        for process in owned:
            host.wait_for(lambda: host.identity(process['pid']) != process)
    result['ownedPids'] = [process['pid'] for process in owned]
    return result


def input_probe(argv, workspace, cli, codex, load_host):
    parser = argparse.ArgumentParser(prog='compare-codex-latency.py input', description=__doc__)
    parser.add_argument('--workdir', type=Path, required=True, help='New directory in the workspace .agent/tmp')
    parser.add_argument('--cli', type=Path, default=cli)
    parser.add_argument('--codex', type=Path, default=codex)
    parser.add_argument('--strategy', choices=('end-before-enter', 'delayed-enter', 'native-rpc'), default='end-before-enter')
    parser.add_argument('--prompt-file', type=Path, help='UTF-8 fixture. Defaults to a mixed Chinese and English prompt.')
    parser.add_argument('--timeout', type=float, default=5, help='Native receipt observation window, in seconds.')
    args = parser.parse_args(argv)
    area = args.workdir.resolve()
    if area.exists() or (workspace / '.agent/tmp').resolve() not in area.parents:
        parser.error('workdir must be a new directory inside the workspace .agent/tmp')
    if not args.cli.is_file() or not args.codex.is_file() or not 0 < args.timeout <= 60:
        parser.error('requires both executables and a timeout between 0 and 60 seconds')
    prompt = args.prompt_file.read_text(encoding='utf-8-sig').strip() if args.prompt_file else (
        'Super High Codex PTY input probe ' + '中英混合文本 abcdefg ' * 24 + '结束'
    )
    if not prompt or any(ord(char) < 32 and char not in '\n\t' for char in prompt):
        parser.error('prompt must be nonempty plain text')
    home = area / 'home'
    home.mkdir(parents=True)
    # Reserve a loopback port with no listener. Inference fails locally after
    # Codex records the user message, without loading the user's credentials.
    with socket.socket() as port:
        port.bind(('127.0.0.1', 0))
        (home / 'config.toml').write_text(
            'model = "gpt-5.4"\nmodel_provider = "probe"\n'
            '[model_providers.probe]\nname = "Isolated input probe"\n'
            f'base_url = "http://127.0.0.1:{port.getsockname()[1]}/v1"\n'
            'wire_api = "responses"\nrequest_max_retries = 0\nstream_max_retries = 0\n',
            encoding='utf-8',
        )
        result = run_probe(load_host(), area, home, prompt, args)
    print(json.dumps(result))
    return 0
