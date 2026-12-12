const BALANCE_BAR_MAX = 50
const REFRESH_INTERVAL = 300_000
const PROVIDERS = [
  { id: 'aizzzapi', title: 'AizzzAPI 额度', storageKey: 'lastBalance' },
  { id: 'xiangxinai', title: '相信 AI 额度', storageKey: 'lastXiangxinaiBalance' },
]
const AMOUNT_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 8 })
const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium', hour12: false })

export default function activate(ctx) {
  const { document: doc, window: win } = ctx.unsafe
  const structured = typeof ctx.ui.publishCard === "function"
  const native = ctx.app.host === 'gpui'
  const providers = PROVIDERS.map(provider => createCard(doc, provider, ctx.storage.get(provider.storageKey)))
  const scriptPath = `${ctx.app.plugin.rootPath.replace(/\\/g, '/')}/query_balance.py`
  let disposed = false
  let timer = null
  let pending = null
  let headerRefresh = null

  function render(provider) {
    const { card, list, value, bar, status, result, error, busy } = provider
    if (structured) {
      const currency = result?.currency === 'USD' ? '美元' : result?.currency === 'CNY' ? '元' : result?.currency
      const updated = result ? TIME_FORMAT.format(new Date(result.queriedAt)) : ''
      ctx.ui.publishCard({
        id: provider.id, placement: 'pet', title: provider.title, command: 'refresh', busy,
        status: error ? (updated ? '上次结果 · ' + updated + ' · ' + error : error)
          : busy ? '正在更新…' : updated ? '更新于 ' + updated : '暂时没有可显示的额度',
        rows: result ? [AMOUNT_FORMAT.format(result.balance) + '/' + BALANCE_BAR_MAX + ' ' + currency] : [],
        progress: result ? result.balance / BALANCE_BAR_MAX * 100 : undefined,
      })
      return
    }
    list.hidden = !result
    card.setAttribute('aria-busy', String(busy))
    card.dataset.state = error ? 'error' : busy ? 'loading' : result ? 'ready' : 'empty'
    if (result) {
      const currency = result.currency === 'USD' ? '美元' : result.currency === 'CNY' ? '元' : result.currency
      value.textContent = `${AMOUNT_FORMAT.format(result.balance)}/${BALANCE_BAR_MAX} ${currency}`
      bar.style.width = `${Math.max(0, Math.min(100, result.balance / BALANCE_BAR_MAX * 100))}%`
      const updated = TIME_FORMAT.format(new Date(result.queriedAt))
      status.textContent = error ? `上次结果 · ${updated} · ${error}` : busy ? '正在更新…' : `更新于 ${updated}`
      status.className = error ? 'superhigh-pet-refresh-error' : 'superhigh-pet-usage-reset'
    } else {
      status.textContent = busy ? '正在读取额度…' : error || '暂时没有可显示的额度'
      status.className = error && !busy ? 'superhigh-pet-error' : 'superhigh-pet-muted'
    }
  }

  async function refresh(provider) {
    provider.busy = true
    provider.error = ''
    render(provider)
    try {
      const response = await ctx.shell.exec(`python -B -X utf8 '${scriptPath.replace(/'/g, "''")}' ${provider.id}`)
      if (disposed) return
      if (response.exitCode !== 0) throw new Error('额度读取程序执行失败')
      const data = JSON.parse(response.stdout.replace(/^\uFEFF/, '').trim())
      if (!data.ok) throw new Error(data.error || '额度查询失败')
      if (!Number.isFinite(data.balance)) throw new Error('服务端未返回有效余额')
      if (!Number.isFinite(Date.parse(data.queriedAt))) throw new Error('额度查询时间无效')
      provider.result = data
      ctx.storage.set(provider.storageKey, data)
    } catch (cause) {
      if (!disposed) {
        provider.error = cause instanceof SyntaxError ? '额度读取结果无法解析' : cause instanceof Error ? cause.message : '额度查询失败'
      }
    } finally {
      provider.busy = false
      if (!disposed) render(provider)
    }
  }

  function clearTimer() {
    if (timer !== null) win.clearTimeout(timer)
    timer = null
  }

  function schedule() {
    clearTimer()
    if ((!native || structured) && !disposed && !doc.hidden) timer = win.setTimeout(check, REFRESH_INTERVAL)
  }

  function check() {
    if (disposed) return Promise.resolve()
    if (!pending) {
      clearTimer()
      pending = Promise.all(providers.map(refresh)).finally(() => {
        pending = null
        schedule()
      })
    }
    return pending
  }

  function needsRefresh() {
    return providers.some(({ result }) => !result || Date.now() - Date.parse(result.queriedAt) >= REFRESH_INTERVAL)
  }

  function restoreHeader() {
    if (headerRefresh?.title === '刷新全部额度') headerRefresh.title = '刷新官方额度'
    headerRefresh = null
  }

  function mount() {
    if (disposed) return
    const list = doc.querySelector('.superhigh-pet-panel-body > .script-tool-list')
    if (!list || providers[0].card.parentElement === list) return
    const official = list.querySelector('.superhigh-pet-official-card:not([data-balance-provider])')
    const gauge = official?.querySelector('.superhigh-pet-mode-label svg')
    for (const provider of providers) {
      if (gauge && !provider.label.querySelector('svg')) provider.label.prepend(gauge.cloneNode(true))
      render(provider)
    }
    const cards = providers.map(({ card }) => card)
    if (official) official.after(...cards)
    else list.prepend(...cards)

    restoreHeader()
    headerRefresh = list.closest('.superhigh-pet-panel')?.querySelector('.script-tools-titlebar button[title="刷新官方额度"]')
    if (headerRefresh) headerRefresh.title = '刷新全部额度'
    if (needsRefresh()) void check()
  }

  const clickHeaderRefresh = event => {
    const button = event.target?.closest?.('.superhigh-pet-panel .script-tools-titlebar button')
    if (button?.title === '刷新官方额度' || button?.title === '刷新全部额度') void check()
  }
  const visibility = () => {
    if (doc.hidden) clearTimer()
    else if (needsRefresh()) void check()
    else schedule()
  }
  const observer = new win.MutationObserver(records => {
    if (records.some(record => Array.from(record.addedNodes).some(node =>
      node.nodeType === 1 && (node.matches('.superhigh-pet, .superhigh-pet-panel') || node.querySelector('.superhigh-pet, .superhigh-pet-panel'))
    ))) mount()
  })
  const unregister = ctx.ui.registerCommand({
    id: 'refresh', title: '刷新管家渠道额度',
    run: async () => {
      await check()
      if (!native || disposed) return
      ctx.ui.toast(providers.map(({ title, result, error }) => {
        if (!result) return title + '：' + (error || '没有可用结果')
        const amount = AMOUNT_FORMAT.format(result.balance) + ' ' + result.currency
        return title + '：' + amount + (error ? '（上次结果，' + error + '）' : '')
      }).join(' · '))
    },
  })
  if (structured) {
    doc.addEventListener('visibilitychange', visibility)
    for (const provider of providers) render(provider)
    void check()
  } else if (!native) {
    doc.addEventListener('click', clickHeaderRefresh, true)
    doc.addEventListener('visibilitychange', visibility)
    observer.observe(doc.body, { childList: true, subtree: true })
    mount()
    void check()
  }
  return () => {
    disposed = true
    clearTimer()
    observer.disconnect()
    unregister()
    doc.removeEventListener('click', clickHeaderRefresh, true)
    doc.removeEventListener('visibilitychange', visibility)
    restoreHeader()
    for (const { card } of providers) card.remove()
  }
}

