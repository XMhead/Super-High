import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'

const [directory] = process.argv.slice(2)
assert.ok(directory, 'Provide the staged plugin directory')
const { window } = new JSDOM('', { pretendToBeVisual: true })
let scheduledTimeouts = 0
window.setTimeout = () => ++scheduledTimeouts
const balance = { ok: true, balance: 12.5, currency: 'USD', queriedAt: '2026-01-01T00:00:00Z' }
const report = {
  providers: {
    claude: { checks: [{ status: 'pass', label: '模型', value: 'Claude' }] },
    codex: { checks: [{ status: 'missing', label: '模型' }] },
  },
}

async function check(id, run, setup = () => {}) {
  const code = await readFile(join(directory, id, 'main.js'), 'utf8')
  const module = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
  const messages = []
  const commands = new Map()
  const ctx = {
    app: { host: 'gpui', plugin: { rootPath: '/fixture/' + id } },
    unsafe: { window, document: window.document },
    terminal: { activeProvider: () => null },
    ui: {
      registerCommand(command) {
        commands.set(command.id, command.run)
        return () => commands.delete(command.id)
      },
      toast: message => messages.push(message),
    },
    storage: new Map(),
    shell: { exec: async () => { throw new Error('Fixture shell not configured') } },
  }
  setup(ctx)
  const dispose = module.default(ctx)
  try {
    await run(ctx, commands, messages)
  } finally {
    dispose()
    assert.equal(commands.size, 0)
  }
}

try {
  await check('aizzzapi-balance', async (ctx, commands, messages) => {
    let calls = 0
    ctx.shell.exec = async command => {
      calls++
      assert.match(command, /query_balance\.py/)
      return { exitCode: 0, stdout: JSON.stringify(balance) }
    }
    await commands.get('refresh')()
    assert.match(messages.pop(), /AizzzAPI 额度：12.5 USD.*相信 AI 额度：12.5 USD/)
    window.document.dispatchEvent(new window.Event('visibilitychange'))
    assert.equal(calls, 2)
    assert.equal(scheduledTimeouts, 0)
  })
  await check('subagent-model-guard', async (ctx, commands, messages) => {
    ctx.shell.exec = async command => {
      assert.match(command, /inspect_config\.py/)
      return { exitCode: 0, stdout: JSON.stringify(report) }
    }
    await commands.get('check')()
    assert.match(messages.pop(), /claude：正确.*codex：1 项需处理/)
    ctx.terminal.activeProvider = () => 'codex'
    await commands.get('check')()
    assert.match(messages.pop(), /^codex：1 项需处理/)
    ctx.shell.exec = async () => ({ exitCode: 1, stdout: '' })
    await commands.get('check')()
    assert.match(messages.pop(), /模型配置：读取失败/)
  })
  const cards = new Map()
  const setup = ctx => {
    ctx.ui.publishCard = card => cards.set(card.id, card)
    ctx.shell.exec = async command => ({
      exitCode: 0,
      stdout: JSON.stringify(command.includes('query_balance.py') ? balance : report),
    })
  }
  await check('aizzzapi-balance', async (_, commands) => {
    await commands.get('refresh')()
    assert.equal(cards.get('aizzzapi').progress, 25)
    assert.equal(cards.get('xiangxinai').busy, false)
    assert.equal(scheduledTimeouts, 1)
  }, setup)
  cards.clear()
  await check('subagent-model-guard', async (_, commands) => {
    await commands.get('check')()
    assert.equal(cards.get('claude').status, '正确')
    assert.equal(cards.get('codex').status, '1 项需处理')
    assert.deepEqual(cards.get('codex').providers, ['codex'])
  }, setup)
} finally {
  window.close()
}
console.log('Two adapted plugin commands passed with isolated shell responses.')
