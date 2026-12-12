import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { audit, isPersonalPath } from './audit-portable-skills.mjs'

test('personal roots fail while portable OS paths and documented placeholders remain usable', () => {
  const disk = `${'D'}:/`
  assert.equal(isPersonalPath(`${disk}private-project/scripts/run.py`, 'scripts/run.py'), true)
  assert.equal(isPersonalPath(`${'C'}:\\Users\\owner\\.codex\\skills`, 'SKILL.md'), true)
  assert.equal(isPersonalPath(`${'/home'}/owner/.codex/skills`, 'SKILL.md'), true)
  assert.equal(isPersonalPath(`${'C'}:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`, 'scripts/browser.mjs'), false)
  assert.equal(isPersonalPath(`${disk}<workspace>/scripts/run.py`, 'SKILL.md'), false)
  assert.equal(isPersonalPath(`${'C'}:/Users/<username>/.codex/skills`, 'SKILL.md'), false)
  assert.equal(isPersonalPath(`${disk}fixtures/project/skill`, 'scripts/example.test.mjs'), false)
  assert.equal(isPersonalPath(`${disk}private-project/skill`, 'scripts/example.test.mjs'), true)
  assert.equal(isPersonalPath(`${disk}Users/owner/fixtures/skill`, 'scripts/example.test.mjs'), true)
  assert.equal(isPersonalPath(`${disk}fixtures/project/skill`, 'scripts/example.mjs'), true)
  assert.equal(isPersonalPath(`${disk}workspace/fixture.rs`, 'assets/benchmark.ts', ['assets/benchmark.ts']), false)
  assert.equal(isPersonalPath(`${disk}private-project/skill`, 'assets/benchmark.ts', ['assets/benchmark.ts']), true)
})

test('scans hidden skill directories without exposing matched content and rejects escaped roots', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portable-skills-test-'))
  try {
    const directory = path.join(root, '.codex/skills/demo')
    fs.mkdirSync(directory, { recursive: true })
    const privatePath = `${'D'}:/private-workspace/scripts/tool.py`
    fs.writeFileSync(path.join(directory, 'SKILL.md'), `tool: "${privatePath}"\n${'C'}:/Program Files/Tool and ${privatePath}\n`)
    const result = audit(root, ['.codex/skills'])
    assert.equal(result.ok, false)
    assert.deepEqual(result.failures, [1, 2].map(line => ({ path: '.codex/skills/demo/SKILL.md', line, reason: 'personal-absolute-path' })))
    assert.equal(JSON.stringify(result).includes(privatePath), false)
    assert.throws(() => audit(root, ['../other']), /inside/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
