export default function activate(ctx) {
  const { store, document: doc, window: win } = ctx.unsafe
  const structured = typeof ctx.ui.publishCard === "function"
  const native = ctx.app.host === 'gpui'
  const activeProvider = () => ctx.terminal
    ? ctx.terminal.activeProvider()
    : (store.activeCliTerminalSession ?? store.activeCliSession)?.providerKind
  let disposed = false, busy = false, report = null, error = '', expanded = false
  let renderedProvider, renderQueued = false
  const root = doc.createElement('section')
  root.className = 'subagent-model-guard'
  root.setAttribute('aria-label', '子 Agent 模型配置检测')
  const bar = doc.createElement('div')
  bar.className = 'smg-bar'
  const summary = doc.createElement('button')
  summary.type = 'button'
  summary.className = 'smg-summary'
  const refresh = doc.createElement('button')
  refresh.type = 'button'
  refresh.textContent = '检测'
  refresh.title = '读取 Claude settings.json 和 Codex config.toml'
  const detail = doc.createElement('div')
  detail.className = 'smg-detail'
  bar.append(summary, refresh)
  root.append(bar, detail)
  function text(tag, value, className) {
    const node = doc.createElement(tag)
    node.textContent = value
    if (className) node.className = className
    return node
  }
  function render() {
    if (disposed) return
    if (structured) {
      for (const provider of ['claude', 'codex']) {
        const result = report?.providers?.[provider]
        const checks = result?.checks || []
        const problems = checks.filter(item => item.status !== 'pass').length
        ctx.ui.publishCard({
          id: provider, placement: 'terminal', title: '子 Agent 模型配置检测',
          command: 'check', providers: [provider], busy,
          status: error ? '读取失败（' + error + '）' : busy ? '正在读取…'
            : result?.error || (result ? (problems ? problems + ' 项需处理' : '正确') : '无法确认'),
          rows: result ? [result.path, ...checks.map(item =>
            item.label + ' · ' + item.field + ' · ' + (item.value || '未指定') + ' · ' + item.expected),
            ...(provider === 'claude' ? ['强制 subagent 模型：' + (result.forceSubagentModel ? '已启用' : '未启用')] : []),
          ].filter(Boolean) : [],
        })
      }
      return
    }
    if (native) return
    const panel = doc.querySelector('.cli-terminal-panel:not(.team-terminal-panel)')
    const body = panel?.querySelector('.terminal-body')
    if (body && root.parentElement !== panel) panel.insertBefore(root, body)
    const provider = activeProvider()
    renderedProvider = provider
    root.hidden = !['claude', 'codex'].includes(provider)
    refresh.disabled = busy
    summary.setAttribute('aria-expanded', String(expanded))
    detail.hidden = !expanded
    const result = report?.providers?.[provider]
    const checks = result?.checks || []
    const problems = checks.filter(check => check.status !== 'pass').length
    summary.textContent = error ? `模型配置：读取失败（${error}）` : !result ? '模型配置：正在读取…' : result.error ? `模型配置：无法确认（${result.error}）` : `模型配置：${problems ? `${problems} 项需处理` : '正确'} · ${checks.map(check => check.value || '未指定').join(' / ')}`
    root.dataset.status = error || result?.error ? 'unknown' : problems ? 'warning' : 'ok'
    detail.replaceChildren()
    if (!expanded) return
    if (!result) { detail.append(text('p', summary.textContent)); return }
    detail.append(text('p', result.path, 'smg-source'))
    if (result.error) { detail.append(text('p', result.error, 'smg-warning')); return }
    for (const check of checks) {
      const row = text('div', '', `smg-row smg-${check.status}`)
      row.append(text('strong', check.status === 'pass' ? '正确' : check.status === 'missing' ? '未指定' : '配置错误'), text('span', `${check.label} · ${check.field}`), text('code', check.value || '未指定'), text('span', check.expected))
      detail.append(row)
    }
    if (provider === 'claude') detail.append(text('p', `强制 subagent 模型：${result.forceSubagentModel ? '已启用' : '未启用'}`))
  }
  async function check() {
    if (disposed || busy) return
    busy = true
    render()
    try {
      const script = `${ctx.app.plugin.rootPath.replace(/\\/g, '/')}/inspect_config.py`
      const response = await ctx.shell.exec(`python -B -X utf8 '${script.replace(/'/g, "''")}'`)
      if (disposed) return
      if (response.exitCode !== 0) throw new Error('配置读取程序执行失败，请确认 Python 3.11 或以上可用')
      report = JSON.parse(response.stdout.replace(/^\uFEFF/, '').trim())
      error = ''
      ctx.storage.set('lastReport', report)
    } catch (cause) {
      if (!disposed) {
        report = null
        error = cause instanceof Error ? cause.message : String(cause)
        ctx.storage.set('lastReport', { error })
      }
    } finally {
      busy = false
      if (!disposed) render()
    }
  }
  const toggle = () => { expanded = !expanded; render() }
  const refreshNow = () => { void check() }
  summary.addEventListener('click', toggle)
  refresh.addEventListener('click', refreshNow)
  const unsubscribe = (native || structured) ? () => {} : store.$onAction(({ after }) => {
    after(() => {
      if (disposed || renderQueued) return
      if (root.isConnected && activeProvider() === renderedProvider) return
      renderQueued = true
      win.queueMicrotask(() => {
        renderQueued = false
        if (!disposed) render()
      })
    })
  }, true)
  const unregister = ctx.ui.registerCommand({
    id: 'check', title: '检测子 Agent 模型配置',
    run: async () => {
      expanded = true
      await check()
      if (disposed) return
      if (!native) return render()
      const provider = activeProvider()
      if (error) return ctx.ui.toast('模型配置：读取失败（' + error + '）')
      const kinds = ['claude', 'codex'].includes(provider) ? [provider] : ['claude', 'codex']
      const messages = kinds.map(kind => {
        const result = report?.providers?.[kind]
        if (!result || result.error) return kind + '：' + (result?.error || '无法确认')
        const checks = result.checks || []
        const problems = checks.filter(item => item.status !== 'pass').length
        const values = checks.map(item => item.label + ' ' + (item.value || '未指定'))
        return kind + '：' + (problems ? problems + ' 项需处理' : '正确') + ' · ' + values.join(' / ')
      })
      ctx.ui.toast(messages.join('  |  '))
    },
  })
  const timer = native && !structured ? null : win.setInterval(() => { void check() }, 30000)
  if (!native || structured) void check()
  return () => {
    disposed = true
    win.clearInterval(timer)
    unsubscribe()
    unregister()
    summary.removeEventListener('click', toggle)
    refresh.removeEventListener('click', refreshNow)
    root.remove()
  }
}