function createCard(doc, provider, cached) {
  const card = doc.createElement('article')
  card.className = 'script-tool-card superhigh-pet-official-card aizzzapi-balance-card'
  card.dataset.balanceProvider = provider.id
  card.setAttribute('aria-label', provider.title)
  card.innerHTML = `
    <div class="superhigh-pet-card-heading">
      <span class="superhigh-pet-mode-label"></span>
    </div>
    <div class="superhigh-pet-usage-list" aria-live="polite">
      <div class="superhigh-pet-usage-row">
        <div class="superhigh-pet-usage-summary">
          <span>余额</span>
          <strong></strong>
        </div>
        <div class="superhigh-pet-usage-track" aria-hidden="true"><span></span></div>
      </div>
    </div>
    <div></div>
  `
  const label = card.querySelector('.superhigh-pet-mode-label')
  label.textContent = provider.title
  return {
    ...provider,
    card,
    label,
    list: card.querySelector('.superhigh-pet-usage-list'),
    value: card.querySelector('strong'),
    bar: card.querySelector('.superhigh-pet-usage-track span'),
    status: card.lastElementChild,
    result: cached?.ok && Number.isFinite(cached.balance) && Number.isFinite(Date.parse(cached.queriedAt)) ? cached : null,
    error: '',
    busy: false,
  }
}
