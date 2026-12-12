param([switch]$Parity, [string]$Exe, [switch]$MarkdownReader, [switch]$PreviewNavigation, [switch]$HtmlKeyboardOnly, [switch]$FilePreviewKeys, [string[]]$FilePreviewKinds, [switch]$WebViewScroll, [int]$BackgroundDesktop, [switch]$Terminal, [switch]$TerminalSettings, [switch]$MultiTerminal, [switch]$Pet, [switch]$AccountAndUsage, [switch]$Channels, [switch]$AppSettings, [switch]$Tutorial, [switch]$Markdown, [switch]$AgentMenu, [switch]$Search, [switch]$Git, [switch]$Layout, [switch]$LegacyLayout, [switch]$LayoutParity, [switch]$Appearance, [switch]$Automation, [switch]$MobileHost, [switch]$MobilePreviews, [switch]$MobileNotices, [switch]$MobilePreferences, [switch]$Plugins, [switch]$PluginEditor, [switch]$DshEditor, [string]$DshPluginSource, [switch]$Workspaces, [switch]$SkipWorkspaceRestart, [switch]$Composer, [switch]$Chat, [switch]$PromptHistory, [switch]$ComposerAttachments, [switch]$ExternalAgent, [switch]$Memo, [switch]$ScriptTools, [switch]$ExtensionProjects, [switch]$Files, [switch]$Iui, [switch]$FileNavigation, [switch]$ExplorerMenus, [switch]$Html, [switch]$Media, [switch]$DesktopViewer, [switch]$EditorCommands, [switch]$EditorPicker, [switch]$EditorEncoding, [switch]$EditorSaving, [switch]$EditorFileActions, [string]$ChatWorkerHelper)

if ($HtmlKeyboardOnly -or $WebViewScroll -or $FilePreviewKeys) { $PreviewNavigation = $true }
$ErrorActionPreference = 'Stop'
$bbModelWorkspace = $env:SUPERHIGH_GPUI_BBMODEL_WORKSPACE
$bbModelFile = $env:SUPERHIGH_GPUI_BBMODEL_FILE
if ($bbModelWorkspace -or $bbModelFile) {
  if (!$bbModelWorkspace -or !$bbModelFile -or $BackgroundDesktop -lt 2) {
    throw 'BBModel verification requires both source paths and a background desktop.'
  }
}
if ($Parity) { $MarkdownReader = $true }
if ($MarkdownReader) { $Markdown = $true }
if ($BackgroundDesktop -and -not ($MarkdownReader -or $PreviewNavigation -or $LayoutParity -or $bbModelWorkspace)) { throw '-BackgroundDesktop requires -MarkdownReader, -PreviewNavigation, -LayoutParity or a BBModel test.' }
. (Join-Path $PSScriptRoot 'gpui-desktop.ps1')
if ($BackgroundDesktop) {
  if ($BackgroundDesktop -lt 2) { throw 'Use a dedicated test desktop; desktop 1 is reserved for the user.' }
  $destinationDesktop = Get-GpuiDesktopId $BackgroundDesktop
}
if ($ComposerAttachments) { $PromptHistory = $true }
if ($TerminalSettings) { $PromptHistory = $true }
if ($MobilePreviews) { $Iui = $true }
if ($DshEditor) { $PluginEditor = $true }
if ($DesktopViewer) { $Media = $true }
if ($PluginEditor) { $Plugins = $true }
if ($MobileNotices -or $MobilePreferences) { $MobileHost = $true }
if ($Layout -and $LegacyLayout) { throw '-Layout and -LegacyLayout require separate launches.' }
if (($Workspaces -or $Composer) -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or ($Workspaces -and $Composer))) { throw '-Workspaces and -Composer require separate launches.' }
if ($Chat -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or $Workspaces -or $Composer)) { throw '-Chat requires a separate launch.' }
if ($Memo -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or $Workspaces -or $Composer -or $Chat)) { throw '-Memo requires a separate launch.' }
if ($ScriptTools -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or $Workspaces -or $Composer -or $Chat -or $Memo)) { throw '-ScriptTools requires a separate launch.' }
if ($Files -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or $Workspaces -or $Composer -or $Chat -or $Memo -or $ScriptTools)) { throw '-Files requires a separate launch.' }
if ($Iui -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or $Workspaces -or $Composer -or $Chat -or $Memo -or $ScriptTools -or $Files)) { throw '-Iui requires a separate launch.' }
if ($Html -and ($Terminal -or $Markdown -or $AgentMenu -or $Search -or $Git -or $Layout -or $LegacyLayout -or $Appearance -or $Workspaces -or $Composer -or $Chat -or $Memo -or $ScriptTools -or $Files -or $Iui)) { throw '-Html requires a separate launch.' }
$root = Split-Path -Parent $PSScriptRoot
if (-not $Exe) { $Exe = Join-Path $root '.agent/tmp/gpui-build/target/debug/superhigh-gpui.exe' }
$exePath = (Resolve-Path -LiteralPath $Exe).Path
# Script statistics deliberately exclude .agent/tmp, including registered tool paths under it.
$sandboxRoot = Join-Path $root $(if ($ScriptTools) { '.agent' } else { '.agent/tmp' })
if ($bbModelWorkspace -and $env:SUPERHIGH_GPUI_BBMODEL_TEST_ROOT) {
  $sandboxRoot = (Resolve-Path -LiteralPath $env:SUPERHIGH_GPUI_BBMODEL_TEST_ROOT).Path
}
$sandbox = Join-Path $sandboxRoot ('gpui-workbench-' + [Guid]::NewGuid().ToString('N'))
$workspace = Join-Path $sandbox '工作区'
[IO.Directory]::CreateDirectory((Join-Path $workspace 'nested')) | Out-Null
$notes = Join-Path $workspace 'notes.txt'
$terminalData = Join-Path $sandbox 'terminal-data'
$encoding = [Text.UTF8Encoding]::new($true)
[IO.File]::WriteAllText($notes, "one`r`n", $encoding)
[IO.File]::WriteAllText((Join-Path $workspace 'nested/check.txt'), 'nested file')
if ($Html) {
  [IO.File]::WriteAllText((Join-Path $workspace 'index.html'), @'
<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>站内首页</title></head>
<body><h1>站内首页</h1><a href="nested/detail.html">打开站内详情</a><p id="stored"></p>
<script>
addEventListener('pageshow', () => document.querySelector('#stored').textContent = '本地状态 ' + (localStorage.getItem('fixtureValue') ?? '空'))
</script></body></html>
'@)
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/detail.html'), @'
<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>站内详情</title></head>
<body><h1>站内详情</h1><button id="store">保存站点状态</button><p id="reload"></p>
<button id="export">下载生成数据</button><a href="bytes.bin" download="cancelled.bin">下载站内文件</a>
<script>
const loads = Number(sessionStorage.getItem('fixtureLoads') ?? '0') + 1
sessionStorage.setItem('fixtureLoads', String(loads))
document.querySelector('#reload').textContent = '加载次数 ' + loads
document.querySelector('#store').onclick = () => localStorage.setItem('fixtureValue', '已保存')
document.querySelector('#export').onclick = () => {
  const anchor = document.createElement('a')
  const href = URL.createObjectURL(new Blob([new Uint8Array([0, 13, 255, 128, 10])]))
  anchor.href = href
  anchor.download = 'fixture-export.bin'
  anchor.click()
  URL.revokeObjectURL(href)
}
</script></body></html>
'@)
  [IO.File]::WriteAllText((Join-Path $workspace 'third.html'), '<!doctype html><meta charset="utf-8"><p id="picked">地址入口夹具</p>')
  [IO.File]::WriteAllBytes((Join-Path $workspace 'nested/bytes.bin'), [byte[]]@(7, 0, 255))
}
if ($ExplorerMenus) {
  $directory = Join-Path $workspace '.superhigh/editor'
  [IO.Directory]::CreateDirectory($directory) | Out-Null
  [IO.File]::WriteAllText((Join-Path $directory 'editor.json'), '{"version":1,"pages":[{"id":"menu-fixture","entry":"menu.html"}]}')
  [IO.File]::WriteAllText((Join-Path $directory 'menu.html'), '<!doctype html><meta charset="utf-8"><p>项目编辑器菜单夹具</p>')
}
if ($Iui -or $Files -or $Media -or $PreviewNavigation) {
  $pixel = [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAABgAAAAYCAIAAABvFaqvAAAALElEQVR4nGO0m7aRgRqAiSqmMIwaRAwYDWzCYDSMCIPRMCIMRsOIMBh8YQQADngBtfk6SDYAAAAASUVORK5CYII=')
}
if ($PreviewNavigation) {
  [IO.File]::WriteAllBytes((Join-Path $workspace 'pixel.png'), $pixel)
  [IO.File]::WriteAllText((Join-Path $workspace 'navigation.html'), '<!doctype html><meta charset="utf-8"><body id="navigation-fixture"><input value="input guard"><p>selection guard</p><script>document.addEventListener("keydown",e=>{if(e.key==="a")e.preventDefault()})</script>')
  @'
from pathlib import Path
import sys, wave
from zipfile import ZipFile
workspace = Path(sys.argv[1])
with wave.open(str(workspace / "silence.wav"), "wb") as file:
    file.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
    file.writeframes(b"\0" * 8000 * 2 * 4)
page = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 240] /Contents 5 0 R >>"
paint = b"0.8 0.2 0.1 rg 24 40 80 60 re f"
objects = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page,
    page,
    f"<< /Length {len(paint)} >>\nstream\n".encode("ascii") + paint + b"\nendstream",
]
body = b"%PDF-1.4\n"
offsets = []
for index, obj in enumerate(objects, 1):
    offsets.append(len(body))
    body += bytes(f"{index} 0 obj\n", "ascii") + obj + b"\nendobj\n"
xref = len(body)
body += b"xref\n0 6\n0000000000 65535 f \n"
for offset in offsets:
    body += bytes(f"{offset:010d} 00000 n \n", "ascii")
body += bytes(f"trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n{xref}\n%%EOF\n", "ascii")
(workspace / "two-pages.pdf").write_bytes(body)

with ZipFile(workspace / "sample.docx", "w") as file:
    file.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    file.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    file.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>navigation document</w:t></w:r></w:p></w:body></w:document>')
'@ | python -X utf8 - $workspace
  if ($LASTEXITCODE -ne 0) { throw 'Could not create navigation fixtures.' }
  if (!$HtmlKeyboardOnly) {
    & node (Join-Path $PSScriptRoot 'create-presentation-preview-demo.mjs') (Join-Path $workspace 'sample.pptx') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated presentation fixture.' }
    & ffmpeg -nostdin -loglevel error -f lavfi -i 'color=c=blue:s=160x90:r=10' -t 8 -threads 1 -c:v libx264 (Join-Path $workspace 'silent.mp4')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated video fixture.' }
  }
}
if ($Media) {
  $editorDir = Join-Path $workspace '.superhigh/editor'
  [IO.Directory]::CreateDirectory($editorDir) | Out-Null
  [IO.File]::WriteAllText((Join-Path $editorDir 'editor.json'), '{"version":1,"pages":[{"id":"media-fixture","entry":"media.html"}]}')
  [IO.File]::WriteAllText((Join-Path $editorDir 'media.html'), '<!doctype html><meta charset="utf-8"><p>独立媒体预览夹具</p>')
  [IO.File]::WriteAllBytes((Join-Path $workspace 'pixel.png'), $pixel)
  @'
from pathlib import Path
from zipfile import ZipFile
import sys
import wave

workspace = Path(sys.argv[1])
with wave.open(str(workspace / "silence.wav"), "wb") as file:
    file.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
    file.writeframes(b"\0" * 8000 * 2 * 4)

page = b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 240] /Contents 5 0 R >>"
paint = b"0.8 0.2 0.1 rg 24 40 80 60 re f"
objects = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page,
    page,
    f"<< /Length {len(paint)} >>\nstream\n".encode("ascii") + paint + b"\nendstream",
]
body = b"%PDF-1.4\n"
offsets = []
for index, obj in enumerate(objects, 1):
    offsets.append(len(body))
    body += bytes(f"{index} 0 obj\n", "ascii") + obj + b"\nendobj\n"
xref = len(body)
body += b"xref\n0 6\n0000000000 65535 f \n"
for offset in offsets:
    body += bytes(f"{offset:010d} 00000 n \n", "ascii")
body += bytes(f"trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n{xref}\n%%EOF\n", "ascii")
(workspace / "two-pages.pdf").write_bytes(body)

with ZipFile(workspace / "sample.docx", "w") as file:
    file.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    file.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    labels = ['原版文档预览夹具'] + [f'滚动夹具 {index:03d}' for index in range(1, 81)]
    paragraphs = ''.join(f'<w:p><w:r><w:t>{label}</w:t></w:r></w:p>' for label in labels)
    file.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + paragraphs + '<w:sectPr/></w:body></w:document>')
'@ | python -X utf8 - $workspace
  if ($LASTEXITCODE -ne 0) { throw 'Could not create preview fixtures.' }
  $makeSheet = @'
const xlsx = require('xlsx')
const workbook = xlsx.utils.book_new()
xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([['共享表格预览夹具']]), '预览')
xlsx.writeFile(workbook, process.argv[1])
'@
  & node -e $makeSheet (Join-Path $workspace 'sample.xlsx')
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated spreadsheet fixture.' }
  & node ./scripts/create-presentation-preview-demo.mjs (Join-Path $workspace 'sample.pptx') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated presentation fixture.' }
  & ffmpeg -nostdin -loglevel error -f lavfi -i 'color=c=blue:s=640x360:r=10' -t 4 -threads 1 -c:v libvpx-vp9 (Join-Path $workspace 'silent.webm')
  if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated video preview fixture.' }
}
if ($Iui) {
  $otherIuiWorkspace = Join-Path $sandbox '独立夹具工作区'
  [IO.Directory]::CreateDirectory($otherIuiWorkspace) | Out-Null
  $iuiSourcePath = Join-Path $workspace 'review.shui'
  $iuiDragPath = Join-Path $workspace 'drag.shui'
  $iuiDragSource = "root = Stack([a, b])`na = Text(`"拖拽甲`")`nb = Text(`"拖拽乙`")`n"
  [IO.File]::WriteAllText($iuiDragPath, $iuiDragSource, $encoding)
  $iuiStatePath = "$iuiSourcePath.state.json"
  $iuiDataPath = Join-Path $workspace 'stats.json'
  $editorDir = Join-Path $workspace '.superhigh/editor'
  [IO.Directory]::CreateDirectory($editorDir) | Out-Null
  [IO.Directory]::CreateDirectory((Join-Path $workspace 'scripts')) | Out-Null
  [IO.File]::WriteAllText((Join-Path $editorDir 'editor.json'), '{"version":1,"pages":[{"id":"embedded-fixture","entry":"fixture.html","codePreviewRoot":"nested","fileWatch":[{"path":"nested/watched.txt","kind":"file"}]}]}')
  [IO.File]::WriteAllText((Join-Path $workspace '.superhigh/script-tools.json'), '{"version":1,"directories":[{"path":"scripts"}],"tools":[{"id":"embedded-proof","version":1,"title":"编辑器脚本夹具","script":"scripts/editor-proof.py","runtime":"python"}]}')
  [IO.File]::WriteAllText((Join-Path $workspace 'scripts/editor-proof.py'), "print('内嵌工具已执行')")
  [IO.File]::WriteAllText((Join-Path $editorDir 'fixture-assets.js'), "window.fixtureAsset = '相对脚本已加载'")
  [IO.File]::WriteAllText((Join-Path $editorDir 'fixture-data.json'), '{"label":"相对数据已加载"}')
  [IO.File]::WriteAllText((Join-Path $editorDir 'fixture.css'), '@import "fixture-extra.css";')
  [IO.File]::WriteAllText((Join-Path $editorDir 'fixture-extra.css'), '#assets { letter-spacing: 2px; } p { margin: 2px 0; } img { position: absolute; top: 0; right: 0; }')
  [IO.File]::WriteAllBytes((Join-Path $editorDir 'fixture.png'), $pixel)
  [IO.File]::WriteAllText((Join-Path $sandbox 'outside-editor.txt'), 'outside the opened workspace')
  [IO.File]::WriteAllText((Join-Path $editorDir 'fixture.html'), @'
<!doctype html>
<html lang="zh-CN"><head data-fixture="resources"><link rel="stylesheet" href="fixture.css"></head><body>
<p id="params"></p>
<p id="context"></p>
<p id="assets"></p>
<p id="media"></p>
<p id="scope"></p>
<p id="storage"></p>
<a href="../../notes.txt">打开相对文件</a>
<button id="store">保存编辑器状态</button>
<button id="download">下载编辑器夹具</button>
<button id="count">当前计数 0</button>
<button id="work">运行编辑器桥</button>
<button id="code">绑定代码预览</button>
<p id="work-result"></p>
<p id="code-result"></p>
<p id="watched"></p>
<div id="embedded-iui"></div>
<script src="fixture-assets.js"></script>
<script>
const api = window.superhighEditor
const byId = id => document.getElementById(id)
const renderStorage = () => {
  const local = localStorage.getItem('fixtureEditor') || '空'
  const session = sessionStorage.getItem('fixtureEditor') || '空'
  byId('storage').textContent = '编辑器状态 ' + local + ' / ' + session
}
renderStorage()
byId('store').onclick = () => {
  localStorage.fixtureEditor = '已保存😀'
  sessionStorage.setItem('fixtureEditor', '当前页面')
  renderStorage()
}
byId('download').onclick = () => {
  const anchor = document.createElement('a')
  anchor.download = 'editor-export.bin'
  anchor.href = URL.createObjectURL(new Blob([new Uint8Array([17, 0, 255, 128, 10])]))
  anchor.click()
  URL.revokeObjectURL(anchor.href)
}
let count = 0
fetch('./fixture-data.json').then(response => response.json()).then(result => {
  byId('assets').textContent = window.fixtureAsset + ' / ' + result.label
  if (getComputedStyle(byId('assets')).letterSpacing === '2px') {
    byId('assets').textContent += ' / 相对样式已加载'
  }
})
const image = new Image()
image.onload = () => { if (image.naturalWidth === 24) byId('media').textContent = '相对图片已加载' }
image.src = './fixture.png'
document.body.append(image)
fetch('../../../outside-editor.txt')
  .then(() => byId('scope').textContent = '读取越界')
  .catch(() => byId('scope').textContent = '拒绝读取工作区外的文件')
api.onParameters(params => byId('params').textContent = '收到参数 ' + params.revision?.label)
api.onContext(context => byId('context').textContent = '页面登记 ' + context.pageId + ' ' + context.codePreviewRoot)
api.onWorkspaceFilesChanged(paths => {
  if (paths.includes('nested/watched.txt')) byId('watched').textContent = '收到范围内文件变化'
})
api.onCodePreviewContent((path, content, options) => {
  if (path === 'nested/check.txt' && content === '内嵌绑定内容' && options.isDirty) {
    byId('code-result').textContent = '收到绑定内容'
  }
})
byId('count').onclick = () => byId('count').textContent = '当前计数 ' + ++count
byId('work').onclick = async () => {
  try {
    const contents = await api.fs('read', 'notes.txt')
    await api.fs('write', 'nested/embedded-result.txt', { content: api.parameters().revision.label + ':' + contents.trim() })
    try {
      await api.openCodePreview('notes.txt')
      throw new Error('代码路径越界被接受')
    } catch (error) {
      if (!String(error).includes('代码预览只能打开该编辑器目录内的文件')) throw error
    }
    const tool = await api.runScriptTool('embedded-proof')
    await api.renderOutput(byId('work-result'), '**' + tool.stdout.trim() + '**')
  } catch (error) {
    byId('work-result').textContent = String(error)
  }
}
byId('code').onclick = async () => {
  try {
    await api.bindCodePreview('nested/check.txt', { lineNumber: 1, column: 1 })
    await api.setCodePreviewContent('nested/check.txt', '内嵌绑定内容')
  } catch (error) {
    byId('code-result').textContent = String(error)
  }
}
api.renderIui(byId('embedded-iui'), {component:'Button', label:'内层 IUI 按钮', action:'test'}, {
  onAction: () => byId('watched').textContent = '内层 IUI 已回调'
})
</script>
</body></html>
'@)
  $iuiSource = @'
root = Page([Text("界面夹具正文"), Stat("数据条目", Data("stats.json", "state")), Markdown("[打开夹具记录](notes.txt:1)"), Editor(".superhigh/editor/fixture.html", parameters: {revision: {label: Bind("version")}}, height: 240)], [Form("review", [Choice("version", ["第一版", "第二版"], value: "第一版"), Text(Bind("version"))], submit: "确认夹具")])
'@
  [IO.File]::WriteAllText($iuiSourcePath, $iuiSource)
  [IO.File]::WriteAllText($iuiDataPath, '{"state":"原始数据"}')
}
if ($Files) {
  [IO.File]::WriteAllBytes((Join-Path $workspace 'first.png'), $pixel)
  [IO.File]::WriteAllBytes((Join-Path $workspace 'second.png'), $pixel)
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/repair.webm'), 'invalid video fixture')
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/选择 文件.txt'), 'isolated import fixture')
  [IO.Directory]::CreateDirectory((Join-Path $workspace 'disposable')) | Out-Null
  if (!$Media) {
    & ffmpeg -nostdin -loglevel error -f lavfi -i 'testsrc2=s=320x180:r=10' -t 4 -threads 1 -c:v libvpx-vp9 (Join-Path $workspace 'silent.webm')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated gallery video fixture.' }
  }
}
if ($Search) {
  $searchFile = Join-Path $workspace 'nested/target.yaml'
  [IO.File]::WriteAllText($searchFile, "# first`r`n句😀needle: yes`r`n", $encoding)
  [IO.File]::WriteAllText((Join-Path $workspace 'other.txt'), 'needle')
}
if ($Markdown) {
  $markdownLines = @('# Fixture', '', '[Open nested file](nested/check.txt)', '', '## First heading', '') +
    @(1..40 | ForEach-Object { "Navigation paragraph $_"; '' }) +
    @('## 深处标题', '', '### Nested heading', '', '```md', '# Fenced example', '```', '')
  $markdownNavigationSource = $markdownLines -join "`n"
  [IO.File]::WriteAllText((Join-Path $workspace 'readme.md'), $markdownNavigationSource, $encoding)
  $yamlNavigationSource = "first: true`n`"目标: 键`":`n  nested: 2`nlast:`n`tbad: 3`n"
  [IO.File]::WriteAllText((Join-Path $workspace 'navigation.yml'), $yamlNavigationSource, $encoding)
  [IO.File]::WriteAllText((Join-Path $workspace 'colors.yml'), "palette-key: 'rgba(250, 15, 179, 1) &aMMMMMMMMMM &r恢复'`n", $encoding)
  $readerDocument = @'
![Fixture illustration](nested/reader%20image.png)

# Reading fixture

| Record | Destination |
| --- | --- |
| Local record | [Open record](nested/check.txt#L1C2) |
| Remote record | [Reference record][remote] |

[remote]: https://example.invalid/unique-href
'@
  [IO.File]::WriteAllText((Join-Path $workspace 'reading.md'), $readerDocument, $encoding)
  $picture = [Drawing.Bitmap]::new(82, 41)
  try {
    $paint = [Drawing.Graphics]::FromImage($picture)
    try { $paint.Clear([Drawing.Color]::FromArgb(37, 243, 183)) }
    finally { $paint.Dispose() }
    $picture.Save((Join-Path $workspace 'nested/reader image.png'), [Drawing.Imaging.ImageFormat]::Png)
  } finally { $picture.Dispose() }
}
if ($EditorCommands -or $EditorPicker) {
  $editorFile = Join-Path $workspace 'editor.ts'
  $editorFixture = "const alpha = () => 'needle';`r`nexport function second() { return 'needle' }`r`n"
  [IO.File]::WriteAllText($editorFile, $editorFixture, $encoding)
  [IO.File]::WriteAllText((Join-Path $workspace 'lookup.txt'), 'original lookup content')
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/find-fixture.yaml'), 'value: needle')
  $editorDir = Join-Path $workspace '.superhigh/editor'
  [IO.Directory]::CreateDirectory($editorDir) | Out-Null
  [IO.File]::WriteAllText((Join-Path $editorDir 'editor.json'), '{"version":1,"pages":[{"id":"source-fixture","entry":"source.html","codePreviewRoot":"nested"}]}')
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/scope-first.txt'), '初始文件内容')
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/scope-second.txt'), '第二个文件')
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/scope-position.txt'), "one`ntwo words")
  [IO.File]::WriteAllText((Join-Path $editorDir 'source.html'), @'
<!doctype html><meta charset="utf-8"><p>独立源码编辑夹具</p>
<button id="read">读取工作区文本</button><p id="read-result"></p>
<button id="bind">绑定目录内文件</button><button id="draft">更新绑定草稿</button>
<button id="unsaved">确认磁盘内容检查</button><button id="save">更新已保存文件</button>
<button id="outside">尝试绑定目录外文件</button><button id="open">打开代码并定位</button>
<p id="binding"></p><p id="operation"></p>
<script>
const api = window.superhighEditor
const first = 'nested/scope-first.txt'
const saved = '已用项目编辑器写盘'
const show = (id, message) => { document.querySelector('#' + id).textContent = message }
const on = (id, action) => document.querySelector('#' + id).addEventListener('click', () => {
  Promise.resolve().then(action).catch(error => show('operation', String(error)))
})
on('read', async () => {
  const contents = await api.fs('read', 'notes.txt')
  show('read-result', '工作区读取完成 ' + contents.trim().split(/\r?\n/)[0])
})
api.onCodePreviewContent((path, content, { isDirty }) => {
  show('binding', [path, isDirty ? '未保存' : '已保存', content].join(' '))
})
on('bind', () => api.bindCodePreview(first))
on('draft', () => api.setCodePreviewContent(first, '项目编辑器草稿'))
on('unsaved', async () => {
  try {
    await api.setCodePreviewContent(first, saved, { isDirty: false })
  } catch (error) {
    if (String(error).includes('磁盘内容与代码预览不一致')) {
      show('operation', '拒绝把未写盘内容标记为已保存')
      return
    }
    throw error
  }
  show('operation', '未写盘内容被错误接受')
})
on('save', async () => {
  await api.fs('write', first, { content: saved })
  await api.setCodePreviewContent(first, saved, { isDirty: false })
})
on('outside', async () => {
  try {
    await api.bindCodePreview('notes.txt')
  } catch (error) {
    if (String(error).includes('代码预览只能打开该编辑器目录内的文件')) {
      show('operation', '拒绝绑定目录外文件')
      return
    }
    throw error
  }
  show('operation', '目录外文件被错误绑定')
})
on('open', () => api.openCodePreview('nested/scope-position.txt', { lineNumber: 2, column: 4 }))
</script>
'@)
}
if ($EditorEncoding) {
  $utf16 = [Text.UnicodeEncoding]::new($false, $false, $true)
  $unmarkedText = "UTF-16 中文`r`n"
  $unmarked = Join-Path $workspace 'unmarked.txt'
  $unmarkedStandalone = Join-Path $workspace 'standalone-encoding.txt'
  $encodedIui = Join-Path $workspace 'encoding.shui'
  $iuiBefore = "root = Text(`"转码保留界面`")`n"
  [IO.File]::WriteAllText($encodedIui, $iuiBefore)
  [IO.File]::WriteAllBytes($unmarked, $utf16.GetBytes($unmarkedText))
  [IO.File]::WriteAllBytes($unmarkedStandalone, $utf16.GetBytes($unmarkedText))
  [Text.Encoding]::RegisterProvider([Text.CodePagesEncodingProvider]::Instance)
  $legacyPrefix = "[Super High] Starting application...`r`n$([char]27)[31m拒绝访问。$([char]27)[0m`r`n"
  $legacySuffix = "[Super High] Build ✓ complete`r`n"
  $mixed = Join-Path $workspace 'mixed.log'
  $mixedBytes = [Text.Encoding]::GetEncoding(936).GetBytes($legacyPrefix) + [Text.Encoding]::UTF8.GetBytes($legacySuffix)
  [IO.File]::WriteAllBytes($mixed, $mixedBytes)
}
if ($EditorSaving) {
  $saveA = Join-Path $workspace 'save-a.txt'
  $saveB = Join-Path $workspace 'save-b.txt'
  [IO.File]::WriteAllText($saveA, "初始甲`r`n", $encoding)
  [IO.File]::WriteAllText($saveB, "初始乙`r`n", $encoding)
  $savePreview = Join-Path $workspace 'save-preview.shui'
  [IO.File]::WriteAllText($savePreview, "root = Text(`"保存验收界面`")`n")
  $scrollDir = Join-Path $workspace 'scroll-fixture'
  [IO.Directory]::CreateDirectory($scrollDir) | Out-Null
  foreach ($index in 1..64) {
    [IO.File]::WriteAllText((Join-Path $scrollDir ('scroll-{0:D3}.txt' -f $index)), '')
  }
}
if ($EditorFileActions) {
  $actionsSource = Join-Path $workspace 'source-actions.txt'
  $actionsCopy = Join-Path $workspace 'copy-actions.txt'
  $actionsPeer = Join-Path $workspace 'peer-actions.txt'
  $actionsStandalone = Join-Path $workspace 'standalone-actions.txt'
  $actionsBase = "文件基线`r`n"
  foreach ($file in @($actionsSource, $actionsPeer, $actionsStandalone)) {
    [IO.File]::WriteAllText($file, $actionsBase, $encoding)
  }
  $wideFileNames = @(1..6 | ForEach-Object { "tab-$($_)-wide-label-for-horizontal-scrolling-fixture.txt" })
  foreach ($name in $wideFileNames) {
    [IO.File]::WriteAllText((Join-Path $workspace $name), $name)
  }
  [IO.File]::WriteAllText((Join-Path $workspace 'actions-preview.shui'), "root = Text(`"文件操作验收界面`")`n")
  $actionsWorkspace = Join-Path $sandbox '第二工作区'
  [IO.Directory]::CreateDirectory($actionsWorkspace) | Out-Null
  $actionsOther = Join-Path $actionsWorkspace 'other-workspace.txt'
  [IO.File]::WriteAllText($actionsOther, $actionsBase, $encoding)
}

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GpuiWorkbenchInput {
    [StructLayout(LayoutKind.Sequential)]
    private struct Point { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput { public ushort Key, Scan; public uint Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput { public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra; }
    [StructLayout(LayoutKind.Explicit)]
    private struct InputData {
        [FieldOffset(0)] public KeyboardInput Key;
        [FieldOffset(0)] public MouseInput Mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct Input { public uint Type; public InputData Data; }
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr window);
    private delegate bool EnumWindow(IntPtr window, IntPtr argument);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumWindow callback, IntPtr argument);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int length);
    private static string ClassName(IntPtr window) {
        var name = new System.Text.StringBuilder(80);
        GetClassName(window, name, name.Capacity);
        return name.ToString();
    }
    public static IntPtr NativeVideoWindow(IntPtr root) {
        IntPtr result = IntPtr.Zero;
        EnumChildWindows(root, (window, _) => {
            if (IsWindowVisible(window) && string.Equals(ClassName(window), "Static", StringComparison.OrdinalIgnoreCase) && ClassName(GetParent(window)) == "WRY_WEBVIEW") {
                result = window;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return result;
    }
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
    [DllImport("user32.dll")] public static extern IntPtr GetClipboardOwner();
    [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr owner);
    [DllImport("user32.dll")] private static extern bool CloseClipboard();
    [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
    [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr memory);
    [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr memory);
    public static string ClipboardText() {
        if (!OpenClipboard(IntPtr.Zero)) return null;
        try {
            var data = GetClipboardData(13);
            if (data == IntPtr.Zero) return null;
            var pointer = GlobalLock(data);
            if (pointer == IntPtr.Zero) return null;
            try { return Marshal.PtrToStringUni(pointer); }
            finally { GlobalUnlock(data); }
        } finally { CloseClipboard(); }
    }
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr window, int id);
    [DllImport("user32.dll")] private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] private static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr window);
    public static double WindowScale(IntPtr window) { return GetDpiForWindow(window) / 96.0; }
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr info);
    [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr window, ref Point point);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(IntPtr window, ref Point point);
    public static int ClientLeft(IntPtr window) {
        var origin = new Point();
        if (!ClientToScreen(window, ref origin)) throw new InvalidOperationException("Invalid test window.");
        return origin.X;
    }
    [DllImport("user32.dll", EntryPoint = "PostMessageW", SetLastError = true)]
    private static extern bool PostMessage(IntPtr window, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll", EntryPoint = "SendMessageW", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendTextMessage(IntPtr window, uint message, IntPtr wparam, string text);
    public static void ResizeWindow(IntPtr window, int width, int height) {
        double scale = GetDpiForWindow(window) / 96.0;
        if (scale == 0 || !SetWindowPos(window, IntPtr.Zero, 0, 0, (int)(width * scale), (int)(height * scale), 0x16))
            throw new InvalidOperationException("Could not resize the isolated test window.");
    }
    public static void DragPointer(int x, int y, uint buttonFlags = 0) {
        var context = SetThreadDpiAwarenessContext(new IntPtr(-4));
        var action = new Input { Type = 0 };
        try {
            action.Data.Mouse.X = (int)(((x - GetSystemMetrics(76)) + 0.5) * 65536.0 / GetSystemMetrics(78));
            action.Data.Mouse.Y = (int)(((y - GetSystemMetrics(77)) + 0.5) * 65536.0 / GetSystemMetrics(79));
        } finally {
            if (context != IntPtr.Zero) SetThreadDpiAwarenessContext(context);
        }
        action.Data.Mouse.Flags = 0xc001u | buttonFlags;
        if (SendInput(1, new[] { action }, Marshal.SizeOf(typeof(Input))) != 1)
            throw new InvalidOperationException("Windows did not deliver the drag pointer event.");
    }
    public static void ClickWindow(IntPtr window, int x, int y, bool right = false) {
        var point = new Point { X = x, Y = y };
        if (!ScreenToClient(window, ref point)) throw new InvalidOperationException("Invalid test window.");
        var position = (IntPtr)((point.X & 0xffff) | (point.Y << 16));
        if (!PostMessage(window, 0x200, IntPtr.Zero, position) ||
            !PostMessage(window, right ? 0x204u : 0x201u, (IntPtr)(right ? 2 : 1), position) ||
            !PostMessage(window, right ? 0x205u : 0x202u, IntPtr.Zero, position))
            throw new InvalidOperationException("Could not click within the isolated test window.");
    }
    public static void ScrollWindow(IntPtr window, int x, int y, int delta) {
        var position = (IntPtr)((x & 0xffff) | (y << 16));
        if (!PostMessage(window, 0x20a, (IntPtr)(delta << 16), position))
            throw new InvalidOperationException("Could not scroll within the isolated test window.");
    }
    public static void ScrollWebView(IntPtr root, int x, int y, int delta) {
        if (GetForegroundWindow() != root) throw new InvalidOperationException("The isolated preview lost focus.");
        DragPointer(x, y);
        var context = SetThreadDpiAwarenessContext(new IntPtr(-4));
        IntPtr target;
        try { target = WindowFromPoint(new Point { X = x, Y = y }); }
        finally { if (context != IntPtr.Zero) SetThreadDpiAwarenessContext(context); }
        if (!IsChild(root, target)) throw new InvalidOperationException("The preview wheel target is outside the isolated window.");
        var action = new Input { Type = 0 };
        action.Data.Mouse.Data = unchecked((uint)delta);
        action.Data.Mouse.Flags = 0x0800;
        if (SendInput(1, new[] { action }, Marshal.SizeOf(typeof(Input))) != 1)
            throw new InvalidOperationException("Windows did not deliver the isolated preview wheel event.");
    }
    public static void DragWindow(IntPtr window, int x, int y, int delta) {
        var point = new Point { X = x, Y = y };
        if (!ScreenToClient(window, ref point)) throw new InvalidOperationException("Invalid test window.");
        var start = (IntPtr)((point.X & 0xffff) | (point.Y << 16));
        var end = (IntPtr)(((point.X + delta) & 0xffff) | (point.Y << 16));
        if (!PostMessage(window, 0x200, IntPtr.Zero, start) ||
            !PostMessage(window, 0x201, (IntPtr)1, start) ||
            !PostMessage(window, 0x200, (IntPtr)1, end) ||
            !PostMessage(window, 0x202, IntPtr.Zero, end))
            throw new InvalidOperationException("Could not drag within the isolated test window.");
    }
    public static void PressWindowKey(IntPtr window, int key, int scanCode) {
        var flags = (scanCode << 16) | 1;
        if (!PostMessage(window, 0x100, (IntPtr)key, (IntPtr)flags) ||
            !PostMessage(window, 0x101, (IntPtr)key, (IntPtr)(flags | unchecked((int)0xc0000000))))
            throw new InvalidOperationException("Could not send the key to the isolated test window.");
    }
    public static void PressKey(ushort key) {
        var pressed = new Input { Type = 1 };
        pressed.Data.Key.Key = key;
        var released = pressed;
        released.Data.Key.Flags = 2;
        if (SendInput(2, new[] { pressed, released }, Marshal.SizeOf(typeof(Input))) != 2)
            throw new InvalidOperationException("Could not send physical keyboard input.");
    }
    public static void HoldKey(ushort key, bool down) {
        var input = new Input { Type = 1 };
        input.Data.Key.Key = key;
        input.Data.Key.Flags = down ? 0u : 2u;
        if (SendInput(1, new[] { input }, Marshal.SizeOf(typeof(Input))) != 1)
            throw new InvalidOperationException("Could not update the fixture key state.");
    }
    public static void TypeWindowText(IntPtr window, string text) {
        foreach (var character in text)
            if (!PostMessage(window, 0x102, (IntPtr)character, (IntPtr)1))
                throw new InvalidOperationException("Could not send fixture text to the isolated window.");
    }
    public static void SubmitFolder(IntPtr field, IntPtr accept, string path) {
        SendTextMessage(field, 0xc, IntPtr.Zero, path);
        ClickDialogButton(accept);
    }
    public static void ClickDialogButton(IntPtr button) {
        if (!PostMessage(button, 0xf5, IntPtr.Zero, IntPtr.Zero))
            throw new InvalidOperationException("Could not invoke the isolated file dialog button.");
    }
    public static void EnterText(string value) {
        var events = new Input[value.Length * 2];
        for (var index = 0; index < value.Length; index++) {
            events[index * 2].Type = events[index * 2 + 1].Type = 1;
            events[index * 2].Data.Key.Scan = events[index * 2 + 1].Data.Key.Scan = value[index];
            events[index * 2].Data.Key.Flags = 4;
            events[index * 2 + 1].Data.Key.Flags = 6;
        }
        if (SendInput((uint)events.Length, events, Marshal.SizeOf(typeof(Input))) != events.Length)
            throw new InvalidOperationException("Could not send the fixture text to the native editor.");
    }
}
'@

function Get-Control($window, [string]$name, [Windows.Automation.ControlType]$type) {
  $nameCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $name)
  $typeCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $type)
  $condition = [Windows.Automation.AndCondition]::new($nameCondition, $typeCondition)
  $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $condition)
}

function Wait-Control($window, [string]$name, [Windows.Automation.ControlType]$type, [int]$attempts = 30, [switch]$Enabled) {
  for ($attempt = 0; $attempt -lt $attempts; $attempt++) {
    $control = Get-Control $window $name $type
    if ($control -and (-not $Enabled -or $control.Current.IsEnabled)) { return $control }
    Start-Sleep -Milliseconds 100
  }
  throw "Control did not appear: $name ($($type.ProgrammaticName))."
}

function Wait-ControlGone($window, [string]$name, [Windows.Automation.ControlType]$type) {
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if (-not (Get-Control $window $name $type)) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "Control remained visible: $name ($($type.ProgrammaticName))."
}

function Assert-Foreground([IntPtr]$handle) {
  if ([GpuiWorkbenchInput]::GetForegroundWindow() -ne $handle) { throw 'The isolated GPUI process lost keyboard focus.' }
}

function Focus-WorkbenchFixture($window, [IntPtr]$handle) {
  if ([GpuiWorkbenchInput]::GetForegroundWindow() -eq $handle) { return }
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
  if ([GpuiWorkbenchInput]::GetForegroundWindow() -ne $handle) {
    $shell = New-Object -ComObject WScript.Shell
    try { $null = $shell.AppActivate([int]$window.Current.ProcessId) }
    finally { $null = [Runtime.InteropServices.Marshal]::FinalReleaseComObject($shell) }
  }
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    if ([GpuiWorkbenchInput]::GetForegroundWindow() -eq $handle) { return }
    Start-Sleep -Milliseconds 50
  }
  Assert-Foreground $handle
}

function Click-Control($control, [IntPtr]$handle) {
  Assert-Foreground $handle
  $invoke = $null
  if ($control.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
    $invoke.Invoke()
    return
  }
  $bounds = $control.Current.BoundingRectangle
  if ($bounds.IsEmpty) { throw "Control has empty bounds: $($control.Current.Name)" }
  if (-not [GpuiWorkbenchInput]::SetCursorPos($bounds.X + $bounds.Width / 2, $bounds.Y + $bounds.Height / 2)) {
    throw "Cannot target control: $($control.Current.Name)"
  }
  [GpuiWorkbenchInput]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero)
  [GpuiWorkbenchInput]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero)
}

function Click-Confirmation([int]$processId, [string]$label) {
  $visibleButtons = @()
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $promptHandle = [GpuiWorkbenchInput]::GetForegroundWindow()
    if ($promptHandle -ne [IntPtr]::Zero) {
      $prompt = [Windows.Automation.AutomationElement]::FromHandle($promptHandle)
      if ($prompt.Current.ProcessId -eq $processId) {
        $button = Get-Control $prompt $label ([Windows.Automation.ControlType]::Button)
        if ($button) { Click-Control $button $promptHandle; return }
        if ($attempt -eq 29) {
          $visibleButtons = $prompt.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
            ForEach-Object { if ($_.Current.ControlType -eq [Windows.Automation.ControlType]::Button) { $_.Current.Name } }
        }
      }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "Could not find '$label' in the isolated GPUI confirmation. Buttons: $($visibleButtons -join ', ')."
}

function Wait-WorkbenchWindow($process) {
  $pidFilter = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ProcessIdProperty, $process.Id
  )
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  for ($attempt = 0; $attempt -lt 70; $attempt++) {
    $process.Refresh()
    if ($process.HasExited) { break }
    if ($BackgroundDesktop -and $process.MainWindowHandle -ne [IntPtr]::Zero) {
      $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
      if (Get-Control $window '设置' ([Windows.Automation.ControlType]::Button)) { return $process.MainWindowHandle }
    }
    $windows = $desktop.FindAll([Windows.Automation.TreeScope]::Children, $pidFilter)
    foreach ($window in $windows) {
      if ($window.Current.ClassName -eq 'Zed::Window' -and $window.Current.NativeWindowHandle -and
          (Get-Control $window '设置' ([Windows.Automation.ControlType]::Button))) {
        return [IntPtr]$window.Current.NativeWindowHandle
      }
    }
    Start-Sleep -Milliseconds 100
  }
  $process.Refresh()
  $state = if ($process.HasExited) { "exit code $($process.ExitCode)" } else { 'still running' }
  $roots = $desktop.FindAll([Windows.Automation.TreeScope]::Children, $pidFilter) | ForEach-Object {
    $sample = $_.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
      ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique -First 14
    "$($_.Current.ClassName) $($_.Current.Name) [$($sample -join ', ')]"
  }
  throw "GPUI did not expose the native workbench window for process $($process.Id), $state. $($roots -join ', ')"
}

function Enter-Search($window, [IntPtr]$handle, [string]$shortcut, [string]$query) {
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait($shortcut)
  $input = Wait-Control $window '工作区搜索' ([Windows.Automation.ControlType]::Edit)
  for ($attempt = 0; $attempt -lt 30 -and -not $input.Current.HasKeyboardFocus; $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if (-not $input.Current.HasKeyboardFocus) { throw "The search field did not receive focus after $shortcut." }
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^a')
  [GpuiWorkbenchInput]::EnterText($query)
}

function Invoke-GitFixture([string[]]$arguments) {
  & git -C $workspace -c 'user.name=GPUI Smoke' -c 'user.email=gpui-smoke@example.invalid' -c commit.gpgsign=false @arguments
  if ($LASTEXITCODE -ne 0) { throw "Git fixture setup failed: $arguments" }
}

function Invoke-WorkbenchControl($window, [string]$label, [Windows.Automation.ControlType]$type = [Windows.Automation.ControlType]::Button) {
  $control = Wait-Control $window $label $type
  $invoke = $null
  if ($control.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
    $invoke.Invoke()
    return
  }
  $toggle = $null
  if ($control.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$toggle)) {
    $toggle.Toggle()
    return
  }
  $expand = $null
  if ($control.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expand) -and
      $expand.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::LeafNode) {
    $expand.Expand()
    return
  }
  $bounds = $control.Current.BoundingRectangle
  if ($control.Current.ProcessId -ne $window.Current.ProcessId -or $bounds.IsEmpty) {
    throw "Workbench control could not be clicked within the isolated window: $label"
  }
  [GpuiWorkbenchInput]::ClickWindow($window.Current.NativeWindowHandle, $bounds.X + $bounds.Width / 2, $bounds.Y + $bounds.Height / 2)
}

function Wait-NoticeWindow([int]$processId) {
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  $owned = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty, $processId)
  for ($attempt = 0; $attempt -lt 50; $attempt++) {
    foreach ($window in $desktop.FindAll([Windows.Automation.TreeScope]::Children, $owned)) {
      if (Get-Control $window '关闭管家通知' ([Windows.Automation.ControlType]::Button)) { return $window }
    }
    Start-Sleep -Milliseconds 100
  }
  throw 'The isolated Workbench did not show the native Agent notification.'
}

function New-PluginFixture([string]$directory, [string]$id, [string]$name, [string]$version, $activation = $null) {
  $folder = Join-Path $directory $id
  [IO.Directory]::CreateDirectory($folder) | Out-Null
  [IO.File]::WriteAllText((Join-Path $folder 'main.js'), 'export default function activate() {}')
  $manifest = @{id=$id; name=$name; version=$version; main='main.js'}
  if ($activation) { $manifest.activation = $activation }
  [IO.File]::WriteAllText((Join-Path $folder 'plugin.json'), ($manifest | ConvertTo-Json -Depth 8 -Compress))
}

function Assert-PluginToggle($window, [string]$name, [Windows.Automation.ToggleState]$expectedState) {
  Assert-Toggle $window "允许加载 $name" $expectedState
}

function Assert-Toggle($window, [string]$name, [Windows.Automation.ToggleState]$expectedState) {
  $button = [Windows.Automation.ControlType]::Button
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $control = Get-Control $window $name $button
    if ($control) {
      $toggle = $control.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
      if ($toggle.Current.ToggleState -eq $expectedState) { return $control }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "Unexpected toggle state for $($name): $expectedState expected."
}

function Invoke-IsolatedViewerRegistration([string]$registryPath, [string]$executable, [string]$action) {
  if ($registryPath -notmatch '\ASoftware\\SuperHigh\\GPUIViewerTests\\([a-f0-9]{32})\z') { throw 'Invalid viewer fixture registry path.' }
  $identity = $Matches[1]
  $source = Get-Content -LiteralPath (Join-Path $root 'src-tauri/src/image_viewer_registration.ps1') -Raw
  $command = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($source))
  $start = [Diagnostics.ProcessStartInfo]::new('powershell.exe')
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  foreach ($arg in @('-NoProfile', '-NonInteractive', '-EncodedCommand', $command)) { $start.ArgumentList.Add($arg) }
  $start.Environment['SUPERHIGH_VIEWER_FLAVOR'] = 'gpui'
  $start.Environment['SUPERHIGH_VIEWER_TEST_HIVE'] = $identity
  $start.Environment['SUPERHIGH_VIEWER_EXE'] = $executable
  $start.Environment['SUPERHIGH_VIEWER_ACTION'] = $action
  $worker = [Diagnostics.Process]::Start($start)
  try {
    $output = $worker.StandardOutput.ReadToEndAsync()
    $errors = $worker.StandardError.ReadToEndAsync()
    if (!$worker.WaitForExit(6000)) {
      $worker.Kill()
      $null = $worker.WaitForExit(5000)
      throw 'The isolated registry worker timed out.'
    }
    if ($worker.ExitCode -ne 0) { throw $errors.GetAwaiter().GetResult() }
    $output.GetAwaiter().GetResult() | ConvertFrom-Json
  } finally { $worker.Dispose() }
}

function Check-ImageViewerRegistration($window, [string]$registryPath, [string]$executable) {
  $keyPath = "$registryPath\Software\Classes\.png\OpenWithProgids"
  $userChoice = "$registryPath\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\.png\UserChoice"
  $rootKey = [Microsoft.Win32.Registry]::CurrentUser
  if ($registryPath -notmatch '\ASoftware\\SuperHigh\\GPUIViewerTests\\[a-f0-9]{32}\z') { throw 'Invalid viewer fixture registry path.' }
  $legacy = $rootKey.CreateSubKey($keyPath)
  try { $legacy.SetValue('SuperHigh.ImageViewer', 'legacy-fixture') } finally { $legacy.Dispose() }
  $default = $rootKey.CreateSubKey($userChoice)
  try { $default.SetValue('ProgId', 'SuperHigh.ImageViewer') } finally { $default.Dispose() }

  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '配置' ([Windows.Automation.ControlType]::TabItem)
  $null = Wait-ImageViewerToggle $window ([Windows.Automation.ToggleState]::Off)
  # The workbench runs with a restricted token in the desktop smoke runner.
  # Execute the same embedded registry command in the test process and let
  # the real settings page read each persisted result.
  $status = Invoke-IsolatedViewerRegistration $registryPath $executable 'enable'
  if (!$status.enabled -or $status.defaultSelected) { throw 'GPUI registration was not enabled independently of the current Windows default.' }
  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '配置' ([Windows.Automation.ControlType]::TabItem)
  $null = Wait-ImageViewerToggle $window ([Windows.Automation.ToggleState]::On)
  foreach ($ext in @('.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.ico', '.avif')) {
    $association = $rootKey.OpenSubKey("$registryPath\Software\Classes\$ext\OpenWithProgids")
    try {
      if (!$association -or $association.GetValueNames() -notcontains 'SuperHigh.GPUI.ImageViewer') { throw "Missing Open With registration for $ext." }
    } finally { if ($association) { $association.Dispose() } }
  }
  $command = $rootKey.OpenSubKey("$registryPath\Software\Classes\SuperHigh.GPUI.ImageViewer\shell\open\command")
  try {
    if ($command.GetValue('') -cne ('"{0}" --media-viewer "%1"' -f $executable)) { throw 'The Windows command does not launch the tested GPUI executable.' }
  } finally { $command.Dispose() }
  $status = Invoke-IsolatedViewerRegistration $registryPath $executable 'disable'
  if ($status.enabled) { throw 'GPUI registration was not disabled.' }
  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '配置' ([Windows.Automation.ControlType]::TabItem)
  $null = Wait-ImageViewerToggle $window ([Windows.Automation.ToggleState]::Off)
  $legacy = $rootKey.OpenSubKey($keyPath)
  $default = $rootKey.OpenSubKey($userChoice)
  try {
    if ($legacy.GetValueNames() -contains 'SuperHigh.GPUI.ImageViewer' -or
        $legacy.GetValue('SuperHigh.ImageViewer') -cne 'legacy-fixture' -or $default.GetValue('ProgId') -cne 'SuperHigh.ImageViewer') {
      throw 'GPUI image viewer settings modified existing file associations or Windows defaults.'
    }
  } finally { $legacy.Dispose(); $default.Dispose() }
}

function Wait-ImageViewerToggle($window, [Windows.Automation.ToggleState]$expected) {
  $name = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, '系统图片查看器')
  for ($attempt = 0; $attempt -lt 65; $attempt++) {
    foreach ($control in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $name)) {
      $toggle = $null
      if ($control.Current.IsEnabled -and $control.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$toggle) -and
          $toggle.Current.ToggleState -eq $expected) { return $toggle }
    }
    Start-Sleep -Milliseconds 100
  }
  $details = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
    Where-Object { $_.Current.Name -like '*图片查看器*' -or $_.Current.Name -like '*正在更新状态*' -or $_.Current.Name -eq '重试' } |
    ForEach-Object {
      $pattern = $null
      $value = if ($_.TryGetCurrentPattern([Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Current.ToggleState }
      "$($_.Current.Name) $($_.Current.ControlType.ProgrammaticName) enabled=$($_.Current.IsEnabled) state=$value"
    } | Select-Object -Unique
  throw "The system image viewer toggle did not reach $expected. $($details -join ' ')"
}

function Wait-IsolatedNativeWindow($process) {
  $automation = [Windows.Automation.AutomationElement]
  $pidFilter = [Windows.Automation.PropertyCondition]::new($automation::ProcessIdProperty, $process.Id)
  for ($attempt = 0; $attempt -lt 70 -and !$process.HasExited; $attempt++) {
    foreach ($window in $automation::RootElement.FindAll([Windows.Automation.TreeScope]::Children, $pidFilter)) {
      if ($window.Current.ClassName -eq 'Zed::Window' -and $window.Current.NativeWindowHandle) { return $window }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "GPUI did not open its native window. Exited=$($process.HasExited)"
}

function Check-StandaloneMediaViewer($process, $window, [string]$source) {
  $button = [Windows.Automation.ControlType]::Button
  $image = [Windows.Automation.ControlType]::Image
  $text = [Windows.Automation.ControlType]::Text
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  $name = [IO.Path]::GetFileName($source)
  $original = (Get-FileHash -LiteralPath $source).Hash
  $null = Wait-Control $window $name $image 100
  if (Get-Control $window '文件资源管理器' ([Windows.Automation.ControlType]::Group)) { throw 'Starting an image initialized the workbench.' }
  Invoke-WorkbenchControl $window '下一个媒体'
  $null = Wait-Control $window '02.png' $image 100
  Invoke-WorkbenchControl $window '上一个媒体'
  $null = Wait-Control $window $name $image 100
  Invoke-WorkbenchControl $window '上一个媒体'
  $null = Wait-Control $window '03-clip.mkv' $text 100
  $video = Wait-NativeVideoWindow $window
  $clipboard = [Windows.Forms.Clipboard]::GetDataObject()
  $sequence = $null
  try {
    $null = Wait-Control $window '复制画面' $button 80 -Enabled
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
      Invoke-WorkbenchControl $window '复制画面'
      Start-Sleep -Milliseconds 300
      if (Get-Control $window '已复制当前画面为 PNG' $text) {
        $sequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
        break
      }
    }
    $copied = [Windows.Forms.Clipboard]::GetDataObject()
    if (!$sequence -or !$copied -or !$copied.GetDataPresent('PNG', $false)) { throw 'The WebM frame was not published as PNG to Windows clipboard.' }
  } finally {
    if ($null -ne $sequence -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $sequence) {
      if ($clipboard) { [Windows.Forms.Clipboard]::SetDataObject($clipboard, $true) }
      else { [Windows.Forms.Clipboard]::Clear() }
    }
  }
  Invoke-WorkbenchControl $window '下一个媒体'
  $null = Wait-Control $window $name $image 100
  Assert-NativeVideoClosed $video
  Invoke-EnabledWorkbenchButton $window '编辑模式'
  $canvas = (Wait-Control $window '图片编辑画布' $image).Current.BoundingRectangle
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
  Assert-Foreground $handle
  [GpuiWorkbenchInput]::DragPointer($canvas.Left + $canvas.Width / 2, $canvas.Top + $canvas.Height / 2, 2)
  [GpuiWorkbenchInput]::DragPointer($canvas.Left + $canvas.Width / 2, $canvas.Top + $canvas.Height / 2, 4)
  $null = Wait-Control $window '未保存' $text
  Invoke-WorkbenchControl $window '导出 PNG'
  $destination = Join-Path (Split-Path -Parent $source) 'edited-copy.png'
  Complete-IsolatedSaveDialog $window '01 照片-edited.png' $destination
  $null = Wait-Control $window '已导出 PNG' $text 80
  if (!(Test-Path -LiteralPath $destination) -or (Get-FileHash -LiteralPath $source).Hash -ne $original) {
    throw 'Exporting the canvas did not preserve the original image.'
  }
  Invoke-WorkbenchControl $window '稍后'
  [GpuiWorkbenchInput]::DragPointer($canvas.Left + $canvas.Width * 0.6, $canvas.Top + $canvas.Height * 0.6, 2)
  [GpuiWorkbenchInput]::DragPointer($canvas.Left + $canvas.Width * 0.6, $canvas.Top + $canvas.Height * 0.6, 4)
  $null = Wait-Control $window '未保存' $text
  $null = $process.CloseMainWindow()
  $null = Wait-Control $window '保存修改' $text 60
  Invoke-WorkbenchControl $window '保存'
  if (!$process.WaitForExit(6000) -or (Get-FileHash -LiteralPath $source).Hash -eq $original) {
    throw 'Closing the viewer did not honor the save choice.'
  }
}

function Check-PluginSettings($window, [string]$project, [string]$data) {
  $button = [Windows.Automation.ControlType]::Button
  $edit = [Windows.Automation.ControlType]::Edit
  $group = [Windows.Automation.ControlType]::Group
  $tab = [Windows.Automation.ControlType]::TabItem
  $on = [Windows.Automation.ToggleState]::On
  $off = [Windows.Automation.ToggleState]::Off
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '插件' $tab
  $projectOverride = Assert-PluginToggle $window '项目共用插件' $on
  $null = Assert-PluginToggle $window '全局示例插件' $on
  $null = Assert-PluginToggle $window '旧版停用插件' $off
  if (Get-Control $window '允许加载 全局共用插件' $button) { throw 'The global plugin was not shadowed by its project ID.' }
  $null = Wait-Control $window '项目共用插件 · 项目 · 2.0.0 · 未匹配' $group
  $null = Wait-Control $window 'broken · 全局 · 清单错误' $group

  Invoke-WorkbenchControl $window '项目'
  Wait-ControlGone $window '允许加载 全局示例插件' $button
  Invoke-WorkbenchControl $window '全部'
  $search = (Wait-Control $window '搜索插件' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $search.SetValue('project-only')
  $null = Assert-PluginToggle $window '项目专用插件' $on
  Wait-ControlGone $window '允许加载 项目共用插件' $button
  $search.SetValue('')

  [IO.File]::WriteAllText((Join-Path $project 'plugin-probe-enable.txt'), 'ready')
  $null = Wait-Control $window '项目共用插件 · 项目 · 2.0.0 · 匹配工作区' $group
  Invoke-WorkbenchControl $window '项目共用插件 详情'
  $null = Wait-Control $window '项目共用插件 详情内容' $group
  Invoke-WorkbenchControl $window '项目共用插件 详情'

  $projectOverride = Assert-PluginToggle $window '项目共用插件' $on
  $projectOverride.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
  $null = Assert-PluginToggle $window '项目共用插件' $off
  $null = Wait-Control $window '项目共用插件 · 项目 · 2.0.0 · 已禁用' $group
  $settings = Get-Content -LiteralPath (Join-Path $data 'plugin-preferences.json') -Raw | ConvertFrom-Json
  if ('shared' -notin $settings.disabledPluginIds -or 'inherited-off' -notin $settings.disabledPluginIds) {
    throw 'The native toggle omitted the inherited or newly disabled plugin ID.'
  }
  New-PluginFixture (Join-Path $data 'plugins') 'broken' '已修复插件' '1.0.0'
  $null = Assert-PluginToggle $window '已修复插件' $on
  $flag = Join-Path $data 'disable-plugins.flag'
  [IO.File]::WriteAllText($flag, '1')
  $null = Assert-PluginToggle $window '全局示例插件' $off
  if ((Get-Control $window '允许加载 全局示例插件' $button).Current.IsEnabled) { throw 'The global disable flag did not disable editing individual plug-ins.' }
  Remove-Item -LiteralPath $flag
  $null = Assert-PluginToggle $window '全局示例插件' $on
  $null = Assert-PluginToggle $window '项目共用插件' $off
}

function Add-PluginEditorFixture([string]$directory) {
  New-PluginFixture $directory 'editor-fixture' '编辑器插件夹具' '1.0.0'
  $folder = Join-Path $directory 'editor-fixture'
  $manifest = Join-Path $folder 'plugin.json'
  $settings = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json -AsHashtable
  $settings.editorWindow = $true
  $settings.style = 'style.css'
  [IO.File]::WriteAllText($manifest, ($settings | ConvertTo-Json -Compress))
  [IO.File]::WriteAllText((Join-Path $folder 'style.css'), '.fixture-tab { --fixture-style: styled; }')
  [IO.File]::WriteAllText((Join-Path $folder 'value.js'), 'export const version = "原始模块"')
  [IO.File]::WriteAllText((Join-Path $folder 'main.js'), @'
import { version } from './value.js'

export function activate(ctx) {
  ctx.editor.registerWindowTab({
    id: 'proof',
    title: '插件验收标签',
    mount(node) {
      const count = (ctx.storage.get('mounts') || 0) + 1
      ctx.storage.set('mounts', count)
      node.classList.add('fixture-tab')
      const description = document.createElement('p')
      const state = document.createElement('p')
      const visibility = document.createElement('p')
      const shell = document.createElement('button')
      const result = document.createElement('p')
      shell.textContent = '执行本地夹具命令'
      shell.addEventListener('click', async () => {
        try {
          const reply = await ctx.shell.exec("Write-Output 'GPUI_EDITOR_PLUGIN_OK'", { captureToFile: true })
          result.textContent = reply.stdout.trim()
        } catch (error) {
          result.textContent = String(error)
        }
      })
      node.append(description, state, shell, result, visibility)
      const css = getComputedStyle(node).getPropertyValue('--fixture-style').trim()
      description.textContent = `${version} · 实例 ${count} · 已释放 ${ctx.storage.get('disposed') || 0} · ${css}`
      ctx.workspace.readText('notes.txt').then(value => {
        if (node.isConnected) state.textContent = `读取内容 ${value.trim()}`
      })
      let changes = 0
      return {
        setVisible() { visibility.textContent = `可见切换 ${++changes}` },
        dispose() { ctx.storage.set('disposed', (ctx.storage.get('disposed') || 0) + 1) },
      }
    },
  })
}
'@)
}

function Check-PluginEditor($process, $window, [string]$project, [string]$data) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $text = [Windows.Automation.ControlType]::Text
  $tab = [Windows.Automation.ControlType]::TabItem
  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $editor = Wait-IuiEditorWindow $process
  $editorHandle = [IntPtr]$editor.Current.NativeWindowHandle
  $null = Wait-Control $editor '编辑器选择' $group
  $null = Wait-Control $editor '插件验收标签' $button 100
  Invoke-WorkbenchControl $editor '插件验收标签'
  $null = Wait-Control $editor '原始模块 · 实例 1 · 已释放 0 · styled' $text 80
  $null = Wait-Control $editor '可见切换 1' $text 80
  $null = Wait-Control $editor '读取内容 one' $text 80
  Invoke-WorkbenchControl $editor '执行本地夹具命令'
  $null = Wait-Control $editor 'GPUI_EDITOR_PLUGIN_OK' $text 80
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '插件' ([Windows.Automation.ControlType]::TabItem)
  $null = Wait-Control $window '编辑器插件夹具 · 项目 · 1.0.0 · 已加载' $group
  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $editor '选择编辑器'
  $null = Wait-Control $editor '编辑器选择' $group
  Wait-ControlGone $editor '执行本地夹具命令' $button
  Invoke-WorkbenchControl $editor '选择编辑器'
  $null = Wait-Control $editor '原始模块 · 实例 1 · 已释放 0 · styled' $text 80
  $null = Wait-Control $editor '可见切换 3' $text 80

  $module = Join-Path $project '.superhigh/plugins/editor-fixture/value.js'
  [IO.File]::WriteAllText($module, 'export const version = "重载模块"')
  $null = Wait-Control $editor '重载模块 · 实例 2 · 已释放 1 · styled' $text 100
  Invoke-WorkbenchControl $editor '关闭标签 插件验收标签'
  Wait-ControlGone $editor '插件验收标签' $tab
  Invoke-WorkbenchControl $editor '选择编辑器'
  Invoke-WorkbenchControl $editor '插件验收标签'
  $null = Wait-Control $editor '重载模块 · 实例 3 · 已释放 2 · styled' $text 80

  $flag = Join-Path $data 'disable-plugins.flag'
  [IO.File]::WriteAllText($flag, '1')
  Wait-ControlGone $editor '插件验收标签' $tab
  Remove-Item -LiteralPath $flag
  Invoke-WorkbenchControl $editor '选择编辑器'
  $null = Wait-Control $editor '插件验收标签' $button 100
  Invoke-WorkbenchControl $editor '插件验收标签'
  $null = Wait-Control $editor '重载模块 · 实例 4 · 已释放 3 · styled' $text 80
  Invoke-WorkbenchControl $editor '关闭编辑器窗口'
  for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsWindow($editorHandle); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if ([GpuiWorkbenchInput]::IsWindow($editorHandle)) { throw 'The standalone plugin editor did not close.' }
}

function Add-DshFixture([string]$pluginRoot, [string]$fixture, [string]$source) {
  New-PluginFixture $pluginRoot 'dsh-web' 'DSH 验收标签' '1.0.0'
  $plugin = Join-Path $pluginRoot 'dsh-web'
  $manifest = Join-Path $plugin 'plugin.json'
  $settings = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json -AsHashtable
  $settings.editorWindow = $true
  [IO.File]::WriteAllText($manifest, ($settings | ConvertTo-Json -Compress))
  if ($source) {
    Copy-Item -LiteralPath (Join-Path $source 'main.js') -Destination (Join-Path $plugin 'main.js')
  } else {
    [IO.File]::WriteAllText((Join-Path $plugin 'main.js'), @'
export default function activate(ctx) {
  ctx.editor.registerWindowTab({
    id: 'web',
    title: ctx.app.plugin.name,
    mount(node) {
      const backend = ctx.unsafe.backend
      const script = (ctx.app.plugin.rootPath + '/start.ps1').replace(/'/g, "''")
      let active = false
      let closed = false
      let queue = Promise.resolve()
      const ready = ctx.shell.exec("& '" + script + "'", { captureToFile: true }).then(result => {
        if (result.exitCode !== 0) throw new Error(result.stderr)
        return result.stdout.trim()
      })
      function sync() {
        queue = queue.catch(() => {}).then(async () => {
          const url = await ready
          if (closed || !active) { await backend.hideDshWebview(); return }
          const { x, y, width, height } = node.getBoundingClientRect()
          if (width > 0 && height > 0) await backend.showDshWebview(url, { x, y, width, height }, {})
        }).catch(error => { if (!closed) node.textContent = String(error) })
      }
      const observer = new ResizeObserver(sync)
      observer.observe(node)
      return {
        setVisible(value) { active = value; sync() },
        dispose() { closed = true; observer.disconnect(); sync() },
      }
    },
  })
}
'@)
  }
  [IO.Directory]::CreateDirectory($fixture) | Out-Null
  [IO.File]::WriteAllText((Join-Path $fixture 'dsh-service.py'), @'
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys

fixture = Path(sys.argv[1])
generation = sys.argv[2]
html = """<!doctype html><meta charset="utf-8"><title>DSH WebView 验收</title>
<h1></h1>
<button id="count">DSH 计数 0</button>
<button id="theme">检查 DSH 主题</button><p id="value"></p>
<button id="source-check">检查 DSH 源码</button><p id="source-value"></p>
<ul><li data-plugin-module="fixture-dsh-package" data-open="true">夹具工具包</li></ul>
<script>
let count = 0
document.querySelector('#count').onclick = () => {
  document.querySelector('#count').textContent = 'DSH 计数 ' + ++count
}
document.querySelector('#theme').onclick = () => {
  const bg = getComputedStyle(document.body).getPropertyValue('--dsw-alias-bg-base').trim()
  document.querySelector('#value').textContent = 'DSH 主题 ' + bg
}
document.querySelector('#source-check').onclick = () => {
  const source = document.querySelector('.superhigh-dsh-source')?.textContent ?? ''
  document.querySelector('#source-value').textContent = 'DSH 源码状态 ' + (
    source.includes('export const GPUI_DSH_PACKAGE_PROOF = true;') ? '通过' : source.slice(0, 160)
  )
}
document.querySelector('h1').textContent = 'DSH 服务 GENERATION 已连接'
</script>""".replace("GENERATION", generation).encode("utf-8")

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(html)))
        self.end_headers()
        self.wfile.write(html)
    def log_message(self, format, *args):
        pass
    def do_POST(self):
        if self.path != "/fixture-stop":
            self.send_error(404)
            return
        self.send_response(204)
        self.end_headers()
        self.server.shutdown()

with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
    temp = fixture / ("port-" + generation + ".tmp")
    temp.write_text(str(server.server_port), encoding="ascii")
    temp.replace(fixture / ("port-" + generation + ".txt"))
    server.serve_forever()
'@)
  [IO.File]::WriteAllText((Join-Path $plugin 'start.ps1'), @'
param([switch]$Stop)
$ErrorActionPreference = 'Stop'
$fixture = $env:SUPERHIGH_DSH_FIXTURE_DIR
if ($Stop) {
  [IO.File]::WriteAllText((Join-Path $fixture 'unexpected-stop.txt'), 'stop')
  exit 1
}
$slot = if (Test-Path -LiteralPath (Join-Path $fixture 'use-second.txt')) { '2' } else { '1' }
$portFile = Join-Path $fixture "port-$slot.txt"
if (!(Test-Path -LiteralPath $portFile)) {
  $moduleFile = Join-Path $fixture 'dsh-service.py'
  $spawn = @{
    FilePath = (Get-Command python -ErrorAction Stop).Source
    ArgumentList = @(('"{0}"' -f $moduleFile), ('"{0}"' -f $fixture), $slot)
    WindowStyle = 'Hidden'
    RedirectStandardOutput = Join-Path $fixture "server-$slot.out"
    RedirectStandardError = Join-Path $fixture "server-$slot.err"
    PassThru = $true
  }
  $process = Start-Process @spawn
  @{pid=$process.Id; start=[string]$process.StartTime.ToFileTimeUtc()} |
    ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $fixture "owner-$slot.json") -Encoding UTF8
}
for ($attempt = 0; $attempt -lt 60 -and !(Test-Path -LiteralPath $portFile); $attempt++) {
  Start-Sleep -Milliseconds 100
}
$port = [IO.File]::ReadAllText($portFile).Trim()
Write-Output "http://127.0.0.1:$port/?token=dsh-isolated-test"
'@)
}

function Check-DshEditor($process, $window, [string]$fixture, [string]$root) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $text = [Windows.Automation.ControlType]::Text
  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $editor = Wait-IuiEditorWindow $process
  $editorHandle = [IntPtr]$editor.Current.NativeWindowHandle
  $null = Wait-Control $editor 'DSH 验收标签' $button 100
  Invoke-WorkbenchControl $editor 'DSH 验收标签'
  try {
    $null = Wait-Control $editor 'DSH 服务 1 已连接' $text 100
    $null = Wait-Control $editor 'DSH 计数 0' $button 100
  } catch {
    $diagnostics = $editor.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
      ForEach-Object { $_.Current.Name } | Where-Object { $_ -like '*DeepSeek Harness*' -or $_ -like '*启动失败*' } | Select-Object -Unique
    $log = Join-Path $fixture 'server-1.err'
    $errorText = if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 8 }
    throw "DSH did not open. $($diagnostics -join ' ') $($errorText -join ' ') $($_.Exception.Message)"
  }
  Invoke-WorkbenchControl $editor 'DSH 计数 0'
  $null = Wait-Control $editor 'DSH 计数 1' $button 80
  Invoke-WorkbenchControl $editor '检查 DSH 主题'
  $theme = (Get-Content -LiteralPath (Join-Path $root 'src/lib/themeCatalog.json') -Raw | ConvertFrom-Json).dark.colors.bg.primary
  $null = Wait-Control $editor "DSH 主题 $theme" $text 80
  Invoke-WorkbenchControl $editor '预览源码'
  $packageOutput = $false
  $packageStatus = ''
  for ($attempt = 0; $attempt -lt 45; $attempt++) {
    Invoke-WorkbenchControl $editor '检查 DSH 源码'
    $elements = $editor.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
    $packageStatus = $elements | ForEach-Object { $_.Current.Name } |
      Where-Object { $_ -like 'DSH 源码状态 *' } | Select-Object -First 1
    $packageOutput = $packageStatus -eq 'DSH 源码状态 通过'
    if ($packageOutput) { break }
    Start-Sleep -Milliseconds 100
  }
  if (!$packageOutput) { throw "DSH package preview did not return the isolated installed entry. $packageStatus" }
  Write-Verbose 'DSH preview returned the package entry. Checking keyboard and picker return.'
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($editorHandle)
  if ([GpuiWorkbenchInput]::GetForegroundWindow() -eq $editorHandle) {
    $keyTarget = Wait-Control $editor '检查 DSH 主题' $button
    Send-FocusedEditorKey $editor $keyTarget 0x73
    $shortcut = 'passed'
  } else {
    Invoke-WorkbenchControl $editor '选择编辑器'
    $shortcut = 'foreground unavailable'
  }
  $null = Wait-Control $editor '编辑器选择' $group
  Wait-ControlGone $editor 'DSH 计数 1' $button
  Invoke-WorkbenchControl $editor 'DSH 验收标签'
  $null = Wait-Control $editor 'DSH 计数 1' $button 80
  Write-Verbose 'DSH tab state survived the picker. Checking close and reopen.'
  Invoke-WorkbenchControl $editor '关闭标签 DSH 验收标签'
  Invoke-WorkbenchControl $editor '选择编辑器'
  Invoke-WorkbenchControl $editor 'DSH 验收标签'
  $null = Wait-Control $editor 'DSH 计数 1' $button 80
  Write-Verbose 'DSH tab state survived reopening. Checking launcher port changes.'

  Invoke-WorkbenchControl $editor '关闭标签 DSH 验收标签'
  [IO.File]::WriteAllText((Join-Path $fixture 'use-second.txt'), '1')
  Invoke-WorkbenchControl $editor '选择编辑器'
  Invoke-WorkbenchControl $editor 'DSH 验收标签'
  $null = Wait-Control $editor 'DSH 服务 2 已连接' $text 130
  $null = Wait-Control $editor 'DSH 计数 0' $button 130
  Invoke-WorkbenchControl $editor '关闭编辑器窗口'
  for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsWindow($editorHandle); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if ([GpuiWorkbenchInput]::IsWindow($editorHandle)) { throw 'The DSH editor window did not close.' }
  foreach ($slot in 1, 2) {
    $port = [IO.File]::ReadAllText((Join-Path $fixture "port-$slot.txt")).Trim()
    $response = Invoke-WebRequest "http://127.0.0.1:$port/" -TimeoutSec 5
    if ($response.StatusCode -ne 200) { throw 'Closing the editor interrupted a shared DSH service.' }
  }
  if (Test-Path -LiteralPath (Join-Path $fixture 'unexpected-stop.txt')) {
    throw 'The native window closure invoked the shared DSH stop command.'
  }
  return $shortcut
}

function Stop-DshFixture([string]$fixture) {
  foreach ($slot in 1, 2) {
    $ownerFile = Join-Path $fixture "owner-$slot.json"
    if (!(Test-Path -LiteralPath $ownerFile)) { continue }
    $owner = Get-Content -LiteralPath $ownerFile -Raw | ConvertFrom-Json
    $process = Get-Process -Id $owner.pid -ErrorAction SilentlyContinue
    if (!$process) { continue }
    $identity = Get-CimInstance Win32_Process -Filter "ProcessId=$($owner.pid)"
    if ([string]$process.StartTime.ToFileTimeUtc() -ne [string]$owner.start -or
        $identity.CommandLine -notlike "*$(Join-Path $fixture 'dsh-service.py')*") {
      throw 'The DSH fixture process identity could not be verified.'
    }
    $portFile = Join-Path $fixture "port-$slot.txt"
    if (Test-Path -LiteralPath $portFile) {
      $port = [IO.File]::ReadAllText($portFile).Trim()
      try {
        $null = Invoke-WebRequest "http://127.0.0.1:$port/fixture-stop" -Method Post -TimeoutSec 3
      } catch { }
    }
    if (!$process.WaitForExit(2000)) { $process.Kill() }
    if (!$process.WaitForExit(5000)) { throw 'The isolated DSH fixture service did not exit.' }
  }
}

function Check-MobilePreferences([string]$base, $auth, $window, [string]$mobileWorkspace) {
  $button = [Windows.Automation.ControlType]::Button
  $tab = [Windows.Automation.ControlType]::TabItem
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $prefUrl = "$base/api/mobile/preferences"
  $original = Invoke-RestMethod "$base/api/mobile/status" -Headers $auth -TimeoutSec 5
  $fonts = Invoke-RestMethod "$base/api/mobile/font-style" -Headers $auth -TimeoutSec 5
  $mono = $fonts.customFonts | Where-Object id -eq 'fixture-mono'
  if ($original.themeId -ne 'fixture-mobile-theme' -or $original.customThemes[0].name -ne '手机验收主题' -or
      $original.markdownHeadingColorsEnabled -ne $false -or 'claude' -notin $original.hiddenCliProviderIds -or
      $fonts.fontStyleId -ne 'fixture-mobile-fonts' -or $fonts.fontCatalogRevision -ne $original.fontCatalogRevision -or
      !$mono.source.StartsWith('data:font/ttf;base64,') -or
      ($fonts.customFontStyles | Where-Object id -eq $fonts.fontStyleId).roles.mono -ne 'fixture-mono') {
    throw 'The phone did not receive inherited GPUI theme, CLI visibility and real custom font settings.'
  }
  $htmlPath = Join-Path $mobileWorkspace 'preferences-preview.html'
  [IO.File]::WriteAllText($htmlPath, '<meta charset="utf-8"><pre>自定义等宽字体</pre>')
  $previewRequest = @{operation='html-preview'; root=$mobileWorkspace; path=$htmlPath; enabled=$true}
  $preview = Invoke-RestMethod "$base/api/mobile/view" -Method Post -Headers $auth -ContentType 'application/json' -Body ($previewRequest | ConvertTo-Json -Compress) -TimeoutSec 10
  $previewRequest.operation = 'html-document'
  $document = Invoke-RestMethod "$base/api/mobile/view" -Method Post -Headers $auth -ContentType 'application/json' -Body ($previewRequest | ConvertTo-Json -Compress) -TimeoutSec 10
  $htmlTheme = $document.contextMessages[0]
  if (!$preview.ok -or $htmlTheme.themeId -ne 'fixture-mobile-theme' -or
      $htmlTheme.vars.'--font-mono' -ne 'SuperHighPreview2' -or
      !$htmlTheme.fontFaces.Contains($mono.source)) {
    throw 'The live HTML preview did not inherit the selected custom theme and font bytes.'
  }
  $rejected = Invoke-WebRequest $prefUrl -Method Post -Headers $auth -ContentType 'application/json' -Body '{"themeId":"unknown-theme","hiddenCliProviderIds":[]}' -SkipHttpErrorCheck -TimeoutSec 5
  $afterRejection = Invoke-RestMethod "$base/api/mobile/status" -Headers $auth -TimeoutSec 5
  if ($rejected.StatusCode -ne 409 -or 'claude' -notin $afterRejection.hiddenCliProviderIds) {
    throw 'An invalid phone theme committed part of the preference patch.'
  }
  $changed = Invoke-RestMethod $prefUrl -Method Post -Headers $auth -ContentType 'application/json' -Body '{"themeId":"superhigh-light","hiddenCliProviderIds":["codex","codex","unrecognized"]}' -TimeoutSec 5
  if ($changed.themeId -ne 'superhigh-light' -or @($changed.hiddenCliProviderIds).Count -ne 1 -or
      $changed.hiddenCliProviderIds[0] -ne 'codex' -or $changed.fontCatalogRevision -ne $fonts.fontCatalogRevision) {
    throw 'The phone patch did not preserve the independent font catalog and normalize CLI visibility.'
  }

  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '外观' $tab
  $null = Wait-Control $window '界面主题 SuperHigh Paper' $button
  Invoke-WorkbenchControl $window '字体风格 手机验收字体'
  Invoke-WorkbenchControl $window '系统字体' $menuItem
  $null = Wait-Control $window '字体风格 系统字体' $button
  Invoke-WorkbenchControl $window '终端' $tab
  $codex = Wait-Control $window '显示 Codex' $button
  $toggle = $codex.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
  if ($toggle.Current.ToggleState -ne [Windows.Automation.ToggleState]::Off) { throw 'The phone CLI setting did not reach the native switch.' }
  $toggle.Toggle()
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $fromDesktop = Invoke-RestMethod "$base/api/mobile/status" -Headers $auth -TimeoutSec 5
    if (!@($fromDesktop.hiddenCliProviderIds).Count) { break }
    Start-Sleep -Milliseconds 100
  }
  $fontStyle = Invoke-RestMethod "$base/api/mobile/font-style" -Headers $auth -TimeoutSec 5
  if (@($fromDesktop.hiddenCliProviderIds).Count -or $fromDesktop.fontStyleId -ne 'system' -or
      $fontStyle.fontStyleId -ne 'system' -or !($fontStyle.customFontStyles | Where-Object id -eq 'system')) {
    throw "Native preferences did not return to the mobile client. Hidden=$($fromDesktop.hiddenCliProviderIds -join ',') StatusFont=$($fromDesktop.fontStyleId) PayloadFont=$($fontStyle.fontStyleId)."
  }
  Invoke-WorkbenchControl $window '返回工作区'
}

function Check-MobileNotices([string]$base, $auth, [int]$processId, [string]$project, [string]$fixture, [string]$codexHome) {
  $feed = "$base/api/mobile/notices"
  $initial = Invoke-RestMethod $feed -Headers $auth -TimeoutSec 5
  if (@($initial.notices).Count) { throw 'A phone connection replayed earlier notices on its initial poll.' }
  $cursor = [long]$initial.latest
  $requestPath = Join-Path $fixture 'request-notice.json'
  $radio = [Windows.Automation.ControlType]::RadioButton
  $button = [Windows.Automation.ControlType]::Button
  for ($i = 1; $i -le 2; $i++) {
    @{
      id = "notice-$i"
      method = 'item/tool/requestUserInput'
      params = @{ questions = @(@{
        id = 'confirm'; header = "迁移验收 $i"; question = '请选择继续'
        options = @(@{label='继续';description='把回答送回同一个 Codex 连接'})
      }) }
    } | ConvertTo-Json -Depth 6 -Compress | Set-Content -LiteralPath $requestPath -Encoding utf8NoBOM
    $notice = $null
    for ($attempt = 0; $attempt -lt 40 -and !$notice; $attempt++) {
      $result = Invoke-RestMethod "${feed}?after=$cursor" -Headers $auth -TimeoutSec 5
      $notice = $result.notices | Where-Object { $_.plan -and $_.body -like "迁移验收 ${i}*" } | Select-Object -First 1
      if (!$notice) { Start-Sleep -Milliseconds 200 }
    }
    if (!$notice -or !$notice.noticeId -or $notice.PSObject.Properties.Name -contains 'planRequest') {
      throw 'The actual Codex request did not reach the bounded notice feed, or leaked the full request.'
    }
    $cursor = [long]$result.latest
    $detailUrl = "$feed/detail?id=$($notice.noticeId)"
    $detail = Invoke-RestMethod $detailUrl -Headers $auth -TimeoutSec 5
    if ($detail.planRequest.requestId -ne "notice-$i" -or $detail.planRequest.questions[0].header -ne "迁移验收 $i" -or !$detail.themeId -or !$detail.fontStyleId) {
      throw 'The complete native request and appearance did not reach mobile notice details.'
    }
    $popup = Wait-NoticeWindow $processId
    $popupHandle = [IntPtr]$popup.Current.NativeWindowHandle
    $null = Wait-Control $popup "迁移验收 $i" ([Windows.Automation.ControlType]::Group)
    $body = @{noticeId=$notice.noticeId; answers=@{confirm=@('继续')}} | ConvertTo-Json -Depth 4 -Compress
    if ($i -eq 1) {
      $null = Wait-Control $popup '继续' $radio -Enabled
      Invoke-WorkbenchControl $popup '继续' $radio
      $null = Wait-Control $popup '发送回答' $button -Enabled
      Invoke-WorkbenchControl $popup '发送回答'
    } else {
      $invalid = Invoke-WebRequest "$feed/reply" -Method Post -Headers $auth -ContentType 'application/json' -Body (@{noticeId=$notice.noticeId;answers=@{other=@('继续')}} | ConvertTo-Json -Depth 4 -Compress) -SkipHttpErrorCheck -TimeoutSec 5
      if ($invalid.StatusCode -ne 400) { throw 'The phone was allowed to send an answer for a different question.' }
      $sent = Invoke-RestMethod "$feed/reply" -Method Post -Headers $auth -ContentType 'application/json' -Body $body -TimeoutSec 5
      if (!$sent.ok) { throw 'The phone could not answer the pending Codex question.' }
    }
    $proof = Join-Path $fixture "notice-$i-reply.json"
    for ($attempt = 0; $attempt -lt 35 -and !(Test-Path -LiteralPath $proof); $attempt++) { Start-Sleep -Milliseconds 100 }
    if (!(Test-Path -LiteralPath $proof) -or (Get-Content -LiteralPath $proof -Raw | ConvertFrom-Json).answers.confirm.answers[0] -ne '继续') {
      throw 'The original Codex connection did not receive the exact reply.'
    }
    $answered = Invoke-RestMethod $detailUrl -Headers $auth -TimeoutSec 5
    $duplicate = Invoke-WebRequest "$feed/reply" -Method Post -Headers $auth -ContentType 'application/json' -Body $body -SkipHttpErrorCheck -TimeoutSec 5
    if ($answered.planRequest -or $duplicate.StatusCode -ne 409) { throw 'An answered notification still allowed another reply.' }
    for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsWindow($popupHandle); $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ([GpuiWorkbenchInput]::IsWindow($popupHandle)) { throw "The answered notification $i remained open on the desktop." }
  }
  $manifest = Get-Content -LiteralPath (Join-Path $project 'external-fixtures.json') -Raw | ConvertFrom-Json
  $logs = Join-Path $codexHome 'sessions'
  [IO.Directory]::CreateDirectory($logs) | Out-Null
  $answer = "最终答复$([string]::new([char]'测', 410))通知完整正文"
  $stamp = [DateTimeOffset]::UtcNow.ToString('o')
  $records = @(
    @{type='session_meta'; timestamp=$stamp; payload=@{id=$manifest.codex.native;cwd=$project}},
    @{type='event_msg'; timestamp=$stamp; payload=@{type='task_started';turn_id='completed-fixture'}},
    @{type='event_msg'; timestamp=$stamp; payload=@{type='user_message';message='迁移完结验收'}},
    @{type='event_msg'; timestamp=$stamp; payload=@{type='task_complete';turn_id='completed-fixture';duration_ms=72500;last_agent_message=$answer}}
  ) | ForEach-Object { ConvertTo-Json -InputObject $_ -Depth 4 -Compress }
  [IO.File]::WriteAllLines((Join-Path $logs "rollout-$($manifest.codex.native).jsonl"), [string[]]$records)
  $notice = $null
  for ($attempt = 0; $attempt -lt 40 -and !$notice; $attempt++) {
    $result = Invoke-RestMethod "${feed}?after=$cursor" -Headers $auth -TimeoutSec 5
    $notice = $result.notices | Where-Object { !$_.plan -and $_.body -like '最终答复*' } | Select-Object -First 1
    if (!$notice) { Start-Sleep -Milliseconds 200 }
  }
  if (!$notice -or $notice.body.Length -ne 400 -or $notice.durationMs -ne 72500) {
    throw 'The actual Codex completion did not publish the expected preview and duration.'
  }
  $full = Invoke-RestMethod "$feed/detail?id=$($notice.noticeId)" -Headers $auth -TimeoutSec 5
  if ($full.body -cne $answer -or $full.planRequest) { throw 'Mobile notice details lost the full final answer.' }
  $popup = Wait-NoticeWindow $processId
  Invoke-WorkbenchControl $popup '关闭管家通知'
}

function Wait-IuiEditorWindow($process) {
  $owned = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ProcessIdProperty, $process.Id)
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    foreach ($candidate in $desktop.FindAll([Windows.Automation.TreeScope]::Children, $owned)) {
      if (Get-Control $candidate '关闭编辑器窗口' ([Windows.Automation.ControlType]::Button)) { return $candidate }
    }
    Start-Sleep -Milliseconds 100
  }
  throw 'The separate editor window did not open.'
}

function Send-FocusedEditorKey($window, $control, [int]$key) {
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
  Assert-Foreground $handle
  $bounds = $control.Current.BoundingRectangle
  if ($bounds.IsEmpty) { throw 'The editor keyboard target has no visible bounds.' }
  [GpuiWorkbenchInput]::DragPointer($bounds.Left + [Math]::Min(8, $bounds.Width / 2), $bounds.Top + $bounds.Height / 2, 2)
  [GpuiWorkbenchInput]::DragPointer($bounds.Left + [Math]::Min(8, $bounds.Width / 2), $bounds.Top + $bounds.Height / 2, 4)
  Start-Sleep -Milliseconds 180
  Assert-Foreground $handle
  $focused = [Windows.Automation.AutomationElement]::FocusedElement.Current
  Write-Verbose "Editor key 0x$('{0:x}' -f $key) focus: $($focused.ControlType.ProgrammaticName)"
  [GpuiWorkbenchInput]::PressKey($key)
}

function Assert-StandaloneExplorerLayout($window, [bool]$narrow) {
  $group = [Windows.Automation.ControlType]::Group
  $scale = [GpuiWorkbenchInput]::WindowScale($window.Current.NativeWindowHandle)
  $preview = (Wait-Control $window '编辑器内容' $group).Current.BoundingRectangle
  $code = (Wait-Control $window '代码预览' $group).Current.BoundingRectangle
  $tree = (Wait-Control $window '文件资源管理器' $group).Current.BoundingRectangle
  $expected = if ($narrow) { 159 } else { 219 }
  $tolerance = 3 * $scale
  if ($narrow) {
    $aligned = [Math]::Abs($preview.Bottom - $code.Top) -lt $tolerance -and
      [Math]::Abs($preview.Left - $code.Left) -lt $tolerance -and
      [Math]::Abs($tree.Left - $preview.Right) -lt $tolerance
  } else {
    $aligned = [Math]::Abs($preview.Right - $code.Left) -lt $tolerance -and
      [Math]::Abs($preview.Bottom - $code.Bottom) -lt $tolerance -and
      [Math]::Abs($tree.Left - $code.Right) -lt $tolerance
  }
  if (-not $aligned -or [Math]::Abs($tree.Width / $scale - $expected) -gt 2 -or
      [Math]::Abs($preview.Top - $tree.Top) -gt $tolerance -or
      [Math]::Abs($tree.Bottom - $code.Bottom) -gt $tolerance) {
    throw "Unexpected standalone editor geometry. Narrow=$narrow Preview=$preview Code=$code Explorer=$tree."
  }
}

function Open-TreeContextMenu($window, [string]$name) {
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
  $row = (Wait-Control $window $name ([Windows.Automation.ControlType]::TreeItem)).Current.BoundingRectangle
  if ($row.IsEmpty) { throw 'The file tree row to right-click is offscreen.' }
  $x = [int]($row.Left + [Math]::Min(60, $row.Width / 2))
  $y = [int]($row.Top + $row.Height / 2)
  if ([GpuiWorkbenchInput]::GetForegroundWindow() -eq $handle) {
    [GpuiWorkbenchInput]::DragPointer($x, $y, 0x08)
    [GpuiWorkbenchInput]::DragPointer($x, $y, 0x10)
  } else {
    [GpuiWorkbenchInput]::ClickWindow($handle, $x, $y, $true)
  }
  $menuItem = (Wait-Control $window '通过 Super High 打开' ([Windows.Automation.ControlType]::MenuItem)).Current.BoundingRectangle
  if ($menuItem.Left -gt $x + 12 -or $menuItem.Right -lt $x - 12 -or $menuItem.Top -gt $y + 20 -or $menuItem.Bottom -lt $y - 450) {
    throw "The explorer menu did not open at its row. Row=$row Item=$menuItem."
  }
}

function Check-FileNavigation($window) {
  $button = [Windows.Automation.ControlType]::Button
  $tab = [Windows.Automation.ControlType]::TabItem
  $tree = [Windows.Automation.ControlType]::Tree
  $item = [Windows.Automation.ControlType]::TreeItem
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  $null = Wait-Control $window '路径 启动 文件.txt' $button
  $null = Wait-Control $window '启动 文件.txt' $tab
  $editor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  if ($editor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ne 'startup file argument') {
    throw 'The direct file argument did not open the original file in its parent workspace.'
  }
  $null = Wait-Control $window '工作区' $tab
  $null = Check-WorkspaceAlignment $window $false
  Invoke-WorkbenchControl $window '路径 工作区'
  $folder = Wait-Control $window '路径目录' $tree
  $nested = Wait-Control $folder 'nested' $item
  $startup = Wait-Control $folder '启动 文件.txt' $item
  if ($nested.Current.BoundingRectangle.Top -ge $startup.Current.BoundingRectangle.Top) { throw 'Files appear before directories in the breadcrumb.' }
  [GpuiWorkbenchInput]::ClickWindow($handle, $startup.Current.BoundingRectangle.X + 75, $startup.Current.BoundingRectangle.Top + $startup.Current.BoundingRectangle.Height / 2, $true)
  $null = Wait-Control $window '在文件资源管理器中显示' $menuItem
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
  Assert-Foreground $handle
  [GpuiWorkbenchInput]::PressKey(0x1b)
  Wait-ControlGone $window '在文件资源管理器中显示' $menuItem
  $folder = Wait-Control $window '路径目录' $tree
  Click-Control (Wait-Control $folder 'nested' $item) $handle
  Click-Control (Wait-Control $folder 'another' $item) $handle
  Click-Control (Wait-Control $folder 'leaf.txt' $item) $handle
  $null = Wait-Control $window 'leaf.txt' $tab
  Wait-ControlGone $window '路径目录' $tree
  $null = Wait-Control $window '路径 leaf.txt' $button
  $reader = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  if ($reader.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ne 'leaf through breadcrumb') {
    throw 'The selected breadcrumb file did not load in the existing workspace editor.'
  }

  Invoke-WorkbenchControl $window '切换左右布局'
  $null = Check-WorkspaceAlignment $window $true
  [GpuiWorkbenchInput]::ResizeWindow($handle, 1080, 760)
  try {
    Invoke-WorkbenchControl $window '路径 工作区'
    $folder = Wait-Control $window '路径目录' $tree
    $bounds = $folder.Current.BoundingRectangle
    $windowBounds = $window.Current.BoundingRectangle
    if ($bounds.IsEmpty -or $bounds.Left -lt $windowBounds.Left -or $bounds.Right -gt $windowBounds.Right) {
      throw 'The breadcrumb popup did not fit the narrower swapped workspace.'
    }
    [GpuiWorkbenchInput]::PressKey(0x1b)
    Wait-ControlGone $window '路径目录' $tree
  } finally {
    [GpuiWorkbenchInput]::ResizeWindow($handle, 1500, 920)
  }
  Invoke-WorkbenchControl $window '切换左右布局'
  $null = Check-WorkspaceAlignment $window $false
  $currentFile = (Wait-Control $window '路径 leaf.txt' $button).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($handle, $currentFile.Left + $currentFile.Width / 2, $currentFile.Top + $currentFile.Height / 2, $true)
  $null = Wait-Control $window '在文件资源管理器中显示' $menuItem
  [GpuiWorkbenchInput]::PressKey(0x1b)
  Wait-ControlGone $window '在文件资源管理器中显示' $menuItem
  Invoke-WorkbenchControl $window '路径 leaf.txt'
  $null = Wait-Control $window 'leaf.txt' $tab
}

function Set-TreeMenuName($window, [string]$command, [string]$value, [string]$original = '') {
  Invoke-WorkbenchControl $window $command ([Windows.Automation.ControlType]::MenuItem)
  $input = (Wait-Control $window '名称' ([Windows.Automation.ControlType]::Edit)).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  if ($input.Current.Value -cne $original) { throw "The file name dialog opened with an unexpected value: $($input.Current.Value)." }
  $input.SetValue($value)
  Invoke-WorkbenchControl $window '确定'
}

function Check-ReadingLayout($window) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $narrow = (Wait-Control $window '文件内容预览' $group).Current.BoundingRectangle
  Invoke-WorkbenchControl $window '展开阅读' $button
  $null = Wait-Control $window '收起阅读' $button
  $root = $window.Current.BoundingRectangle
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    $wide = (Wait-Control $window '文件内容预览' $group).Current.BoundingRectangle
    if ($wide.Width -gt $narrow.Width + 100 -and $wide.Left -le $root.Left + 35 -and
        $wide.Right -ge $root.Right - 35) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 35) { throw "Document reading did not span the window. Before=$narrow After=$wide." }
  Invoke-WorkbenchControl $window '收起阅读' $button
  $null = Wait-Control $window '展开阅读' $button
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    $restored = (Wait-Control $window '文件内容预览' $group).Current.BoundingRectangle
    if ([Math]::Abs($restored.Width - $narrow.Width) -le 3) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "Document reading did not return to its original panel. Before=$narrow After=$restored."
}

function Get-DocumentWheelTravel($window) {
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  [GpuiWorkbenchInput]::SetForegroundWindow($handle) | Out-Null
  Assert-Foreground $handle
  $text = [Windows.Automation.ControlType]::Text
  $panel = (Wait-Control $window '文件内容预览' ([Windows.Automation.ControlType]::Group)).Current.BoundingRectangle
  $null = Wait-Control $window '原版文档预览夹具' $text
  $x = [int]($panel.Left + $panel.Width / 2)
  $y = [int]($panel.Top + 155)
  [GpuiWorkbenchInput]::ScrollWebView($handle, $x, $y, 2400)
  Start-Sleep -Milliseconds 500
  $marker = Wait-Control $window '滚动夹具 034' $text
  $before = $marker.Current.BoundingRectangle
  [GpuiWorkbenchInput]::ScrollWebView($handle, $x, $y, -120)
  Start-Sleep -Milliseconds 500
  $after = $marker.Current.BoundingRectangle
  if ($after.Top -eq $before.Top) { Write-Information "Document wheel fixture did not move. Marker: $before → $after. Preview: $panel" -InformationAction Continue }
  return $before.Top - $after.Top
}

function Check-AudioPlayback($window) {
  $null = Wait-Control $window '文件内容预览' ([Windows.Automation.ControlType]::Group)
  & node (Join-Path $PSScriptRoot 'check-gpui-audio.mjs') $audioDebugPort
  if ($LASTEXITCODE -ne 0) { throw 'The visible WebView did not play and seek the fixture audio.' }
}

function Wait-NativeVideoWindow($window) {
  $null = Wait-Control $window '原片视频播放' ([Windows.Automation.ControlType]::Group) 110
  $null = Wait-Control $window '播放进度' ([Windows.Automation.ControlType]::Slider) 140 -Enabled
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    $child = [GpuiWorkbenchInput]::NativeVideoWindow($handle)
    if ($child -ne [IntPtr]::Zero) { return $child }
    Start-Sleep -Milliseconds 100
  }
  throw 'The decoded video did not appear in a child HWND of its WebView2 container.'
}

function Assert-NativeVideoClosed([IntPtr]$child) {
  for ($attempt = 0; $attempt -lt 50 -and [GpuiWorkbenchInput]::IsWindow($child); $attempt++) { Start-Sleep -Milliseconds 100 }
  if ([GpuiWorkbenchInput]::IsWindow($child)) { throw 'Switching away left the native video child alive.' }
}

function Wait-GalleryName($window, [string]$file) {
  $group = [Windows.Automation.ControlType]::Group
  $visible = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $file)
  $label = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, "当前媒体 $file")
  $name = [Windows.Automation.OrCondition]::new($visible, $label)
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    $gallery = Get-Control $window '媒体预览' $group
    if ($gallery -and $gallery.FindFirst([Windows.Automation.TreeScope]::Descendants, $name)) { return }
    Start-Sleep -Milliseconds 100
  }
  $known = '媒体|缩放|上一张|下一张|first\.png|second\.png|silent\.webm'
  $controls = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
    Where-Object { $_.Current.Name -match $known } | Select-Object -First 16 |
    ForEach-Object { "$($_.Current.ControlType.ProgrammaticName) $($_.Current.Name)" }
  throw "The media gallery did not show $file. Controls: $($controls -join ', ')"
}

function Check-NativePlayback($window) {
  $child = Wait-NativeVideoWindow $window
  $slider = Wait-Control $window '播放进度' ([Windows.Automation.ControlType]::Slider)
  $range = $slider.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern)
  if ($range.Current.Maximum -lt 3) { throw 'The native player did not report the original timeline.' }
  Invoke-WorkbenchControl $window '播放'
  for ($attempt = 0; $attempt -lt 20 -and $range.Current.Value -lt 0.25; $attempt++) { Start-Sleep -Milliseconds 100 }
  if ($range.Current.Value -lt 0.25) { throw 'Native playback position did not advance.' }
  Invoke-WorkbenchControl $window '暂停'
  $null = Wait-Control $window '播放' ([Windows.Automation.ControlType]::Button) -Enabled
  return $child
}

function Invoke-IuiPointerDrag($window, [string]$label, $target, [double]$vertical = 0.5, [switch]$CliHint) {
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
  Assert-Foreground $handle
  $labelBounds = (Wait-Control $window $label ([Windows.Automation.ControlType]::Text)).Current.BoundingRectangle
  $gripLabel = '拖动重排，拖到 CLI 插入引用'
  $null = Wait-Control $window $gripLabel ([Windows.Automation.ControlType]::Button) 50
  $filter = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $gripLabel)
  $grip = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $filter) |
    Where-Object { $_.Current.ControlType -eq [Windows.Automation.ControlType]::Button -and -not $_.Current.BoundingRectangle.IsEmpty } |
    Sort-Object { [Math]::Abs($_.Current.BoundingRectangle.Top - $labelBounds.Top) } | Select-Object -First 1
  if (-not $grip) { throw "The drag grip for $label has no bounds." }
  $start = $grip.Current.BoundingRectangle
  $end = $target.Current.BoundingRectangle
  if ($end.IsEmpty) { throw 'The drag target has no bounds.' }
  $x = $start.Left + $start.Width / 2
  $y = $start.Top + $start.Height / 2
  $toX = if ($CliHint) { $end.Left + $end.Width / 2 } else { $x }
  $toY = $end.Top + $end.Height * $vertical
  Write-Verbose "Drag $label from ($x, $y) to ($toX, $toY)."
  [GpuiWorkbenchInput]::DragPointer($labelBounds.Left + $labelBounds.Width / 2, $labelBounds.Top + $labelBounds.Height / 2)
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    [GpuiWorkbenchInput]::DragPointer($x, $y)
    $hit = [Windows.Automation.AutomationElement]::FromPoint([Windows.Point]::new($x, $y))
    if ($hit.Current.Name -eq $gripLabel) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($hit.Current.Name -ne $gripLabel) { throw "The pointer did not hit the grip for $label." }
  Assert-Foreground $handle
  [GpuiWorkbenchInput]::DragPointer($x, $y, 2)
  try {
    foreach ($step in 1..12) {
      Assert-Foreground $handle
      [GpuiWorkbenchInput]::DragPointer($x + ($toX - $x) * $step / 12, $y + ($toY - $y) * $step / 12)
      Start-Sleep -Milliseconds 24
    }
    Start-Sleep -Milliseconds 150
    if ($CliHint) { $null = Wait-Control $window '插入到 CLI 输入框' ([Windows.Automation.ControlType]::Text) 40 }
  } finally {
    [GpuiWorkbenchInput]::DragPointer($toX, $toY, 4)
  }
}

function Wait-IuiRowOrder($window, [string]$first, [string]$second) {
  $type = [Windows.Automation.ControlType]::Text
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $top = Get-Control $window $first $type
    $bottom = Get-Control $window $second $type
    if ($top -and $bottom -and $top.Current.BoundingRectangle.Top -lt $bottom.Current.BoundingRectangle.Top) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "The rendered IUI did not place $first above $second."
}

function Check-WorkspaceAlignment($window, [bool]$swapped) {
  $group = [Windows.Automation.ControlType]::Group
  $activity = Wait-Control $window '活动栏' $group
  $terminal = Wait-Control $window 'CLI 终端' $group
  $preview = Wait-Control $window '代码预览' $group
  $explorer = Wait-Control $window '文件资源管理器' $group
  $search = Wait-Control $window '工作区搜索区域' $group
  $sort = Wait-Control $window '搜索排序 默认排序' ([Windows.Automation.ControlType]::Button)
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $rail = $activity.Current.BoundingRectangle
    $cli = $terminal.Current.BoundingRectangle
    $code = $preview.Current.BoundingRectangle
    $tree = $explorer.Current.BoundingRectangle
    $field = $search.Current.BoundingRectangle
    $sortBounds = $sort.Current.BoundingRectangle
    $scale = $rail.Width / 44.0
    $near = 1.5 * $scale
    $aligned = if ($swapped) {
      [Math]::Abs($tree.Left - $rail.Right) -le $near -and
        [Math]::Abs($code.Left - $tree.Right - $scale) -le $near -and
        [Math]::Abs($cli.Left - $code.Right - $scale) -le $near -and
        [Math]::Abs($sortBounds.Left - $cli.Left) -le $near -and
        [Math]::Abs($code.Right - $field.Right) -le 8 * $scale
    } else {
      [Math]::Abs($cli.Left - $rail.Right) -le $near -and
        [Math]::Abs($code.Left - $cli.Right - $scale) -le $near -and
        [Math]::Abs($sortBounds.Right - $cli.Right) -le $near -and
        [Math]::Abs($tree.Left - $code.Right - $scale) -le $near -and
        [Math]::Abs($field.Left - $code.Left) -le 8 * $scale
    }
    if ($aligned -and [Math]::Abs($cli.Top - $field.Bottom) -le 16 * $scale) {
      return [pscustomobject]@{
        RailWidth = [Math]::Round($rail.Width / $scale)
        TerminalWidth = [Math]::Round($cli.Width / $scale)
        ExplorerWidth = [Math]::Round($tree.Width / $scale)
        Swapped = $swapped
      }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "Workspace boundaries did not align. Swapped=$swapped. Rail=$rail CLI=$cli Code=$code Tree=$tree Search=$field."
}

function Assert-LayoutBounds($window, [bool]$swapped, [bool]$activityVisible, [bool]$explorerVisible) {
  $group = [Windows.Automation.ControlType]::Group
  $scale = [GpuiWorkbenchInput]::WindowScale($window.Current.NativeWindowHandle)
  $near = 2 * $scale
  $cli = (Wait-Control $window 'CLI 终端' $group).Current.BoundingRectangle
  $code = (Wait-Control $window '代码预览' $group).Current.BoundingRectangle
  $rail = Get-Control $window '活动栏' $group
  $tree = Get-Control $window '文件资源管理器' $group
  if ([bool]$rail -ne $activityVisible -or [bool]$tree -ne $explorerVisible) { throw 'Sidebar visibility differs from the requested layout.' }
  if ($cli.Width -lt 298 * $scale -or $code.Width -lt 278 * $scale) { throw "Workspace panels were clipped: CLI=$cli Code=$code" }
  $field = (Wait-Control $window '工作区搜索区域' $group).Current.BoundingRectangle
  $sort = (Wait-Control $window '搜索排序 默认排序' ([Windows.Automation.ControlType]::Button)).Current.BoundingRectangle
  $adjacent = if ($swapped) { $cli.Left - $code.Right } else { $code.Left - $cli.Right }
  $searchEdge = if ($swapped) { $field.Right - $code.Right } else { $field.Left - $code.Left }
  $sortEdge = if ($swapped) { $sort.Left - $cli.Left } else { $sort.Right - $cli.Right }
  if ([Math]::Abs($adjacent - $scale) -gt $near -or [Math]::Abs($searchEdge) -gt 8 * $scale -or [Math]::Abs($sortEdge) -gt $near) { throw "Toolbar and body boundaries differ: CLI=$cli Code=$code Search=$field Sort=$sort" }
  if ($tree) {
    $bounds = $tree.Current.BoundingRectangle
    $gap = if ($swapped) { $code.Left - $bounds.Right } else { $bounds.Left - $code.Right }
    if ($bounds.Width -lt 158 * $scale -or [Math]::Abs($gap - $scale) -gt $near) { throw "Explorer boundary differs: Tree=$bounds Code=$code" }
  }
  $left = if ($swapped) { if ($tree) { $tree.Current.BoundingRectangle.Left } else { $code.Left } } else { $cli.Left }
  $expectedLeft = if ($rail) { $rail.Current.BoundingRectangle.Right } else { [GpuiWorkbenchInput]::ClientLeft($window.Current.NativeWindowHandle) }
  if ([Math]::Abs($left - $expectedLeft) -gt $near) { throw "Activity rail leaves an unexpected gap: Left=$left Expected=$expectedLeft" }
}

function Check-LayoutParity($window, [IntPtr]$handle) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $minimum = [GpuiDesktop]::MinimumSize($handle)
  $scale = [GpuiWorkbenchInput]::WindowScale($handle)
  if ($minimum[0] -lt 1200 * $scale -or $minimum[1] -lt 760 * $scale) { throw "Native window minimum size differs: $($minimum -join 'x'), scale=$scale" }
  $currentDesktop = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops').CurrentVirtualDesktop
  foreach ($activity in @($true, $false)) {
    if (-not $activity) {
      Invoke-WorkbenchControl $window '设置'
      Invoke-WorkbenchControl $window '外观' ([Windows.Automation.ControlType]::TabItem)
      $toggle = Wait-Control $window '侧边活动栏' $button
      Show-ControlInViewport $window (Wait-Control $window '外观内容' $group) $toggle
      $toggle.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
      Invoke-WorkbenchControl $window '返回工作区'
    }
    foreach ($width in @(1200, 1680)) {
      [GpuiWorkbenchInput]::ResizeWindow($handle, $width, 800)
      foreach ($swapped in @($false, $true)) {
        if ($swapped) { Invoke-WorkbenchControl $window '切换左右布局' }
        Start-Sleep -Milliseconds 80
        Assert-LayoutBounds $window $swapped $activity $true
        foreach ($label in @('调整 CLI 终端和代码预览宽度', '调整代码预览和文件资源管理器宽度')) {
          $divider = (Wait-Control $window $label ([Windows.Automation.ControlType]::Separator)).Current.BoundingRectangle
          [GpuiWorkbenchInput]::DragWindow($handle, ($divider.Left + $divider.Width / 2), ($divider.Top + 40), 32)
          Start-Sleep -Milliseconds 80
          Assert-LayoutBounds $window $swapped $activity $true
        }
        [GpuiWorkbenchInput]::PressWindowKey($handle, 0x70, 0x3b)
        Wait-ControlGone $window '文件资源管理器' $group
        Assert-LayoutBounds $window $swapped $activity $false
        [GpuiWorkbenchInput]::PressWindowKey($handle, 0x70, 0x3b)
        $null = Wait-Control $window '文件资源管理器' $group
        if ($swapped) { Invoke-WorkbenchControl $window '切换左右布局' }
      }
    }
  }
  $afterDesktop = (Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops').CurrentVirtualDesktop
  if ([Convert]::ToBase64String($afterDesktop) -ne [Convert]::ToBase64String($currentDesktop)) { throw 'The layout fixture changed the current desktop.' }
}

function Check-WorkspaceLayout($window) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $edit = [Windows.Automation.ControlType]::Edit
  $null = Wait-Control $window '文件' $button
  $null = Wait-Control $window '编辑' $button
  $null = Wait-Control $window '工作区' ([Windows.Automation.ControlType]::TabItem)
  $defaultLayout = Check-WorkspaceAlignment $window $false
  if ($defaultLayout.ExplorerWidth -ne 192) { throw "Expected the 192 px default file pane. Layout=$defaultLayout" }
  $rail = (Wait-Control $window '活动栏' $group).Current.BoundingRectangle
  $scale = $rail.Width / 44.0
  $settings = (Wait-Control $window '活动栏设置' $button).Current.BoundingRectangle
  $close = (Wait-Control $window '关闭窗口' $button).Current.BoundingRectangle
  $search = (Wait-Control $window '工作区搜索区域' $group).Current.BoundingRectangle
  $sort = (Wait-Control $window '搜索排序 默认排序' $button).Current.BoundingRectangle
  $modes = (Wait-Control $window '工作区模式' $group).Current.BoundingRectangle
  if ([Math]::Abs($settings.Width / $scale - 34) -gt 1.5 -or
      [Math]::Abs($settings.Height / $scale - 34) -gt 1.5 -or
      [Math]::Abs($close.Width / $scale - 30) -gt 1 -or
      [Math]::Abs($close.Height / $scale - 26) -gt 1 -or
      [Math]::Abs($search.Width / $scale - 274) -gt 1 -or
      [Math]::Abs($sort.Height / $scale - 28) -gt 1 -or
      $modes.Right -gt $sort.Left) {
    throw "Workbench control sizes differ from the original layout. Settings=$settings Close=$close Search=$search Sort=$sort Modes=$modes."
  }
  $defaultLayout
  Invoke-WorkbenchControl $window '切换左右布局'
  Check-WorkspaceAlignment $window $true
  Invoke-WorkbenchControl $window '切换左右布局'
  $null = Check-WorkspaceAlignment $window $false
  Invoke-WorkbenchControl $window '搜索排序 默认排序'
  Invoke-WorkbenchControl $window '最近时间' ([Windows.Automation.ControlType]::MenuItem)
  $null = Wait-Control $window '搜索排序 最近时间' $button
  Invoke-WorkbenchControl $window '搜索'
  Invoke-WorkbenchControl $window '搜索正文' ([Windows.Automation.ControlType]::MenuItem)
  $field = Wait-Control $window '工作区搜索' $edit
  $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('nested file')
  Invoke-WorkbenchControl $window 'nested/check.txt:1:1'
  $null = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TabItem)
  $null = Wait-Control $window '代码编辑器' $edit
}

function Check-LegacyWorkspaceLayout($window) {
  $group = [Windows.Automation.ControlType]::Group
  $null = Wait-Control $window '工作区' ([Windows.Automation.ControlType]::TabItem)
  $tree = (Wait-Control $window '文件资源管理器' $group).Current.BoundingRectangle
  $code = (Wait-Control $window '代码预览' $group).Current.BoundingRectangle
  $cli = (Wait-Control $window 'CLI 终端' $group).Current.BoundingRectangle
  $search = (Wait-Control $window '工作区搜索区域' $group).Current.BoundingRectangle
  $scale = $tree.Width / 160
  if ((Get-Control $window '活动栏' $group) -or $tree.Left -ge $code.Left -or $code.Left -ge $cli.Left -or
      [Math]::Abs($cli.Width / $scale - 700) -gt 2 -or [Math]::Abs($search.Right - $code.Right) -gt 4 * $scale) {
    throw "Inherited layout has unexpected boundaries. Tree=$tree Code=$code CLI=$cli Search=$search."
  }
}

function Open-AppearanceSettings($window, [string]$themeName, [string]$fontName) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  Invoke-WorkbenchControl $window '设置'
  $nav = (Wait-Control $window '设置分类' $group).Current.BoundingRectangle
  $panel = (Wait-Control $window '设置' $group).Current.BoundingRectangle
  Invoke-WorkbenchControl $window '外观' ([Windows.Automation.ControlType]::TabItem)
  if ($nav.Left -lt $panel.Left -or $nav.Right -ge $panel.Right) { throw 'Settings sidebar is outside the settings pane.' }
  $null = Wait-Control $window "界面主题 $themeName" $button
  $null = Wait-Control $window "字体风格 $fontName" $button
}

function Show-ControlInViewport($window, $viewport, $control) {
  for ($attempt = 0; $attempt -lt 12; $attempt++) {
    $area = $viewport.Current.BoundingRectangle
    $bounds = $control.Current.BoundingRectangle
    if ($bounds.Top -ge $area.Top -and $bounds.Bottom -le $area.Bottom) { return }
    $direction = if ($bounds.Top -lt $area.Top) { 480 } else { -480 }
    [GpuiWorkbenchInput]::ScrollWindow($window.Current.NativeWindowHandle,
      ($area.Left + $area.Width / 2), ($area.Top + $area.Height / 2), $direction)
    Start-Sleep -Milliseconds 100
  }
  throw "Control could not be scrolled into the native viewport: $($control.Current.Name)"
}

function Check-Appearance($window, [string]$themeName, [bool]$hadActivityRail) {
  $group = [Windows.Automation.ControlType]::Group
  $button = [Windows.Automation.ControlType]::Button
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  Open-AppearanceSettings $window $themeName 'Anthropic 字体风格'
  $fontNames = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
    ForEach-Object { if ($_.Current.ControlType -eq $button) { $_.Current.Name } }
  foreach ($roleFamily in 'Anthropic Sans', 'Anthropic Serif', 'Anthropic Mono') {
    if (-not ($fontNames | Where-Object { $_ -like "$roleFamily*" })) {
      throw "No resolved font family for $roleFamily. Visible font buttons: $($fontNames -join ', ')."
    }
  }
  Invoke-WorkbenchControl $window "界面主题 $themeName"
  $null = Wait-Control $window '界面主题选项' $group
  [GpuiWorkbenchInput]::PressWindowKey($window.Current.NativeWindowHandle, 0x24, 0x47)
  $null = Wait-Control $window '界面主题 SuperHigh Vibe' $button
  if (Test-Path -LiteralPath (Join-Path $terminalData 'appearance.json')) {
    throw 'Previewing a theme committed the appearance.'
  }
  [GpuiWorkbenchInput]::PressWindowKey($window.Current.NativeWindowHandle, 0x1b, 0x01)
  $null = Wait-Control $window "界面主题 $themeName" $button
  Invoke-WorkbenchControl $window "界面主题 $themeName"
  $themeMenu = Wait-Control $window '界面主题选项' $group
  $nextTheme = Wait-Control $window 'SuperHigh Paper' $button
  Show-ControlInViewport $window $themeMenu $nextTheme
  Invoke-WorkbenchControl $window 'SuperHigh Paper'
  $null = Wait-Control $window '界面主题 SuperHigh Paper' $button
  Invoke-WorkbenchControl $window '字体风格 Anthropic 字体风格'
  Invoke-WorkbenchControl $window '系统字体' $menuItem
  $null = Wait-Control $window '字体风格 系统字体' $button
  $switch = Wait-Control $window '侧边活动栏' $button
  Show-ControlInViewport $window (Wait-Control $window '外观内容' $group) $switch
  $switch.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
  Invoke-WorkbenchControl $window '返回工作区'
  $null = Wait-Control $window '代码预览' $group
  $rail = Get-Control $window '活动栏' $group
  if ([bool]$rail -eq $hadActivityRail) { throw 'The live activity bar did not reflect the setting.' }
}

function Test-EditorPaintedColor($bounds, [int[]]$rgb, [int]$height = 44) {
  $width = [int][Math]::Min($bounds.Width, 580)
  $height = [int][Math]::Min($bounds.Height, $height)
  if ($width -le 0 -or $height -le 0) { return $false }
  $bitmap = [Drawing.Bitmap]::new($width, $height)
  try {
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
      if ($BackgroundDesktop) {
        $capture = Get-GpuiWindowBitmap $handle
        try {
          $origin = [GpuiDesktop]::Bounds($handle)
          $source = [Drawing.Rectangle]::new([int]$bounds.Left - $origin.Left, [int]$bounds.Top - $origin.Top, $width, $height)
          $graphics.DrawImage($capture, [Drawing.Rectangle]::new(0, 0, $width, $height), $source, [Drawing.GraphicsUnit]::Pixel)
        } finally { $capture.Dispose() }
      } else { $graphics.CopyFromScreen([int]$bounds.Left, [int]$bounds.Top, 0, 0, $bitmap.Size) }
    }
    finally { $graphics.Dispose() }
    for ($y = 0; $y -lt $height; $y++) {
      for ($x = 0; $x -lt $width; $x++) {
        $pixel = $bitmap.GetPixel($x, $y)
        if ([Math]::Abs($pixel.R - $rgb[0]) -le 3 -and [Math]::Abs($pixel.G - $rgb[1]) -le 3 -and
            [Math]::Abs($pixel.B - $rgb[2]) -le 3) { return $true }
      }
    }
    return $false
  } finally { $bitmap.Dispose() }
}

function Wait-EditorPaintedColor($control, [int[]]$rgb, [bool]$visible, [int]$height = 44) {
  for ($attempt = 0; $attempt -lt 25; $attempt++) {
    if ((Test-EditorPaintedColor $control.Current.BoundingRectangle $rgb $height) -eq $visible) { return }
    Start-Sleep -Milliseconds 100
  }
  $bounds = $control.Current.BoundingRectangle
  $saved = Get-Content -LiteralPath (Join-Path $terminalData 'appearance.json') -Raw -ErrorAction SilentlyContinue | ConvertFrom-Json
  throw "Unexpected painted RGB $($rgb -join ',') for $($control.Current.Name) at $bounds, expected visibility $visible. Color codes=$($saved.renderColorCodes), YAML titles=$($saved.yamlKeyValueCodexColors)."
}

function Check-EditorColors($window, [IntPtr]$handle) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $edit = [Windows.Automation.ControlType]::Edit
  $tree = [Windows.Automation.ControlType]::TreeItem
  $toggle = [Windows.Automation.TogglePattern]::Pattern
  $rgba = @(250, 15, 179)
  $minecraft = @(85, 255, 85)
  $yamlTitle = @(245, 224, 220)
  Click-Control (Wait-Control $window 'colors.yml' $tree) $handle
  $editor = Wait-Control $window '代码编辑器' $edit
  $outline = Wait-Control $window 'YAML 目录面板' $group
  $title = Wait-Control $outline 'palette-key' $button
  Wait-EditorPaintedColor $editor $rgba $false
  Wait-EditorPaintedColor $title $yamlTitle $false

  Open-AppearanceSettings $window 'GitHub Dark' 'Anthropic 字体风格'
  $settings = Wait-Control $window '外观内容' $group
  foreach ($label in '代码预览颜色渲染', 'YAML 键值 RGBA 标题配色') {
    $control = Wait-Control $window $label $button
    Show-ControlInViewport $window $settings $control
    $control.GetCurrentPattern($toggle).Toggle()
  }
  Invoke-WorkbenchControl $window '返回工作区'
  Assert-Foreground $handle
  $editor = Wait-Control $window '代码编辑器' $edit
  $title = Wait-Control (Wait-Control $window 'YAML 目录面板' $group) 'palette-key' $button
  Wait-EditorPaintedColor $editor $rgba $true
  Wait-EditorPaintedColor $editor $minecraft $true
  Wait-EditorPaintedColor $title $yamlTitle $true
  Set-OpenEditorText $window "palette-key: 'rgba(15, 225, 145, 1) &aMMMMMMMMMM &r恢复'`n"
  Wait-EditorPaintedColor $editor @(15, 225, 145) $true
  Wait-EditorPaintedColor $editor $rgba $false

  Open-AppearanceSettings $window 'GitHub Dark' 'Anthropic 字体风格'
  $control = Wait-Control $window '代码预览颜色渲染' $button
  Show-ControlInViewport $window (Wait-Control $window '外观内容' $group) $control
  $control.GetCurrentPattern($toggle).Toggle()
  Invoke-WorkbenchControl $window '返回工作区'
  $editor = Wait-Control $window '代码编辑器' $edit
  Wait-EditorPaintedColor $editor $minecraft $false
  $preferences = Get-Content -LiteralPath (Join-Path $terminalData 'appearance.json') -Raw | ConvertFrom-Json
  if ($preferences.renderColorCodes -or -not $preferences.yamlKeyValueCodexColors) {
    throw 'The independent editor color settings were not persisted.'
  }
  Set-OpenEditorText $window ([IO.File]::ReadAllText((Join-Path $workspace 'colors.yml')))
}

function Get-MarkdownTextControl($root, [string]$text) {
  $type = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Document)
  foreach ($document in $root.FindAll([Windows.Automation.TreeScope]::Descendants, $type)) {
    $pattern = $null
    if ($document.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
      if ($pattern.DocumentRange.GetText(-1).Contains($text)) { return $document }
    }
  }
}

function Wait-MarkdownTextControl($root, [string]$text) {
  for ($attempt = 0; $attempt -lt 25; $attempt++) {
    $document = Get-MarkdownTextControl $root $text
    if ($document) { return $document }
    Start-Sleep -Milliseconds 100
  }
  throw "Markdown text did not appear: $text"
}

function Find-MarkdownLinkPoint($document, [string]$label) {
  $text = $document.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange
  $range = $text.FindText($label, $false, $false)
  if ($range) {
    $rectangles = $range.GetBoundingRectangles()
    if ($rectangles.Count -ge 4 -and $rectangles[2] -gt 0 -and $rectangles[3] -gt 0) {
      return [Drawing.Point]::new([int]($rectangles[0] + $rectangles[2] / 2), [int]($rectangles[1] + $rectangles[3] / 2))
    }
  }
  # GPUI's table TextPattern exposes text but currently omits range bounds.
  # Read only this HWND's rendered pixels; never sample the active desktop.
  $bounds = $document.Current.BoundingRectangle
  $origin = [GpuiDesktop]::Bounds($handle)
  $bitmap = Get-GpuiWindowBitmap $handle
  try {
    $left = [Math]::Max(0, [int]$bounds.Left - $origin.Left)
    $top = [Math]::Max(0, [int]$bounds.Top - $origin.Top)
    $right = [Math]::Min($bitmap.Width, $left + [int]$bounds.Width)
    $bottom = [Math]::Min($bitmap.Height, $top + [Math]::Min([int]$bounds.Height, 140))
    for ($y = $top; $y -lt $bottom; $y++) {
      for ($x = $left; $x -lt $right; $x++) {
        $pixel = $bitmap.GetPixel($x, $y)
        if ($pixel.B -ge 210 -and $pixel.G -gt $pixel.R + 40 -and $pixel.B -gt $pixel.G + 40) {
          return [Drawing.Point]::new($origin.Left + $x + 1, $origin.Top + $y + 2)
        }
      }
    }
    $evidence = Join-Path $root '.agent/tmp/gpui-markdown-completion'
    [IO.Directory]::CreateDirectory($evidence) | Out-Null
    $bitmap.Save((Join-Path $evidence 'markdown-link.png'))
    Write-Verbose "Link document bounds: $bounds; window origin: $($origin.Left),$($origin.Top); source bounds: $left,$top,$right,$bottom; range found: $($null -ne $range)"
  } finally { $bitmap.Dispose() }
  throw "The Markdown link did not render in the test window: $label"
}

function Check-ParityBatch($window, [IntPtr]$handle) {
  $tree = [Windows.Automation.ControlType]::TreeItem
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $tab = [Windows.Automation.ControlType]::TabItem
  $edit = [Windows.Automation.ControlType]::Edit
  $menu = [Windows.Automation.ControlType]::MenuItem
  $value = [Windows.Automation.ValuePattern]::Pattern
  Write-Verbose 'Verify native Markdown heading color, live preference and reading keyboard navigation.'
  Invoke-WorkbenchControl $window 'parity.md' $tree
  $preview = Wait-Control $window '代码预览' $group
  $null = Wait-MarkdownTextControl $preview 'GPUI parity'
  # FNV-1a of the original heading key, indexing the shared 14-color palette.
  $headingRgb = @(235, 160, 172)
  Wait-EditorPaintedColor $preview $headingRgb $true 180
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '外观' $tab
  $setting = Wait-Control $window 'Markdown RGBA 标题配色' $button
  Show-ControlInViewport $window (Wait-Control $window '外观内容' $group) $setting
  $setting.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
  Invoke-WorkbenchControl $window '返回工作区'
  Wait-EditorPaintedColor (Wait-Control $window '代码预览' $group) $headingRgb $false 180
  $prefs = Get-Content -LiteralPath (Join-Path $terminalData 'appearance.json') -Raw | ConvertFrom-Json
  if ($prefs.markdownHeadingColorsEnabled -ne $false) { throw 'The Markdown heading preference did not persist.' }
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '外观' $tab
  $setting = Wait-Control $window 'Markdown RGBA 标题配色' $button
  Show-ControlInViewport $window (Wait-Control $window '外观内容' $group) $setting
  $setting.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
  Invoke-WorkbenchControl $window '返回工作区'
  Wait-EditorPaintedColor (Wait-Control $window '代码预览' $group) $headingRgb $true 180
  Invoke-WorkbenchControl $window 'notes.txt' $tree
  Invoke-WorkbenchControl $window 'parity.md' $tab
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x44, 0x20)
  Wait-EditorText $window "one`r`n"

  Write-Verbose 'Verify find movement and visible opacity changes without foreground input.'
  Invoke-WorkbenchControl $window '搜索'
  Invoke-WorkbenchControl $window '查找...' $menu
  $query = Wait-Control $window '查找目标' $edit
  $query.GetCurrentPattern($value).SetValue('one')
  Invoke-WorkbenchControl $window '计数(T)'
  $dialog = Wait-Control $window '编辑器查找' ([Windows.Automation.ControlType]::Window)
  $before = $dialog.Current.BoundingRectangle
  Write-Verbose "Find bounds before drag: $before"
  [GpuiWorkbenchInput]::DragWindow($handle, ($before.Left + 100), ($before.Top + 14), -55)
  for ($attempt=0; $attempt -lt 25; $attempt++) {
    $after = $dialog.Current.BoundingRectangle
    if ($after.Left -lt $before.Left - 30) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 25) {
    $evidence = Join-Path $root '.agent/tmp/gpui-markdown-completion'
    [IO.Directory]::CreateDirectory($evidence) | Out-Null
    $capture = Get-GpuiWindowBitmap $handle
    try { $capture.Save((Join-Path $evidence 'find-drag.png')) } finally { $capture.Dispose() }
    throw "The editor find dialog did not move: $before → $after."
  }
  Invoke-WorkbenchControl $window '始终' ([Windows.Automation.ControlType]::RadioButton)
  $slider = Wait-Control $window '透明度' ([Windows.Automation.ControlType]::Slider)
  $range = $slider.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern)
  $range.SetValue(100)
  Start-Sleep -Milliseconds 120
  $opaque = Get-GpuiWindowBitmap $handle
  try {
    $origin = [GpuiDesktop]::Bounds($handle)
    $x = [int]($after.Left - $origin.Left + 8)
    $y = [int]($after.Top - $origin.Top + 14)
    $full = $opaque.GetPixel($x, $y)
  } finally { $opaque.Dispose() }
  $range.SetValue(30)
  Start-Sleep -Milliseconds 150
  $transparent = Get-GpuiWindowBitmap $handle
  try { $faded = $transparent.GetPixel($x, $y) }
  finally { $transparent.Dispose() }
  $difference = [Math]::Abs([int]$full.R - $faded.R) + [Math]::Abs([int]$full.G - $faded.G) + [Math]::Abs([int]$full.B - $faded.B)
  if ($difference -lt 6) { throw 'The find opacity slider did not change the painted dialog.' }
  Invoke-WorkbenchControl $window '关闭查找'
  Wait-ControlGone $window '查找目标' $edit

  Write-Verbose 'Verify main-window plugin commands, preview lifecycle and hot reload.'
  Invoke-WorkbenchControl $window '插件命令夹具'
  Wait-ViewMessage $window '命令已执行'
  Invoke-WorkbenchControl $window 'fixture.ptest' $tree
  Wait-ViewMessage $window '已挂载 初始'
  [IO.File]::WriteAllText((Join-Path $workspace 'fixture.ptest'), '修改')
  Wait-ViewMessage $window '已更新 修改'
  Invoke-WorkbenchControl $window '源码'
  Wait-ViewMessage $window '已释放'
  Set-OpenEditorText $window '未保存'
  Invoke-WorkbenchControl $window '预览'
  Wait-ViewMessage $window '已挂载 未保存 草稿'
  if ([IO.File]::ReadAllText((Join-Path $workspace 'fixture.ptest')) -cne '修改') {
    throw 'The plugin preview wrote an unsaved buffer to disk.'
  }
  Invoke-WorkbenchControl $window '源码'
  Set-OpenEditorText $window '修改'
  $plugin = Join-Path $workspace '.superhigh/plugins/preview-fixture/main.js'
  [IO.File]::WriteAllText($plugin, [IO.File]::ReadAllText($plugin).Replace('插件命令夹具','新版夹具'))
  $null = Wait-Control $window '新版夹具' $button 60
  Wait-ControlGone $window '插件命令夹具' $button
  Invoke-WorkbenchControl $window '预览'
  Wait-ViewMessage $window '已挂载 修改'
  Invoke-WorkbenchControl $window '源码'

  Write-Verbose 'Verify ADB settings with an empty-device tool fixture; no real phone command runs.'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '手机端' $tab
  $adb = Wait-Control $window '设置' $group
  foreach ($label in @('连接手机','启动','停止','刷新页面','安装 APK')) {
    $null = Wait-Control $adb $label $button
  }
  Invoke-WorkbenchControl $window '返回工作区'
  $null = Check-ScrollSpeed $window 100
}

function Check-MarkdownReader($window, [IntPtr]$handle) {
  $tree = [Windows.Automation.ControlType]::TreeItem
  $edit = [Windows.Automation.ControlType]::Edit
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $status = [Windows.Automation.ControlType]::StatusBar
  $value = [Windows.Automation.ValuePattern]::Pattern
  Invoke-WorkbenchControl $window 'reading.md' $tree
  $preview = Wait-Control $window '代码预览' $group
  for ($attempt = 0; $attempt -lt 25; $attempt++) {
    if (Test-EditorPaintedColor $preview.Current.BoundingRectangle @(37, 243, 183) 160) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 25) { throw 'The Markdown reader did not paint the linked workspace image.' }
  Invoke-WorkbenchControl $window '展开表格'
  $reader = Wait-Control $window '表格阅读' $group
  $search = Wait-Control $reader '搜索表格内容或链接' $edit
  $null = Wait-Control $reader '2 条' $status
  $search.GetCurrentPattern($value).SetValue('unique-href')
  $null = Wait-Control $reader '1 条' $status
  $reference = Wait-MarkdownTextControl $reader 'Reference record'
  if (Get-MarkdownTextControl $reader 'Open record') { throw 'The unfiltered row remained visible.' }
  if (-not $BackgroundDesktop) { Focus-WorkbenchFixture $window $handle }
  $point = Find-MarkdownLinkPoint $reference 'Reference record'
  $savedClipboard = [Windows.Forms.Clipboard]::GetDataObject()
  $startingSequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
  $clipboardSequence = $null
  try {
    [GpuiWorkbenchInput]::ClickWindow($handle, $point.X, $point.Y, $true)
    $menu = Wait-Control $window '复制链接地址' ([Windows.Automation.ControlType]::MenuItem)
    $invoke = $null
    if ($menu.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
      $invoke.Invoke()
    } else {
      $bounds = $menu.Current.BoundingRectangle
      [GpuiWorkbenchInput]::ClickWindow($handle, $bounds.X + $bounds.Width / 2, $bounds.Y + $bounds.Height / 2)
    }
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      if ([GpuiWorkbenchInput]::ClipboardText() -ceq 'https://example.invalid/unique-href') {
        $clipboardSequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
        break
      }
      Start-Sleep -Milliseconds 100
    }
    if ($null -eq $clipboardSequence) {
      $changed = [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -ne $startingSequence
      $copied = [GpuiWorkbenchInput]::ClipboardText()
      $fixture = if ($copied -like '*example.invalid*') { $copied } else { '' }
      $owned = [GpuiWorkbenchInput]::GetClipboardOwner() -eq $handle
      throw "The table link menu did not copy the destination. Clipboard changed=$changed; owned=$owned; length=$($copied.Length); fixture text=$fixture."
    }
  } finally {
    if (($null -ne $clipboardSequence -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $clipboardSequence) -or
        [GpuiWorkbenchInput]::GetClipboardOwner() -eq $handle) {
      if ($savedClipboard) { [Windows.Forms.Clipboard]::SetDataObject($savedClipboard, $true) }
      else { [Windows.Forms.Clipboard]::Clear() }
    }
  }
  $search.GetCurrentPattern($value).SetValue('not in this table')
  $null = Wait-Control $reader '0 条' $status
  $search.GetCurrentPattern($value).SetValue('check.txt#L1C2')
  $null = Wait-Control $reader '1 条' $status
  $point = Find-MarkdownLinkPoint (Wait-MarkdownTextControl $reader 'Open record') 'Open record'
  [GpuiWorkbenchInput]::ClickWindow($handle, $point.X, $point.Y)
  Wait-ControlGone $window '表格阅读' $group
  $null = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TabItem)
  Wait-EditorText $window 'nested file'
  [GpuiWorkbenchInput]::TypeWindowText($handle, 'X')
  Wait-EditorText $window 'nXested file'
  Set-OpenEditorText $window 'nested file'
}

function Check-GitReview($window) {
  $buttonType = [Windows.Automation.ControlType]::Button
  $statusType = [Windows.Automation.ControlType]::StatusBar
  $expectedStatus = Invoke-GitFixture @('status', '--porcelain=v2')
  Invoke-WorkbenchControl $window 'Git'
  Write-Verbose 'Opened the Git panel.'
  Invoke-WorkbenchControl $window 'nested/审阅 文件.txt'
  Write-Verbose 'Selected the working diff.'
  $null = Wait-Control $window '选择原版第 7 行' $buttonType
  $null = Wait-Control $window '选择新版第 7 行' $buttonType
  Invoke-WorkbenchControl $window '展开全部代码'
  $null = Wait-Control $window '选择原版第 1 行' $buttonType
  Invoke-WorkbenchControl $window '折叠未改动代码'
  Invoke-WorkbenchControl $window '统一视图'
  $null = Wait-Control $window '并排视图' $buttonType
  Invoke-WorkbenchControl $window 'binary.dat'
  $null = Wait-Control $window '二进制文件，无法预览差异' $statusType
  Invoke-WorkbenchControl $window 'deleted.txt'
  $null = Wait-Control $window '选择原版第 1 行' $buttonType
  Invoke-WorkbenchControl $window 'added.txt'
  $null = Wait-Control $window '选择新版第 1 行' $buttonType
  Invoke-WorkbenchControl $window '历史'
  Write-Verbose 'Opened Git history.'
  Invoke-WorkbenchControl $window 'GPUI fixture update'
  Invoke-WorkbenchControl $window 'nested/审阅 文件.txt'
  $null = Wait-Control $window '选择原版第 7 行' $buttonType
  $null = Wait-Control $window '选择新版第 7 行' $buttonType
  Invoke-WorkbenchControl $window '当前源码'
  $null = Wait-Control $window '审阅 文件.txt' ([Windows.Automation.ControlType]::TabItem)
  $currentEditor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  $currentValue = $currentEditor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
  if ($currentValue -notmatch 'WORKING_REVISION') { throw 'Opening current source did not show the working version.' }
  if (Compare-Object $expectedStatus (Invoke-GitFixture @('status', '--porcelain=v2'))) {
    throw 'Reviewing Git changes modified the fixture status.'
  }
}

function Get-FixtureReplay($sandbox) {
  return Get-CimInstance Win32_Process -Filter "Name='gitlogue.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.Replace('/', '\').Contains($sandbox)
  }
}

function Wait-FixtureReplay($sandbox, [switch]$Stopped) {
  for ($attempt = 0; $attempt -lt 75; $attempt++) {
    $worker = @(Get-FixtureReplay $sandbox)
    if ($Stopped -and !$worker.Count) { return }
    if (!$Stopped -and $worker.Count -eq 1) { return $worker[0] }
    Start-Sleep -Milliseconds 100
  }
  if ($Stopped) { throw 'The isolated gitlogue process survived leaving playback.' }
  throw 'The isolated gitlogue process did not start.'
}

function Check-GitReplay($window, [IntPtr]$handle, $sandbox) {
  $button = [Windows.Automation.ControlType]::Button
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $group = [Windows.Automation.ControlType]::Group
  $edit = [Windows.Automation.ControlType]::Edit
  $before = Invoke-GitFixture @('status', '--porcelain=v2')
  Invoke-WorkbenchControl $window 'Git'
  Invoke-WorkbenchControl $window '回放'
  $null = Wait-Control $window 'Git 回放' $group
  $filter = (Wait-Control $window '筛选仓库' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $null = Wait-Control $window '回放仓库 gpui-fixture/local' $button -Enabled
  $empty = Wait-Control $window '回放仓库 gpui-fixture/empty' $button
  if ($empty.Current.IsEnabled) { throw 'The empty GitHub repository should be unavailable for playback.' }
  $filter.SetValue('local')
  Wait-ControlGone $window '回放仓库 gpui-fixture/empty' $button
  Invoke-WorkbenchControl $window '回放顺序'
  Invoke-WorkbenchControl $window '从最新' $menuItem
  Invoke-WorkbenchControl $window '打字速度'
  Invoke-WorkbenchControl $window '慢速' $menuItem
  $null = Wait-Control $window '开始回放' $button -Enabled
  Invoke-WorkbenchControl $window '开始回放'
  $worker = Wait-FixtureReplay $sandbox
  if ($worker.CommandLine -notmatch '--order\s+desc' -or $worker.CommandLine -notmatch '--speed\s+60') {
    throw 'The isolated gitlogue process did not receive the selected options.'
  }
  $null = Wait-Control $window '终端输出' $group
  $null = Wait-Control $window '停止' $button
  Invoke-WorkbenchControl $window '历史'
  Wait-FixtureReplay $sandbox -Stopped
  Invoke-WorkbenchControl $window '回放'
  $null = Wait-Control $window '重新回放' $button -Enabled
  $filter = (Wait-Control $window '筛选仓库' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  if ($filter.Current.Value -cne 'local') { throw 'Switching views cleared the repository filter.' }
  Invoke-WorkbenchControl $window '仅我的提交' ([Windows.Automation.ControlType]::CheckBox)
  Invoke-WorkbenchControl $window '回放仓库 gpui-fixture/local'
  $remoteWorker = Wait-FixtureReplay $sandbox
  if ($remoteWorker.CommandLine -match '[\\/]git-replay[\\/]' -or
      $remoteWorker.CommandLine -notmatch '--order\s+desc' -or $remoteWorker.CommandLine -notmatch '--author=gpui-fixture') {
    throw 'The matching remote did not reuse the open workspace with the selected replay options.'
  }
  $null = Wait-Control $window '终端输出' $group
  $null = Wait-Control $window '停止' $button
  [GpuiWorkbenchInput]::TypeWindowText($handle, 'q')
  Wait-FixtureReplay $sandbox -Stopped
  $null = Wait-Control $window '重新回放' $button -Enabled
  Invoke-WorkbenchControl $window '重新回放'
  $lastWorker = Wait-FixtureReplay $sandbox
  Invoke-WorkbenchControl $window 'Git'
  Wait-FixtureReplay $sandbox -Stopped
  Invoke-WorkbenchControl $window 'Git'
  $filter = (Wait-Control $window '筛选仓库' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $filter.SetValue('cached')
  Invoke-WorkbenchControl $window '回放仓库 gpui-fixture/cached'
  $cachedWorker = Wait-FixtureReplay $sandbox
  $cache = Join-Path $terminalData 'git-replay/gpui-fixture/cached'
  if ($cachedWorker.CommandLine -notmatch '[\\/]git-replay[\\/]gpui-fixture[\\/]cached' -or
      !(Test-Path -LiteralPath (Join-Path $cache '.git/config')) -or
      (Test-Path -LiteralPath (Join-Path $cache 'notes.txt'))) {
    throw 'Selecting an external repository did not create and play its no-checkout cache.'
  }
  Invoke-WorkbenchControl $window '停止'
  Wait-FixtureReplay $sandbox -Stopped
  Invoke-WorkbenchControl $window 'Git'
  if (Compare-Object $before (Invoke-GitFixture @('status', '--porcelain=v2'))) {
    throw 'Replaying Git commits changed the isolated working tree.'
  }
  return @($worker.ProcessId, $remoteWorker.ProcessId, $lastWorker.ProcessId, $cachedWorker.ProcessId)
}

function Check-TreeKeyboard($window, [IntPtr]$handle) {
  $treeItem = [Windows.Automation.ControlType]::TreeItem
  $tab = [Windows.Automation.ControlType]::TabItem
  $edit = [Windows.Automation.ControlType]::Edit
  $button = [Windows.Automation.ControlType]::Button
  $collapse = Get-Control $window '收起所有文件夹' $button
  if ($collapse.Current.IsEnabled) { Invoke-WorkbenchControl $window '收起所有文件夹' }
  $nested = (Wait-Control $window 'nested' $treeItem).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($handle, $nested.Left + 20, $nested.Top + $nested.Height / 2)
  $null = Wait-Control $window 'check.txt' $treeItem
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x25, 0x4B)
  Wait-ControlGone $window 'check.txt' $treeItem
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x27, 0x4D)
  $null = Wait-Control $window 'check.txt' $treeItem
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x28, 0x50)
  Wait-ControlGone $window 'check.txt' $tab
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0D, 0x1C)
  $null = Wait-Control $window 'check.txt' $tab
  Wait-EditorText $window 'nested file'
  $file = (Wait-Control $window 'check.txt' $treeItem).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($handle, $file.Left + 28, $file.Top + $file.Height / 2)
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x71, 0x3C)
  $field = (Wait-Control $window '名称' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $field.SetValue('keyboard-check.txt')
  Invoke-WorkbenchControl $window '确定'
  $file = (Wait-Control $window 'keyboard-check.txt' $treeItem).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($handle, $file.Left + 28, $file.Top + $file.Height / 2)
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x2E, 0x53)
  $null = Wait-Control $window '删除' $button
  $null = Wait-Control $window '取消' $button -Enabled
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x1B, 0x01)
  Wait-ControlGone $window '取消' $button
  if (!(Test-Path -LiteralPath (Join-Path $workspace 'nested/keyboard-check.txt'))) {
    throw 'Cancelling the keyboard deletion lost the renamed fixture.'
  }
}

function Wait-EditorText($window, [string]$expected) {
  $edit = [Windows.Automation.ControlType]::Edit
  $value = [Windows.Automation.ValuePattern]::Pattern
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $editor = Wait-Control $window '代码编辑器' $edit
    $actual = $editor.GetCurrentPattern($value).Current.Value
    if ($actual.Replace("`r`n", "`n") -ceq $expected.Replace("`r`n", "`n")) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "Editor contents differ. Expected $($expected | ConvertTo-Json -Compress), got $($actual | ConvertTo-Json -Compress)."
}

function Wait-FileBytes([string]$path, [byte[]]$bytes) {
  $expected = [Convert]::ToHexString($bytes)
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if ((Test-Path -LiteralPath $path -PathType Leaf) -and
        [Convert]::ToHexString([IO.File]::ReadAllBytes($path)) -ceq $expected) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "Unexpected file bytes for $([IO.Path]::GetFileName($path))."
}

function Wait-ViewMessage($window, [string]$message) {
  $name = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, $message)
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if ($window.FindFirst([Windows.Automation.TreeScope]::Descendants, $name)) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "Expected accessible message did not appear: $message"
}

function Wait-MarkdownText($window, [string]$text) {
  $type = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Document)
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    foreach ($document in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $type)) {
      $pattern = $null
      if ($document.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
        if ($pattern.DocumentRange.GetText(-1).StartsWith($text, [StringComparison]::Ordinal)) { return $document }
      }
    }
    Start-Sleep -Milliseconds 100
  }
  $seen = foreach ($document in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $type)) {
    $pattern = $null
    if ($document.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) {
      $pattern.DocumentRange.GetText(160)
    } else { "[$($document.Current.Name) with no TextPattern]" }
  }
  throw "Markdown text did not appear: $text. Documents: $($seen -join '; ')"
}

function Click-MarkdownFirstLink($window, [string]$text) {
  $document = Wait-MarkdownText $window $text
  $rect = $document.Current.BoundingRectangle
  if ($rect.IsEmpty) { throw "Markdown document has empty bounds: $text" }
  # TextView exposes the document text and its bounds, without per-character bounds.
  $activity = Wait-Control $window '活动栏' ([Windows.Automation.ControlType]::Group)
  $scale = $activity.Current.BoundingRectangle.Width / 44
  [GpuiWorkbenchInput]::ClickWindow($window.Current.NativeWindowHandle, $rect.X + 18 * $scale, $rect.Y + 9 * $scale)
}

function Select-EditorEncoding($window, [string]$mode, [string]$format) {
  $button = [Windows.Automation.ControlType]::Button
  $menu = [Windows.Automation.ControlType]::MenuItem
  if (Get-Control $window '文件编码' $button) {
    Invoke-WorkbenchControl $window '文件编码'
  } else {
    $null = Wait-Control $window '文件操作' $button -Enabled
    Invoke-WorkbenchControl $window '文件操作'
    Invoke-WorkbenchControl $window '文件编码' $menu
  }
  Invoke-WorkbenchControl $window $mode
  Invoke-WorkbenchControl $window $format
  Wait-ControlGone $window '重新打开' $button
}

function Check-EditorEncoding($window) {
  $tree = [Windows.Automation.ControlType]::TreeItem
  $edit = [Windows.Automation.ControlType]::Edit
  $text = [Windows.Automation.ControlType]::Text
  $menu = [Windows.Automation.ControlType]::MenuItem
  $tab = [Windows.Automation.ControlType]::TabItem
  $value = [Windows.Automation.ValuePattern]::Pattern
  Write-Verbose 'Reopen undecoded UTF-16 from the workspace editor.'
  Invoke-WorkbenchControl $window 'unmarked.txt' $tree
  $null = Wait-Control $window 'unmarked.txt' $tab
  Select-EditorEncoding $window '重新打开' 'UTF-16 LE'
  Wait-EditorText $window $unmarkedText
  $draft = "更新 😀`r`n"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue($draft)
  $null = Wait-Control $window 'unmarked.txt •' $tab
  Select-EditorEncoding $window '重新打开' 'Windows-1252'
  Wait-ViewMessage $window '请先保存或放弃未保存的修改，再切换文件编码'
  Wait-EditorText $window $draft
  Wait-FileBytes $unmarked $utf16.GetBytes($unmarkedText)
  Invoke-WorkbenchControl $window '文件操作'
  Invoke-WorkbenchControl $window '保存' $menu
  Wait-FileBytes $unmarked $utf16.GetBytes($draft)
  $null = Wait-Control $window 'unmarked.txt' $tab
  Select-EditorEncoding $window '按编码保存' 'GBK'
  Wait-ViewMessage $window '内容无法用 GBK 表示，请选择 UTF-8 或其他编码'
  Wait-FileBytes $unmarked $utf16.GetBytes($draft)
  Select-EditorEncoding $window '按编码保存' 'UTF-8 BOM'
  Wait-FileBytes $unmarked ($encoding.GetPreamble() + $encoding.GetBytes($draft))

  Write-Verbose 'Verify mixed-encoding protection and explicit conversion.'
  Invoke-WorkbenchControl $window 'mixed.log' $tree
  $null = Wait-Control $window 'mixed.log' $tab
  $original = $legacyPrefix + $legacySuffix
  Wait-EditorText $window $original
  $mixedDraft = $original + "追加 😀`r`n"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue($mixedDraft)
  $null = Wait-Control $window 'mixed.log •' $tab
  Invoke-WorkbenchControl $window '文件操作'
  Invoke-WorkbenchControl $window '保存' $menu
  Wait-ViewMessage $window '检测到混合编码文件，请在编码菜单中选择“按编码保存”并转换为单一编码后再保存'
  Wait-FileBytes $mixed $mixedBytes
  Select-EditorEncoding $window '按编码保存' 'UTF-8'
  Wait-FileBytes $mixed ([Text.Encoding]::UTF8.GetBytes($mixedDraft))
  Select-EditorEncoding $window '按编码保存' 'UTF-8 BOM'
  Wait-FileBytes $mixed ($encoding.GetPreamble() + $encoding.GetBytes($mixedDraft))

  Write-Verbose 'Verify IUI still renders and reloads after a source encoding conversion.'
  Invoke-WorkbenchControl $window 'encoding.shui' $tree
  $null = Wait-Control $window '转码保留界面' $text 70
  Invoke-WorkbenchControl $window '源码'
  Wait-EditorText $window $iuiBefore
  Select-EditorEncoding $window '按编码保存' 'UTF-16 LE'
  Wait-FileBytes $encodedIui $utf16.GetBytes($iuiBefore)
  Invoke-WorkbenchControl $window '界面预览'
  $null = Wait-Control $window '转码保留界面' $text 70
  [IO.File]::WriteAllBytes($encodedIui, $utf16.GetBytes($iuiBefore.Replace('转码保留界面', '转码后外部刷新')))
  $null = Wait-Control $window '转码后外部刷新' $text 70

  Write-Verbose 'Verify reopening and conversion in the separate editor.'
  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $standalone = Wait-IuiEditorWindow $gpui
  $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
  $null = Wait-Control $standalone '转码后外部刷新' $text 70
  [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
  Invoke-WorkbenchControl $standalone 'standalone-encoding.txt' $tree
  $null = Wait-Control $standalone '文件编码' ([Windows.Automation.ControlType]::Button)
  Select-EditorEncoding $standalone '重新打开' 'UTF-16 LE'
  Wait-EditorText $standalone $unmarkedText
  Select-EditorEncoding $standalone '按编码保存' 'UTF-8 BOM'
  Wait-FileBytes $unmarkedStandalone ($encoding.GetPreamble() + $encoding.GetBytes($unmarkedText))
  Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
  for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsWindow($standaloneHandle); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if ([GpuiWorkbenchInput]::IsWindow($standaloneHandle)) { throw 'The standalone encoding test window did not close.' }
  [pscustomobject]@{ Pid = $gpui.Id; EditorEncoding = 'passed'; StandaloneEncoding = 'passed'; IuiEncoding = 'passed'; Exe = $exePath }
}

function Set-EditorSaveMode($window, [string]$current, [string]$next) {
  $button = [Windows.Automation.ControlType]::Button
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '配置' ([Windows.Automation.ControlType]::TabItem)
  Invoke-WorkbenchControl $window "自动保存 $current"
  Invoke-WorkbenchControl $window $next ([Windows.Automation.ControlType]::MenuItem)
  $null = Wait-Control $window "自动保存 $next" $button
  Invoke-WorkbenchControl $window '返回工作区'
  Wait-ControlGone $window "自动保存 $next" $button
}

function Set-TestScrollSpeed($window, [int]$previous, [int]$next) {
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '配置' ([Windows.Automation.ControlType]::TabItem)
  Invoke-WorkbenchControl $window "默认滚动速度 $previous%"
  Invoke-WorkbenchControl $window "$next%" ([Windows.Automation.ControlType]::MenuItem)
  $null = Wait-Control $window "默认滚动速度 $next%" ([Windows.Automation.ControlType]::Button)
  Invoke-WorkbenchControl $window '返回工作区'
}

function Measure-TreeWheel($window, [IntPtr]$target) {
  $panel = (Wait-Control $window '文件资源管理器' ([Windows.Automation.ControlType]::Group)).Current.BoundingRectangle
  $tree = [Windows.Automation.ControlType]::TreeItem
  $x = [int]($panel.Left + $panel.Width / 2)
  $y = [int]($panel.Top + 160)
  [GpuiWorkbenchInput]::ScrollWindow($target, $x, $y, 2400)
  Start-Sleep -Milliseconds 150
  $before = (Wait-Control $window 'scroll-013.txt' $tree).Current.BoundingRectangle.Top
  [GpuiWorkbenchInput]::ScrollWindow($target, $x, $y, -120)
  Start-Sleep -Milliseconds 200
  return $before - (Wait-Control $window 'scroll-013.txt' $tree).Current.BoundingRectangle.Top
}

function Check-ScrollSpeed($window, [int]$initial = 125) {
  $tree = [Windows.Automation.ControlType]::TreeItem
  Set-TestScrollSpeed $window $initial 100
  $folder = (Wait-Control $window 'scroll-fixture' $tree).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($handle, $folder.Left + 24, $folder.Top + $folder.Height / 2)
  $null = Wait-Control $window 'scroll-013.txt' $tree
  $tree100 = Measure-TreeWheel $window $handle
  Invoke-WorkbenchControl $window '收起所有文件夹'
  Wait-ControlGone $window 'scroll-013.txt' $tree
  Set-TestScrollSpeed $window 100 250
  $saved = Get-Content -LiteralPath (Join-Path $terminalData 'scroll-speed.json') -Raw | ConvertFrom-Json
  if ($saved.scrollSpeedPercent -ne 250) { throw 'The GPUI scroll preference did not persist.' }
  $folder = (Wait-Control $window 'scroll-fixture' $tree).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($handle, $folder.Left + 24, $folder.Top + $folder.Height / 2)
  $null = Wait-Control $window 'scroll-013.txt' $tree
  $tree250 = Measure-TreeWheel $window $handle
  if ($tree100 -le 0 -or $tree250 -lt $tree100 * 2) { throw "File tree scroll speed did not increase. Pixels: $tree100 at 100%, $tree250 at 250%." }
  Invoke-WorkbenchControl $window '收起所有文件夹'
  Wait-ControlGone $window 'scroll-013.txt' $tree
  return @{ DefaultPixels = $tree100; FasterPixels = $tree250 }
}

function Check-EditorSaving($window) {
  $scroll = Check-ScrollSpeed $window
  $tree = [Windows.Automation.ControlType]::TreeItem
  $edit = [Windows.Automation.ControlType]::Edit
  $text = [Windows.Automation.ControlType]::Text
  $tab = [Windows.Automation.ControlType]::TabItem
  $button = [Windows.Automation.ControlType]::Button
  $value = [Windows.Automation.ValuePattern]::Pattern
  $prefix = $encoding.GetPreamble()
  Write-Verbose 'Verify delayed and focus-change saves keep the original target and encoding.'
  Set-EditorSaveMode $window '关闭' '延迟后保存'
  Invoke-WorkbenchControl $window 'save-a.txt' $tree
  Wait-EditorText $window "初始甲`r`n"
  $delayed = "延迟甲`r`n"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue($delayed)
  $null = Wait-Control $window 'save-a.txt •' $tab
  Invoke-WorkbenchControl $window 'save-b.txt' $tree
  Wait-EditorText $window "初始乙`r`n"
  Wait-FileBytes $saveA ($prefix + $encoding.GetBytes($delayed))
  Wait-FileBytes $saveB ($prefix + $encoding.GetBytes("初始乙`r`n"))
  Set-EditorSaveMode $window '延迟后保存' '失去焦点时保存'
  $focusDraft = "焦点乙`r`n"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue($focusDraft)
  $null = Wait-Control $window 'save-b.txt •' $tab
  Wait-FileBytes $saveB ($prefix + $encoding.GetBytes("初始乙`r`n"))
  Invoke-WorkbenchControl $window 'save-a.txt' $tree
  Wait-FileBytes $saveB ($prefix + $encoding.GetBytes($focusDraft))
  Set-EditorSaveMode $window '失去焦点时保存' '关闭'
  $savedMode = Get-Content -LiteralPath (Join-Path $terminalData 'editor-save.json') -Raw | ConvertFrom-Json
  if ($savedMode.autoSave -cne 'off') { throw 'Editor save mode did not persist.' }

  Write-Verbose 'Verify per-file realtime save, external refresh, and conflict confirmation.'
  Invoke-WorkbenchControl $window '实时保存'
  $live = "实时甲`r`n"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue($live)
  Wait-FileBytes $saveA ($prefix + $encoding.GetBytes($live))
  Invoke-WorkbenchControl $window '实时保存'
  $external = "外部甲`r`n"
  [IO.File]::WriteAllText($saveA, $external, $encoding)
  Wait-EditorText $window $external
  $draft = "保留草稿`r`n"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue($draft)
  $null = Wait-Control $window 'save-a.txt •' $tab
  $external = "外部冲突甲`r`n"
  [IO.File]::WriteAllText($saveA, $external, $encoding)
  Wait-ViewMessage $window '磁盘文件已变化或无法读取，当前内容已保留'
  Wait-EditorText $window $draft
  Wait-FileBytes $saveA ($prefix + $encoding.GetBytes($external))
  Invoke-WorkbenchControl $window '从磁盘重新读取'
  Invoke-WorkbenchControl $window '取消'
  Wait-ControlGone $window '放弃草稿并重新读取' $button
  Wait-EditorText $window $draft
  Invoke-WorkbenchControl $window '从磁盘重新读取'
  Invoke-WorkbenchControl $window '放弃草稿并重新读取'
  Wait-EditorText $window $external
  Wait-ControlGone $window '从磁盘重新读取' $button

  Write-Verbose 'Verify standalone source autosave and reading external edits.'
  Invoke-WorkbenchControl $window 'save-preview.shui' $tree
  $null = Wait-Control $window '保存验收界面' $text 70
  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $standalone = Wait-IuiEditorWindow $gpui
  $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
  $null = Wait-Control $standalone '保存验收界面' $text 70
  [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
  $folder = (Wait-Control $standalone 'scroll-fixture' $tree).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($standaloneHandle, $folder.Left + 24, $folder.Top + $folder.Height / 2)
  $null = Wait-Control $standalone 'scroll-013.txt' $tree
  $standalone250 = Measure-TreeWheel $standalone $standaloneHandle
  if ($standalone250 -lt $scroll.DefaultPixels * 2) {
    throw "The independent editor did not apply the scroll speed. Pixels: $standalone250 at 250%."
  }
  Invoke-WorkbenchControl $standalone '收起所有文件夹'
  Wait-ControlGone $standalone 'scroll-013.txt' $tree
  Invoke-WorkbenchControl $standalone 'save-b.txt' $tree
  Wait-EditorText $standalone $focusDraft
  Invoke-WorkbenchControl $standalone '实时保存'
  $newDraft = "独立保存乙`r`n"
  (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value).SetValue($newDraft)
  Wait-FileBytes $saveB ($prefix + $encoding.GetBytes($newDraft))
  $externalB = "独立外部更新乙`r`n"
  [IO.File]::WriteAllText($saveB, $externalB, $encoding)
  Wait-EditorText $standalone $externalB
  Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
  Wait-ControlGone $standalone '关闭编辑器窗口' $button
  Invoke-FileAction $window '关闭所有打开文件'
  Wait-ControlGone $window 'save-a.txt' $tab
  [pscustomobject]@{
    Pid = $gpui.Id; ScrollSpeed = 'passed'; FileTreePixels = "$($scroll.DefaultPixels) → $($scroll.FasterPixels)"
    StandaloneFileTreePixels = $standalone250; EditorSaving = 'passed'; StandaloneSaving = 'passed'; Exe = $exePath
  }
}

function Invoke-FileAction($window, [string]$label) {
  Invoke-WorkbenchControl $window '文件操作'
  Invoke-WorkbenchControl $window $label ([Windows.Automation.ControlType]::MenuItem)
}

function Set-OpenEditorText($window, [string]$text) {
  $control = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  $control.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($text)
}

function Check-EditorFileTabs($window) {
  $tree = [Windows.Automation.ControlType]::TreeItem
  $tab = [Windows.Automation.ControlType]::TabItem
  $strip = Wait-Control $window '文件标签' ([Windows.Automation.ControlType]::Tab)
  foreach ($name in @('notes.txt', 'peer-actions.txt', 'source-actions.txt')) {
    Invoke-WorkbenchControl $window $name $tree
    $null = Wait-Control $strip $name $tab
  }
  $first = (Wait-Control $strip 'notes.txt' $tab).Current.BoundingRectangle
  $last = (Wait-Control $strip 'source-actions.txt' $tab).Current.BoundingRectangle
  $origin = [int]($first.Left + $first.Width / 2)
  [GpuiWorkbenchInput]::DragWindow($handle, $origin, ($first.Top + $first.Height / 2), ($last.Right - 2 - $origin))
  $moved = $false
  for ($attempt = 0; $attempt -lt 30 -and !$moved; $attempt++) {
    $first = (Wait-Control $strip 'notes.txt' $tab).Current.BoundingRectangle
    $last = (Wait-Control $strip 'source-actions.txt' $tab).Current.BoundingRectangle
    $moved = $first.Left -gt $last.Left
    if (!$moved) { Start-Sleep -Milliseconds 100 }
  }
  if (!$moved) { throw 'Dragging the first file tab did not move it past the last tab.' }
  Wait-EditorText $window $actionsBase
  Invoke-WorkbenchControl $window 'notes.txt' $tab
  Wait-EditorText $window "one`r`n"
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x27, 0x4D)
  Wait-EditorText $window $actionsBase
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x41, 0x1E)
  Wait-EditorText $window "one`r`n"

  $savedClipboard = [Windows.Forms.Clipboard]::GetDataObject()
  $clipboardSequence = $null
  $sourceTab = (Wait-Control $strip 'source-actions.txt' $tab).Current.BoundingRectangle
  try {
    foreach ($item in @(
      @{Label='复制相对路径'; Value='source-actions.txt'},
      @{Label='复制完整路径'; Value=$actionsSource.Replace('\','/')}
    )) {
      [GpuiWorkbenchInput]::ClickWindow($handle, $sourceTab.Left + $sourceTab.Width / 2, $sourceTab.Top + $sourceTab.Height / 2, $true)
      $null = Wait-Control $window '在文件资源管理器中打开' ([Windows.Automation.ControlType]::MenuItem)
      Invoke-WorkbenchControl $window $item.Label ([Windows.Automation.ControlType]::MenuItem)
      for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if ([Windows.Forms.Clipboard]::GetText() -ceq $item.Value) {
          $clipboardSequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
          break
        }
        Start-Sleep -Milliseconds 100
      }
      if ($attempt -eq 20) { throw 'The tab context menu did not copy the requested file path.' }
    }
  } finally {
    if ($null -ne $clipboardSequence -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $clipboardSequence) {
      if ($savedClipboard) { [Windows.Forms.Clipboard]::SetDataObject($savedClipboard, $true) }
      else { [Windows.Forms.Clipboard]::Clear() }
    }
  }
  Wait-EditorText $window $actionsBase

  foreach ($name in $wideFileNames) {
    Invoke-WorkbenchControl $window $name $tree
    Wait-EditorText $window $name
  }
  $end = Wait-Control $strip $wideFileNames[-1] $tab
  $bounds = $strip.Current.BoundingRectangle
  $before = $end.Current.BoundingRectangle.Left
  if ($before -ge $bounds.Right) { throw 'The active file tab did not scroll into view.' }
  [GpuiWorkbenchInput]::ScrollWindow($handle, $bounds.Left + 14, $bounds.Top + 12, 720)
  for ($attempt = 0; $attempt -lt 25; $attempt++) {
    if ($end.Current.BoundingRectangle.Left -gt $before + 8 -or $end.Current.IsOffscreen) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 25) { throw 'Scrolling down the tab strip did not expose earlier file tabs.' }
  Wait-EditorText $window $wideFileNames[-1]
  Invoke-FileAction $window '关闭所有打开文件'
  Wait-ControlGone $window $wideFileNames[-1] $tab
  [pscustomobject]@{ Pid = $gpui.Id; TabReorder = 'passed'; TabNavigation = 'passed'; TabPaths = 'passed'; Exe = $exePath }
}

function Check-EditorFileActions($window) {
  Check-EditorFileTabs $window
  $tree = [Windows.Automation.ControlType]::TreeItem
  $tab = [Windows.Automation.ControlType]::TabItem
  $button = [Windows.Automation.ControlType]::Button
  $menu = [Windows.Automation.ControlType]::MenuItem
  $text = [Windows.Automation.ControlType]::Text
  $prefix = $encoding.GetPreamble()
  Write-Verbose 'Verify Save As cancellation, BOM preservation, and retargeting.'
  Invoke-WorkbenchControl $window 'source-actions.txt' $tree
  Wait-EditorText $window $actionsBase
  $copy = "另存为副本`r`n"
  Set-OpenEditorText $window $copy
  $null = Wait-Control $window 'source-actions.txt •' $tab
  Invoke-FileAction $window '另存为...'
  Complete-IsolatedSaveDialog $window 'source-actions.txt' $null
  Wait-EditorText $window $copy
  Wait-FileBytes $actionsSource ($prefix + $encoding.GetBytes($actionsBase))
  Invoke-FileAction $window '另存为...'
  Complete-IsolatedSaveDialog $window 'source-actions.txt' $actionsCopy
  $null = Wait-Control $window 'copy-actions.txt' $tab
  Wait-ControlGone $window 'source-actions.txt •' $tab
  Wait-FileBytes $actionsCopy ($prefix + $encoding.GetBytes($copy))
  Wait-FileBytes $actionsSource ($prefix + $encoding.GetBytes($actionsBase))

  Write-Verbose 'Verify Save All, selection scope, and Save and Close for a single file.'
  $copy = "全部保存甲`r`n"
  $peer = "全部保存乙`r`n"
  Set-OpenEditorText $window $copy
  $null = Wait-Control $window 'copy-actions.txt •' $tab
  Invoke-WorkbenchControl $window 'peer-actions.txt' $tree
  Wait-EditorText $window $actionsBase
  Set-OpenEditorText $window $peer
  $null = Wait-Control $window 'peer-actions.txt •' $tab
  Invoke-FileAction $window '保存全部'
  Wait-FileBytes $actionsCopy ($prefix + $encoding.GetBytes($copy))
  Wait-FileBytes $actionsPeer ($prefix + $encoding.GetBytes($peer))
  Invoke-WorkbenchControl $window '打开文件标签列表'
  Invoke-WorkbenchControl $window '选择文件 peer-actions.txt' ([Windows.Automation.ControlType]::CheckBox)
  Invoke-WorkbenchControl $window '关闭已选'
  Wait-ControlGone $window 'peer-actions.txt' $tab
  Wait-EditorText $window $copy

  $savedOnClose = "单文件保存并关闭`r`n"
  Set-OpenEditorText $window $savedOnClose
  $null = Wait-Control $window 'copy-actions.txt •' $tab
  Invoke-FileAction $window '关闭当前文件'
  Invoke-WorkbenchControl $window '保存并关闭'
  Wait-ControlGone $window 'copy-actions.txt' $tab
  Wait-FileBytes $actionsCopy ($prefix + $encoding.GetBytes($savedOnClose))
  Invoke-WorkbenchControl $window 'copy-actions.txt' $tree
  Wait-EditorText $window $savedOnClose
  Set-OpenEditorText $window "暂不关闭`r`n"
  $null = Wait-Control $window 'copy-actions.txt •' $tab
  Invoke-FileAction $window '关闭所有打开文件'
  Invoke-WorkbenchControl $window '取消'
  Wait-ControlGone $window '保存并关闭' $button
  Wait-EditorText $window "暂不关闭`r`n"
  Invoke-FileAction $window '关闭所有打开文件'
  Invoke-WorkbenchControl $window '放弃修改并关闭'
  Wait-ControlGone $window 'copy-actions.txt •' $tab
  Wait-FileBytes $actionsCopy ($prefix + $encoding.GetBytes($savedOnClose))

  Write-Verbose 'Verify Save As and closing a standalone editor.'
  Invoke-WorkbenchControl $window 'actions-preview.shui' $tree
  $null = Wait-Control $window '文件操作验收界面' $text 70
  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $standalone = Wait-IuiEditorWindow $gpui
  $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
  $null = Wait-Control $standalone '文件操作验收界面' $text 70
  [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
  Invoke-WorkbenchControl $standalone 'standalone-actions.txt' $tree
  Wait-EditorText $standalone $actionsBase
  $standaloneCopy = Join-Path $workspace 'standalone-copy.txt'
  Set-OpenEditorText $standalone "独立另存为`r`n"
  Invoke-FileAction $standalone '另存为...'
  Complete-IsolatedSaveDialog $standalone 'standalone-actions.txt' $standaloneCopy
  Wait-FileBytes $standaloneCopy ($prefix + $encoding.GetBytes("独立另存为`r`n"))
  $null = Wait-Control $standalone 'standalone-copy.txt' $tree
  Set-OpenEditorText $standalone "独立保存并关闭`r`n"
  Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
  Invoke-WorkbenchControl $standalone '保存并关闭'
  for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsWindow($standaloneHandle); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if ([GpuiWorkbenchInput]::IsWindow($standaloneHandle)) { throw 'The standalone editor did not close.' }
  Wait-FileBytes $actionsStandalone ($prefix + $encoding.GetBytes($actionsBase))
  Wait-FileBytes $standaloneCopy ($prefix + $encoding.GetBytes("独立保存并关闭`r`n"))

  Write-Verbose 'Verify main-window Save and Close across workspace tabs, including a conflicted draft.'
  Invoke-WorkbenchControl $window 'copy-actions.txt' $tree
  Wait-EditorText $window $savedOnClose
  $mainDraft = "第一工作区草稿`r`n"
  Set-OpenEditorText $window $mainDraft
  $null = Wait-Control $window 'copy-actions.txt •' $tab
  Invoke-WorkbenchControl $window '文件'
  Invoke-WorkbenchControl $window '打开工作区…' $menu
  Select-TestWorkspaceFolder $window $actionsWorkspace
  Invoke-WorkbenchControl $window 'other-workspace.txt' $tree
  Wait-EditorText $window $actionsBase
  $otherDraft = "第二工作区草稿`r`n"
  Set-OpenEditorText $window $otherDraft
  $null = Wait-Control $window 'other-workspace.txt •' $tab
  $external = "磁盘上有新的内容`r`n"
  [IO.File]::WriteAllText($actionsCopy, $external, $encoding)
  Invoke-WorkbenchControl $window '关闭窗口'
  Invoke-WorkbenchControl $window '保存并关闭'
  Wait-ViewMessage $window '文件已在外部修改，当前编辑内容已保留'
  Wait-FileBytes $actionsCopy ($prefix + $encoding.GetBytes($external))
  Invoke-WorkbenchControl $window '工作区' $tab
  Wait-EditorText $window $mainDraft
  [IO.File]::WriteAllText($actionsCopy, $savedOnClose, $encoding)
  Invoke-WorkbenchControl $window '关闭窗口'
  Invoke-WorkbenchControl $window '保存并关闭'
  if (-not $gpui.WaitForExit(5000)) { throw 'The isolated app did not exit after saving both workspaces.' }
  Wait-FileBytes $actionsCopy ($prefix + $encoding.GetBytes($mainDraft))
  Wait-FileBytes $actionsOther ($prefix + $encoding.GetBytes($otherDraft))
  [pscustomobject]@{ Pid = $gpui.Id; SaveAs = 'passed'; FileBatchActions = 'passed'; Standalone = 'passed'; MultiWorkspaceClose = 'passed'; Exe = $exePath }
}

function Get-EditorSearchFields($window, [int]$count) {
  $edit = [Windows.Automation.ControlType]::Edit
  $panel = Wait-Control $window '代码预览' ([Windows.Automation.ControlType]::Group)
  $editType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $edit)
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $fields = @($panel.FindAll([Windows.Automation.TreeScope]::Descendants, $editType) |
      Where-Object { $_.Current.Name -eq '' } | Sort-Object { $_.Current.BoundingRectangle.Top })
    if ($fields.Count -eq $count) { return $fields }
    Start-Sleep -Milliseconds 100
  }
  throw "Expected $count native search inputs, found $($fields.Count)."
}

function Check-EditorPicker($window, [IntPtr]$handle) {
  $edit = [Windows.Automation.ControlType]::Edit
  $button = [Windows.Automation.ControlType]::Button
  $value = [Windows.Automation.ValuePattern]::Pattern
  $tab = [Windows.Automation.ControlType]::TabItem
  $group = [Windows.Automation.ControlType]::Group
  $text = [Windows.Automation.ControlType]::Text
  $tree = [Windows.Automation.ControlType]::TreeItem
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $menu = [Windows.Automation.ControlType]::Menu
  Invoke-WorkbenchControl $window 'notes.txt' $tree
  $null = Wait-Control $window 'notes.txt' $tab
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '键盘快捷键' $tab
  $shortcuts = Wait-Control $window '键盘快捷键内容' $group
  $null = Wait-Control $shortcuts '打开 / 关闭编辑器选择，F4' $group
  Invoke-WorkbenchControl $window '返回工作区'
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x73, 0x3e)
  $null = Wait-Control $window '搜索编辑器' $edit
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x73, 0x3e)
  Wait-ControlGone $window '搜索编辑器' $edit
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x73, 0x3e)
  $picker = Wait-Control $window '编辑器选择' $group
  $pickerInput = Wait-Control $picker '搜索编辑器' $edit
  $pickerInput.GetCurrentPattern($value).SetValue('source-fixture')
  $null = Wait-Control $picker 'source-fixture' $button
  Wait-ControlGone $picker 'Skill 概览' $button
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0D, 0x1c)
  Wait-ControlGone $window '编辑器选择' $group
  $null = Wait-Control $window 'source.html' $tab
  $null = Wait-Control $window '独立源码编辑夹具' $text 70
  Invoke-WorkbenchControl $window '读取工作区文本'
  $line = [IO.File]::ReadAllLines($notes)[0]
  $null = Wait-Control $window "工作区读取完成 $line" $text 70
  Invoke-WorkbenchControl $window '绑定目录内文件'
  $null = Wait-Control $window 'nested/scope-first.txt 已保存 初始文件内容' $text
  $null = Wait-Control $window 'scope-first.txt' $tab
  $null = Wait-Control $window 'scope-second.txt' $tree
  Wait-ControlGone $window 'notes.txt' $tab
  Invoke-WorkbenchControl $window '打开文件标签列表'
  $files = Wait-Control $window '已打开的文件' $menu
  $null = Wait-Control $files 'source.html' $menuItem
  $null = Wait-Control $files 'scope-first.txt' $menuItem
  Wait-ControlGone $files 'notes.txt' $menuItem
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x1b, 0x01)
  Wait-ControlGone $window '已打开的文件' $menu
  Invoke-WorkbenchControl $window '更新绑定草稿'
  $null = Wait-Control $window 'nested/scope-first.txt 未保存 项目编辑器草稿' $text
  $disk = Join-Path $workspace 'nested/scope-first.txt'
  if ([IO.File]::ReadAllText($disk) -cne '初始文件内容') { throw 'Binding draft was written to disk without saving.' }
  Invoke-WorkbenchControl $window '确认磁盘内容检查'
  $null = Wait-Control $window '拒绝把未写盘内容标记为已保存' $text
  Invoke-WorkbenchControl $window 'scope-first.txt •' $tab
  Wait-EditorText $window '项目编辑器草稿'
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue('原生界面编辑')
  Invoke-WorkbenchControl $window 'source.html' $tab
  $null = Wait-Control $window 'nested/scope-first.txt 未保存 原生界面编辑' $text 70
  Invoke-WorkbenchControl $window '更新已保存文件'
  $null = Wait-Control $window 'nested/scope-first.txt 已保存 已用项目编辑器写盘' $text
  $null = Wait-Control $window 'scope-first.txt' $tab
  if ([IO.File]::ReadAllText($disk) -cne '已用项目编辑器写盘') { throw 'The saved binding did not match disk.' }
  Invoke-WorkbenchControl $window '尝试绑定目录外文件'
  $null = Wait-Control $window '拒绝绑定目录外文件' $text
  Invoke-WorkbenchControl $window 'scope-second.txt' $tree
  $null = Wait-Control $window 'nested/scope-second.txt 已保存 第二个文件' $text
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/scope-second.txt'), '第二个文件外部更新')
  $null = Wait-Control $window 'nested/scope-second.txt 已保存 第二个文件外部更新' $text 70
  Invoke-WorkbenchControl $window '打开代码并定位'
  $null = Wait-Control $window 'scope-position.txt' $tab
  Wait-EditorText $window "one`ntwo words"
  [GpuiWorkbenchInput]::TypeWindowText($handle, 'X')
  Wait-EditorText $window "one`ntwoX words"
  (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value).SetValue("one`ntwo words")
  Invoke-WorkbenchControl $window 'notes.txt' $tree
  $null = Wait-Control $window 'notes.txt' $tab
  Invoke-WorkbenchControl $window '打开文件标签列表'
  $null = Wait-Control $window '已打开的文件' $menu
  Invoke-WorkbenchControl $window 'source.html' $menuItem
  try {
    $null = Wait-Control $window '独立源码编辑夹具' $text 70
  } catch {
    $target = Get-Control $window '项目编辑器预览' $group
    $status = if ($gpui.HasExited) { "process exit $($gpui.ExitCode)" } else { "preview group present: $([bool]$target)" }
    throw "The project editor did not reappear ($status). $($_.Exception.Message)"
  }
  $null = Wait-Control $window 'nested/scope-second.txt 已保存 第二个文件外部更新' $text 70
  [pscustomobject]@{ Pid = $gpui.Id; Shortcuts = 'passed'; WorkspaceEditorPicker = 'passed'; ScopedCodePreview = 'passed'; Exe = $exePath }
}

function Check-SourceEditor($window, [IntPtr]$handle) {
  $edit = [Windows.Automation.ControlType]::Edit
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $treeItem = [Windows.Automation.ControlType]::TreeItem
  $button = [Windows.Automation.ControlType]::Button
  $value = [Windows.Automation.ValuePattern]::Pattern
  $tab = [Windows.Automation.ControlType]::TabItem
  Invoke-WorkbenchControl $window 'lookup.txt' $treeItem
  Set-OpenEditorText $window '查找夹具 needle'
  Invoke-WorkbenchControl $window 'editor.ts' $treeItem
  Wait-EditorText $window $editorFixture
  Focus-WorkbenchFixture $window $handle
  (Wait-Control $window '代码编辑器' $edit).SetFocus()
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^f')
  $null = Wait-Control $window '查找目标' $edit
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x1b, 0x01)
  Wait-ControlGone $window '查找目标' $edit
  Invoke-WorkbenchControl $window '搜索'
  Invoke-WorkbenchControl $window '查找...' $menuItem
  Write-Verbose 'Check find from the search menu.'
  $query = Wait-Control $window '查找目标' $edit
  $query.GetCurrentPattern($value).SetValue('needle')
  Invoke-WorkbenchControl $window '在当前文件中查找'
  $column = $editorFixture.IndexOf('needle') + 1
  $null = Wait-Control $window "editor.ts:1:$column" $button
  Invoke-WorkbenchControl $window '查找所有打开文件(O)'
  $null = Wait-Control $window 'lookup.txt:1:6' $button
  Invoke-WorkbenchControl $window '标记' $tab
  Invoke-WorkbenchControl $window '正则表达式(G)' ([Windows.Automation.ControlType]::RadioButton)
  (Wait-Control $window '查找目标' $edit).GetCurrentPattern($value).SetValue('(?<=n)(e)\1(?=dle)')
  Invoke-WorkbenchControl $window '标记全部'
  $markStatus = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty, '已标记 2 处。')
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if ($window.FindFirst([Windows.Automation.TreeScope]::Descendants, $markStatus)) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 30) { throw 'The source editor did not report both regex marks.' }
  Invoke-WorkbenchControl $window '清除标记'
  Invoke-WorkbenchControl $window '普通(N)' ([Windows.Automation.ControlType]::RadioButton)
  (Wait-Control $window '查找目标' $edit).GetCurrentPattern($value).SetValue('needle')
  Invoke-WorkbenchControl $window '文件中查找' $tab
  (Wait-Control $window '目录' $edit).GetCurrentPattern($value).SetValue((Join-Path $workspace 'nested'))
  (Wait-Control $window '筛选器' $edit).GetCurrentPattern($value).SetValue('*.yaml')
  Invoke-WorkbenchControl $window '查找全部'
  $null = Wait-Control $window 'nested/find-fixture.yaml:1:8' $button
  Invoke-WorkbenchControl $window '项目中查找' $tab
  (Wait-Control $window '筛选器' $edit).GetCurrentPattern($value).SetValue('*.txt')
  Invoke-WorkbenchControl $window '查找全部'
  $null = Wait-Control $window 'lookup.txt:1:6' $button
  Wait-ControlGone $window 'nested/find-fixture.yaml:1:8' $button
  Invoke-WorkbenchControl $window 'lookup.txt:1:6'
  Wait-EditorText $window '查找夹具 needle'
  Invoke-WorkbenchControl $window '关闭查找'
  Invoke-WorkbenchControl $window 'editor.ts' $tab
  Wait-EditorText $window $editorFixture
  (Wait-Control $window '代码编辑器' $edit).SetFocus()
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^h')
  Write-Verbose 'Check Ctrl+H and replacement across unsaved editors.'
  $null = Wait-Control $window '全部替换(A)' $button
  (Wait-Control $window '查找目标' $edit).GetCurrentPattern($value).SetValue('needle')
  (Wait-Control $window '替换为' $edit).GetCurrentPattern($value).SetValue('替换值')
  Invoke-WorkbenchControl $window '替换所有打开文件(O)'
  $replaced = $editorFixture.Replace('needle', '替换值')
  Wait-EditorText $window $replaced
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x1b, 0x01)
  Wait-ControlGone $window '查找目标' $edit
  Invoke-WorkbenchControl $window 'lookup.txt •' $tab
  Wait-EditorText $window '查找夹具 替换值'
  if ([IO.File]::ReadAllText((Join-Path $workspace 'lookup.txt')) -cne 'original lookup content') {
    throw 'Search and replace wrote to disk before saving.'
  }
  Invoke-WorkbenchControl $window 'editor.ts •' $tab
  Invoke-WorkbenchControl $window '搜索'
  Invoke-WorkbenchControl $window '转到行...' $menuItem
  $null = Wait-Control $window '行号或行:列' $edit
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^a')
  [GpuiWorkbenchInput]::EnterText('2:1')
  [Windows.Forms.SendKeys]::SendWait('{ENTER}')
  Wait-ControlGone $window '行号或行:列' $edit
  Invoke-WorkbenchControl $window '编辑'
  Invoke-WorkbenchControl $window '切换行注释' $menuItem
  $commented = $replaced.Replace('export', '// export')
  Wait-EditorText $window $commented
  Invoke-WorkbenchControl $window '编辑'
  Invoke-WorkbenchControl $window '增加缩进' $menuItem
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $indented = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
    if ($indented -match '(?m)^[ \t]+// export') { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 30) { throw 'Indent did not apply to the active line.' }
  Invoke-WorkbenchControl $window '编辑'
  Invoke-WorkbenchControl $window '减少缩进' $menuItem
  Wait-EditorText $window $commented
  Invoke-WorkbenchControl $window '编辑'
  Invoke-WorkbenchControl $window '切换行注释' $menuItem
  Wait-EditorText $window $replaced

  Invoke-WorkbenchControl $window 'editor.ts •' ([Windows.Automation.ControlType]::TabItem)
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^+o')
  $symbolInput = Wait-Control $window '工作区搜索' $edit
  $null = Wait-Control $window 'second:2' $button
  $symbolInput.GetCurrentPattern($value).SetValue('@SEC')
  $null = Wait-Control $window 'second:2' $button
  Wait-ControlGone $window 'alpha:1' $button
  Invoke-WorkbenchControl $window 'second:2'
  Invoke-WorkbenchControl $window '编辑'
  Invoke-WorkbenchControl $window '转为大写' $menuItem
  $edited = $replaced.Replace('second', 'SECOND')
  Wait-EditorText $window $edited
  Invoke-WorkbenchControl $window '编辑'
  Invoke-WorkbenchControl $window '转为小写' $menuItem
  Wait-EditorText $window $replaced
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^s')
  $null = Wait-Control $window 'editor.ts' ([Windows.Automation.ControlType]::TabItem)
  $bytes = $encoding.GetPreamble() + $encoding.GetBytes($replaced)
  if ([BitConverter]::ToString([IO.File]::ReadAllBytes($editorFile)) -ne [BitConverter]::ToString($bytes)) {
    throw 'Source editor did not preserve the UTF-8 BOM and CRLF on save.'
  }

  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $standalone = Wait-IuiEditorWindow $gpui
  $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
  Invoke-WorkbenchControl $standalone 'source-fixture'
  $null = Wait-Control $standalone '独立源码编辑夹具' ([Windows.Automation.ControlType]::Text)
  [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
  Invoke-WorkbenchControl $standalone 'editor.ts' $treeItem
  Send-FocusedEditorKey $standalone (Wait-Control $standalone '代码编辑器' $edit) 0x24
  Assert-Foreground $standaloneHandle
  [Windows.Forms.SendKeys]::SendWait('^g')
  $null = Wait-Control $standalone '行号或行:列' $edit
  [Windows.Forms.SendKeys]::SendWait('^a')
  [GpuiWorkbenchInput]::EnterText('1:7')
  [Windows.Forms.SendKeys]::SendWait('{ENTER}')
  Wait-ControlGone $standalone '行号或行:列' $edit
  [GpuiWorkbenchInput]::EnterText('test')
  $standaloneText = $replaced.Replace('alpha', 'testalpha')
  Wait-EditorText $standalone $standaloneText
  [Windows.Forms.SendKeys]::SendWait('^s')
  $null = Wait-Control $standalone '保存' $button
  for ($attempt = 0; $attempt -lt 30 -and [IO.File]::ReadAllText($editorFile) -cne $standaloneText; $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if ([IO.File]::ReadAllText($editorFile) -cne $standaloneText) { throw 'Standalone Ctrl+S did not save the file.' }
  Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
  for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsWindow($standaloneHandle); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if ([GpuiWorkbenchInput]::IsWindow($standaloneHandle)) { throw 'The separate editor window did not close.' }
  [pscustomobject]@{ Pid = $gpui.Id; Editor = 'passed'; StandaloneEditor = 'passed'; Exe = $exePath }
}

function Check-WorkspaceTabs($window, $handle) {
  $button = [Windows.Automation.ControlType]::Button
  $tree = [Windows.Automation.ControlType]::TreeItem
  $tab = [Windows.Automation.ControlType]::TabItem
  $group = [Windows.Automation.ControlType]::Group
  $edit = [Windows.Automation.ControlType]::Edit
  $value = [Windows.Automation.ValuePattern]::Pattern
  $menuItem = [Windows.Automation.ControlType]::MenuItem
  $null = Wait-Control $window '项目甲' $tab
  Invoke-WorkbenchControl $window 'notes.txt' $tree
  Invoke-WorkbenchControl $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x24, 0x47)
  [GpuiWorkbenchInput]::TypeWindowText($handle, '保留')
  $null = Wait-Control $window 'notes.txt •' $tab
  $editor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  $expectedText = $editor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
  if ($expectedText -cnotmatch '保留') { throw 'The native editor did not receive the fixture text.' }

  Invoke-WorkbenchControl $window '终端'
  $null = Wait-Control $window '终止终端' $button
  $null = Wait-Control $window '命令提示符' $tab
  Invoke-WorkbenchControl $window '终端输出' $group
  [GpuiWorkbenchInput]::TypeWindowText($handle, 'echo GPUI_PTY_OK>gpui-proof.txt')
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0D, 0x1C)
  $proof = Join-Path $workspace 'gpui-proof.txt'
  for ($attempt = 0; $attempt -lt 30 -and -not (Test-Path -LiteralPath $proof); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  if (-not (Test-Path -LiteralPath $proof) -or [IO.File]::ReadAllText($proof).Trim() -ne 'GPUI_PTY_OK') {
    throw 'The isolated session tab did not send text and Enter to its PTY.'
  }
  $worker = Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory |
    ForEach-Object { Join-Path $_.FullName 'state.json' } | Select-Object -First 1
  $hostPid = (Get-Content -LiteralPath $worker -Raw | ConvertFrom-Json).process.pid
  Write-Verbose "Isolated PTY host: $hostPid"

  Click-Control (Wait-Control $window 'nested' $tree) $handle
  $null = Wait-Control $window 'check.txt' $tree
  Invoke-WorkbenchControl $window '搜索'
  Invoke-WorkbenchControl $window '搜索正文' $menuItem
  (Wait-Control $window '工作区搜索' $edit).GetCurrentPattern($value).SetValue('保留')
  $offset = $expectedText.IndexOf('保留')
  $prefixLines = $expectedText.Substring(0, $offset) -split '\r?\n'
  $result = 'notes.txt:{0}:{1}' -f $prefixLines.Count, ($prefixLines[-1].Length + 1)
  $null = Wait-Control $window $result $button
  Invoke-WorkbenchControl $window '文件'
  Invoke-WorkbenchControl $window '打开工作区…' ([Windows.Automation.ControlType]::MenuItem)
  Select-TestWorkspaceFolder $window $secondWorkspace
  $null = Wait-Control $window 'other.txt' $tree
  $null = Wait-Control $window '项目甲' $tab
  if (Get-Control $window 'notes.txt •' $tab) { throw 'The other workspace displayed the first workspace editor.' }
  if ((Wait-Control $window '工作区搜索' $edit).GetCurrentPattern($value).Current.Value) {
    throw 'A newly opened workspace inherited another workspace search query.'
  }
  Wait-ControlGone $window $result $button
  $activeFile = Join-Path $secondWorkspace 'new-active.txt'
  [IO.File]::WriteAllText($activeFile, 'watched active file')
  $null = Wait-Control $window 'new-active.txt' $tree
  [IO.File]::Move($activeFile, (Join-Path $secondWorkspace 'renamed-active.txt'))
  $null = Wait-Control $window 'renamed-active.txt' $tree
  Wait-ControlGone $window 'new-active.txt' $tree
  [IO.File]::WriteAllText((Join-Path $workspace 'nested/while-away.txt'), 'watched inactive file')
  Invoke-WorkbenchControl $window '关闭窗口'
  Invoke-WorkbenchControl $window '取消'
  Wait-ControlGone $window '取消' $button
  $null = Wait-Control $window '项目乙' $tab
  Invoke-WorkbenchControl $window '搜索'
  Invoke-WorkbenchControl $window '搜索文件' $menuItem
  (Wait-Control $window '工作区搜索' $edit).GetCurrentPattern($value).SetValue('other')
  $null = Wait-Control $window 'other.txt' $button

  Invoke-WorkbenchControl $window '项目甲'
  $null = Wait-Control $window 'notes.txt •' $tab
  $null = Wait-Control $window '终止终端' $button
  $null = Wait-Control $window 'check.txt' $tree
  $null = Wait-Control $window 'while-away.txt' $tree
  if (-not (Get-Process -Id $hostPid -ErrorAction SilentlyContinue)) { throw 'Switching workspaces interrupted the original PTY.' }
  $field = Wait-Control $window '工作区搜索' $edit
  if ($field.GetCurrentPattern($value).Current.Value -cne '保留') { throw 'The first workspace lost its search query.' }
  Wait-ControlGone $window $result $button
  Click-Control $field $handle
  Invoke-WorkbenchControl $window $result
  Wait-ControlGone $window $result $button
  if ((Wait-Control $window '工作区搜索' $edit).GetCurrentPattern($value).Current.Value) {
    throw 'Opening a search result left its search query in the toolbar.'
  }
  [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
  $expectedText = $expectedText.Insert($offset, '定位')
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $editor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
    $updated = $editor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
    if ($updated -ceq $expectedText) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($updated -cne $expectedText) { throw 'Searching an inactive workspace after returning did not locate its unsaved text.' }
  Invoke-WorkbenchControl $window '项目乙'
  $null = Wait-Control $window 'other.txt' $tree
  $field = Wait-Control $window '工作区搜索' $edit
  if ($field.GetCurrentPattern($value).Current.Value -cne 'other') { throw 'The second workspace lost its search query.' }
  Click-Control $field $handle
  $null = Wait-Control $window 'other.txt' $button
  Invoke-WorkbenchControl $window '清除'
  Wait-ControlGone $window 'other.txt' $button
  if ((Wait-Control $window '工作区搜索' $edit).GetCurrentPattern($value).Current.Value) {
    throw 'The toolbar clear button left the search query intact.'
  }
  Invoke-WorkbenchControl $window '关闭工作区标签 项目甲'
  Invoke-WorkbenchControl $window '取消'
  Wait-ControlGone $window '取消' $button
  $null = Wait-Control $window '项目甲' $tab

  $original = [IO.File]::ReadAllBytes($notes)
  [IO.File]::WriteAllText($notes, 'external change', $encoding)
  Invoke-WorkbenchControl $window '关闭工作区标签 项目甲'
  Invoke-WorkbenchControl $window '保存并关闭'
  Wait-ControlGone $window '保存并关闭' $button
  $null = Wait-Control $window '项目甲' $tab
  if ([IO.File]::ReadAllText($notes) -cne 'external change') { throw 'Closing a workspace overwrote an external edit.' }
  [IO.File]::WriteAllBytes($notes, $original)
  Invoke-WorkbenchControl $window '关闭工作区标签 项目甲'
  Invoke-WorkbenchControl $window '保存并关闭'
  Wait-ControlGone $window '项目甲' $tab
  $saved = [IO.File]::ReadAllText($notes)
  if ($saved -cne $expectedText) {
    throw "Saving the inactive workspace wrote $($saved | ConvertTo-Json -Compress)."
  }
  if (-not (Get-Process -Id $hostPid -ErrorAction SilentlyContinue)) { throw 'Closing the workspace tab interrupted its PTY.' }
  Invoke-WorkbenchControl $window '关闭工作区标签 项目乙'
  $welcome = Wait-Control $window '启动页' $group
  $heading = Wait-Control $welcome '工作区复刻版已就绪' ([Windows.Automation.ControlType]::Text)
  $open = Wait-Control $welcome '打开项目' $button
  $recent = Wait-Control $welcome '最近项目' ([Windows.Automation.ControlType]::List)
  $null = Wait-Control $welcome '当前主题：GitHub Dark' ([Windows.Automation.ControlType]::Text)
  if ($open.Current.BoundingRectangle.Left -le $heading.Current.BoundingRectangle.Right -or
      $recent.Current.BoundingRectangle.Left -gt $open.Current.BoundingRectangle.Right -or
      $recent.Current.BoundingRectangle.Top -le $open.Current.BoundingRectangle.Bottom -or
      (Get-Control $window '活动栏' $group)) {
    throw 'The wide startup page did not put the open action and recent projects in the right column.'
  }
  [GpuiWorkbenchInput]::ResizeWindow($handle, 1060, 800)
  for ($attempt = 0; $attempt -lt 25; $attempt++) {
    $headingBounds = $heading.Current.BoundingRectangle
    $openBounds = $open.Current.BoundingRectangle
    if ([Math]::Abs($openBounds.Left - $headingBounds.Left) -le 1 -and $openBounds.Top -gt $headingBounds.Bottom) { break }
    Start-Sleep -Milliseconds 100
  }
  if ([Math]::Abs($openBounds.Left - $headingBounds.Left) -gt 1 -or $openBounds.Top -le $headingBounds.Bottom -or
      $recent.Current.BoundingRectangle.Top -le $openBounds.Bottom) {
    throw 'The narrow startup page did not place the open action before recent projects in one column.'
  }
  Invoke-WorkbenchControl $window '项目甲'
  [GpuiWorkbenchInput]::ResizeWindow($handle, 1500, 920)
  $null = Wait-Control $window '项目甲' $tab
  $null = Wait-Control $window 'notes.txt' $tree
  Invoke-WorkbenchControl $window '终止终端'

  Invoke-WorkbenchControl $window '文件'
  Invoke-WorkbenchControl $window '项目乙' ([Windows.Automation.ControlType]::MenuItem)
  $null = Wait-Control $window 'other.txt' $tree
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '数据' $tab
  $storage = Wait-Control $window '数据内容' $group
  foreach ($action in @('打开当前项目根目录','打开应用数据目录','打开数据库','打开Super High 根目录')) {
    $control = Wait-Control $storage $action $button
    if (-not $control.Current.IsEnabled) { throw "Storage location is disabled: $action" }
  }
  Invoke-WorkbenchControl $window '刷新'
  if (-not (Test-Path -LiteralPath (Join-Path $terminalData 'desktop.db') -PathType Leaf)) { throw 'The native history database did not exist.' }
  Invoke-WorkbenchControl $window '返回工作区'
  $hostPid
}

function Check-TerminalSettings($window, $instruction, $terminalData) {
  $button = [Windows.Automation.ControlType]::Button
  $edit = [Windows.Automation.ControlType]::Edit
  $tab = [Windows.Automation.ControlType]::TabItem
  $group = [Windows.Automation.ControlType]::Group
  $text = [Windows.Automation.ControlType]::Text
  $value = [Windows.Automation.ValuePattern]::Pattern
  $toggle = [Windows.Automation.TogglePattern]::Pattern
  $on = [Windows.Automation.ToggleState]::On
  $off = [Windows.Automation.ToggleState]::Off

  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '终端' $tab
  $null = Wait-Control $window '终端内容' $group
  $null = Wait-Control $window '刷新' $button 80 -Enabled
  if (!(Get-Control $window 'Claude Code · 可用' $group) -and !(Get-Control $window 'Claude Code · 未找到' $group)) {
    throw 'Terminal settings did not show the actual CLI environment detection result.'
  }
  $claude = Assert-Toggle $window '显示 Claude Code' $on
  $claude.GetCurrentPattern($toggle).Toggle()
  $claude = Assert-Toggle $window '显示 Claude Code' $off
  $claude.GetCurrentPattern($toggle).Toggle()
  $null = Assert-Toggle $window '显示 Claude Code' $on
  $pane = (Wait-Control $window '终端内容' $group).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ScrollWindow($window.Current.NativeWindowHandle, $pane.Left + 16, $pane.Top + 90, -480)
  Start-Sleep -Milliseconds 180
  $null = Wait-Control $window 'Codex AGENTS.md 内容' $group
  Invoke-WorkbenchControl $window '渲染 Codex AGENTS.md'
  $draft = (Wait-Control $window 'Codex AGENTS.md 内容' $edit).GetCurrentPattern($value)
  $edited = "## 设置内编辑`n保留编码"
  $draft.SetValue($edited)
  Wait-FileBytes $instruction ($encoding.GetPreamble() + $encoding.GetBytes($edited.Replace("`n","`r`n")))

  $external = "## 外部修改`r`n磁盘内容"
  [IO.File]::WriteAllText($instruction, $external, $encoding)
  $draft.SetValue("## 保留草稿`n需要解决冲突")
  $null = Wait-Control $window '从磁盘重新读取' $button
  Wait-FileBytes $instruction ($encoding.GetPreamble() + $encoding.GetBytes($external))
  if ($draft.Current.Value -notmatch '需要解决冲突') { throw 'External changes discarded the instruction draft.' }
  Invoke-WorkbenchControl $window '从磁盘重新读取'
  Invoke-WorkbenchControl $window '放弃草稿并重新读取'
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    $current = (Wait-Control $window 'Codex AGENTS.md 内容' $edit).GetCurrentPattern($value).Current.Value
    if ($current.Replace("`r`n","`n") -ceq $external.Replace("`r`n","`n")) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 40) { throw 'Reload did not adopt the external instruction file.' }
  Invoke-WorkbenchControl $window '在代码预览打开 Codex AGENTS.md'
  $null = Wait-Control $window 'AGENTS.md' $tab
  Wait-EditorText $window $external

  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '终端' $tab
  $null = Wait-Control $window '终端内容' $group
  $pane = (Wait-Control $window '终端内容' $group).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ScrollWindow($window.Current.NativeWindowHandle, $pane.Left + 16, $pane.Top + 90, 960)
  Start-Sleep -Milliseconds 180
  $translation = Assert-Toggle $window 'Agent CLI 命令中文翻译' $on
  $translation.GetCurrentPattern($toggle).Toggle()
  $null = Assert-Toggle $window 'Agent CLI 命令中文翻译' $off
  $preference = Join-Path $terminalData 'agent-cli-command-translation.json'
  if ((Get-Content -LiteralPath $preference -Raw | ConvertFrom-Json) -ne $false) { throw 'Command translation was not persisted.' }
  $catalog = Join-Path $terminalData 'agent-cli-commands.json'
  $before = (Get-FileHash -LiteralPath $catalog).Hash
  Invoke-WorkbenchControl $window '编辑配置'
  $null = Wait-Control $window 'agent-cli-commands.json' $tab
  if ((Get-FileHash -LiteralPath $catalog).Hash -ne $before) { throw 'Opening the existing command catalog rewrote it.' }

  Invoke-WorkbenchControl $window '聊天模式'
  $null = Wait-Control $window '聊天工作区' $group
  (Get-ComposerText $window).SetValue('/fixture-native')
  $null = Wait-Control $window '/fixture-native Agent CLI' $button
  $null = Wait-Control $window 'Offline Agent CLI command' $text 95
  (Get-ComposerText $window).SetValue('')
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '终端' $tab
  $null = Wait-Control $window '终端内容' $group
  $translation = Assert-Toggle $window 'Agent CLI 命令中文翻译' $off
  $translation.GetCurrentPattern($toggle).Toggle()
  $null = Assert-Toggle $window 'Agent CLI 命令中文翻译' $on
  Invoke-WorkbenchControl $window '返回工作区'
  (Get-ComposerText $window).SetValue('/fixture-native')
  $null = Wait-Control $window '/fixture-native Agent CLI' $button
  $null = Wait-Control $window '离线原生命令' $text 95
  (Get-ComposerText $window).SetValue('')
}

function Get-ComposerText($window) {
  $input = Wait-Control $window '会话草稿' ([Windows.Automation.ControlType]::Edit)
  return $input.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
}

function Initialize-AccountUsageFixture($launch, $folder) {
  $null = [IO.Directory]::CreateDirectory($folder)
  $status = Join-Path $folder 'status.json'
  [IO.File]::WriteAllText($status, '{"hosts":{"github.com":[{"state":"success","active":true,"login":"gpui-fixture","tokenSource":"keyring"}]}}')
  $repoList = Join-Path $folder 'repos.json'
  [IO.File]::WriteAllText($repoList, '[{"nameWithOwner":"gpui-fixture/local","description":"Local replay fixture"},{"nameWithOwner":"gpui-fixture/empty","isEmpty":true},{"nameWithOwner":"gpui-fixture/cached","description":"Cached replay fixture"}]')
  $source = Join-Path $folder 'GhFixture.cs'
  [IO.File]::WriteAllText($source, @'
using System;
using System.IO;
public static class GhFixture {
    public static int Main(string[] args) {
        if (args.Length == 1 && args[0] == "--version") {
            Console.WriteLine("gh fixture");
            return 0;
        }
        if (string.Join(" ", args) == "auth status --json hosts") {
            Console.WriteLine(File.ReadAllText(Environment.GetEnvironmentVariable("SUPERHIGH_GH_FIXTURE_STATUS")));
            return 0;
        }
        if (args.Length == 6 && args[0] == "repo" && args[1] == "list") {
            Console.WriteLine(File.ReadAllText(Environment.GetEnvironmentVariable("SUPERHIGH_GH_FIXTURE_REPOS")));
            return 0;
        }
        return 1;
    }
}
'@)
  $compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
  $fixture = Join-Path $folder 'gh.exe'
  & $compiler /nologo /target:exe "/out:$fixture" $source
  if ($LASTEXITCODE -ne 0) { throw 'Could not build the isolated GitHub CLI fixture.' }
  $launch.EnvironmentVariables['PATH'] = $folder + [IO.Path]::PathSeparator + $env:PATH
  $launch.EnvironmentVariables['SUPERHIGH_GH_FIXTURE_STATUS'] = $status
  $launch.EnvironmentVariables['SUPERHIGH_GH_FIXTURE_REPOS'] = $repoList
  $launch.EnvironmentVariables['CC_SWITCH_HOME'] = $folder
}

function Check-AccountUsage($window, $folder) {
  $tab = [Windows.Automation.ControlType]::TabItem
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $image = [Windows.Automation.ControlType]::Image
  $db = Join-Path $folder 'cc-switch.db'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '账户' $tab
  $null = Wait-Control $window '已连接 @gpui-fixture，由 GitHub CLI 管理凭据。' $group
  [IO.File]::WriteAllText((Join-Path $folder 'status.json'), '{"hosts":{}}')
  Invoke-WorkbenchControl $window '刷新'
  $null = Wait-Control $window '尚未登录。在系统终端运行 gh auth login 后，点击刷新。' $group
  Invoke-WorkbenchControl $window '使用统计' $tab
  $null = Wait-Control $window '累计 Token --' $group
  $null = Wait-Control $window '未找到 cc-switch 数据库' ([Windows.Automation.ControlType]::StatusBar)
  if (Test-Path -LiteralPath $db) { throw 'Reading missing cc-switch data created a database.' }
  @'
from datetime import date, timedelta
import sqlite3, sys, time

today = date.today()
now = int(time.time())
with sqlite3.connect(sys.argv[1]) as db:
    db.executescript("""
        CREATE TABLE proxy_request_logs (
            request_id TEXT PRIMARY KEY, provider_id TEXT, app_type TEXT, model TEXT, pricing_model TEXT,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER,
            input_token_semantics INTEGER, status_code INTEGER, session_id TEXT, created_at INTEGER, data_source TEXT
        );
        CREATE TABLE usage_daily_rollups (
            date TEXT, app_type TEXT, provider_id TEXT, model TEXT, pricing_model TEXT, request_count INTEGER,
            input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER,
            input_token_semantics INTEGER
        );
    """)
    db.executemany("INSERT INTO proxy_request_logs VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", [
        ("p", "x", "codex", "fixture-gpt", None, 1000, 100, 400, 0, 1, 200, None, now, "proxy"),
        ("d", "x", "codex", "fixture-gpt", None, 1000, 100, 400, 0, 1, 200, "d", now, "codex_session"),
        ("c1", "x", "claude", "raw", "fixture-claude", 50, 10, 200, 30, 0, 200, "c", now, "session_log"),
        ("c2", "x", "claude", "raw", "fixture-claude", 50, 10, 200, 30, 0, 200, "c", now-86400, "session_log"),
    ])
    db.executemany("INSERT INTO usage_daily_rollups VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
        (str(today-timedelta(days=1)), "claude", "x", "fixture-alpha", "", 3, 50, 20, 10, 0, 2),
        (str(today-timedelta(days=14)), "claude", "x", "fixture-older", "", 1, 100, 100, 0, 0, 2),
    ])
'@ | python -X utf8 - $db
  if ($LASTEXITCODE -ne 0) { throw 'Could not build the isolated cc-switch fixture.' }
  $original = (Get-FileHash -LiteralPath $db).Hash
  Invoke-WorkbenchControl $window '刷新'
  foreach ($name in @('累计 Token 1,960','单日峰值 1,390','最长会话 1 天','当前连续 2 天','最长连续 2 天','Token 活跃度 · 每日')) {
    $null = Wait-Control $window $name $group
  }
  Invoke-WorkbenchControl $window '每周'
  $null = Wait-Control $window 'Token 活跃度 · 每周' $group
  Invoke-WorkbenchControl $window '累计'
  $null = Wait-Control $window 'Token 活跃度 · 累计' $group
  $null = Wait-Control $window '每日模型用量折线图' $image
  $null = Wait-Control $window '模型用量占比环形图' $image
  $null = Wait-Control $window 'fixture-claude 33% 580 Token' $group
  if (Get-Control $window 'fixture-older 10% 200 Token' $group) { throw 'Seven-day chart included an older usage row.' }
  Invoke-WorkbenchControl $window '近 30 日'
  $null = Wait-Control $window 'fixture-older 10% 200 Token' $group
  [GpuiWorkbenchInput]::ResizeWindow($window.Current.NativeWindowHandle, 1060, 800)
  Start-Sleep -Milliseconds 180
  $pane = (Wait-Control $window '使用统计内容' $group).Current.BoundingRectangle
  $heatmap = (Wait-Control $window 'Token 活跃度 · 累计' $group).Current.BoundingRectangle
  if ($heatmap.IsEmpty -or $heatmap.Left -lt $pane.Left -or $heatmap.Right -gt $pane.Right) {
    throw 'The usage heatmap did not fit the narrow settings pane.'
  }
  Invoke-WorkbenchControl $window '每日'
  $null = Wait-Control $window 'Token 活跃度 · 每日' $group
  if ((Get-FileHash -LiteralPath $db).Hash -cne $original) { throw 'The usage screen wrote to the cc-switch database.' }
}

function Check-Tutorial($window, $handle, $marker) {
  $group = [Windows.Automation.ControlType]::Group
  $button = [Windows.Automation.ControlType]::Button
  $tab = [Windows.Automation.ControlType]::TabItem
  $edit = [Windows.Automation.ControlType]::Edit
  $text = [Windows.Automation.ControlType]::Text
  $status = [Windows.Automation.ControlType]::StatusBar
  $tutorialName = 'Super High · 桌面版新手教程'
  $null = Wait-Control $window $tutorialName $group
  $null = Wait-Control $window '日常使用 · 1 / 7' $status
  if ((Wait-Control $window '上一步' $button).Current.IsEnabled) { throw 'Previous is enabled at the first tutorial chapter.' }
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x25, 0x4b)
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x27, 0x4d)
  $null = Wait-Control $window '日常使用 · 2 / 7' $status
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x25, 0x4b)
  $null = Wait-Control $window '日常使用 · 1 / 7' $status
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x70, 0x3b)
  Invoke-WorkbenchControl $window '3 文件'
  $null = Wait-Control $window '日常使用 · 3 / 7' $status
  Invoke-WorkbenchControl $window '下一步'
  $null = Wait-Control $window '日常使用 · 4 / 7' $status
  $null = Wait-Control $window '在工作模式工具栏点击「多终端对话」即可开启或退出分屏。' $status
  Invoke-WorkbenchControl $window '5 小管家'
  $null = Wait-Control $window '日常使用 · 5 / 7' $status
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x1b, 0x01)
  Wait-ControlGone $window $tutorialName $group
  $null = Wait-Control $window '文件资源管理器' $group
  if (!(Test-Path -LiteralPath $marker) -or !(Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json)) {
    throw 'The isolated desktop did not remember dismissing the tutorial.'
  }
  Invoke-WorkbenchControl $window '设置'
  $null = Wait-Control $window '常规内容' $group
  $search = (Wait-Control $window '搜索设置分类' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $search.SetValue('  渠道  ')
  $null = Wait-Control $window '渠道检测' $tab
  $null = Wait-Control $window '集成' $text
  Wait-ControlGone $window '常规' $tab
  Wait-ControlGone $window '个人' $text
  (Wait-Control $window '渠道检测' $tab).SetFocus()
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0d, 0x1c)
  $null = Wait-Control $window '渠道检测内容' $group
  $search.SetValue('找不到的分类')
  $null = Wait-Control $window '没有匹配的分类' $status
  $null = Wait-Control $window '渠道检测内容' $group
  $search.SetValue('')
  $null = Wait-Control $window '常规' $tab
  $search.SetValue('渠道')
  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $window '设置'
  $null = Wait-Control $window '常规内容' $group
  $search = (Wait-Control $window '搜索设置分类' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  if ($search.Current.Value -ne '') { throw 'Reopening settings did not reset the category search.' }
  Invoke-WorkbenchControl $window '再次播放新手教程'
  $null = Wait-Control $window '日常使用 · 1 / 7' $status
  $null = Wait-Control $window '操作顺序' $group
  $null = Wait-Control $window '确认目录' $text
  [GpuiWorkbenchInput]::ResizeWindow($handle, 630, 590)
  Start-Sleep -Milliseconds 150
  Invoke-WorkbenchControl $window '7 接续'
  $null = Wait-Control $window '日常使用 · 7 / 7' $status
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x27, 0x4d)
  $null = Wait-Control $window '完成教程' $button
  Invoke-WorkbenchControl $window '完成教程'
  Wait-ControlGone $window $tutorialName $group
  $nav = (Wait-Control $window '设置分类' $group).Current.BoundingRectangle
  $panel = (Wait-Control $window '常规内容' $group).Current.BoundingRectangle
  if ($nav.Bottom -gt $panel.Top + 2 -or $nav.Width -lt $panel.Width - 2) {
    throw 'The narrow settings navigation was not above the active settings panel.'
  }
  $input = (Wait-Control $window '搜索设置分类' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $input.SetValue('常规')
  Wait-ControlGone $window '渠道检测' $tab
  $null = Wait-Control $window '常规' $tab
  Invoke-WorkbenchControl $window '再次播放新手教程'
  $null = Wait-Control $window '日常使用 · 1 / 7' $status
  Invoke-WorkbenchControl $window '关闭新手教程'
  Wait-ControlGone $window $tutorialName $group
}

function Initialize-PetFixture($launch) {
  $editor = Join-Path $workspace '.superhigh/editor'
  $null = [IO.Directory]::CreateDirectory($editor)
  [IO.File]::WriteAllText((Join-Path $editor 'editor.json'), '{"version":1,"pages":[{"id":"pet-fixture","title":"管家验收页","entry":"pet.html"}]}')
  [IO.File]::WriteAllText((Join-Path $editor 'pet.html'), '<!doctype html><meta charset="utf-8"><h1>管家打开项目编辑器夹具</h1>')
  $null = [IO.Directory]::CreateDirectory($terminalData)
  $launch.EnvironmentVariables['CODEX_HOME'] = Join-Path $terminalData 'isolated-codex'
  @'
import json, sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
    db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({"petAutoExpand": True}),))
db.close()
'@ | python -X utf8 - (Join-Path $terminalData 'super-high.db')
  if ($LASTEXITCODE -ne 0) { throw 'Could not build the isolated butler preference fixture.' }
}

function Toggle-Pet([IntPtr]$handle) {
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0xc0, 0x29)
}

function Click-Pet($window, [bool]$right = $false) {
  $petBounds = (Wait-Control $window 'Super High 宠物' ([Windows.Automation.ControlType]::Image)).Current.BoundingRectangle
  [GpuiWorkbenchInput]::ClickWindow($window.Current.NativeWindowHandle, $petBounds.Left + $petBounds.Width / 2, $petBounds.Top + $petBounds.Height / 2, $right)
}

function Check-Pet($window, [IntPtr]$handle) {
  $group = [Windows.Automation.ControlType]::Group
  $image = [Windows.Automation.ControlType]::Image
  $button = [Windows.Automation.ControlType]::Button
  $status = [Windows.Automation.ControlType]::StatusBar
  $tab = [Windows.Automation.ControlType]::TabItem
  $toggle = [Windows.Automation.TogglePattern]::Pattern
  $on = [Windows.Automation.ToggleState]::On
  $off = [Windows.Automation.ToggleState]::Off
  $autoExpand = '` 唤起时默认展开管家面板'
  $quotaError = '未找到 Codex 登录信息，请先运行 codex login'
  $file = Join-Path $terminalData 'desktop-pet.json'
  if (Get-Control $window 'Super High 宠物' $image) { throw 'The desktop pet was visible before calling it.' }
  Toggle-Pet $handle
  $null = Wait-Control $window 'Super High 宠物' $image
  $panel = Wait-Control $window 'Super High 管家' $group
  $null = Wait-Control $panel 'Codex 官方额度' $group
  $null = Wait-Control $panel $quotaError $status
  $null = Wait-Control $panel '管家打开编辑器 pet-fixture' $button
  Invoke-WorkbenchControl $window '刷新官方额度'
  $null = Wait-Control $panel $quotaError $status
  Invoke-WorkbenchControl $window '关闭音效'
  $null = Wait-Control $panel '开启音效' $button
  Click-Pet $window
  $null = Wait-Control $window 'Super High 宠物互动' $image
  $null = Wait-Control $window 'Super High 宠物' $image 35
  Start-Sleep -Milliseconds 220

  Invoke-EnabledWorkbenchButton $window '放大宠物'
  $null = Wait-Control $panel '缩小宠物' $button
  for ($attempt=0; $attempt -lt 20; $attempt++) {
    $prefs = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($prefs.size -eq 126) { break }
    Start-Sleep -Milliseconds 80
  }
  if ($attempt -eq 20 -or $prefs.sound) { throw "The isolated pet preferences differ. Size=$($prefs.size) Sound=$($prefs.sound)." }
  Invoke-WorkbenchControl $window '收起管家'
  Wait-ControlGone $window 'Super High 管家' $group

  $before = (Wait-Control $window 'Super High 宠物' $image).Current.BoundingRectangle
  [GpuiWorkbenchInput]::DragWindow($handle, $before.Left + 30, $before.Top + 38, 75)
  Start-Sleep -Milliseconds 240
  $after = (Wait-Control $window 'Super High 宠物' $image).Current.BoundingRectangle
  if ($after.Left -le $before.Left + 40) { throw "Dragging the pet did not move it. Before=$before After=$after" }
  [GpuiWorkbenchInput]::DragWindow($handle, $after.Right - 10, $after.Bottom - 10, 25)
  Start-Sleep -Milliseconds 240
  $resized = (Wait-Control $window 'Super High 宠物' $image).Current.BoundingRectangle
  if ($resized.Width -le $after.Width + 10) { throw "The pet sizing grip did not resize it. Before=$after After=$resized" }

  Click-Pet $window $true
  $panel = Wait-Control $window 'Super High 管家' $group
  $grid = Assert-Toggle $panel '多终端对话' $off
  $grid.GetCurrentPattern($toggle).Toggle()
  $null = Wait-Control $window '多终端对话' $group
  $grid = Assert-Toggle $panel '多终端对话' $on
  $grid.GetCurrentPattern($toggle).Toggle()
  Wait-ControlGone $window '多终端对话' $group
  Invoke-WorkbenchControl $window '管家打开编辑器 pet-fixture'
  $null = Wait-Control $window 'pet.html' $tab
  $preview = (Wait-Control $window '项目编辑器预览' $group 85).Current.BoundingRectangle
  Wait-ControlGone $window 'Super High 管家' $group
  Assert-Foreground $handle
  [GpuiWorkbenchInput]::DragPointer($preview.Left + 48, $preview.Top + 55, 0x0002)
  [GpuiWorkbenchInput]::DragPointer($preview.Left + 48, $preview.Top + 55, 0x0004)
  Start-Sleep -Milliseconds 220
  Assert-Foreground $handle
  [GpuiWorkbenchInput]::PressKey(0xc0)
  Wait-ControlGone $window 'Super High 宠物' $image

  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '键盘快捷键' $tab
  $setting = Assert-Toggle $window $autoExpand $on
  $setting.GetCurrentPattern($toggle).Toggle()
  $null = Assert-Toggle $window $autoExpand $off
  Invoke-WorkbenchControl $window '返回工作区'
  Toggle-Pet $handle
  $null = Wait-Control $window 'Super High 宠物' $image
  Wait-ControlGone $window 'Super High 管家' $group
}

function Start-MultiTerminalFixture($helper) {
  @'
import json, pathlib, sqlite3, subprocess, sys, uuid

project, data, helper, controller = map(pathlib.Path, sys.argv[1:])
data.mkdir(parents=True, exist_ok=True)
with sqlite3.connect(data / "super-high.db") as db:
    db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
    db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({"multiTerminalMode": True}),))
db.close()
program = r"""
import ctypes, msvcrt, pathlib, sys

name = sys.argv[1]
console = ctypes.WinDLL("kernel32", use_last_error=True)
handle = ctypes.c_void_p(msvcrt.get_osfhandle(sys.stdin.fileno()))
mode = ctypes.c_uint()
if not console.GetConsoleMode(handle, ctypes.byref(mode)) or not console.SetConsoleMode(handle, (mode.value & ~0x7) | 0x200):
    raise ctypes.WinError(ctypes.get_last_error())
print(f"GRID_{name}_READY", flush=True)
pending = ""
buffer = ctypes.create_unicode_buffer(512)
count = ctypes.c_uint()
while console.ReadConsoleW(handle, buffer, 511, ctypes.byref(count), None):
    pending += "".join(buffer[:count.value])
    while "\r" in pending:
        text, pending = pending.split("\r", 1)
        pathlib.Path(f"grid-{name}.txt").write_text(text, encoding="utf-8")
        print(f"GRID_{name}_RECEIVED", flush=True)
"""
for name, provider in [("ALPHA", "claude"), ("BETA", "claude"), ("GAMMA", "claude"), ("LOCAL", "local")]:
    identifier = str(uuid.uuid4())
    title = f"Grid {name}"
    directory = data / "agent-hosts" / identifier
    directory.mkdir(parents=True)
    request = {
        "session": {"id": identifier, "title": title, "providerKind": provider, "cwd": str(project), "readOnly": False},
        "workspace_id": "grid-test", "project": str(project), "cwd": str(project), "env": {},
        "initial_input": None, "native_session_id": None, "data_dir": str(data),
        "launch": {"program": sys.executable, "args": ["-u", "-c", program, name], "title": title, "path_env": None,
                   "superhigh_cli_path": str(helper)},
    }
    subprocess.run([sys.executable, str(controller), "--controller", str(helper), str(directory)],
                   input=json.dumps(request).encode(), check=True, timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)
'@ | python -X utf8 - $workspace $terminalData $helper (Join-Path $root 'scripts/check-agent-host.py')
  if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated multi-terminal fixtures.' }
}

function Get-GridCells($window) {
  $group = [Windows.Automation.ControlType]::Group
  $grid = Wait-Control $window '多终端对话' $group
  foreach ($name in @('ALPHA', 'BETA', 'GAMMA')) {
    $cell = Wait-Control $grid "分屏终端 Grid $name" $group
    $null = Wait-Control $cell "GRID_${name}_READY" $group 70
    [pscustomobject]@{ Name=$name; Cell=$cell; Bounds=$cell.Current.BoundingRectangle }
  }
}

function Send-GridLine($window, $cell, [string]$line) {
  $group = [Windows.Automation.ControlType]::Group
  $output = (Wait-Control $cell '终端输出' $group).Current.BoundingRectangle
  $handle = $window.Current.NativeWindowHandle
  [GpuiWorkbenchInput]::ClickWindow($handle, $output.Left + 16, $output.Top + 18)
  # GPUI installs the focused terminal's text input handler during its next paint.
  Start-Sleep -Milliseconds 150
  [GpuiWorkbenchInput]::TypeWindowText($handle, $line)
  [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0d, 0x1c)
}

function Check-MultiTerminal($window, $handle) {
  $group = [Windows.Automation.ControlType]::Group
  $button = [Windows.Automation.ControlType]::Button
  $edit = [Windows.Automation.ControlType]::Edit
  $tree = [Windows.Automation.ControlType]::TreeItem
  $mode = Join-Path $terminalData 'multi-terminal-mode.json'
  $cells = @(Get-GridCells $window)
  $top = @($cells | Sort-Object { $_.Bounds.Top } | Select-Object -First 2)
  $bottom = $cells | Sort-Object { $_.Bounds.Top } | Select-Object -Last 1
  if ([Math]::Abs($top[0].Bounds.Top - $top[1].Bounds.Top) -gt 2 -or
      $bottom.Bounds.Top -le $top[0].Bounds.Top -or
      [Math]::Abs($bottom.Bounds.Width - ($top[0].Bounds.Width + $top[1].Bounds.Width)) -gt 12) {
    throw 'The wide multi-terminal grid did not fill the second row.'
  }
  if (Get-Control $window '分屏终端 Grid LOCAL' $group) { throw 'The local terminal was included in the Agent grid.' }
  Wait-ControlGone $window '代码预览' $group
  Wait-ControlGone $window '会话草稿' $edit
  Invoke-WorkbenchControl $window '代码预览'
  $null = Wait-Control $window '代码预览' $group
  if (Get-Content -LiteralPath $mode -Raw | ConvertFrom-Json) { throw 'The multi-terminal off preference was not stored.' }
  Invoke-WorkbenchControl $window 'notes.txt' $tree
  Wait-EditorText $window "one`r`n"
  Invoke-WorkbenchControl $window 'Grid ALPHA'
  $null = Wait-Control $window 'GRID_ALPHA_READY' $group
  (Get-ComposerText $window).SetValue('原会话草稿')
  $record = Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory |
    ForEach-Object { Get-Content -LiteralPath (Join-Path $_.FullName 'state.json') -Raw | ConvertFrom-Json } |
    Where-Object { $_.session.title -ceq 'Grid ALPHA' }
  $draft = Join-Path $terminalData "terminal-drafts/$($record.session.id).json"
  for ($attempt = 0; $attempt -lt 25; $attempt++) {
    if ((Test-Path -LiteralPath $draft) -and (Get-Content -LiteralPath $draft -Raw | ConvertFrom-Json).text -ceq '原会话草稿') { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 25) { throw 'The Alpha draft was not saved before opening the grid.' }
  Invoke-WorkbenchControl $window '多终端对话'
  $cells = @(Get-GridCells $window)
  Wait-ControlGone $window '会话草稿' $edit
  $beta = ($cells | Where-Object Name -eq 'BETA').Cell
  Send-GridLine $window $beta 'beta-target'
  $null = Wait-Control $beta 'GRID_BETA_RECEIVED' $group 70
  $received = [IO.File]::ReadAllText((Join-Path $workspace 'grid-BETA.txt'))
  $alsoAlpha = Test-Path -LiteralPath (Join-Path $workspace 'grid-ALPHA.txt')
  if ($received -cne 'beta-target' -or $alsoAlpha) {
    throw ('The grid PTY input differed from the fixture. Beta={0}, also Alpha={1}.' -f (ConvertTo-Json $received -Compress), $alsoAlpha)
  }
  Invoke-WorkbenchControl $window '多终端对话'
  $null = Wait-Control $window 'GRID_BETA_RECEIVED' $group
  Invoke-WorkbenchControl $window 'Grid ALPHA'
  $null = Wait-Control $window 'GRID_ALPHA_READY' $group
  if ((Get-ComposerText $window).Current.Value -cne '原会话草稿') { throw 'The session draft was lost while using the grid.' }
  Wait-EditorText $window "one`r`n"
  Invoke-WorkbenchControl $window '多终端对话'
  $initialExplorer = (Wait-Control $window '文件资源管理器' $group).Current.BoundingRectangle
  [GpuiWorkbenchInput]::DragWindow($handle, $initialExplorer.Left - 1, $initialExplorer.Top + 60, -42)
  Start-Sleep -Milliseconds 200
  $resizedExplorer = (Wait-Control $window '文件资源管理器' $group).Current.BoundingRectangle
  if ($resizedExplorer.Width -lt $initialExplorer.Width + 25) { throw 'The multi-terminal explorer divider did not resize the layout.' }
  Invoke-WorkbenchControl $window '切换左右布局'
  for ($attempt = 0; $attempt -lt 12; $attempt++) {
    $explorer = (Wait-Control $window '文件资源管理器' $group).Current.BoundingRectangle
    $grid = (Wait-Control $window '多终端对话' $group).Current.BoundingRectangle
    if ($grid.Left -gt $explorer.Left) { break }
    Start-Sleep -Milliseconds 70
  }
  if ($attempt -eq 12) { throw 'The swapped grid did not move to the right of the explorer.' }
  Invoke-WorkbenchControl $window '切换左右布局'
  [GpuiWorkbenchInput]::ResizeWindow($handle, 900, 840)
  Start-Sleep -Milliseconds 230
  $cells = @(Get-GridCells $window | Sort-Object { $_.Bounds.Top })
  if ([Math]::Abs($cells[0].Bounds.Left - $cells[2].Bounds.Left) -gt 2 -or
      $cells[2].Bounds.Top -le $cells[1].Bounds.Top -or $cells[1].Bounds.Top -le $cells[0].Bounds.Top) {
    throw 'The narrower multi-terminal grid did not stack the Agent sessions.'
  }
  if (!(Get-Content -LiteralPath $mode -Raw | ConvertFrom-Json)) { throw 'The multi-terminal preference was not stored.' }
}

function Start-ChannelFixture($launch, $folder) {
  $null = [IO.Directory]::CreateDirectory($folder)
  $source = Join-Path $folder 'channels.py'
  [IO.File]::WriteAllText($source, @'
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sqlite3
import sys

folder = Path(sys.argv[1])
key = "sk-fixture-channel"

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, result):
        data = json.dumps(result).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def record(self, **fields):
        with (folder / "requests.jsonl").open("a", encoding="utf-8") as log:
            log.write(json.dumps(dict(method=self.command, path=self.path, **fields)) + "\n")

    def do_GET(self):
        auth = self.headers.get("Authorization")
        self.record(auth=auth == "Bearer " + key, no_auth=not auth)
        if self.path == "/v1/models" and auth == "Bearer " + key:
            self.reply(200, {"data": [{"id": "remote-denied"}, {"id": "remote-model", "owned_by": "fixture"}]})
        elif self.path == "/site":
            self.reply(200, {})
        elif self.path == "/v1":
            self.reply(503, {})
        else:
            self.reply(403, {"error": "fixture fallback"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.record(model=body.get("model"), input=body.get("input"), auth=self.headers.get("Authorization") == "Bearer " + key)
        if self.path == "/v1/responses" and body.get("model") == "remote-model":
            self.reply(200, {"output": [{"content": [{"text": "fixture reply"}]}]})
        else:
            self.reply(403, {"error": {"message": "fixture denied " + key}})

with HTTPServer(("127.0.0.1", 0), Handler) as server:
    url = f"http://127.0.0.1:{server.server_port}"
    with sqlite3.connect(folder / "cc-switch.db") as db:
        db.execute("""
            CREATE TABLE providers (
                id TEXT, app_type TEXT, name TEXT, settings_config TEXT, website_url TEXT,
                category TEXT, meta TEXT, is_current INTEGER
            )
        """)
        rows = [
            ("codex", "codex", "Fixture Codex", {
                "base_url": url + "/v1",
                "auth": {"OPENAI_API_KEY": key},
                "config": 'model = "configured-model"',
            }, url + "/site", "third_party"),
            ("opencode", "opencode", "Fixture OpenCode", {
                "options": {"baseURL": url + "/fallback/v1", "apiKey": key},
                "models": {"static-model": {"name": "Static Model"}},
            }, "", "third_party"),
            ("empty", "claude", "Fixture Without Endpoint", {}, "", "third_party"),
            ("official", "codex", "Fixture Official", {}, "", "official"),
        ]
        db.executemany("INSERT INTO providers VALUES (?,?,?,?,?,?,?,?)", [
            (identifier, kind, name, json.dumps(config), website, category, "{}", 0)
            for identifier, kind, name, config, website, category in rows
        ])
    db.close()
    (folder / "ready").write_text(url, encoding="utf-8")
    server.timeout = 0.2
    while not (folder / "stop").exists():
        server.handle_request()
'@)
  $launch.EnvironmentVariables['CC_SWITCH_HOME'] = $folder
  $launch.EnvironmentVariables['NO_PROXY'] = '127.0.0.1,localhost'
  $python = Get-Command python -CommandType Application | Select-Object -First 1 -ExpandProperty Source
  $start = [Diagnostics.ProcessStartInfo]::new($python, ('-X utf8 "{0}" "{1}"' -f $source, $folder))
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  return [Diagnostics.Process]::Start($start)
}

function Wait-ChannelResult($window, [string]$pattern) {
  $condition = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::StatusBar)
  for ($attempt = 0; $attempt -lt 60; $attempt++) {
    foreach ($item in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)) {
      if ($item.Current.Name -match $pattern) { return }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "The channel result did not match $pattern."
}

function Check-Channels($window, $folder) {
  $button = [Windows.Automation.ControlType]::Button
  $group = [Windows.Automation.ControlType]::Group
  $text = [Windows.Automation.ControlType]::Text
  $tab = [Windows.Automation.ControlType]::TabItem
  $masked = 'sk-f••••••••nnel'
  $key = 'sk-fixture-channel'
  $db = Join-Path $folder 'cc-switch.db'
  $dbHash = (Get-FileHash -LiteralPath $db).Hash
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '渠道检测' $tab
  $null = Wait-Control $window '全部 3' $button
  if (Get-Control $window 'Fixture Official' $group) { throw 'An official provider was listed for probing.' }
  Invoke-WorkbenchControl $window 'Gemini 0'
  Wait-ChannelResult $window '^当前筛选条件下没有供应商。$'
  Invoke-WorkbenchControl $window 'Claude Code 1'
  $probe = Wait-Control $window '连通测试' $button
  if ($probe.Current.IsEnabled) { throw 'A provider without an endpoint can submit a probe.' }
  Invoke-WorkbenchControl $window 'Codex 1'
  $null = Wait-Control $window 'Fixture Codex' $group
  $null = Wait-Control $window '模型：configured-model' $text
  $null = Wait-Control $window $masked $text
  if (Get-Control $window $key $text) { throw 'Key is visible before clicking reveal.' }
  Invoke-WorkbenchControl $window '显示 Key'
  $null = Wait-Control $window $key $text
  Invoke-WorkbenchControl $window '隐藏 Key'
  $null = Wait-Control $window $masked $text
  Invoke-WorkbenchControl $window '测延迟'
  $null = Wait-Control $window '网站与接口延迟' $group
  $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $group)
  $latencyRows = @($window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition) | ForEach-Object { $_.Current.Name })
  if (!($latencyRows -match '^官网链接 \d+ ms HTTP 200$') -or !($latencyRows -match '^接口地址 \d+ ms HTTP 503$')) {
    throw 'Latency did not count both HTTP responses as reachable.'
  }
  Invoke-WorkbenchControl $window '获取模型'
  $null = Wait-Control $window '模型列表（2 个）' $group
  Invoke-WorkbenchControl $window 'remote-model'
  $null = Wait-Control $window '模型：remote-model' $text
  Invoke-WorkbenchControl $window '连通测试'
  Wait-ChannelResult $window '^可用 · \d+ ms 回复：fixture reply$'
  Invoke-WorkbenchControl $window 'remote-denied'
  $null = Wait-Control $window '模型：remote-denied' $text
  Invoke-WorkbenchControl $window '连通测试'
  Wait-ChannelResult $window '^不可用 · \d+ ms 原因：HTTP 403 · fixture denied ••••••••$'
  Invoke-WorkbenchControl $window '刷新'
  $null = Wait-Control $window '刷新' $button 60 -Enabled
  $null = Wait-Control $window '模型：remote-denied' $text
  Invoke-WorkbenchControl $window 'OpenCode 1'
  $null = Wait-Control $window 'Fixture OpenCode' $group
  Invoke-WorkbenchControl $window '模型列表'
  $null = Wait-Control $window '模型列表（1 个）' $group
  $null = Wait-Control $window 'static-model' $button
  $null = Wait-Control $window '模型：static-model' $text
  Invoke-WorkbenchControl $window '模型列表（1 个）'
  Wait-ControlGone $window 'static-model' $button
  Invoke-WorkbenchControl $window '模型列表（1 个）'
  $null = Wait-Control $window 'static-model' $button
  $base = [IO.File]::ReadAllText((Join-Path $folder 'ready'))
  $format = (Wait-Control $window '格式：OpenAI Chat Completions' $text).Current.BoundingRectangle
  $endpoint = (Wait-Control $window "接口：$base/fallback/v1" $text).Current.BoundingRectangle
  if ([Math]::Abs($format.Top - $endpoint.Top) -gt 2 -or $endpoint.Left -le $format.Left) {
    throw 'The wide channel settings did not place metadata in two columns.'
  }
  [GpuiWorkbenchInput]::ResizeWindow($window.Current.NativeWindowHandle, 880, 780)
  Start-Sleep -Milliseconds 180
  $format = (Wait-Control $window '格式：OpenAI Chat Completions' $text).Current.BoundingRectangle
  $endpoint = (Wait-Control $window "接口：$base/fallback/v1" $text).Current.BoundingRectangle
  if ($endpoint.Top -le $format.Top -or [Math]::Abs($format.Left - $endpoint.Left) -gt 2) {
    throw 'The narrow channel settings did not place metadata in one column.'
  }
  $requests = Get-Content -LiteralPath (Join-Path $folder 'requests.jsonl') | ForEach-Object { $_ | ConvertFrom-Json }
  $gets = @($requests | Where-Object { $_.method -ceq 'GET' -and $_.path -in '/site','/v1' })
  if ($gets.Count -ne 4 -or ($gets | Where-Object { !$_.no_auth })) { throw 'Latency check sent credentials or skipped warm-up.' }
  $posts = @($requests | Where-Object { $_.method -ceq 'POST' })
  if ($posts.Count -ne 2 -or $posts[0].model -cne 'remote-model' -or $posts[1].model -cne 'remote-denied' -or
      ($posts | Where-Object { $_.path -cne '/v1/responses' -or $_.input -cne 'hi' -or !$_.auth })) {
    throw 'Connectivity checks did not send the selected model and expected API format.'
  }
  if ((Get-FileHash -LiteralPath $db).Hash -cne $dbHash) { throw 'The channel UI wrote to cc-switch.' }
}

function Wait-ChatDocument($window, [string]$expected) {
  $condition = [Windows.Automation.PropertyCondition]::new(
    [Windows.Automation.AutomationElement]::ControlTypeProperty, [Windows.Automation.ControlType]::Document)
  for ($attempt = 0; $attempt -lt 55; $attempt++) {
    foreach ($document in $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)) {
      $textPattern = $null
      if ($document.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$textPattern) -and
          $textPattern.DocumentRange.GetText(4096).Contains($expected)) { return }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "The chat document did not expose the expected content $expected."
}

function Assert-ComposerProof([string]$name, [string]$expected) {
  $path = Join-Path $workspace $name
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    if ((Test-Path -LiteralPath $path) -and [IO.File]::ReadAllText($path).Trim() -ceq $expected) { return }
    Start-Sleep -Milliseconds 100
  }
  throw "The isolated CLI did not submit $name."
}

function Assert-ComposerTranscript([string[]]$fragments) {
  $path = Join-Path $workspace 'composer-input-transcript.txt'
  $missing = $fragments
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    if (Test-Path -LiteralPath $path) {
      $stream = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite')
      try {
        $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::UTF8)
        $transcript = $reader.ReadToEnd()
      } finally {
        $stream.Dispose()
      }
      $missing = @($fragments | Where-Object { !$transcript.Contains($_) })
      if (!$missing.Count) { return }
    }
    Start-Sleep -Milliseconds 100
  }
  $tail = if ($transcript) { $transcript.Substring([Math]::Max(0, $transcript.Length - 240)) | ConvertTo-Json -Compress } else { '(empty)' }
  throw "The isolated CLI transcript is missing expected content: $($missing -join ', '). Tail: $tail"
}

function Check-ComposerAttachments($window, $handle, $workspace, $draftPath, $notes) {
  $button = [Windows.Automation.ControlType]::Button
  $edit = [Windows.Automation.ControlType]::Edit
  $group = [Windows.Automation.ControlType]::Group
  Write-Verbose 'Verify Explorer file paste, long-text export, image paste, attachment previews and Agent submission.'
  $savedClipboard = [Windows.Forms.Clipboard]::GetDataObject()
  $attachmentClipboard = $null
  try {
    (Get-ComposerText $window).SetValue('')
    Click-Control (Wait-Control $window '会话草稿' $edit) $handle
    $paths = [Collections.Specialized.StringCollection]::new()
    $paths.AddRange([string[]]@($notes, (Join-Path $workspace 'nested/check.txt')))
    [Windows.Forms.Clipboard]::SetFileDropList($paths)
    $attachmentClipboard = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
    [Windows.Forms.SendKeys]::SendWait('^v')
    $expectedPaths = ($paths -join "`n").Replace('\', '/')
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      $draftPaths = (Get-ComposerText $window).Current.Value.Replace("`r`n", "`n").Replace('\', '/')
      if ($draftPaths -ceq $expectedPaths) { break }
      Start-Sleep -Milliseconds 100
    }
    if ($draftPaths -cne $expectedPaths) { throw 'Explorer clipboard paths were not inserted as separate draft lines.' }

    (Get-ComposerText $window).SetValue('')
    [Windows.Forms.Clipboard]::SetText('短文本保留在输入框')
    $attachmentClipboard = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
    [Windows.Forms.SendKeys]::SendWait('^v')
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      $short = (Get-ComposerText $window).Current.Value
      if ($short -ceq '短文本保留在输入框') { break }
      Start-Sleep -Milliseconds 100
    }
    if ($short -cne '短文本保留在输入框') { throw 'Short text paste did not reach the draft editor.' }
    (Get-ComposerText $window).SetValue('原有草稿')
    $longText = "粘贴附件🙂`n" + ('长' * 520)
    [Windows.Forms.Clipboard]::SetText($longText)
    $attachmentClipboard = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
    [Windows.Forms.SendKeys]::SendWait('^v')
    $null = Wait-Control $window '会话附件' $group
    $textAttachment = @( (Get-Content -LiteralPath $draftPath -Raw -Encoding utf8 | ConvertFrom-Json).files )[0]
    if ($textAttachment.fileName -notlike 'SH粘贴-*.txt' -or
        (Split-Path -Parent $textAttachment.path).Replace('\','/') -cne (Join-Path $workspace '.agent/tmp').Replace('\','/') -or
        [IO.File]::ReadAllText($textAttachment.path) -cne $longText -or
        (Get-ComposerText $window).Current.Value -cne '原有草稿') {
      throw 'Long text did not use the existing workspace attachment format or changed the draft.'
    }
    Invoke-WorkbenchControl $window "查看文本：$($textAttachment.fileName)"
    Wait-EditorText $window $longText
    Invoke-WorkbenchControl $window "移除文本：$($textAttachment.fileName)"
    Wait-ControlGone $window '会话附件' $group
    (Get-ComposerText $window).SetValue('附件发送 ')
    Click-Control (Wait-Control $window '会话草稿' $edit) $handle
    [Windows.Forms.SendKeys]::SendWait('{END}')
    [GpuiWorkbenchInput]::TypeWindowText($handle, '@SH粘贴')
    $null = Wait-Control $window "引用文本：$($textAttachment.fileName)" $button
    [Windows.Forms.SendKeys]::SendWait('{ENTER}')
    $null = Wait-Control $window "查看文本：$($textAttachment.fileName)" $button
    if ((Get-ComposerText $window).Current.Value.TrimEnd() -cne '附件发送') { throw 'The text mention was not replaced by an attachment.' }

    $bitmap = [Drawing.Bitmap]::new(4, 3)
    try {
      $bitmap.SetPixel(0, 0, [Drawing.Color]::OrangeRed)
      Click-Control (Wait-Control $window '会话草稿' $edit) $handle
      [Windows.Forms.Clipboard]::SetImage($bitmap)
      $attachmentClipboard = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
      [Windows.Forms.SendKeys]::SendWait('^v')
      for ($attempt = 0; $attempt -lt 30; $attempt++) {
        $image = @( (Get-Content -LiteralPath $draftPath -Raw -Encoding utf8 | ConvertFrom-Json).images )[0]
        if ($image) { break }
        Start-Sleep -Milliseconds 100
      }
    } finally { $bitmap.Dispose() }
    if (!$image -or !(Test-Path -LiteralPath $image.path -PathType Leaf) -or
        (Split-Path -Parent $image.path).Replace('\','/') -cne (Join-Path $workspace '.superhigh/pasted-images').Replace('\','/')) {
      Write-Verbose ("Fixture clipboard formats: " + (([Windows.Forms.Clipboard]::GetDataObject().GetFormats($false)) -join ', '))
      $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name } | Where-Object { $_ -like '*附件失败*' } | ForEach-Object { Write-Verbose $_ }
      throw 'The native image clipboard was not saved in the workspace image cache.'
    }
    $savedBitmap = [Drawing.Bitmap]::new($image.path)
    try {
      if ($savedBitmap.Width -ne 4 -or $savedBitmap.Height -ne 3 -or
          $savedBitmap.GetPixel(0, 0).ToArgb() -ne [Drawing.Color]::OrangeRed.ToArgb()) {
        throw 'The saved clipboard image has different dimensions or pixels.'
      }
    } finally { $savedBitmap.Dispose() }
    Invoke-WorkbenchControl $window "查看图片：$($image.fileName)"
    $null = Wait-Control $window $image.fileName ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window '切换到工作模式'
    $null = Wait-Control $window "查看图片：$($image.fileName)" $button
    Invoke-WorkbenchControl $window '聊天模式'
    $null = Wait-Control $window '当前 Agent 会话' $group
    $null = Wait-Control $window "查看图片：$($image.fileName)" $button
    Wait-ControlGone $window '终端输出' $group
    Start-Sleep -Milliseconds 200
    Invoke-EnabledWorkbenchButton $window '发送'
    Assert-ComposerTranscript @("图片路径：$($image.path)", "文本路径：$($textAttachment.path)", '附件发送')
    Assert-ComposerEmpty $window $draftPath
  } finally {
    if ($null -ne $attachmentClipboard -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $attachmentClipboard) {
      if ($savedClipboard) { [Windows.Forms.Clipboard]::SetDataObject($savedClipboard, $true) }
      else { [Windows.Forms.Clipboard]::Clear() }
    }
  }
}

function Assert-ComposerEmpty($window, [string]$draftPath) {
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    if ((Get-ComposerText $window).Current.Value -ceq '' -and !(Test-Path -LiteralPath $draftPath)) { return }
    Start-Sleep -Milliseconds 100
  }
  throw 'The composer did not clear both the editor and the saved draft.'
}

function Invoke-EnabledWorkbenchButton($window, [string]$label) {
  $null = Wait-Control $window $label ([Windows.Automation.ControlType]::Button) -Enabled
  Invoke-WorkbenchControl $window $label
}

function Select-TestWorkspaceFolder($window, [string]$path, [switch]$FilePicker) {
  $class = [Windows.Automation.AutomationElement]::ClassNameProperty
  $id = [Windows.Automation.AutomationElement]::AutomationIdProperty
  $dialogFilter = [Windows.Automation.PropertyCondition]::new($class, '#32770')
  $inputId = if ($FilePicker) { '1148' } else { '1152' }
  $fieldFilter = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new($class, 'Edit'),
    [Windows.Automation.PropertyCondition]::new($id, $inputId)
  )
  $acceptFilter = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new($class, 'Button'),
    [Windows.Automation.PropertyCondition]::new($id, '1')
  )
  $descendants = [Windows.Automation.TreeScope]::Descendants
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    $dialog = $window.FindFirst($descendants, $dialogFilter)
    if ($dialog -and $dialog.Current.ProcessId -eq $window.Current.ProcessId) {
      $field = $dialog.FindFirst($descendants, $fieldFilter)
      $accept = $dialog.FindFirst($descendants, $acceptFilter)
      if ($field -and $field.Current.NativeWindowHandle -and $accept -and $accept.Current.NativeWindowHandle) {
        [GpuiWorkbenchInput]::SubmitFolder($field.Current.NativeWindowHandle, $accept.Current.NativeWindowHandle, $path)
        Start-Sleep -Milliseconds 250
        $remaining = $window.FindFirst($descendants, $dialogFilter)
        if ($remaining) {
          Write-Verbose "Folder dialog remains visible: $($remaining.Current.Name)"
        }
        return
      }
    }
    Start-Sleep -Milliseconds 100
  }
  $fields = if ($dialog) {
    $dialog.FindAll($descendants, [Windows.Automation.PropertyCondition]::new($class, 'Edit')) |
      ForEach-Object { $_.Current.AutomationId }
  }
  throw "The isolated picker did not expose path field $inputId. Edit codes: $($fields -join ', ')."
}

function Wait-FixturePickerEntry($window, [string]$entry) {
  $class = [Windows.Automation.AutomationElement]::ClassNameProperty
  $filter = [Windows.Automation.PropertyCondition]::new($class, '#32770')
  $descendants = [Windows.Automation.TreeScope]::Descendants
  $name = [Windows.Automation.AutomationElement]::NameProperty
  $entryFilter = [Windows.Automation.OrCondition]::new(
    [Windows.Automation.PropertyCondition]::new($name, $entry),
    [Windows.Automation.PropertyCondition]::new($name, [IO.Path]::GetFileNameWithoutExtension($entry))
  )
  for ($attempt = 0; $attempt -lt 35; $attempt++) {
    $dialog = $window.FindFirst($descendants, $filter)
    if ($dialog -and $dialog.Current.ProcessId -eq $window.Current.ProcessId -and
        $dialog.FindFirst($descendants, $entryFilter)) { return }
    Start-Sleep -Milliseconds 100
  }
  $types = if ($dialog) {
    $dialog.FindAll($descendants, [Windows.Automation.Condition]::TrueCondition) | Select-Object -First 80 |
      ForEach-Object {
        $current = $_.Current
        if ($current.ClassName -eq 'ToolbarWindow32' -or $current.ControlType -eq [Windows.Automation.ControlType]::ListItem) {
          "$($current.ControlType.ProgrammaticName) $($current.ClassName) fixture=$($current.Name -match 'gpui-workbench-|工作区|nested|disposable|选择 文件')"
        }
      }
  }
  throw "The isolated picker did not show the expected directory entry '$entry'. Controls: $($types -join ', ')."
}

function Add-ExtensionProjectFixture([string]$workspace, [string]$data, [string]$legacy, [string]$addition) {
  $pages = @(
    @{ Directory = (Join-Path $workspace '.superhigh/editor'); Id = '同名夹具'; Body = '当前工作区编辑器' },
    @{ Directory = (Join-Path $legacy '.superhigh/editor'); Id = '同名夹具'; Body = '旧引用同名编辑器' },
    @{ Directory = (Join-Path $addition '.superhigh/editor'); Id = '新增夹具编辑器'; Body = '引用编辑器已打开' },
    @{ Directory = (Join-Path $data 'editor'); Id = '全局夹具编辑器'; Body = '全局编辑器已打开' }
  )
  foreach ($page in $pages) {
    $null = [IO.Directory]::CreateDirectory($page.Directory)
    [IO.File]::WriteAllText((Join-Path $page.Directory 'editor.json'), (@{version=1;pages=@(@{id=$page.Id;entry='fixture.html'})} | ConvertTo-Json -Depth 4 -Compress))
    [IO.File]::WriteAllText((Join-Path $page.Directory 'fixture.html'), "<!doctype html><meta charset='utf-8'><button>$($page.Body)</button>")
  }
  $projectFile = Join-Path $workspace '.superhigh/project.json'
  [IO.File]::WriteAllText($projectFile, '{"version":1,"pluginSettings":{"fixture":{"keep":true}},"extensionProjects":[{"path":"../旧引用项目","commands":false,"scriptTools":false}]}')
  $registry = Join-Path $addition '.superhigh/script-tools.json'
  $null = [IO.Directory]::CreateDirectory((Join-Path $addition 'scripts'))
  [IO.File]::WriteAllText($registry, '{"version":1,"directories":[{"path":"scripts"}],"tools":[{"version":1,"id":"extension-tool","title":"引用脚本夹具","script":"scripts/probe.py","runtime":"python"}]}')
  [IO.File]::WriteAllText((Join-Path $addition 'scripts/probe.py'), 'print("extension proof")')
}

function Check-ExtensionProjectSettings($process, $window, [string]$workspace, [string]$addition) {
  $button = [Windows.Automation.ControlType]::Button
  $tab = [Windows.Automation.ControlType]::TabItem
  $group = [Windows.Automation.ControlType]::Group
  $projectFile = Join-Path $workspace '.superhigh/project.json'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '脚本与编辑器' $tab
  $null = Wait-Control $window '脚本与编辑器内容' $group
  $null = Wait-Control $window '移除项目引用 旧引用项目' $button
  $null = Wait-Control $window '打开编辑器 全局夹具编辑器' $button
  $null = Wait-Control $window '打开编辑器 Skill 概览' $button
  Invoke-WorkbenchControl $window '打开编辑器 同名夹具'
  $editor = Wait-IuiEditorWindow $process
  $null = Wait-Control $editor '当前工作区编辑器' $button 100
  Wait-ControlGone $editor '旧引用同名编辑器' $button
  Invoke-WorkbenchControl $editor '关闭编辑器窗口'

  Invoke-WorkbenchControl $window '添加项目'
  Select-TestWorkspaceFolder $window $addition
  $null = Wait-Control $window '打开编辑器 新增夹具编辑器' $button 90 -Enabled
  $config = Get-Content -LiteralPath $projectFile -Raw | ConvertFrom-Json
  if (!$config.pluginSettings.fixture.keep -or $config.extensionProjects.Count -ne 2 -or
      $config.extensionProjects[0].path -ne '../旧引用项目' -or !$config.extensionProjects[1].commands -or
      !$config.extensionProjects[1].scriptTools -or !$config.extensionProjects[1].editors) {
    throw 'Adding the project failed to preserve the existing project configuration and defaults.'
  }
  Invoke-WorkbenchControl $window '打开编辑器 新增夹具编辑器'
  $editor = Wait-IuiEditorWindow $process
  $null = Wait-Control $editor '引用编辑器已打开' $button 100
  Invoke-WorkbenchControl $editor '关闭编辑器窗口'

  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $window '脚本工具'
  $null = Wait-Control $window '引用脚本夹具' $button
  Invoke-WorkbenchControl $window '关闭脚本工具箱'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '脚本与编辑器' $tab
  Invoke-EnabledWorkbenchButton $window '编辑器 新增引用项目'
  Wait-ControlGone $window '打开编辑器 新增夹具编辑器' $button
  Invoke-EnabledWorkbenchButton $window '项目指令 新增引用项目'
  Invoke-EnabledWorkbenchButton $window '脚本工具 新增引用项目'
  $null = Wait-Control $window '移除项目引用 新增引用项目' $button -Enabled
  $config = Get-Content -LiteralPath $projectFile -Raw | ConvertFrom-Json
  if ($config.extensionProjects[1].commands -or $config.extensionProjects[1].scriptTools -or $config.extensionProjects[1].editors) {
    throw 'The three project capabilities were not saved as independent switches.'
  }
  Invoke-WorkbenchControl $window '返回工作区'
  Invoke-WorkbenchControl $window '打开独立编辑器窗口'
  $editor = Wait-IuiEditorWindow $process
  $null = Wait-Control $editor '同名夹具' $button 80
  Wait-ControlGone $editor '新增夹具编辑器' $button
  Invoke-WorkbenchControl $editor '关闭编辑器窗口'
  Invoke-WorkbenchControl $window '设置'
  Invoke-WorkbenchControl $window '脚本与编辑器' $tab
  Invoke-EnabledWorkbenchButton $window '移除项目引用 新增引用项目'
  Wait-ControlGone $window '移除项目引用 新增引用项目' $button
  $config = Get-Content -LiteralPath $projectFile -Raw | ConvertFrom-Json
  if (!$config.pluginSettings.fixture.keep -or $config.extensionProjects.Count -ne 1 -or
      $config.extensionProjects[0].path -ne '../旧引用项目') {
    throw 'Removing the reference modified the older reference or unrelated plugin settings.'
  }
}

function Wait-HtmlAddress($window, [string]$suffix) {
  $edit = [Windows.Automation.ControlType]::Edit
  $pattern = [Windows.Automation.ValuePattern]::Pattern
  for ($attempt = 0; $attempt -lt 50; $attempt++) {
    $address = Get-Control $window '预览地址' $edit
    if ($address) {
      $value = $address.GetCurrentPattern($pattern).Current.Value
      if ($value.EndsWith($suffix)) { return $address }
    }
    Start-Sleep -Milliseconds 100
  }
  throw "The native HTML address did not end in $suffix. Address=$value"
}

function Complete-IsolatedSaveDialog($window, [string]$name, [string]$path) {
  $automation = [Windows.Automation.AutomationElement]
  $children = [Windows.Automation.TreeScope]::Children
  $descendants = [Windows.Automation.TreeScope]::Descendants
  $filter = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new($automation::ClassNameProperty, '#32770'),
    [Windows.Automation.PropertyCondition]::new($automation::ProcessIdProperty, $window.Current.ProcessId))
  $fieldFilter = [Windows.Automation.AndCondition]::new(
    [Windows.Automation.PropertyCondition]::new($automation::ControlTypeProperty, [Windows.Automation.ControlType]::Edit),
    [Windows.Automation.PropertyCondition]::new($automation::AutomationIdProperty, '1001'))
  $valuePattern = [Windows.Automation.ValuePattern]::Pattern
  $buttonId = if ($path) { '1' } else { '2' }
  $buttonFilter = [Windows.Automation.PropertyCondition]::new($automation::AutomationIdProperty, $buttonId)
  for ($attempt = 0; $attempt -lt 65; $attempt++) {
    $dialog = $window.FindFirst($descendants, $filter)
    if (-not $dialog) { $dialog = $automation::RootElement.FindFirst($children, $filter) }
    if ($dialog) {
      $field = $dialog.FindFirst($descendants, $fieldFilter)
      $button = $dialog.FindFirst($descendants, $buttonFilter)
      if ($field -and $button) {
        $input = $field.GetCurrentPattern($valuePattern)
        $suggested = $input.Current.Value
        if ($suggested -cne $name) { throw "Save dialog expected the suggested name $name. Found $suggested." }
        $dialogHandle = [IntPtr]$dialog.Current.NativeWindowHandle
        $fieldHandle = [IntPtr]$field.Current.NativeWindowHandle
        $buttonHandle = [IntPtr]$button.Current.NativeWindowHandle
        if ($buttonHandle -eq [IntPtr]::Zero) { $buttonHandle = [GpuiWorkbenchInput]::GetDlgItem($dialogHandle, [int]$buttonId) }
        if ($path -and $fieldHandle -ne [IntPtr]::Zero -and $buttonHandle -ne [IntPtr]::Zero) {
          [GpuiWorkbenchInput]::SubmitFolder($fieldHandle, $buttonHandle, $path)
        } elseif (-not $path -and $buttonHandle -ne [IntPtr]::Zero) {
          [GpuiWorkbenchInput]::ClickDialogButton($buttonHandle)
        } else {
          if ($path) { $input.SetValue($path) }
          $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
        }
        for ($closing = 0; $closing -lt 45 -and [GpuiWorkbenchInput]::IsWindow($dialogHandle); $closing++) {
          Start-Sleep -Milliseconds 100
        }
        if ([GpuiWorkbenchInput]::IsWindow($dialogHandle)) { throw "The isolated save dialog did not close for $name." }
        return
      }
    }
    Start-Sleep -Milliseconds 100
  }
  if ($dialog) {
    $controls = $dialog.FindAll($descendants, [Windows.Automation.Condition]::TrueCondition) |
      Where-Object { $_.Current.ControlType -in @([Windows.Automation.ControlType]::Edit, [Windows.Automation.ControlType]::Button) } |
      ForEach-Object { "$($_.Current.ClassName):$($_.Current.AutomationId)" }
    Write-Verbose "Save dialog edit/button IDs: $($controls -join ', ')"
  }
  throw "The isolated save dialog did not appear for $name."
}

function Assert-EditorHtmlDownload($window, [string]$path) {
  Invoke-WorkbenchControl $window '下载编辑器夹具'
  Complete-IsolatedSaveDialog $window 'editor-export.bin' $path
  for ($attempt = 0; $attempt -lt 50 -and -not (Test-Path -LiteralPath $path); $attempt++) {
    Start-Sleep -Milliseconds 100
  }
  $bytes = [IO.File]::ReadAllBytes($path)
  if ([Convert]::ToBase64String($bytes) -cne 'EQD/gAo=') {
    throw 'The registered editor download changed the generated bytes.'
  }
}

function Invoke-MobilePreviewRequest([string]$operation, [string]$path, $data = $null, [switch]$AllowError) {
  $body = @{operation=$operation; root=$workspace; path=$path}
  if ($null -ne $data) { $body.data = $data }
  $body = $body | ConvertTo-Json -Depth 20 -Compress
  if ($AllowError) {
    return Invoke-WebRequest $mobileViewUrl -Method Post -Headers $mobileAuth -ContentType 'application/json' -Body $body -SkipHttpErrorCheck -TimeoutSec 6
  }
  try {
    return Invoke-RestMethod $mobileViewUrl -Method Post -Headers $mobileAuth -ContentType 'application/json' -Body $body -TimeoutSec 6
  } catch {
    throw "Mobile preview request $operation $($data.type) failed: $($_.ErrorDetails.Message)"
  }
}

function Check-MobilePreviews($window, [string]$draftFile) {
  $textType = [Windows.Automation.ControlType]::Text
  $tabType = [Windows.Automation.ControlType]::TabItem
  $previous = [IO.File]::ReadAllText($iuiStatePath)
  $newState = $previous | ConvertFrom-Json
  $newState.values.version = '第一版'
  $saved = Invoke-MobilePreviewRequest 'iui-state' $iuiSourcePath @{state=$newState; previous=$previous}
  if (!$saved.saved) { throw 'The phone IUI state did not save.' }
  $null = Wait-Control $window '收到参数 第一版' $textType 80
  $stale = Invoke-MobilePreviewRequest 'iui-state' $iuiSourcePath @{state=($previous | ConvertFrom-Json); previous=$previous} -AllowError
  if ($stale.StatusCode -ne 409 -or (Get-Content -LiteralPath $iuiStatePath -Raw | ConvertFrom-Json).values.version -ne '第一版') {
    throw 'A stale phone IUI write overwrote the current state.'
  }
  $submitted = Invoke-MobilePreviewRequest 'iui-submit' $iuiSourcePath @{text='手机回填夹具'}
  $duplicate = Invoke-MobilePreviewRequest 'iui-submit' $iuiSourcePath @{text='手机回填夹具'}
  $unbound = Invoke-MobilePreviewRequest 'iui-submit' $iuiDragPath @{text='未绑定夹具'}
  if ($submitted.result -ne 'inserted' -or $duplicate.result -ne 'duplicate' -or $unbound.result -ne 'unbound' -or
      (Get-Content -LiteralPath $draftFile -Raw | ConvertFrom-Json).text -cne "原有草稿  `n手机回填夹具" -or
      (Test-Path -LiteralPath (Join-Path $workspace 'iui-input.txt'))) {
    throw 'The phone IUI did not append once to the original unsent Agent draft.'
  }
  $html = Join-Path $editorDir 'fixture.html'
  $null = Invoke-MobilePreviewRequest 'file' $html
  $null = Wait-Control $window 'fixture.html' $tabType
  $document = Invoke-MobilePreviewRequest 'html-document' $html
  $context = $document.contextMessages | Where-Object type -eq 'superhigh-editor:context'
  if (!$document.inlineAssets -or $document.document -notlike '*/mobile/editor-ui-runtime.html*' -or
      $context.pageId -ne 'embedded-fixture' -or $context.codePreviewRoot -ne 'nested' -or $document.document -like '*superhigh-editor.localhost*') {
    throw 'The phone preview did not retain the real project editor context and mobile runtime.'
  }
  $resource = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:resource'; kind='text'; path=(Join-Path $editorDir 'fixture-assets.js'); requestId='asset'}
  $image = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:resource'; kind='media'; path=(Join-Path $editorDir 'fixture.png'); requestId='image'}
  $outside = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:resource'; kind='text'; path=(Join-Path $sandbox 'outside-editor.txt'); requestId='outside'}
  if ($resource.type -ne 'superhigh-editor:resource-result' -or $resource.requestId -ne 'asset' -or $resource.text -notlike '*相对脚本已加载*' -or
      $image.dataUrl -notlike 'data:image/png;base64,*' -or $outside.type -ne 'superhigh-editor:resource-error') {
    throw 'The phone editor did not preserve the scoped resource bridge.'
  }
  $tool = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:script-tool'; toolId='embedded-proof'; values=@{}; requestId='tool'}
  if ($tool.result.stdout -notlike '*内嵌工具已执行*' -or $tool.result.exitCode -ne 0) { throw 'The phone could not run the registered tool through the native bridge.' }
  $binding = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:code-preview-bind'; path='nested/check.txt'; requestId='bind'}
  $changed = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:code-preview-set-content'; path='nested/check.txt'; content='手机绑定的代码'; requestId='edit'}
  $denied = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:code-preview-bind'; path='notes.txt'; requestId='invalid-bind'}
  if (!$binding.result -or $binding.contextMessages[0].content -notlike 'nested file*' -or
      !$changed.contextMessages[0].isDirty -or $changed.contextMessages[0].content -ne '手机绑定的代码' -or
      $denied.type -ne 'superhigh-editor:code-preview-bind-error' -or (Get-Content -LiteralPath (Join-Path $workspace 'nested/check.txt') -Raw) -cne 'nested file') {
    throw 'The phone editor did not preserve the registered code scope and unsaved native buffer.'
  }
  $null = Wait-Control $window 'check.txt •' $tabType
  Invoke-WorkbenchControl $window 'check.txt •' $tabType
  Wait-EditorText $window '手机绑定的代码'
  $desktopCode = (Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $desktopCode.SetValue('nested file')
  $staleDocument = Invoke-MobilePreviewRequest 'html-document' $html $null -AllowError
  $staleEdit = Invoke-MobilePreviewRequest 'html-message' $html @{type='superhigh-editor:code-preview-set-content'; path='nested/check.txt'; content='stale'; requestId='stale'} -AllowError
  if ($staleDocument.StatusCode -ne 409 -or $staleEdit.StatusCode -ne 409) { throw 'A stale phone page held onto the closed desktop preview.' }
}

if ($Parity) {
  [IO.File]::WriteAllText((Join-Path $workspace 'parity.md'), "# GPUI parity`n`nReading keyboard fixture.`n")
  [IO.File]::WriteAllText((Join-Path $workspace 'fixture.ptest'), '初始')
  New-PluginFixture (Join-Path $workspace '.superhigh/plugins') 'preview-fixture' '预览夹具' '1.0.0'
  [IO.File]::WriteAllText((Join-Path $workspace '.superhigh/plugins/preview-fixture/main.js'), @'
export default function(ctx) {
  ctx.ui.registerCommand({id:'ping', title:'插件命令夹具', run:()=>ctx.ui.toast('命令已执行')})
  return ctx.editor.registerPreviewProvider({id:'fixture', extensions:['ptest'], mount(node,tab) {
    function paint(stage,tab) { node.textContent=tab.content; ctx.ui.toast(stage+' '+tab.content.trim()+(tab.isDirty?' 草稿':'')) }
    paint('已挂载',tab)
    return {update(tab){paint('已更新',tab)},dispose(){ctx.ui.toast('已释放')}}
  }})
}
'@)
  $scrollDir = Join-Path $workspace 'scroll-fixture'
  [IO.Directory]::CreateDirectory($scrollDir) | Out-Null
  foreach ($index in 1..64) { [IO.File]::WriteAllText((Join-Path $scrollDir ('scroll-{0:D3}.txt' -f $index)), '') }
  $adbStub = Join-Path $sandbox 'empty-adb.cmd'
  [IO.File]::WriteAllText($adbStub, "@echo off`r`necho List of devices attached`r`n", [Text.Encoding]::ASCII)
}
$launch = [Diagnostics.ProcessStartInfo]::new($exePath, ('"{0}"' -f $workspace))
$launch.WorkingDirectory = $root
$launch.UseShellExecute = $false
$launch.EnvironmentVariables['SUPERHIGH_GPUI_DATA_DIR'] = $terminalData
$launch.EnvironmentVariables['CODEX_HOME'] = Join-Path $sandbox 'codex-home'
if ($WebViewScroll) {
  [IO.File]::WriteAllText((Join-Path $workspace 'scroll.ptest'), 'plugin scroll fixture')
  New-PluginFixture (Join-Path $workspace '.superhigh/plugins') 'scroll-fixture' '滚动夹具' '1.0.0'
  [IO.File]::WriteAllText((Join-Path $workspace '.superhigh/plugins/scroll-fixture/main.js'), @'
export default function(ctx) {
  return ctx.editor.registerPreviewProvider({id:'scroll', extensions:['ptest'], mount(node) {
    node.id='scroll-plugin-fixture'
    return {dispose(){node.removeAttribute('id')}}
  }})
}
'@)
}
if ($PreviewNavigation) {
  $adbStub = Join-Path $sandbox 'empty-adb.cmd'
  [IO.File]::WriteAllText($adbStub, "@echo off`r`necho List of devices attached`r`n", [Text.Encoding]::ASCII)
  if (!$WebViewScroll -and !$HtmlKeyboardOnly -and !$FilePreviewKeys) {
  $fixturePlugins = Join-Path $terminalData 'plugins'
  & python -X utf8 (Join-Path $PSScriptRoot 'plugin-adapters/stage.py') (Join-Path $env:APPDATA 'com.superhigh.desktop/plugins') $fixturePlugins
  if ($LASTEXITCODE -ne 0) { throw 'Could not stage the existing plugin adapters.' }
  # Only the isolated copies use deterministic scripts. Never query real balances or configuration.
  [IO.File]::WriteAllText((Join-Path $fixturePlugins 'aizzzapi-balance/query_balance.py'), 'print(''{"ok":true,"balance":12.5,"currency":"USD","queriedAt":"2026-11-25T00:00:00Z"}'')')
  [IO.File]::WriteAllText((Join-Path $fixturePlugins 'subagent-model-guard/inspect_config.py'), 'print(''{"providers":{"claude":{"checks":[{"status":"pass","label":"model","field":"provider","expected":"expected","value":"fixture-claude"}]},"codex":{"checks":[{"status":"pass","label":"model","field":"provider","expected":"expected","value":"fixture-codex"}]}}}'')')
  }
}
if ($Parity -or $PreviewNavigation) { $launch.EnvironmentVariables['SUPERHIGH_ADB'] = $adbStub }
if ($Media -or $PreviewNavigation) {
  $reservation = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $reservation.Start()
  try { $audioDebugPort = $reservation.LocalEndpoint.Port }
  finally { $reservation.Stop() }
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_WEBVIEW_DEBUG_PORT'] = "$audioDebugPort"
  $reservation = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
  $reservation.Start()
  try { $htmlDebugPort = $reservation.LocalEndpoint.Port }
  finally { $reservation.Stop() }
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_HTML_DEBUG_PORT'] = "$htmlDebugPort"
  Write-Verbose "Isolated WebView2 media port: $audioDebugPort"
}
if ($BackgroundDesktop -or (($EditorEncoding -or $EditorSaving -or $EditorFileActions) -and -not ($EditorCommands -or $Search -or $Markdown -or $AgentMenu -or $Terminal))) {
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_NO_ACTIVATE'] = '1'
}
if ($BackgroundDesktop) {
  $launch.EnvironmentVariables['SUPERHIGH_GPUI_DESKTOP_ID'] = $destinationDesktop.ToString()
}
$gpui = $null
$channelWorker = $null
try {
  if ($bbModelWorkspace) {
    $bbModelFixture = Join-Path $workspace 'Blockbench'
    $bbModelTemp = Join-Path $sandbox 'bbmodel-temp'
    [IO.Directory]::CreateDirectory($bbModelFixture) | Out-Null
    [IO.Directory]::CreateDirectory($bbModelTemp) | Out-Null
    $launch.EnvironmentVariables['TEMP'] = $bbModelTemp
    $launch.EnvironmentVariables['TMP'] = $bbModelTemp
    $debugListener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $debugListener.Start()
    try { $bbModelDebugPort = $debugListener.LocalEndpoint.Port }
    finally { $debugListener.Stop() }
    $launch.EnvironmentVariables['SUPERHIGH_GPUI_WEBVIEW_DEBUG_PORT'] = "$bbModelDebugPort"
    foreach ($entry in 'assets','content','css','font','icons','js','lang','lib','node_modules','themes') {
      $original = Join-Path $bbModelWorkspace "Blockbench/$entry"
      New-Item -ItemType Junction -Path (Join-Path $bbModelFixture $entry) -Target (Get-Item -LiteralPath $original).FullName | Out-Null
    }
    foreach ($entry in 'build.js','index.html','package.json','tsconfig.json','manifest.webmanifest','favicon.png','icon.png','icon_full.png','icon_maskable.png','textures_well.png') {
      Copy-Item -LiteralPath (Join-Path $bbModelWorkspace "Blockbench/$entry") -Destination $bbModelFixture
    }
    $pluginParent = Join-Path $workspace '.superhigh/plugins'
    [IO.Directory]::CreateDirectory($pluginParent) | Out-Null
    Copy-Item -LiteralPath (Join-Path $bbModelWorkspace '.superhigh/plugins/bbmodel-preview') -Destination $pluginParent -Recurse
    $bbModelInput = Get-Item -LiteralPath (Join-Path $bbModelWorkspace $bbModelFile)
    if ($bbModelInput.Extension -ine '.bbmodel') { throw 'Select an existing .bbmodel file.' }
    $bbModelCopy = Join-Path $workspace $bbModelInput.Name
    Copy-Item -LiteralPath $bbModelInput.FullName -Destination $bbModelCopy
  }
  if ($Pet) { Initialize-PetFixture $launch }
  if ($MultiTerminal) {
    $helper = (Resolve-Path -LiteralPath (Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe')).Path
    Start-MultiTerminalFixture $helper
  }
  if ($Channels) {
    $channelFolder = Join-Path $sandbox 'channel-service'
    $channelWorker = Start-ChannelFixture $launch $channelFolder
    Write-Verbose "Isolated channel fixture PID: $($channelWorker.Id)"
    for ($attempt = 0; $attempt -lt 50 -and !(Test-Path -LiteralPath (Join-Path $channelFolder 'ready')); $attempt++) {
      if ($channelWorker.HasExited) { throw 'The isolated channel fixture exited before it became ready.' }
      Start-Sleep -Milliseconds 100
    }
    if (!(Test-Path -LiteralPath (Join-Path $channelFolder 'ready'))) { throw 'The isolated channel fixture did not start.' }
  }
  if ($AccountAndUsage) {
    $statusFixture = Join-Path $sandbox 'desktop-status'
    Initialize-AccountUsageFixture $launch $statusFixture
  }
  if ($DesktopViewer) {
    $viewerHive = [guid]::NewGuid().ToString('N')
    $viewerRegistryPath = "Software\SuperHigh\GPUIViewerTests\$viewerHive"
    $launch.EnvironmentVariables['SUPERHIGH_GPUI_VIEWER_TEST_HIVE'] = $viewerHive
    $photos = Join-Path $sandbox 'photo-fixture'
    $null = [IO.Directory]::CreateDirectory($photos)
    $firstPhoto = Join-Path $photos '01 照片.png'
    [IO.File]::WriteAllBytes($firstPhoto, $pixel)
    [IO.File]::WriteAllBytes((Join-Path $photos '02.png'), $pixel)
    & ffmpeg -nostdin -hide_banner -loglevel error -f lavfi -i color=c=blue:s=64x64:d=1 -c:v libx265 -x265-params 'log-level=error:pools=1' -pix_fmt yuv420p (Join-Path $photos '03-clip.mkv')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated HEVC fixture.' }
  }
  if ($FileNavigation) {
    $startupFile = Join-Path $workspace '启动 文件.txt'
    [IO.File]::WriteAllText($startupFile, 'startup file argument')
    $null = [IO.Directory]::CreateDirectory((Join-Path $workspace 'nested/another'))
    [IO.File]::WriteAllText((Join-Path $workspace 'nested/another/leaf.txt'), 'leaf through breadcrumb')
    $launch.Arguments = '--unknown-startup-flag "{0}" "{1}"' -f (Join-Path $sandbox 'missing file.txt'), $startupFile
  }
  if ($ExtensionProjects) {
    $extensionAddition = Join-Path $sandbox '新增引用项目'
    Add-ExtensionProjectFixture $workspace $terminalData (Join-Path $sandbox '旧引用项目') $extensionAddition
  }
  if ($MobileHost) {
    $mobileWorkspace = Join-Path $sandbox '手机验收项目'
    [IO.Directory]::CreateDirectory($mobileWorkspace) | Out-Null
    [IO.Directory]::CreateDirectory($terminalData) | Out-Null
    [IO.File]::WriteAllText((Join-Path $mobileWorkspace 'mobile-note.txt'), 'GPUI mobile fixture content')
    @'
import sqlite3
import base64
import json
from pathlib import Path
import sys

with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE recent_projects (path TEXT PRIMARY KEY, name TEXT, last_opened_at TEXT)")
    db.execute("INSERT INTO recent_projects VALUES (?, ?, ?)", (sys.argv[2], "手机验收项目", "2026-01-01"))
    if sys.argv[4] == "True":
        root = Path(sys.argv[3])
        theme = json.loads((root / "src/lib/themeCatalog.json").read_text(encoding="utf-8"))["dark"]
        theme.update(id="fixture-mobile-theme", name="手机验收主题")
        font = root / "src/assets/fonts/anthropic/JetBrainsMono-Variable.ttf"
        settings = dict(themeId=theme["id"], customThemes=[theme], hiddenCliProviderIds=["claude"],
                        markdownHeadingColorsEnabled=False, fontStyleId="fixture-mobile-fonts",
                        customFonts=[dict(id="fixture-mono", name="手机验收字体", family="Fixture Mono", format="ttf",
                                          source="data:font/ttf;base64," + base64.b64encode(font.read_bytes()).decode("ascii"))],
                        customFontStyles=[dict(id="fixture-mobile-fonts", name="手机验收字体", roles=dict(mono="fixture-mono"))])
        db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT)")
        db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps(settings),))
'@ | python -X utf8 - (Join-Path $terminalData 'super-high.db') $mobileWorkspace $root ([string][bool]$MobilePreferences)
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated mobile workspace history.' }
    $mobileLegacyHash = (Get-FileHash -LiteralPath (Join-Path $terminalData 'super-high.db')).Hash
  }
  if ($Plugins) {
    $globalPlugins = Join-Path $terminalData 'plugins'
    $projectPlugins = Join-Path $workspace '.superhigh/plugins'
    New-PluginFixture $globalPlugins 'shared' '全局共用插件' '1.0.0'
    New-PluginFixture $globalPlugins 'global-example' '全局示例插件' '1.0.0'
    New-PluginFixture $globalPlugins 'inherited-off' '旧版停用插件' '1.0.0'
    New-PluginFixture $projectPlugins 'project-only' '项目专用插件' '1.0.0'
    New-PluginFixture $projectPlugins 'shared' '项目共用插件' '2.0.0' @{
      all = @(@{ workspaceName = '工作区' }, @{ exists = 'plugin-probe-enable.txt' })
    }
    if ($PluginEditor) { Add-PluginEditorFixture $projectPlugins }
    if ($DshEditor) {
      $dshFixture = Join-Path $sandbox 'dsh-fixture'
      Add-DshFixture $globalPlugins $dshFixture $DshPluginSource
      $launch.EnvironmentVariables['SUPERHIGH_DSH_FIXTURE_DIR'] = $dshFixture
      # RemoteSigned treats the mounted test workspace as remote on this runner.
      $launch.EnvironmentVariables['PSExecutionPolicyPreference'] = 'Bypass'
      $dshHome = Join-Path $dshFixture 'dsh-home'
      $launch.EnvironmentVariables['DSH_HOME'] = $dshHome
      $package = Join-Path $dshHome 'profiles/web/node_modules/fixture-dsh-package'
      [IO.Directory]::CreateDirectory($package) | Out-Null
      [IO.File]::WriteAllText((Join-Path $package 'package.json'), '{"name":"fixture-dsh-package","main":"index.js"}')
      [IO.File]::WriteAllText((Join-Path $package 'index.js'), 'export const GPUI_DSH_PACKAGE_PROOF = true;')
    }
    $broken = Join-Path $globalPlugins 'broken'
    [IO.Directory]::CreateDirectory($broken) | Out-Null
    [IO.File]::WriteAllText((Join-Path $broken 'plugin.json'), '{')
    @'
import json, sqlite3, sys

with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE IF NOT EXISTS app_settings (id INTEGER PRIMARY KEY, json TEXT)")
    row = db.execute("SELECT json FROM app_settings WHERE id = 1").fetchone()
    settings = json.loads(row[0]) if row else {}
    settings["disabledPluginIds"] = ["inherited-off"]
    db.execute("INSERT OR REPLACE INTO app_settings VALUES (1, ?)", (json.dumps(settings),))
'@ | python -X utf8 - (Join-Path $terminalData 'super-high.db')
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated plugin settings fixture.' }
    $pluginLegacyHash = (Get-FileHash -LiteralPath (Join-Path $terminalData 'super-high.db')).Hash
  }
  if ($ScriptTools) {
    @'
import datetime, json, pathlib, sqlite3, sys

workspace, global_root = map(pathlib.Path, sys.argv[1:3])
project_ui = workspace / ".superhigh/script-tools"
project_ui.mkdir(parents=True)
skill_root = workspace / ".codex/skills/000-gpui-usage-fixture"
project_scripts = skill_root / "scripts"
project_scripts.mkdir(parents=True)
(skill_root / "SKILL.md").write_text("---\nname: 000-gpui-usage-fixture\ndescription: Isolated usage test\n---\nRun scripts/probe.py.\n", encoding="utf-8")
(project_scripts / "idle.py").write_text("print('never called')\n", encoding="utf-8")
script_path = (project_scripts / "probe.py").relative_to(workspace).as_posix()
(workspace / "nested/check.txt").write_bytes(b"first line\nsecond line")
global_scripts = global_root / "script-tools/shared"
global_scripts.mkdir(parents=True)

def registry(path, tools_path, tools):
    path.write_text(json.dumps({"version": 1, "directories": [{"path": tools_path}], "tools": tools}), encoding="utf-8")

def tool(id, title, script, ui="", **rest):
    return {"id": id, "version": 1, "title": title, "script": script, "runtime": "python", "ui": ui, **rest}

registry(workspace / ".superhigh/script-tools.json", project_scripts.relative_to(workspace).as_posix(), [
    tool("stream-test", "项目流式夹具", script_path, ".superhigh/script-tools/probe.html",
         parameters=[{"id": "value", "flag": "--value", "required": True}]),
    tool("other-tool", "项目无界面夹具", script_path),
])
registry(global_root / "script-tools.json", "script-tools", [
    tool("shared", "全局夹具", "script-tools/shared/main.py", "script-tools/shared/tool.html"),
])
(global_scripts / "main.py").write_text("print('global')", encoding="utf-8")
(global_scripts / "tool.html").write_text("<button>全局扩展已加载</button>", encoding="utf-8")
(project_scripts / "probe.py").write_text(r'''
import argparse, os, pathlib, time
parser = argparse.ArgumentParser()
parser.add_argument("--value", required=True)
args = parser.parse_args()
print("stream-fixture", flush=True)
time.sleep(0.3)
pathlib.Path("script-tool-proof.txt").write_text(args.value + "\n" + os.environ["SUPERHIGH_WORKSPACE"], encoding="utf-8")
print("\n**脚本结果已渲染**\n\nnested/check.txt:2:3")
''', encoding="utf-8")
session_log = global_root / ".codex/sessions/rollout-usage-fixture.jsonl"
session_log.parent.mkdir(parents=True)
session_log.write_text("\n".join(map(json.dumps, [
    {"type": "session_meta", "payload": {"cwd": str(workspace)}},
    {"type": "response_item", "timestamp": datetime.datetime.now(datetime.timezone.utc).isoformat(),
     "payload": {"type": "function_call", "name": "exec_command", "call_id": "usage-fixture",
                 "arguments": json.dumps({"cmd": f'python "{script_path}" --value fixture'})}},
])) + "\n", encoding="utf-8")
(project_ui / "probe.html").write_text('''
<button id="run">执行流式夹具</button>
<div id="result"></div>
<script>
const api = window.superhighScriptTool;
document.getElementById('run').addEventListener('click', async () => {
  const result = document.getElementById('result');
  let streamed = '';
  try {
    const output = await api.runStreaming({ value: '中文 x=y' }, (event) => { streamed += event.chunk; });
    if (output.exitCode !== 0 || !streamed.includes('stream-fixture') || api.context().scope !== 'project')
      throw new Error('The tool did not receive progress or project context');
    api.renderOutput(result, output);
    api.notify('流式回传验收完成');
  } catch (error) { api.notify(String(error), 'error'); }
});
</script>
''', encoding="utf-8")
with sqlite3.connect(global_root / "super-high.db") as db:
    db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
    key = str(workspace).replace("\\", "/").lower()
    db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({
        "scriptToolSelections": {key: {"filter": "project", "toolId": "stream-test"}}
    }),))
'@ | python -X utf8 - $workspace $terminalData
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated tool registries.' }
  }
  if ($Memo) {
    [IO.Directory]::CreateDirectory($terminalData) | Out-Null
    $legacyDb = Join-Path $terminalData 'super-high.db'
    @'
import json
import sqlite3
import sys

with sqlite3.connect(sys.argv[1]) as db:
    db.executescript("""
      CREATE TABLE memos (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
        attachments TEXT NOT NULL DEFAULT '[]', category TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE memo_categories (name TEXT PRIMARY KEY);
      CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL);
    """)
    db.executemany("INSERT INTO memo_categories VALUES (?)", [("原版分类",), ("其他分类",)])
    db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({
        "memoLastCategory": "原版分类", "memoLastSelectedId": "legacy-memo"
    }),))
    db.executemany("INSERT INTO memos VALUES (?, ?, ?, ?, ?, ?, ?)", [
        ("legacy-memo", "原版备忘录", "## 旧版正文", '["kept-image.png"]', "原版分类", "2020-01-01T00:00:00Z", "2020-01-01T00:00:00Z"),
        ("other-memo", "其他备忘录", "unique-memo-query", "[]", "其他分类", "2020-01-02T00:00:00Z", "2020-01-02T00:00:00Z"),
    ])
'@ | python -X utf8 - $legacyDb
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated v0.1.42 memo database.' }
  }
  if ($PromptHistory) {
    $historyHome = Join-Path $sandbox 'prompt-history-home'
    $config = Join-Path $historyHome '.claude'
    $installedHelper = Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe'
    foreach ($name in @('USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'XDG_DATA_HOME')) {
      $launch.EnvironmentVariables[$name] = $historyHome
    }
    $launch.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = $config
    $launch.EnvironmentVariables['CODEX_HOME'] = Join-Path $historyHome '.codex'
    $launch.EnvironmentVariables['DSH_HOME'] = Join-Path $historyHome '.dsh'
    $launch.EnvironmentVariables['SUPERHIGH_GPUI_NO_ACTIVATE'] = '1'
    if ($TerminalSettings) {
      $settingsInstruction = Join-Path $historyHome '.codex/AGENTS.md'
      [IO.Directory]::CreateDirectory((Split-Path -Parent $settingsInstruction)) | Out-Null
      [IO.File]::WriteAllText($settingsInstruction, "## 全局指令验收`r`n旧内容", $encoding)
    }
    $legacyDb = Join-Path $terminalData 'super-high.db'
    @'
import datetime, json, os, pathlib, sqlite3, subprocess, sys, uuid

workspace, home, data, helper, controller = map(pathlib.Path, sys.argv[1:6])
config = home / ".claude"
logs = config / "projects" / "fixture"
logs.mkdir(parents=True)
data.mkdir(parents=True)
now = datetime.datetime.now(datetime.timezone.utc)
session, native, other = (str(uuid.uuid4()) for _ in range(3))

def native_entry(text, moment=now, root=workspace, role="user", native_id=native):
    return json.dumps({"type": role, "uuid": str(uuid.uuid4()), "sessionId": native_id,
                       "cwd": str(root), "timestamp": moment.isoformat(),
                       "message": {"role": role, "content": text}}) + "\n"

(logs / (native + ".jsonl")).write_text(
    native_entry("真实 CLI 提示词", now - datetime.timedelta(minutes=2))
    + native_entry("重复提示词", now - datetime.timedelta(minutes=3))
    + native_entry("八天前提示词", now - datetime.timedelta(days=8))
    + native_entry("这条是助手回复", role="assistant"), encoding="utf-8")
(logs / (other + ".jsonl")).write_text(
    native_entry("其他工作区提示词", root=home, native_id=other), encoding="utf-8")

def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

def write_commands(path, commands):
    write_json(path, {"version": 1, "commands": [
        {"id": name, "name": name, "description": "离线命令夹具", "content": content}
        for name, content in commands]})

shared = workspace.parent / "shared-commands"
write_json(workspace / ".superhigh/project.json", {"version": 1, "extensionProjects": [
    {"path": "../shared-commands", "commands": True, "scriptTools": False, "editors": False}]})
write_commands(data / "commands.json", [("fixture-global", "全局命令草稿")])
write_commands(workspace / ".superhigh/commands.json", [("fixture-review", "本项目命令草稿\n保留第二行")])
write_commands(shared / ".superhigh/commands.json", [
    ("fixture-review", "引用项目重复项"), ("fixture-shared", "引用项目命令草稿")])
write_json(data / "agent-cli-commands.json", {"version": 1, "providers": {"claude": [
    {"command": "/fixture-native", "description": "Offline Agent CLI command", "translation": "离线原生命令"},
    {"command": "/fixture-config", "description": "Offline Agent settings tabs"},
    {"command": "/fixture-questions", "description": "Offline Agent questions queue"},
    {"command": "/fixture-inline", "description": "Offline inline question hook"},
    {"command": "/fixture-plan", "description": "Offline Plan approval hook"},
    {"command": "/fixture-models-changed", "description": "Offline stale model catalog"},
    {"command": "/fixture-context", "description": "Offline Agent context status"},
    {"command": "/fixture-edits", "description": "Offline agent file edit records"},
    {"command": "/fixture-proposal", "description": "Offline text Plan proposal"}]}})
for root, name in [(workspace, "fixture-project-skill"), (home, "fixture-global-skill")]:
    skill = root / ".superhigh/skills" / name / "SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text(f"---\nname: {name}\ndescription: 离线 Skill 发现夹具\n---\n测试内容\n", encoding="utf-8")

with sqlite3.connect(data / "super-high.db") as db:
    db.execute("CREATE TABLE cli_history_messages (id TEXT PRIMARY KEY, source TEXT, file_path TEXT, content TEXT, timestamp TEXT, cwd TEXT)")
    db.executemany("INSERT INTO cli_history_messages VALUES (?, 'superhigh', 'fixture', ?, ?, ?)", [
        ("legacy", "旧版保存提示词", (now - datetime.timedelta(minutes=1)).isoformat(), str(workspace)),
        ("duplicate", "重复提示词", (now - datetime.timedelta(minutes=3)).isoformat(), str(workspace)),
        ("foreign", "旧版其他工作区", now.isoformat(), str(home)),
    ])

directory = data / "agent-hosts" / session
directory.mkdir(parents=True)
title = "Offline prompt-history fixture"
child = r"""
import ctypes, datetime, json, msvcrt, os, pathlib, subprocess, sys, threading, time, uuid

console = ctypes.WinDLL('kernel32', use_last_error=True)
handle = ctypes.c_void_p(msvcrt.get_osfhandle(sys.stdin.fileno()))
mode = ctypes.c_uint()
if not console.GetConsoleMode(handle, ctypes.byref(mode)):
    raise ctypes.WinError(ctypes.get_last_error())
# Match the interactive Agent's raw console input and receive the entire bracketed paste.
if not console.SetConsoleMode(handle, (mode.value & ~0x7) | 0x200):
    raise ctypes.WinError(ctypes.get_last_error())
buffer = ctypes.create_unicode_buffer(1024)
count = ctypes.c_uint()
pending = ''
panel = ''
selected = 0
plans_started = 0
choices = {'model': ('Fixture Model One', 'Fixture Model Two') + tuple(f'Fixture Extra {index}' for index in range(7)),
           'effort': ('Low', 'High')}
screen_prefix = chr(27) + '[2J' + chr(27) + '[H'
escape, enter = chr(27), chr(13)
arrow = {escape + '[A': -1, escape + '[B': 1}
queued_key = escape + '[Z'

def paint(*lines):
    print(screen_prefix + chr(10).join(lines), end='', flush=True)

def paint_choices():
    title = 'Select Model' if panel == 'model' else 'Select Reasoning Level'
    rows = [f"{'❯' if index == selected else ' '} {index + 1}. {label}  Example detail"
            for index, label in enumerate(choices[panel])]
    paint(title, *rows, 'Enter to select · Esc to cancel')

def prove(value):
    pathlib.Path('native-menu-event.txt').write_text(value, encoding='utf-8')

def hook(tool, tool_input, proof):
    config = pathlib.Path(sys.argv[sys.argv.index('--settings') + 1])
    settings = json.loads(config.read_text(encoding='utf-8'))
    command = settings['hooks']['PermissionRequest'][0]['hooks'][0]['command']
    event = {'hook_event_name': 'PermissionRequest', 'session_id': config.parent.name,
             'tool_name': tool, 'tool_input': tool_input}
    child = subprocess.run(command, input=json.dumps(event).encode(), check=True,
                           capture_output=True, timeout=45, creationflags=subprocess.CREATE_NO_WINDOW)
    result = json.loads(child.stdout)
    pathlib.Path(proof).write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')

def publish_inline_question():
    options = [{'label': label, 'description': ''} for label in ('Fixture Lint', 'Fixture Tests')]
    question = {'header': '离线多选问题', 'question': '[查看验证文件](nested/check.txt#L1) 请选择离线验证项',
                'multiSelect': True, 'options': options}
    threading.Thread(target=hook, args=('AskUserQuestion', {'questions': [question]}, 'inline-answer.json'), daemon=True).start()

def publish_plan():
    global plans_started
    plans_started += 1
    proof = f'plan-answer-{plans_started}.json'
    threading.Thread(target=hook, args=('ExitPlanMode', {'plan': '按离线夹具方案执行'}, proof), daemon=True).start()

def publish_context():
    config = pathlib.Path(sys.argv[sys.argv.index('--settings') + 1])
    settings = json.loads(config.read_text(encoding='utf-8'))
    event = {'model': {'id': 'Fixture Model Two'}, 'context_window': {'context_window_size': 200000,
             'current_usage': {'input_tokens': 1200, 'output_tokens': 70,
                               'cache_read_input_tokens': 300, 'cache_creation_input_tokens': 100}}}
    subprocess.run(settings['statusLine']['command'], input=json.dumps(event).encode(), check=True,
                   capture_output=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
    prove('context:published')

def publish_edits():
    project = pathlib.Path.cwd()
    base = project / 'review'
    base.mkdir(exist_ok=True)
    cases = [
        ('edit.txt', 'agent-before', 'agent-current', 'keep above' + chr(10) + 'agent-current' + chr(10) + 'keep below' + chr(10)),
        ('keep.txt', 'from', 'accepted-current', 'accepted-current' + chr(10)),
        ('unsafe.txt', 'from', 'agent-unsafe-current', 'user overwrite' + chr(10)),
    ]
    records = []
    def entry(role, content):
        return {'type': role, 'uuid': str(uuid.uuid4()), 'sessionId': os.environ['SUPERHIGH_TEST_NATIVE_ID'],
                'cwd': str(project), 'timestamp': datetime.datetime.now(datetime.timezone.utc).isoformat(),
                'message': {'role': role, 'content': content}}
    records.append(entry('user', 'Review isolated edits'))
    for name, old, new, current in cases:
        (base / name).write_bytes(current.encode())
        tool_id = str(uuid.uuid4())
        records.append(entry('assistant', [{'type': 'tool_use', 'id': tool_id, 'name': 'Edit',
            'input': {'file_path': str(base / name), 'old_string': old, 'new_string': new}}]))
        records.append(entry('user', [{'type': 'tool_result', 'tool_use_id': tool_id, 'content': 'done'}]))
    (base / 'jump.txt').write_text('first line\nsecond line\nthird line\n', encoding='utf-8')
    (base / 'guide.md').write_text('# Guide\n\n# Setup\n\nLinked document\n', encoding='utf-8')
    records.append(entry('assistant', [{'type': 'text', 'text': '[打开行范围](review/jump.txt#L2C3-L2C7)'}]))
    records.append(entry('user', 'Open a Markdown heading'))
    records.append(entry('assistant', [{'type': 'text', 'text': 'review/guide.md#setup'}]))
    with open(os.environ['SUPERHIGH_TEST_CHAT_LOG'], 'a', encoding='utf-8') as log:
        for record in records: log.write(json.dumps(record, ensure_ascii=False) + chr(10))
    prove('chat-edits:published')

def publish_proposal(proof):
    sys.stdout.write(screen_prefix + '⏺ ' + escape + '[36m' + '<<<SUPERHI')
    sys.stdout.flush()
    time.sleep(0.24)
    sys.stdout.write('GH_PLAN' + escape + '[0m' + escape + '[1B'
                     + '决策 1• 问题：[查看方案文件](notes.txt#L1) 是否保留离线测试？• Yes：保留离线测试。• No：删除离线测试。'
                     + '• 推荐选项：Yes• 推荐解决方案：覆盖输入回执。'
                     + '决策 2• 问题：是否增加其他改动？• Yes：增加其他改动。• No：只做当前工作。'
                     + '• 推荐选项：No• 推荐解决方案：保持范围。'
                     + '决策 3• 问题：是否另做一轮？• 推荐选项：SkipSUPERHIGH_PLAN>>>')
    sys.stdout.flush()
    prove(proof)

print('terminal scrollback start')
for row in range(72): print(f'fixture scrollback {row}')
print('nested/check.txt:1:3')
print('copy from pty')
print('PROMPT_HISTORY_FIXTURE_READY', flush=True)
with pathlib.Path('composer-input-transcript.txt').open('a', encoding='utf-8', newline='') as out:
    while console.ReadConsoleW(handle, buffer, len(buffer), ctypes.byref(count), None) and count.value:
        chunk = buffer[:count.value]
        out.write(chunk)
        out.flush()
        pending += chunk
        if not panel and chr(3) in pending:
            prove('terminal:interrupt')
            pending = ''
            continue
        if not panel and pending.endswith(escape + '[1;3C'):
            prove('terminal:alt-right')
            pending = ''
            continue
        if not panel and pending.endswith('/model'):
            paint('❯ /model')
        if panel in choices:
            key = next((key for key in arrow if pending.startswith(key)), None)
            if key:
                pending = pending[len(key):]
                selected = (selected + arrow[key]) % len(choices[panel])
                paint_choices()
            if pending.startswith(enter):
                pending = pending[1:]
                prove(f'{panel}:{choices[panel][selected]}')
                if panel == 'model':
                    panel, selected = 'effort', 0
                    paint_choices()
                else:
                    panel = ''
                    paint('❯')
        if panel == 'queued' and pending.startswith(queued_key):
            pending = pending[len(queued_key):]
            panel = 'form'
            prove('questions:opened')
            paint('Question 1/2', '❯ 1. One', '  2. Two', 'Tab to add notes · Enter to select · Esc to cancel')
        if panel and pending == escape:
            prove(f'{panel}:cancelled')
            pending, panel = '', ''
            paint('❯')
        while not panel and enter in pending:
            line, pending = pending.split(enter, 1)
            pathlib.Path('composer-input.txt').write_text(line.strip(), encoding='utf-8')
            command = line.rsplit(chr(21), 1)[-1].strip()
            if command == '/model':
                panel, selected = 'model', 0
                paint_choices()
            elif command == '/fixture-config':
                panel = 'config'
                paint('Settings  Status  Config', 'Tab to cycle · Esc to close')
            elif command == '/fixture-questions':
                panel = 'queued'
                paint('Queued follow-up inputs', 'shift+tab to answer')
            elif command == '/fixture-inline':
                publish_inline_question()
            elif command == '/fixture-plan':
                publish_plan()
            elif command == '/fixture-models-changed':
                choices['model'] = (choices['model'][0], 'Fixture Replacement') + choices['model'][2:]
                prove('model-catalog:changed')
            elif command == '/fixture-context':
                publish_context()
            elif command == '/fixture-edits':
                publish_edits()
            elif command == '/fixture-proposal':
                publish_proposal('proposal:printed')
            elif '请据此继续。' in line:
                publish_proposal('proposal:repainted')
"""
environment = {**os.environ, "USERPROFILE": str(home), "CLAUDE_CONFIG_DIR": str(config),
               "CODEX_HOME": str(home / ".codex"), "DSH_HOME": str(home / ".dsh")}
request = {"session": {"id": session, "title": title, "providerKind": "claude", "cwd": str(workspace), "readOnly": False},
           "workspace_id": "prompt-history-test", "project": str(workspace), "cwd": str(workspace),
           "env": {"CLAUDE_CONFIG_DIR": str(config), "SUPERHIGH_TEST_NATIVE_ID": native,
                   "SUPERHIGH_TEST_CHAT_LOG": str(logs / (native + ".jsonl"))}, "initial_input": None,
           "native_session_id": native, "data_dir": str(data),
           "launch": {"program": sys.executable, "args": ["-u", "-c", child], "title": title,
                      "path_env": None, "superhigh_cli_path": str(helper)}}
subprocess.run([sys.executable, str(controller), "--controller", str(helper), str(directory)],
               input=json.dumps(request).encode(), env=environment, check=True,
               timeout=40, creationflags=subprocess.CREATE_NO_WINDOW)
'@ | python -X utf8 - $workspace $historyHome $terminalData $installedHelper (Join-Path $root 'scripts/check-agent-host.py')
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated prompt-history fixture.' }
    $legacyDbHash = (Get-FileHash -LiteralPath $legacyDb).Hash
  }
  if ($ExternalAgent -or $MobileNotices) {
    $externalRoaming = Join-Path $sandbox 'external-roaming'
    $externalBin = Join-Path $externalRoaming 'npm'
    $externalHome = Join-Path $sandbox 'external-codex'
    $externalClaude = Join-Path $sandbox 'external-claude'
    $externalHelper = Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe'
    $launch.EnvironmentVariables['APPDATA'] = $externalRoaming
    $launch.EnvironmentVariables['PATH'] = "$externalBin;$env:PATH"
    $launch.EnvironmentVariables['CODEX_HOME'] = $externalHome
    $launch.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = $externalClaude
    @'
import json, os, pathlib, subprocess, sys, uuid

workspace, data, bin_dir, codex_home, claude_config, helper, controller = map(pathlib.Path, sys.argv[1:8])
notice_fixture = sys.argv[8] == 'True'
for path in (bin_dir, codex_home, claude_config):
    path.mkdir(parents=True)
env = {**os.environ, 'APPDATA': str(bin_dir.parent), 'PATH': str(bin_dir) + os.pathsep + os.environ['PATH'],
       'CODEX_HOME': str(codex_home), 'CLAUDE_CONFIG_DIR': str(claude_config)}
external = bin_dir / 'external_agent_fixture.py'
mock = bin_dir / 'codex_socket_fixture.cjs'
if notice_fixture:
    (bin_dir / 'notice-fixture').touch()
ws_module = controller.parent.parent / 'node_modules' / 'ws'
mock.write_text('const { WebSocket, WebSocketServer } = require(' + json.dumps(str(ws_module)) + ');\n' + '''
const [mode, address, native] = process.argv.slice(2);
const endpoint = new URL(address);
const fs = require('node:fs');
const path = require('node:path');
const file = name => path.join(__dirname, name);
const notices = fs.existsSync(file('notice-fixture'));
if (endpoint.hostname !== '127.0.0.1') process.exit(2);
if (mode === 'server') {
    const server = new WebSocketServer({host: endpoint.hostname, port: Number(endpoint.port)});
    server.on('connection', connection => {
        let thread, sent;
        connection.on('message', message => {
            const request = JSON.parse(message);
            if (request.method === 'thread/resume') thread = request.params.threadId;
            if (request.method && request.id !== undefined) connection.send(JSON.stringify({id: request.id,
                result: request.method === 'thread/resume' ? {thread: {id: thread}} : {}}));
            if (notices && typeof request.id === 'string' && /^notice-[12]$/.test(request.id)) {
                fs.writeFileSync(file(request.id + '-reply.json'), JSON.stringify(request.result));
            }
        });
        if (!notices) return;
        const timer = setInterval(() => {
            if (!thread || !fs.existsSync(file('request-notice.json'))) return;
            let request;
            try { request = JSON.parse(fs.readFileSync(file('request-notice.json'), 'utf8')); }
            catch { return; }
            if (sent === request.id) return;
            sent = request.id;
            connection.send(JSON.stringify({...request, params: {...request.params, threadId: thread}}));
        }, 100);
        connection.on('close', () => clearInterval(timer));
    });
} else {
    const connection = new WebSocket(address);
    connection.on('open', () => connection.send(JSON.stringify({id: 1, method: 'thread/resume', params: {threadId: native}})));
    connection.on('message', raw => {
        const reply = JSON.parse(raw);
        if (!notices && reply.id === 1 && reply.result?.thread?.id === native) connection.close();
    });
}
''', encoding='utf-8')
external.write_text('''import json, os, pathlib, runpy, subprocess, sys
provider, *arguments = sys.argv[1:]
mock = pathlib.Path(__file__).with_name('codex_socket_fixture.cjs')
if 'app-server' in arguments and '--listen' in arguments:
    endpoint = arguments[arguments.index('--listen') + 1]
    sys.exit(subprocess.call(['node', str(mock), 'server', endpoint], creationflags=subprocess.CREATE_NO_WINDOW))
if '--remote' in arguments and provider == 'codex':
    endpoint = arguments[arguments.index('--remote') + 1]
    native_id = mock.with_name('native-codex-fixture.txt').read_text(encoding='utf-8')
    command = ['node', str(mock), 'client', endpoint, native_id]
    fixture = mock.with_name('internal_codex_fixture.py')
    if mock.with_name('notice-fixture').exists():
        client = subprocess.Popen(command, creationflags=subprocess.CREATE_NO_WINDOW)
        try:
            runpy.run_path(str(fixture), run_name='__main__')
        finally:
            client.terminate()
            client.wait(timeout=5)
    else:
        subprocess.run(command, check=True, timeout=8, creationflags=subprocess.CREATE_NO_WINDOW)
        runpy.run_path(str(fixture), run_name='__main__')
    sys.exit(0)
action = 'resume' if '--resume' in arguments or ('resume' in arguments and provider == 'codex') else 'new'
record = {'cwd': os.getcwd(), 'args': arguments, 'pid': os.getpid(), 'console': os.getppid(), 'term': os.environ.get('TERM')}
pathlib.Path(f'external-{provider}-{action}.json').write_text(json.dumps(record), encoding='utf-8')
''', encoding='utf-8')
for provider in ('claude', 'codex'):
    (bin_dir / (provider + '.cmd')).write_text(f'@"{sys.executable}" -u "{external}" {provider} %*\n', encoding='utf-8')
checked = subprocess.run([helper, 'env', 'cli', '--json'], env=env, check=True, capture_output=True,
                         creationflags=subprocess.CREATE_NO_WINDOW)
providers = {item['providerKind']: item['resolvedPath'] for item in json.loads(checked.stdout)}
for key in ('claude', 'codex'):
    assert pathlib.Path(providers[key]).resolve() == (bin_dir / (key + '.cmd')).resolve(), f'{key} did not resolve to its isolated fixture'

manifest = {}
for provider in (('codex',) if notice_fixture else ('claude', 'codex')):
    title = 'External ' + provider.title() + ' fixture'
    session, native = (str(uuid.uuid4()) for _ in range(2))
    directory = data / 'agent-hosts' / session
    directory.mkdir(parents=True)
    body = f'''import pathlib,sys,time
provider = {provider!r}
def paint(marker):
    print(chr(27) + '[2J' + chr(27) + '[H' + marker + chr(10) + '› ', flush=True)
paint(provider + '-internal-ready')
for line in sys.stdin:
    command = line.strip()
    if command == '/quit':
        pathlib.Path(provider + '-quit.txt').write_text('graceful', encoding='utf-8')
        break
    if command == 'busy':
        paint('Working (esc to interrupt)')
        pathlib.Path('provider-busy.txt').write_text(provider, encoding='utf-8')
        while not pathlib.Path('provider-idle.txt').exists(): time.sleep(0.05)
        paint(provider + '-internal-ready')
'''
    if provider == 'codex':
        (bin_dir / 'native-codex-fixture.txt').write_text(native, encoding='utf-8')
        (bin_dir / 'internal_codex_fixture.py').write_text(body, encoding='utf-8')
        program, args = 'cmd.exe', ['/d', '/s', '/c', 'call', str(bin_dir / 'codex.cmd')]
    else:
        program, args = sys.executable, ['-u', '-c', body]
    request = {'session': {'id': session, 'title': title, 'providerKind': provider, 'cwd': str(workspace), 'readOnly': False},
               'workspace_id': None, 'project': str(workspace), 'cwd': str(workspace),
               'data_dir': str(data), 'env': {'CODEX_HOME': str(codex_home), 'CLAUDE_CONFIG_DIR': str(claude_config)},
               'native_session_id': native, 'initial_input': None,
               'launch': {'program': program, 'args': args, 'title': title,
                          'path_env': None, 'superhigh_cli_path': str(helper)}}
    subprocess.run([sys.executable, str(controller), '--controller', str(helper), str(directory)],
                   input=json.dumps(request).encode(), env=env, check=True, timeout=40,
                   creationflags=subprocess.CREATE_NO_WINDOW)
    record = json.loads((directory / 'state.json').read_bytes())
    manifest[provider] = {'session': session, 'native': native, 'host': record['process']['pid']}
(workspace / 'external-fixtures.json').write_text(json.dumps(manifest), encoding='utf-8')
'@ | python -X utf8 - $workspace $terminalData $externalBin $externalHome $externalClaude $externalHelper (Join-Path $root 'scripts/check-agent-host.py') ([string][bool]$MobileNotices)
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated external Agent fixtures.' }
  }
  if ($Chat) {
    $archiveIuiPath = Join-Path $workspace 'history-reference.shui'
    [IO.File]::WriteAllText($archiveIuiPath, "root = Stack([a, b])`na = Text(`"历史引用甲`")`nb = Text(`"历史引用乙`")`n", $encoding)
    $config = Join-Path $sandbox '.claude'
    $fixtureRoaming = Join-Path $sandbox 'fixture-roaming'
    $fakeProviderBin = Join-Path $fixtureRoaming 'npm'
    $installedHelper = Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe'
    $launch.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = $config
    $launch.EnvironmentVariables['DSH_HOME'] = Join-Path $sandbox 'dsh-home'
    $launch.EnvironmentVariables['APPDATA'] = $fixtureRoaming
    $launch.EnvironmentVariables['PATH'] = "$fakeProviderBin;$env:PATH"
    if (!$ChatWorkerHelper) { $ChatWorkerHelper = Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe' }
    $ChatWorkerHelper = (Resolve-Path -LiteralPath $ChatWorkerHelper).Path
    @'
import datetime, json, os, pathlib, subprocess, sys, uuid

project, config, data, helper, controller, bin_dir, resolver = map(pathlib.Path, sys.argv[1:8])
project = project.resolve()
os.environ["CLAUDE_CONFIG_DIR"] = str(config)
native, archived, session = (str(uuid.uuid4()) for _ in range(3))
logs = config / "projects" / "fixture"
logs.mkdir(parents=True)
now = datetime.datetime.now(datetime.timezone.utc).isoformat()

def log(path, key, prompt, answer, steps):
    def record(kind, **fields):
        return {"type": kind, "cwd": str(project), "sessionId": key, "timestamp": now, **fields}
    entries = [
        record("user", uuid=key, promptId=key, message={"role": "user", "content": prompt}),
        record("assistant", message={"role": "assistant", "model": "fixture-model", "content": steps + [{"type": "text", "text": answer}],
                                     "usage": {"input_tokens": 1000, "output_tokens": 100, "cache_read_input_tokens": 0}}),
    ]
    if steps:
        entries.append(record("user", message={"role": "user", "content": [{"type": "tool_result", "tool_use_id": "fixture-tool", "content": "fixture-tool-output"}]}))
    entries.append(record("system", subtype="turn_duration", durationMs=1000))
    path.write_text("".join(json.dumps(item) + "\n" for item in entries), encoding="utf-8")

log(logs / (native + ".jsonl"), native, "live-prompt-fixture", "live-answer-fixture **原始 Markdown**",
    [{"type": "tool_use", "id": "fixture-tool", "name": "Read", "input": {"file_path": "notes.txt"}}])
log(logs / (archived + ".jsonl"), archived, "archive-prompt-fixture", "archive-answer-fixture", [])
bin_dir.mkdir(parents=True)
fixture_child = bin_dir / "fixture_agent.py"
fixture_child.write_text(
    "import ctypes,datetime,json,msvcrt,pathlib,sys,time,uuid\n"
    f"session = {archived!r}\n"
    "assert '--resume' in sys.argv and sys.argv[sys.argv.index('--resume') + 1] == session\n"
    "pathlib.Path('resume-id.txt').write_text(session,encoding='utf-8')\n"
    "print('Select a model\\n> 1. Test\\nEnter to select',flush=True)\n"
    "time.sleep(0.75)\n"
    "print('\\x1b[2J\\x1b[HARCHIVE_FIXTURE_READY\\n> Ready',flush=True)\n"
    f"log = pathlib.Path({str(logs / (archived + '.jsonl'))!r})\n"
    "console = ctypes.WinDLL('kernel32', use_last_error=True)\n"
    "handle = ctypes.c_void_p(msvcrt.get_osfhandle(sys.stdin.fileno()))\n"
    "mode, count = ctypes.c_uint(), ctypes.c_uint()\n"
    "assert console.GetConsoleMode(handle, ctypes.byref(mode))\n"
    "assert console.SetConsoleMode(handle, (mode.value & ~0x7) | 0x200)\n"
    "buffer, pending = ctypes.create_unicode_buffer(4096), ''\n"
    "while console.ReadConsoleW(handle, buffer, len(buffer), ctypes.byref(count), None) and count.value:\n"
    "    pending += buffer[:count.value]\n"
    "    while chr(13) in pending:\n"
    "        text, pending = pending.split(chr(13), 1)\n"
    "        text = text.removeprefix(chr(27) + '[200~').removesuffix(chr(27) + '[201~')\n"
    "        pathlib.Path('archive-input.txt').write_bytes(text.encode('utf-8'))\n"
    "        stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()\n"
    "        key = str(uuid.uuid4())\n"
    "        with log.open('a',encoding='utf-8') as stream:\n"
    "            for entry in [{'type':'user','uuid':key,'promptId':key,'message':{'role':'user','content':text}}, {'type':'assistant','message':{'role':'assistant','content':[{'type':'text','text':'archive-resumed-answer'}]}}, {'type':'system','subtype':'turn_duration','durationMs':90}]:\n"
    "                stream.write(json.dumps({'timestamp':stamp,**entry})+'\\n')\n",
    encoding="utf-8",
)
fixture_launcher = bin_dir / "claude.cmd"
fixture_launcher.write_text(f'@"{sys.executable}" -u "{fixture_child}" %*\n', encoding="utf-8")
resolved = subprocess.run([str(resolver), "env", "cli", "--json"],
    env={**os.environ, "APPDATA": str(bin_dir.parent), "PATH": str(bin_dir) + os.pathsep + os.environ["PATH"]},
    capture_output=True, check=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
provider = next(item for item in json.loads(resolved.stdout) if item["providerKind"] == "claude")
assert pathlib.Path(provider["resolvedPath"]).resolve() == fixture_launcher.resolve(), "test fixture command was not selected"
(project.parent / "native-archive-fixture.txt").write_text(archived, encoding="utf-8")
directory = data / "agent-hosts" / session
directory.mkdir(parents=True)
title = "Offline Claude fixture"
child_file = bin_dir / "live_chat_fixture.py"
child_file.write_text('''import ctypes, datetime, json, msvcrt, pathlib, sys, uuid

path = pathlib.Path(sys.argv[1])
console = ctypes.WinDLL('kernel32', use_last_error=True)
handle = ctypes.c_void_p(msvcrt.get_osfhandle(sys.stdin.fileno()))
mode, count = ctypes.c_uint(), ctypes.c_uint()
assert console.GetConsoleMode(handle, ctypes.byref(mode))
assert console.SetConsoleMode(handle, (mode.value & ~0x7) | 0x200)
buffer, pending = ctypes.create_unicode_buffer(4096), ''
working = False

def append(*entries):
    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat()
    with path.open('a', encoding='utf-8') as stream:
        for entry in entries:
            stream.write(json.dumps({'timestamp': stamp, **entry}) + '\\n')

print('CHAT_FIXTURE_READY', flush=True)
while console.ReadConsoleW(handle, buffer, len(buffer), ctypes.byref(count), None) and count.value:
    chunk = buffer[:count.value]
    if working and chunk == chr(27):
        append({'type': 'assistant', 'isApiErrorMessage': True, 'message': {'role': 'assistant', 'content': []}})
        pathlib.Path('chat-interrupt.txt').write_text('escape', encoding='utf-8')
        working = False
        continue
    pending += chunk
    while chr(13) in pending:
        text, pending = pending.split(chr(13), 1)
        text = text.removeprefix(chr(27) + '[200~').removesuffix(chr(27) + '[201~')
        if not text:
            continue
        key = str(uuid.uuid4())
        user = {'type': 'user', 'uuid': key, 'promptId': key, 'message': {'role': 'user', 'content': text}}
        if text == 'interrupt-turn-fixture':
            append(user)
            working = True
        else:
            if text.startswith('scheduled-'):
                with pathlib.Path('chat-scheduled.txt').open('a', encoding='utf-8') as record:
                    record.write(text + '\\n')
            else:
                pathlib.Path('chat-input.txt').write_text(text, encoding='utf-8')
            append(user, {'type': 'assistant', 'message': {'role': 'assistant', 'content': [{'type': 'text', 'text': 'streamed-reply-fixture'}]}},
                   {'type': 'system', 'subtype': 'turn_duration', 'durationMs': 90})
''', encoding="utf-8")
request = {"session": {"id": session, "title": title, "providerKind": "claude", "cwd": str(project), "readOnly": False},
           "workspace_id": "chat-test", "project": str(project), "cwd": str(project),
           "env": {"CLAUDE_CONFIG_DIR": str(config)}, "initial_input": None,
           "native_session_id": native, "data_dir": str(data),
           "launch": {"program": sys.executable, "args": ["-u", str(child_file), str(logs / (native + '.jsonl'))], "title": title,
                      "path_env": None, "superhigh_cli_path": str(helper)}}
subprocess.run([sys.executable, str(controller), "--controller", str(helper), str(directory)],
               input=json.dumps(request).encode(), check=True, timeout=40, creationflags=subprocess.CREATE_NO_WINDOW)
'@ | python -X utf8 - $workspace $config $terminalData $ChatWorkerHelper (Join-Path $root 'scripts/check-agent-host.py') $fakeProviderBin $installedHelper
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated chat fixture.' }
  }
  if ($Iui) {
    $iuiBin = Join-Path $sandbox 'iui-roaming/npm'
    $installedHelper = Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe'
    [IO.Directory]::CreateDirectory($terminalData) | Out-Null
    $launch.EnvironmentVariables['APPDATA'] = Split-Path -Parent $iuiBin
    $launch.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = Join-Path $sandbox 'iui-claude'
    $launch.EnvironmentVariables['PATH'] = "$iuiBin;$env:PATH"
    @'
import json, os, pathlib, sqlite3, subprocess, sys

bin_dir, helper = map(pathlib.Path, sys.argv[1:3])
with sqlite3.connect(sys.argv[3]) as db:
    db.execute("CREATE TABLE recent_projects (path TEXT, name TEXT, last_opened_at TEXT)")
    db.execute("INSERT INTO recent_projects VALUES (?, ?, ?)", (sys.argv[4], "独立夹具工作区", "2026-01-01T00:00:00Z"))
bin_dir.mkdir(parents=True)
child = bin_dir / "draft_fixture.py"
child.write_text("""
import json, os, pathlib, subprocess, sys, threading, time

root = pathlib.Path.cwd()
print('Offline IUI fixture ready', flush=True)
def record_input():
    for line in sys.stdin:
        (root / 'iui-input.txt').write_text(line, encoding='utf-8')
threading.Thread(target=record_input, daemon=True).start()
while not (root / 'request-open.txt').exists():
    time.sleep(0.05)
helper = os.environ['SUPERHIGH_CLI']
opened = subprocess.run([helper, 'files', 'open', str(root / 'review.shui'), '--json'],
                        capture_output=True, text=True, encoding='utf-8', timeout=20)
(root / 'open-result.json').write_text(json.dumps({
    'code': opened.returncode, 'output': opened.stdout, 'error': opened.stderr,
    'session': os.environ.get('SUPERHIGH_SESSION_ID'), 'endpoint': os.environ.get('SUPERHIGH_GPUI_FILES_CONTROL'),
}), encoding='utf-8')
while True:
    time.sleep(1)
""", encoding="utf-8")
command = bin_dir / 'claude.cmd'
command.write_text(f'@"{sys.executable}" -u "{child}" %*\n', encoding='utf-8')
environment = {**os.environ, 'APPDATA': str(bin_dir.parent), 'PATH': str(bin_dir) + os.pathsep + os.environ['PATH']}
resolved = subprocess.run([str(helper), "env", "cli", "--json"], env=environment,
                          capture_output=True, check=True, timeout=10, creationflags=subprocess.CREATE_NO_WINDOW)
provider = next(item for item in json.loads(resolved.stdout) if item["providerKind"] == "claude")
assert pathlib.Path(provider["resolvedPath"]).resolve() == command.resolve(), "IUI fixture agent was not selected"
'@ | python -X utf8 - $iuiBin $installedHelper (Join-Path $terminalData 'super-high.db') $otherIuiWorkspace
    if ($LASTEXITCODE -ne 0) { throw 'Could not configure the offline IUI fixture.' }
  }
  if ($MobilePreviews) {
    $reservation = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $reservation.Start()
    try { $mobilePort = $reservation.LocalEndpoint.Port } finally { $reservation.Stop() }
    $token = [Guid]::NewGuid().ToString('N')
    $mobileAuth = @{ Authorization = "Bearer $token" }
    $mobileViewUrl = "http://127.0.0.1:$mobilePort/api/mobile/view"
    @{enabled=$true; port=$mobilePort; token=$token} | ConvertTo-Json -Compress |
      Set-Content -LiteralPath (Join-Path $terminalData 'mobile-host.json') -Encoding utf8NoBOM
  }
  if ($Composer) {
    [IO.Directory]::CreateDirectory($terminalData) | Out-Null
    $legacyDb = Join-Path $terminalData 'super-high.db'
    @'
import json
import sqlite3
import sys

with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
    db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({"quickPhrases": [
        {"id": "legacy-fixture", "title": "旧版短语", "text": "既有输入", "createdAt": "2026-01-01T00:00:00Z"}
    ]}),))
'@ | python -X utf8 - $legacyDb
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated quick-phrase settings.' }
    $legacyDbHash = (Get-FileHash -LiteralPath $legacyDb).Hash
  }
  if ($LegacyLayout) {
    [IO.Directory]::CreateDirectory($terminalData) | Out-Null
    $legacyDb = Join-Path $terminalData 'super-high.db'
    @'
import json
import sqlite3
import sys

db = sqlite3.connect(sys.argv[1])
db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
db.execute("CREATE TABLE recent_projects (path TEXT, name TEXT, last_opened_at TEXT)")
db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({
    "themeId": "glass-catppuccin",
    "projectLayoutMode": "swapped",
    "activityBarVisible": False,
    "explorerVisible": True,
    "panelLayout": {"conversationWidth": 700, "explorerWidth": 160},
}),))
db.execute("INSERT INTO recent_projects VALUES (?, ?, ?)", (sys.argv[2], "fixture", "2026-01-01T00:00:00Z"))
db.commit()
db.close()
'@ | python - $legacyDb $workspace
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated legacy preferences database.' }
    $legacyDbHash = (Get-FileHash -LiteralPath $legacyDb).Hash
    $launch.Arguments = ''
  }
  if ($Workspaces) {
    [IO.Directory]::CreateDirectory($terminalData) | Out-Null
    $secondWorkspace = Join-Path $sandbox '项目乙'
    [IO.Directory]::CreateDirectory($secondWorkspace) | Out-Null
    [IO.File]::WriteAllText((Join-Path $secondWorkspace 'other.txt'), 'second workspace')
    $legacyDb = Join-Path $terminalData 'super-high.db'
    @'
import json
import sqlite3
import sys

with sqlite3.connect(sys.argv[1]) as db:
    db.execute("CREATE TABLE app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)")
    db.execute("CREATE TABLE recent_projects (path TEXT, name TEXT, last_opened_at TEXT)")
    db.execute("INSERT INTO app_settings VALUES (1, ?)", (json.dumps({
        "projectNicknames": {sys.argv[2].replace("\\", "/"): "项目甲"},
    }),))
    db.execute("INSERT INTO recent_projects VALUES (?, ?, ?)",
               (sys.argv[2], "fixture", "2026-01-02T00:00:00Z"))
'@ | python -X utf8 - $legacyDb $workspace
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated workspace history database.' }
    $legacyDbHash = (Get-FileHash -LiteralPath $legacyDb).Hash
    $launch.Arguments = ''
  }
  if ($Git) {
    Initialize-AccountUsageFixture $launch (Join-Path $sandbox 'git-replay-gh')
    $gitFile = Join-Path $workspace 'nested/审阅 文件.txt'
    $gitPrefix = @('UNCHANGED_FIRST_LINE', 'stable 2', 'stable 3', 'stable 4', 'stable 5', 'stable 6')
    [IO.File]::WriteAllLines($gitFile, ($gitPrefix + 'FIRST_REVISION'))
    [IO.File]::WriteAllText((Join-Path $workspace 'deleted.txt'), 'DELETED_FIXTURE')
    $null = Invoke-GitFixture @('init', '--quiet', '--initial-branch=gpui-smoke')
    $null = Invoke-GitFixture @('remote', 'add', 'origin', 'https://github.com/gpui-fixture/local.git')
    $null = Invoke-GitFixture @('add', '--all')
    $null = Invoke-GitFixture @('-c', 'user.name=gpui-fixture', '-c', 'core.hooksPath=.git/hooks', 'commit', '--quiet', '-m', 'GPUI fixture base')
    [IO.File]::WriteAllLines($gitFile, ($gitPrefix + 'STORED_REVISION'))
    $null = Invoke-GitFixture @('add', '--', 'nested/审阅 文件.txt')
    $null = Invoke-GitFixture @('-c', 'user.name=gpui-fixture', '-c', 'core.hooksPath=.git/hooks', 'commit', '--quiet', '-m', 'GPUI fixture update')
    $cachedOrigin = Join-Path $sandbox 'cached-origin.git'
    $null = Invoke-GitFixture @('clone', '--bare', '--quiet', '--', $workspace, $cachedOrigin)
    $cachedOriginUrl = [Uri]::new($cachedOrigin).AbsoluteUri
    $launch.EnvironmentVariables['GIT_CONFIG_COUNT'] = '1'
    $launch.EnvironmentVariables['GIT_CONFIG_KEY_0'] = "url.$cachedOriginUrl.insteadOf"
    $launch.EnvironmentVariables['GIT_CONFIG_VALUE_0'] = 'https://github.com/gpui-fixture/cached.git'
    $launch.EnvironmentVariables['GIT_ALLOW_PROTOCOL'] = 'file'
    [IO.File]::WriteAllLines($gitFile, ($gitPrefix + 'WORKING_REVISION'))
    [IO.File]::WriteAllText((Join-Path $workspace 'added.txt'), 'ADDED_FIXTURE')
    [IO.File]::WriteAllBytes((Join-Path $workspace 'binary.dat'), [byte[]]@(0, 1, 2))
    Remove-Item -LiteralPath (Join-Path $workspace 'deleted.txt')
  }
  if (!$Tutorial) {
    $null = [IO.Directory]::CreateDirectory($terminalData)
    [IO.File]::WriteAllText((Join-Path $terminalData 'desktop-onboarding-dismissed.json'), 'true')
  }
  if ($EditorSaving) {
    $null = [IO.Directory]::CreateDirectory($terminalData)
@'
import json, pathlib, sqlite3, sys
with sqlite3.connect(pathlib.Path(sys.argv[1]) / 'super-high.db') as db:
    db.execute('CREATE TABLE IF NOT EXISTS app_settings (id INTEGER PRIMARY KEY, json TEXT NOT NULL)')
    row = db.execute('SELECT json FROM app_settings WHERE id = 1').fetchone()
    settings = json.loads(row[0]) if row else {}
    settings['scrollSpeedPercent'] = 125
    db.execute('INSERT OR REPLACE INTO app_settings VALUES (1, ?)', (json.dumps(settings),))
'@ | python - $terminalData
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the isolated legacy scroll setting.' }
  }
  if ($PreviewNavigation -and !$HtmlKeyboardOnly -and !$WebViewScroll -and !$FilePreviewKeys) {
    $offlineProfile = Join-Path $sandbox 'offline-profile'
    $offlineRoaming = Join-Path $offlineProfile 'AppData/Roaming'
    $offlineBin = Join-Path $offlineRoaming 'npm'
    $null = New-Item -ItemType Directory -Path $offlineBin -Force
    foreach ($command in @('claude','codex','kimi','grok','opencode','gemini','codebuddy','dsh','aider','deepseek','qwen','copilot','cursor-agent')) {
      [IO.File]::WriteAllText((Join-Path $offlineBin "$command.cmd"), "@echo off`r`necho Unexpected fixture Agent launch: $command`r`nexit /b 93`r`n", [Text.Encoding]::ASCII)
    }
    $launch.EnvironmentVariables['APPDATA'] = $offlineRoaming
    $launch.EnvironmentVariables['USERPROFILE'] = $offlineProfile
    $launch.EnvironmentVariables['LOCALAPPDATA'] = Join-Path $offlineProfile 'AppData/Local'
    $launch.EnvironmentVariables['PATH'] = "$offlineBin;$env:PATH"
    $helper = Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe'
    & python -X utf8 (Join-Path $PSScriptRoot 'check-gpui-plugin-card-sessions.py') $workspace $terminalData $helper
    if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated fake Agent sessions.' }
  }
  $gpui = [Diagnostics.Process]::Start($launch)
  Write-Verbose "Isolated GPUI process: $($gpui.Id)"
  $handle = Wait-WorkbenchWindow $gpui
  $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
  if ($LayoutParity) {
    if ($BackgroundDesktop -and [GpuiDesktop]::DesktopId($handle) -ne $destinationDesktop) { throw 'The layout fixture started on the wrong desktop.' }
    Check-LayoutParity $window $handle
    [pscustomobject]@{ Pid=$gpui.Id; LayoutParity='passed'; Desktop=$BackgroundDesktop; Exe=$exePath }
    return
  }
  if ($bbModelWorkspace) {
    if ([GpuiDesktop]::DesktopId($handle) -ne $destinationDesktop) { throw 'The BBModel fixture started on the wrong desktop.' }
    $beforeHash = (Get-FileHash -LiteralPath $bbModelCopy).Hash
    Invoke-WorkbenchControl $window $bbModelInput.Name ([Windows.Automation.ControlType]::TreeItem)
    $null = Wait-Control $window '重新加载' ([Windows.Automation.ControlType]::Button) 100
    $stats = & node (Join-Path $PSScriptRoot 'check-gpui-bbmodel.mjs') $bbModelDebugPort
    if ($LASTEXITCODE -ne 0) { throw 'Blockbench did not return loaded model statistics.' }
    Invoke-WorkbenchControl $window '源码'
    Wait-ControlGone $window '重新加载' ([Windows.Automation.ControlType]::Button)
    if ((Get-FileHash -LiteralPath $bbModelCopy).Hash -ne $beforeHash) { throw 'Preview changed the isolated model on disk.' }
    [pscustomobject]@{ Pid=$gpui.Id; BBModelPreview='passed'; Model=$bbModelInput.Name; Statistics=$stats; Desktop=$BackgroundDesktop; Exe=$exePath }
    return
  }
  if ($WebViewScroll) {
    if ($BackgroundDesktop -and [GpuiDesktop]::DesktopId($handle) -ne $destinationDesktop) { throw 'The WebView scroll fixture started on the wrong desktop.' }
    $tree = [Windows.Automation.ControlType]::TreeItem
    function Invoke-ScrollProbe([int]$port, [string]$kind, [int]$percent) {
      & node (Join-Path $PSScriptRoot 'check-gpui-webview-scroll.mjs') $port $kind $percent
      if ($LASTEXITCODE -ne 0) { throw "WebView scroll failed for $kind at $percent%." }
    }
    Invoke-WorkbenchControl $window 'navigation.html' $tree
    Invoke-ScrollProbe $htmlDebugPort html 100
    Set-TestScrollSpeed $window 100 250
    Invoke-ScrollProbe $htmlDebugPort html 250
    Invoke-WorkbenchControl $window 'scroll.ptest' $tree
    Invoke-ScrollProbe $audioDebugPort plugin 250
    Set-TestScrollSpeed $window 250 100
    Invoke-ScrollProbe $audioDebugPort plugin 100
    [pscustomobject]@{ Pid=$gpui.Id; WebViewScroll='passed'; Touchpad='not tested'; Desktop=$BackgroundDesktop; Exe=$exePath }
    return
  }
  if ($PreviewNavigation) {
    if ($BackgroundDesktop -and [GpuiDesktop]::DesktopId($handle) -ne $destinationDesktop) { throw 'The navigation fixture started on the wrong desktop.' }
    if (!$HtmlKeyboardOnly -and !$WebViewScroll -and !$FilePreviewKeys) {
      if (!$env:SUPERHIGH_GPUI_CARDS_ONLY) {
        & python -X utf8 (Join-Path $PSScriptRoot 'check-gpui-mobile-route.py') (Join-Path (Split-Path -Parent $exePath) 'superhigh-cli.exe') $terminalData
        if ($LASTEXITCODE -ne 0) { throw 'GPUI mobile CLI/MCP routing failed.' }
        Invoke-WorkbenchControl $window '刷新管家渠道额度'
        Wait-ViewMessage $window 'AizzzAPI 额度：12.5 USD · 相信 AI 额度：12.5 USD'
        Invoke-WorkbenchControl $window '检测子 Agent 模型配置'
      }
      . (Join-Path $PSScriptRoot 'check-gpui-plugin-cards.ps1')
      Check-PluginCards $window $handle $fixturePlugins
      if ($env:SUPERHIGH_GPUI_CARDS_ONLY) { return }
    }
    $tree = [Windows.Automation.ControlType]::TreeItem
    $tab = [Windows.Automation.ControlType]::TabItem
    Invoke-WorkbenchControl $window 'notes.txt' $tree
    Wait-EditorText $window "one`r`n"
    foreach ($fixture in @(@('pixel.png','image'), @('navigation.html','html'), @('silence.wav','media'), @('sample.docx','document'), @('two-pages.pdf','pdf'), @('sample.pptx','presentation'), @('silent.mp4','video'))) {
      if (($HtmlKeyboardOnly -and $fixture[1] -ne 'html') -or ($FilePreviewKeys -and $fixture[1] -eq 'html')) { continue }
      if ($FilePreviewKinds -and $fixture[1] -notin $FilePreviewKinds) { continue }
      Invoke-WorkbenchControl $window $fixture[0] $tree
      $null = Wait-Control $window $fixture[0] $tab
      if ($fixture[1] -eq 'media') {
        & node (Join-Path $PSScriptRoot 'check-gpui-audio.mjs') $audioDebugPort
        if ($LASTEXITCODE -ne 0) { throw 'Audio playback regression failed.' }
      }
      $debugPort = if ($fixture[1] -eq 'html') { $htmlDebugPort } else { $audioDebugPort }
      & node (Join-Path $PSScriptRoot 'check-gpui-preview-navigation.mjs') $debugPort $fixture[1] ($handle.ToInt64()) $gpui.Id
      if ($LASTEXITCODE -ne 0) { throw "Preview navigation failed: $($fixture[0])" }
      Wait-EditorText $window "one`r`n"
    }
    [pscustomobject]@{ Pid=$gpui.Id; PreviewNavigation='passed'; HtmlTrustedKeyboard=$(if ($FilePreviewKeys) {'not requested'} else {'passed (plain keys)'}); InputAndSelectionGuards='passed'; AudioPlayback=$(if ($HtmlKeyboardOnly -or ($FilePreviewKinds -and 'media' -notin $FilePreviewKinds)) {'not requested'} else {'passed'}); Desktop=$BackgroundDesktop; Exe=$exePath }
    return
  }
  if ($MarkdownReader) {
    if ($BackgroundDesktop) {
      if ([GpuiDesktop]::DesktopId($handle) -ne $destinationDesktop) { throw 'The GPUI window started on the wrong desktop.' }
      Write-Verbose "Markdown validation window is on desktop $BackgroundDesktop; no foreground input is used."
    }
    Check-MarkdownReader $window $handle
    if ($Parity) { Check-ParityBatch $window $handle }
    [pscustomobject]@{ Pid=$gpui.Id; MarkdownReader='passed'; Image='passed'; TableFilter='passed'; ReferenceClipboard='passed'; FileLinkPosition='passed'; ParityBatch=$(if ($Parity) {'passed'} else {'not requested'}); Desktop=$BackgroundDesktop; Exe=$exePath }
    return
  }
  if ($Pet) {
    Check-Pet $window $handle
    $first = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(6000)) { throw 'The isolated pet workbench did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Toggle-Pet $handle
    $null = Wait-Control $window 'Super High 宠物' ([Windows.Automation.ControlType]::Image)
    Wait-ControlGone $window 'Super High 管家' ([Windows.Automation.ControlType]::Group)
    Click-Pet $window $true
    $null = Wait-Control $window '开启音效' ([Windows.Automation.ControlType]::Button)
    [pscustomobject]@{ FirstPid=$first; Pid=$gpui.Id; Butler='passed'; Preferences='passed'; ProjectEditor='passed'; Exe=$exePath }
    return
  }
  if ($MultiTerminal) {
    Check-MultiTerminal $window $handle
    $first = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(6000)) { throw 'The isolated multi-terminal workbench did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    $cells = @(Get-GridCells $window)
    $beta = ($cells | Where-Object Name -eq 'BETA').Cell
    $null = Wait-Control $beta 'GRID_BETA_RECEIVED' ([Windows.Automation.ControlType]::Group) 70
    Send-GridLine $window $beta 'beta-reconnected'
    Assert-ComposerProof 'grid-BETA.txt' 'beta-reconnected'
    $gamma = ($cells | Where-Object Name -eq 'GAMMA').Cell
    Click-Control (Wait-Control $gamma '终止终端' ([Windows.Automation.ControlType]::Button)) $handle
    Wait-ControlGone $window '分屏终端 Grid GAMMA' ([Windows.Automation.ControlType]::Group)
    Send-GridLine $window $beta 'beta-still-running'
    Assert-ComposerProof 'grid-BETA.txt' 'beta-still-running'
    [pscustomobject]@{ FirstPid=$first; Pid=$gpui.Id; MultiTerminal='passed'; Drafts='passed'; Reconnect='passed'; Exe=$exePath }
    return
  }
  if ($Tutorial) {
    Check-Tutorial $window $handle (Join-Path $terminalData 'desktop-onboarding-dismissed.json')
    $firstPid = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(5000)) { throw 'The isolated tutorial workbench did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Start-Sleep -Milliseconds 300
    Wait-ControlGone $window 'Super High · 桌面版新手教程' ([Windows.Automation.ControlType]::Group)
    $null = Wait-Control $window '文件资源管理器' ([Windows.Automation.ControlType]::Group)
    [pscustomobject]@{ FirstPid=$firstPid; Pid=$gpui.Id; Tutorial='passed'; SettingsSearch='passed'; Relaunch='passed'; Exe=$exePath }
    return
  }
  if ($AppSettings) {
    $button = [Windows.Automation.ControlType]::Button
    $status = [Windows.Automation.ControlType]::StatusBar
    $tab = [Windows.Automation.ControlType]::TabItem
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '应用' $tab
    $automatic = Assert-Toggle $window '自动检查并下载更新' ([Windows.Automation.ToggleState]::On)
    Click-Control $automatic $handle
    $null = Assert-Toggle $window '自动检查并下载更新' ([Windows.Automation.ToggleState]::Off)
    if ((Get-Content -LiteralPath (Join-Path $terminalData 'gpui-update.json') -Raw | ConvertFrom-Json).automatic) {
      throw 'App update preference was not saved to the isolated data directory.'
    }
    Invoke-WorkbenchControl $window '检查更新'
    $null = Wait-Control $window '检查更新' $button 350 -Enabled
    $null = Wait-Control $window 'GPUI 暂无已发布的更新' $status
    $firstPid = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(5000)) { throw 'The isolated app settings workbench did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '应用' $tab
    $null = Assert-Toggle $window '自动检查并下载更新' ([Windows.Automation.ToggleState]::Off)
    [pscustomobject]@{ FirstPid=$firstPid; Pid=$gpui.Id; AppSettings='passed'; UpdateFeed='passed'; AutomaticPreference='persisted'; Exe=$exePath }
    return
  }
  if ($Channels) {
    Check-Channels $window $channelFolder
    [pscustomobject]@{ Pid=$gpui.Id; FixturePid=$channelWorker.Id; Channels='passed'; IsolatedDatabase='read-only'; Exe=$exePath }
    return
  }
  if ($AccountAndUsage) {
    Check-AccountUsage $window $statusFixture
    [pscustomobject]@{ Pid=$gpui.Id; Account='passed'; Usage='passed'; IsolatedDatabase='read-only'; Exe=$exePath }
    return
  }
  if ($DesktopViewer) {
    $registrationError = $null
    try { Check-ImageViewerRegistration $window $viewerRegistryPath $exePath }
    catch { $registrationError = $_ }
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(6000)) { throw 'The isolated document workbench did not close.' }
    $launch.Arguments = '--media-viewer "{0}"' -f $firstPhoto
    $gpui = [Diagnostics.Process]::Start($launch)
    Write-Verbose "Isolated media viewer process: $($gpui.Id)"
    $viewerWindow = Wait-IsolatedNativeWindow $gpui
    Check-StandaloneMediaViewer $gpui $viewerWindow $firstPhoto
    $testedPid = $gpui.Id
    $launch.Arguments = ('"{0}"' -f (Join-Path $photos '02.png'))
    $gpui = [Diagnostics.Process]::Start($launch)
    $viewerWindow = Wait-IsolatedNativeWindow $gpui
    $null = Wait-Control $viewerWindow '02.png' ([Windows.Automation.ControlType]::Image) 90
    Invoke-WorkbenchControl $viewerWindow '关闭'
    if (!$gpui.WaitForExit(6000)) { throw 'The bare-image viewer did not close.' }
    $launch.Arguments = '--media-viewer "{0}"' -f (Join-Path $workspace 'two-pages.pdf')
    $gpui = [Diagnostics.Process]::Start($launch)
    $window = Wait-IsolatedNativeWindow $gpui
    $null = Wait-Control $window '下一页' ([Windows.Automation.ControlType]::Button) 100 -Enabled
    [pscustomobject]@{ Pid=$testedPid; DesktopViewer='passed'; ImageEdit='passed'; VideoFrame='passed'; DocumentAssociation='passed'; Registry=if ($registrationError) { 'failed' } else { 'passed' }; Exe=$exePath }
    if ($registrationError) { throw $registrationError }
    return
  }
  if ($FileNavigation) {
    Check-FileNavigation $window
    [pscustomobject]@{ Pid=$gpui.Id; StartupFile='passed'; Breadcrumbs='passed'; SwappedLayout='passed'; Exe=$exePath }
    if (!$ExplorerMenus -and !$Layout) { return }
  }
  if ($ExtensionProjects) {
    Check-ExtensionProjectSettings $gpui $window $workspace $extensionAddition
    [pscustomobject]@{ Pid=$gpui.Id; ExtensionProjects='passed'; EditorCatalog='passed'; ScriptTools='passed'; Exe=$exePath }
    if (!$Plugins) { return }
    Invoke-WorkbenchControl $window '返回工作区'
  }
  if ($Plugins) {
    Check-PluginSettings $window $workspace $terminalData
    if ($PluginEditor) { Check-PluginEditor $gpui $window $workspace $terminalData }
    $dshShortcut = if ($DshEditor) { Check-DshEditor $gpui $window $dshFixture $root }
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(5000)) { throw 'The isolated GPUI did not close for the plugin settings restart check.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '插件' ([Windows.Automation.ControlType]::TabItem)
    $null = Assert-PluginToggle $window '项目共用插件' ([Windows.Automation.ToggleState]::Off)
    $null = Assert-PluginToggle $window '旧版停用插件' ([Windows.Automation.ToggleState]::Off)
    if ((Get-FileHash -LiteralPath (Join-Path $terminalData 'super-high.db')).Hash -ne $pluginLegacyHash) {
      throw 'Changing a GPUI plugin preference modified the legacy database.'
    }
    [pscustomobject]@{ Pid=$gpui.Id; Plugins='passed'; SourcePrecedence='passed'; CatalogRefresh='passed'; DisabledState='passed'; EditorPlugin=if ($PluginEditor) { 'passed' }; DshEditor=if ($DshEditor) { 'passed' }; DshF4=$dshShortcut; Exe=$exePath }
    return
  }
  if ($Html) {
    $button = [Windows.Automation.ControlType]::Button
    $text = [Windows.Automation.ControlType]::Text
    $link = [Windows.Automation.ControlType]::Hyperlink
    $tree = [Windows.Automation.ControlType]::TreeItem
    Invoke-WorkbenchControl $window 'index.html' $tree
    if (-not (Get-Control $window '预览地址' ([Windows.Automation.ControlType]::Edit))) {
      Invoke-WorkbenchControl $window 'HTML 预览'
    }
    Write-Verbose 'Verify HTML history, current address, and Web Storage.'
    $null = Wait-HtmlAddress $window '/index.html'
    $null = Wait-Control $window '本地状态 空' $text 60
    $back = Wait-Control $window '后退' $button
    $forward = Wait-Control $window '前进' $button
    if ($back.Current.IsEnabled -or $forward.Current.IsEnabled) { throw 'Initial HTML history should be empty.' }
    $scale = (Wait-Control $window '活动栏' ([Windows.Automation.ControlType]::Group)).Current.BoundingRectangle.Width / 44
    $addressBounds = (Wait-Control $window '地址栏' ([Windows.Automation.ControlType]::Group)).Current.BoundingRectangle
    $backBounds = $back.Current.BoundingRectangle
    if ([Math]::Abs($backBounds.Width / $scale - 32) -gt 1 -or
        [Math]::Abs($addressBounds.Height / $scale - 24) -gt 1 -or $addressBounds.Left -le $forward.Current.BoundingRectangle.Right) {
      throw "The HTML navigation controls do not match the legacy toolbar geometry. Back=$backBounds Address=$addressBounds"
    }
    Invoke-WorkbenchControl $window '打开站内详情' $link
    $null = Wait-HtmlAddress $window '/nested/detail.html'
    $null = Wait-Control $window '加载次数 1' $text
    Invoke-WorkbenchControl $window '保存站点状态'
    Invoke-WorkbenchControl $window '后退'
    $null = Wait-HtmlAddress $window '/index.html'
    $null = Wait-Control $window '本地状态 已保存' $text
    if (-not $forward.Current.IsEnabled) { throw 'Back navigation did not enable forward navigation.' }
    Invoke-WorkbenchControl $window '前进'
    $null = Wait-HtmlAddress $window '/nested/detail.html'
    $counts = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $text)
    $before = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $counts) |
      Where-Object { $_.Current.Name -like '加载次数 *' } | Select-Object -First 1
    if (-not $before) { throw 'The restored detail did not expose its load count.' }
    $nextLoad = [int]($before.Current.Name.Split(' ')[1]) + 1
    Invoke-WorkbenchControl $window '刷新'
    $null = Wait-Control $window "加载次数 $nextLoad" $text
    Write-Verbose 'Save binary data and cancel a second download inside the isolated workspace.'
    $destination = Join-Path $workspace 'fixture-export.bin'
    Invoke-WorkbenchControl $window '下载生成数据'
    Complete-IsolatedSaveDialog $window 'fixture-export.bin' $destination
    for ($attempt = 0; $attempt -lt 50 -and -not (Test-Path -LiteralPath $destination); $attempt++) { Start-Sleep -Milliseconds 100 }
    if (-not (Test-Path -LiteralPath $destination) -or ([IO.File]::ReadAllBytes($destination) -join ',') -ne '0,13,255,128,10') {
      throw 'The HTML download did not preserve the original binary data.'
    }
    Invoke-WorkbenchControl $window '下载站内文件' $link
    Complete-IsolatedSaveDialog $window 'cancelled.bin' $null
    Start-Sleep -Milliseconds 250
    if (Test-Path -LiteralPath (Join-Path $workspace 'cancelled.bin')) { throw 'Cancelling the HTML save created a file.' }
    $localDestination = Join-Path $workspace 'fixture-local.bin'
    Invoke-WorkbenchControl $window '下载站内文件' $link
    Complete-IsolatedSaveDialog $window 'cancelled.bin' $localDestination
    for ($attempt = 0; $attempt -lt 50 -and -not (Test-Path -LiteralPath $localDestination); $attempt++) { Start-Sleep -Milliseconds 100 }
    if (-not (Test-Path -LiteralPath $localDestination) -or ([IO.File]::ReadAllBytes($localDestination) -join ',') -ne '7,0,255') {
      throw 'Opening a new save dialog after cancellation did not preserve the local download bytes.'
    }
    $address = Wait-HtmlAddress $window '/nested/detail.html'
    $address.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('../third.html#picked')
    Invoke-WorkbenchControl $window '预览地址' ([Windows.Automation.ControlType]::Edit)
    [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0D, 0x1C)
    $null = Wait-HtmlAddress $window '/third.html#picked'
    $null = Wait-Control $window '地址入口夹具' $text
    Invoke-WorkbenchControl $window 'notes.txt' $tree
    Wait-ControlGone $window '预览地址' ([Windows.Automation.ControlType]::Edit)
    Invoke-WorkbenchControl $window 'index.html' $tree
    $null = Wait-HtmlAddress $window '/index.html'
    $null = Wait-Control $window '本地状态 已保存' $text
    $back = Wait-Control $window '后退' $button
    if ($back.Current.IsEnabled) { throw 'Reopening the file brought history from the previous preview instance.' }
    [pscustomobject]@{ Pid=$gpui.Id; HtmlNavigation='passed'; SiteStorage='passed'; Downloads='passed'; Exe=$exePath }
    return
  }
  if ($Media) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $text = [Windows.Automation.ControlType]::Text
    $edit = [Windows.Automation.ControlType]::Edit
    $treeItem = [Windows.Automation.ControlType]::TreeItem
    $value = [Windows.Automation.ValuePattern]::Pattern
    Write-Verbose 'Open the image, audio, video, PDF and Word tabs in the main workbench.'
    Invoke-WorkbenchControl $window 'pixel.png' $treeItem
    $null = Wait-Control $window '24 × 24' $text 60
    Invoke-WorkbenchControl $window '200%'
    $null = Wait-Control $window '文件内容预览' $group
    Invoke-WorkbenchControl $window 'silence.wav' $treeItem
    $null = Wait-Control $window 'silence.wav' ([Windows.Automation.ControlType]::TabItem)
    try { Check-AudioPlayback $window } catch {
      $known = '音频|播放器|媒体|预览|正在打开|选择应用|定位文件|silence\.wav|无法读取'
      $controls = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        Where-Object { $_.Current.Name -match $known } | Select-Object -First 25 |
        ForEach-Object { "$($_.Current.ControlType.ProgrammaticName) $($_.Current.Name)" }
      throw "Audio preview did not become available. $($_.Exception.Message) Controls: $($controls -join ', ')"
    }
    Invoke-WorkbenchControl $window 'silent.webm' $treeItem
    $mainVideo = Check-NativePlayback $window
    Invoke-WorkbenchControl $window '设置'
    $null = Wait-Control $window '返回工作区' $button
    if ([GpuiWorkbenchInput]::IsWindowVisible($mainVideo)) { throw 'Native video overlaid workbench settings.' }
    Invoke-WorkbenchControl $window '返回工作区'
    $mainVideo = Wait-NativeVideoWindow $window
    Invoke-WorkbenchControl $window 'two-pages.pdf' $treeItem
    $null = Wait-Control $window '下一页' $button -Enabled
    Assert-NativeVideoClosed $mainVideo
    Invoke-WorkbenchControl $window '下一页'
    $page = (Wait-Control $window '页码' $edit).GetCurrentPattern($value)
    for ($attempt = 0; $attempt -lt 40 -and $page.Current.Value -cne '2'; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ($page.Current.Value -cne '2') { throw 'The PDF did not navigate to page two.' }
    Check-ReadingLayout $window
    if ($page.Current.Value -cne '2') { throw 'Expanding reading reset the current PDF page.' }
    Invoke-WorkbenchControl $window 'sample.docx' $treeItem
    $null = Wait-Control $window '原版文档预览夹具' $text 90
    Check-ReadingLayout $window
    $defaultTravel = Get-DocumentWheelTravel $window
    Set-TestScrollSpeed $window 100 250
    $fastTravel = Get-DocumentWheelTravel $window
    if ($defaultTravel -le 0 -or $fastTravel -lt $defaultTravel * 2) {
      throw "Word preview did not apply the live scroll preference. Pixels: $defaultTravel at 100%, $fastTravel at 250%."
    }
    Invoke-WorkbenchControl $window 'sample.xlsx' $treeItem
    $null = Wait-Control $window '1 行 × 1 列' $text 90
    $cellName = [Windows.Automation.PropertyCondition]::new(
      [Windows.Automation.AutomationElement]::NameProperty, '共享表格预览夹具')
    $cell = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $cellName)
    if (-not $cell) { throw 'The spreadsheet preview did not expose its cell contents.' }
    Check-ReadingLayout $window
    Invoke-WorkbenchControl $window 'sample.pptx' $treeItem
    $null = Wait-Control $window '下一页' $button 95 -Enabled
    Check-ReadingLayout $window
    Invoke-WorkbenchControl $window '打开独立编辑器窗口'
    $standalone = Wait-IuiEditorWindow $gpui
    $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
    Invoke-WorkbenchControl $standalone 'media-fixture'
    $null = Wait-Control $standalone '独立媒体预览夹具' $text
    [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
    $null = Wait-Control $standalone '文件资源管理器' $group
    Invoke-WorkbenchControl $standalone 'notes.txt' $treeItem
    $draft = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value)
    $original = $draft.Current.Value
    $draft.SetValue('kept while viewing media')
    foreach ($visit in 1..4) {
      Invoke-WorkbenchControl $standalone 'pixel.png' $treeItem
      $null = Wait-Control $standalone '24 × 24' $text 65
      $audioEntry = (Wait-Control $standalone 'silence.wav' $treeItem).Current.BoundingRectangle
      [GpuiWorkbenchInput]::ClickWindow($standaloneHandle, $audioEntry.X + $audioEntry.Width / 2, $audioEntry.Y + $audioEntry.Height / 2)
      try { Check-AudioPlayback $standalone } catch {
        $known = '音频|播放器|媒体|预览|正在打开|选择应用|定位文件|silence\.wav|无法读取|pixel\.png'
        $controls = $standalone.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
          Where-Object { $_.Current.Name -match $known } | Select-Object -First 22 |
          ForEach-Object { "$($_.Current.ControlType.ProgrammaticName) $($_.Current.Name)" }
        throw "Standalone audio preview did not become available on visit $visit. $($_.Exception.Message) Controls: $($controls -join ', ')"
      }
    }
    Invoke-WorkbenchControl $standalone 'silent.webm' $treeItem
    $editorVideo = Check-NativePlayback $standalone
    Invoke-WorkbenchControl $standalone 'two-pages.pdf' $treeItem
    $null = Wait-Control $standalone '下一页' $button -Enabled
    Assert-NativeVideoClosed $editorVideo
    Invoke-WorkbenchControl $standalone 'sample.docx' $treeItem
    $null = Wait-Control $standalone '原版文档预览夹具' $text 90
    Check-ReadingLayout $standalone
    $standaloneTravel = Get-DocumentWheelTravel $standalone
    if ($standaloneTravel -lt $defaultTravel * 2) {
      throw "An independent editor did not open the document with the saved scroll preference. Travel: $standaloneTravel."
    }
    Invoke-WorkbenchControl $standalone '关闭文件预览'
    $draft = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value)
    if ($draft.Current.Value -cne 'kept while viewing media') { throw 'Viewing media lost the standalone text draft.' }
    $draft.SetValue($original)
    Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
    [pscustomobject]@{
      Pid = $gpui.Id; Image = 'passed'; Audio = 'passed'; Video = 'passed'; Pdf = 'passed'; Word = 'passed'
      Spreadsheet = 'passed'; Presentation = 'passed'; ReadingLayout = 'passed'
      PreviewWheelTravel = "$defaultTravel → $fastTravel"; StandaloneWheelTravel = $standaloneTravel
      StandalonePreview = 'passed'; Exe = $exePath
    }
    if (-not ($MobileHost -or $Files)) { return }
  }
  if ($ExplorerMenus) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $text = [Windows.Automation.ControlType]::Text
    $edit = [Windows.Automation.ControlType]::Edit
    $treeItem = [Windows.Automation.ControlType]::TreeItem
    $value = [Windows.Automation.ValuePattern]::Pattern
    Write-Verbose 'Import a file into the isolated memo database.'
    Open-TreeContextMenu $window 'notes.txt'
    Invoke-WorkbenchControl $window '导入内容到备忘录' ([Windows.Automation.ControlType]::MenuItem)
    $memoBody = (Wait-Control $window '备忘录正文' $edit).GetCurrentPattern($value)
    if ($memoBody.Current.Value.Trim() -cne 'one') { throw 'The file tree did not import its selected file into a memo.' }
    if (-not (Test-Path -LiteralPath $notes)) { throw 'Importing the file into a memo changed its source.' }
    Invoke-WorkbenchControl $window '关闭备忘录'
    Wait-ControlGone $window '备忘录正文' $edit
    Invoke-WorkbenchControl $window 'notes.txt' $treeItem
    $mainCode = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value)
    $originalNotes = $mainCode.Current.Value
    $mainCode.SetValue('open only in the main workbench')
    $null = Wait-Control $window 'notes.txt •' ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window '打开独立编辑器窗口'
    $standalone = Wait-IuiEditorWindow $gpui
    $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
    Invoke-WorkbenchControl $standalone 'menu-fixture'
    $null = Wait-Control $standalone '项目编辑器菜单夹具' $text
    [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
    $null = Wait-Control $standalone '文件资源管理器' $group
    Open-TreeContextMenu $standalone 'notes.txt'
    Invoke-WorkbenchControl $standalone '删除' ([Windows.Automation.ControlType]::MenuItem)
    $null = Wait-Control $standalone '所选路径有未保存的编辑，请先保存文件。' $text
    if (-not (Test-Path -LiteralPath $notes)) { throw 'The open draft in the other window did not protect its file.' }
    Click-Control (Wait-Control $standalone 'nested' $treeItem) $standaloneHandle
    $null = Wait-Control $standalone 'check.txt' $treeItem
    Write-Verbose 'Exercise the same tree context menu in the separate editor and the main window.'
    Open-TreeContextMenu $standalone 'nested'
    Set-TreeMenuName $standalone '新建文件夹' 'context-fixture'
    Write-Verbose 'Create a text file via the new directory context menu.'
    Click-Control (Wait-Control $standalone 'context-fixture' $treeItem) $standaloneHandle
    Open-TreeContextMenu $standalone 'context-fixture'
    Set-TreeMenuName $standalone '新建文件' 'created-from-tree.txt'
    $null = Wait-Control $standalone 'created-from-tree.txt' $treeItem
    if (-not (Test-Path -LiteralPath (Join-Path $workspace 'nested/context-fixture/created-from-tree.txt'))) {
      throw 'The explorer did not create the selected directory entry.'
    }
    Open-TreeContextMenu $standalone 'created-from-tree.txt'
    Set-TreeMenuName $standalone '重命名' 'renamed-from-tree.txt' 'created-from-tree.txt'
    $null = Wait-Control $standalone 'renamed-from-tree.txt' $treeItem
    Wait-ControlGone $standalone 'created-from-tree.txt' $treeItem
    $renamedPath = Join-Path $workspace 'nested/context-fixture/renamed-from-tree.txt'
    $renamedCode = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value)
    $renamedCode.SetValue('saved using the renamed editor path')
    $null = Wait-Control $standalone '保存' $button -Enabled
    Invoke-WorkbenchControl $standalone '保存'
    for ($attempt = 0; $attempt -lt 30 -and [IO.File]::ReadAllText($renamedPath) -cne 'saved using the renamed editor path'; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ([IO.File]::ReadAllText($renamedPath) -cne 'saved using the renamed editor path') {
      throw 'Renaming a file from its tree did not update its open editor path.'
    }
    Write-Verbose 'Cancel and then confirm deletion of the renamed file.'
    Open-TreeContextMenu $standalone 'renamed-from-tree.txt'
    Invoke-WorkbenchControl $standalone '删除' ([Windows.Automation.ControlType]::MenuItem)
    Invoke-WorkbenchControl $standalone '取消'
    Wait-ControlGone $standalone '删除' $button
    if (-not (Test-Path -LiteralPath (Join-Path $workspace 'nested/context-fixture/renamed-from-tree.txt'))) {
      throw 'Cancelling a tree deletion removed the file.'
    }
    Open-TreeContextMenu $standalone 'renamed-from-tree.txt'
    Invoke-WorkbenchControl $standalone '删除' ([Windows.Automation.ControlType]::MenuItem)
    Invoke-WorkbenchControl $standalone '删除'
    Wait-ControlGone $standalone 'renamed-from-tree.txt' $treeItem
    if (Test-Path -LiteralPath (Join-Path $workspace 'nested/context-fixture/renamed-from-tree.txt')) {
      throw 'The accepted tree deletion did not reach disk.'
    }
    Click-Control (Wait-Control $standalone 'context-fixture' $treeItem) $standaloneHandle
    $otherRow = (Wait-Control $standalone 'check.txt' $treeItem).Current.BoundingRectangle
    Assert-Foreground $standaloneHandle
    [GpuiWorkbenchInput]::HoldKey(0x11, $true)
    try {
      [GpuiWorkbenchInput]::DragPointer($otherRow.Left + 50, $otherRow.Top + $otherRow.Height / 2, 0x02)
      [GpuiWorkbenchInput]::DragPointer($otherRow.Left + 50, $otherRow.Top + $otherRow.Height / 2, 0x04)
      Start-Sleep -Milliseconds 120
    } finally {
      [GpuiWorkbenchInput]::HoldKey(0x11, $false)
    }
    Open-TreeContextMenu $standalone 'check.txt'
    $multiDelete = Wait-Control $standalone '删除 2 项' ([Windows.Automation.ControlType]::MenuItem)
    if (-not $multiDelete.Current.IsEnabled) { throw 'Deleting the multi-selection was disabled.' }
    Invoke-WorkbenchControl $standalone '删除 2 项' ([Windows.Automation.ControlType]::MenuItem)
    Invoke-WorkbenchControl $standalone '删除'
    Wait-ControlGone $standalone 'context-fixture' $treeItem
    Wait-ControlGone $standalone 'check.txt' $treeItem
    if ((Test-Path -LiteralPath (Join-Path $workspace 'nested/context-fixture')) -or
        (Test-Path -LiteralPath (Join-Path $workspace 'nested/check.txt'))) {
      throw 'The tree did not delete the selected file and folder together.'
    }
    Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
    $mainCode.SetValue($originalNotes)
    [pscustomobject]@{ Pid = $gpui.Id; ExplorerMenus = 'passed'; MemoImport = 'passed'; Exe = $exePath }
    return
  }
  if ($Iui) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $text = [Windows.Automation.ControlType]::Text
    $edit = [Windows.Automation.ControlType]::Edit
    $link = [Windows.Automation.ControlType]::Hyperlink
    $treeItem = [Windows.Automation.ControlType]::TreeItem
    Invoke-WorkbenchControl $window 'review.shui' $treeItem
    $null = Wait-Control $window '界面预览' $group
    $null = Wait-Control $window '界面夹具正文' $text
    $null = Wait-Control $window '原始数据' $text
    $null = Wait-Control $window '收到参数 第一版' $text 60
    $null = Wait-Control $window '页面登记 embedded-fixture nested' $text
    $null = Wait-Control $window '相对脚本已加载 / 相对数据已加载 / 相对样式已加载' $text
    $null = Wait-Control $window '相对图片已加载' $text
    $null = Wait-Control $window '拒绝读取工作区外的文件' $text
    $null = Wait-Control $window '编辑器状态 空 / 空' $text
    Invoke-WorkbenchControl $window '保存编辑器状态'
    $null = Wait-Control $window '编辑器状态 已保存😀 / 当前页面' $text
    Assert-EditorHtmlDownload $window (Join-Path $workspace 'embedded-export.bin')
    Invoke-WorkbenchControl $window '当前计数 0'
    $null = Wait-Control $window '当前计数 1' $button
    Invoke-WorkbenchControl $window '第二版'
    $null = Wait-Control $window '收到参数 第二版' $text
    $null = Wait-Control $window '当前计数 1' $button
    Invoke-WorkbenchControl $window '运行编辑器桥'
    $null = Wait-Control $window '内嵌工具已执行' $text 100
    if ([IO.File]::ReadAllText((Join-Path $workspace 'nested/embedded-result.txt')) -cne '第二版:one') {
      throw 'The embedded editor did not write through the scoped filesystem bridge.'
    }
    [IO.File]::WriteAllText((Join-Path $workspace 'nested/watched.txt'), 'watch proof')
    $null = Wait-Control $window '收到范围内文件变化' $text
    Invoke-WorkbenchControl $window '内层 IUI 按钮'
    $null = Wait-Control $window '内层 IUI 已回调' $text
    Invoke-WorkbenchControl $window '绑定代码预览'
    $null = Wait-Control $window 'check.txt •' ([Windows.Automation.ControlType]::TabItem)
    $boundCode = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    if ($boundCode.Current.Value -cne '内嵌绑定内容') { throw 'The embedded editor did not update the native code buffer.' }
    Invoke-WorkbenchControl $window 'review.shui' $treeItem
    $null = Wait-Control $window '收到绑定内容' $text
    Invoke-WorkbenchControl $window 'check.txt •' ([Windows.Automation.ControlType]::TabItem)
    (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('nested file')
    $null = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window 'review.shui' $treeItem
    Invoke-WorkbenchControl $window '确认夹具'
    $null = Wait-Control $window '已记录选择，未绑定原会话' $text
    $state = Get-Content -LiteralPath $iuiStatePath -Raw | ConvertFrom-Json
    if ($state.schema -ne 'superhigh.ui-state.v1' -or $state.values.version -ne '第二版' -or $state.actions.Count -ne 1) {
      throw 'The embedded document did not save the selected value and action.'
    }
    Invoke-WorkbenchControl $window '源码'
    $source = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    if ($source.Current.Value.TrimEnd() -cne $iuiSource.TrimEnd()) { throw 'The preview did not return to the original source.' }
    Invoke-WorkbenchControl $window '界面预览'
    $null = Wait-Control $window '确认夹具' $button
    [IO.File]::WriteAllText($iuiDataPath, '{"state":"更新后的数据"}')
    $null = Wait-Control $window '更新后的数据' $text
    [IO.File]::WriteAllText($iuiSourcePath, $iuiSource.Replace('界面夹具正文', '外部更新后的正文'))
    $null = Wait-Control $window '外部更新后的正文' $text
    Invoke-WorkbenchControl $window '打开夹具记录' $link
    $null = Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::TabItem)
    $null = Wait-Control $window '代码编辑器' $edit
    Invoke-WorkbenchControl $window 'Claude'
    $draftInput = Wait-Control $window '会话草稿' $edit 150
    $value = [Windows.Automation.ValuePattern]::Pattern
    $draftInput.GetCurrentPattern($value).SetValue('原有草稿  ')
    [IO.File]::WriteAllText((Join-Path $workspace 'request-open.txt'), 'ready')
    $openProof = Join-Path $workspace 'open-result.json'
    for ($attempt = 0; $attempt -lt 160 -and -not (Test-Path -LiteralPath $openProof); $attempt++) {
      Start-Sleep -Milliseconds 125
    }
    if (-not (Test-Path -LiteralPath $openProof)) { throw 'The offline Agent did not call files open.' }
    $opened = Get-Content -LiteralPath $openProof -Raw | ConvertFrom-Json
    if ($opened.endpoint -cne (Join-Path $terminalData 'cache/files-control.json')) {
      throw 'The Agent did not inherit the file endpoint for the isolated GPUI data directory.'
    }
    if ($opened.code -ne 0 -or
        (Split-Path -Leaf ($opened.output | ConvertFrom-Json).path) -ne 'review.shui') {
      throw "The IUI CLI request failed: $($opened.error)"
    }
    $draftFile = Join-Path $terminalData "terminal-drafts/$($opened.session).json"
    if ($MobilePreviews) {
      Check-MobilePreviews $window $draftFile
      [pscustomobject]@{ Pid=$gpui.Id; MobileHtml='passed'; MobileIui='passed'; Scope='passed'; Exe=$exePath }
      return
    }
    Write-Verbose 'Reorder the IUI with real pointer input, then drag a source reference to the CLI.'
    Invoke-WorkbenchControl $window 'drag.shui' $treeItem
    $row = Wait-Control $window '拖拽甲' $text 80
    Invoke-IuiPointerDrag $window '拖拽乙' $row 0.2
    $expectedReorder = $iuiDragSource.Replace('[a, b]', '[b, a]')
    for ($attempt = 0; $attempt -lt 50 -and [IO.File]::ReadAllText($iuiDragPath) -cne $expectedReorder; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ([IO.File]::ReadAllText($iuiDragPath) -cne $expectedReorder -or [IO.File]::ReadAllBytes($iuiDragPath)[0] -ne 239) {
      $textType = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $text)
      $labels = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $textType) | ForEach-Object { $_.Current.Name }
      throw "The physical IUI drag did not reorder the encoded source. Source=$([IO.File]::ReadAllText($iuiDragPath) | ConvertTo-Json -Compress). FirstByte=$([IO.File]::ReadAllBytes($iuiDragPath)[0]). Text=$($labels -join ', ')."
    }
    Wait-IuiRowOrder $window '拖拽乙' '拖拽甲'
    $reference = @("查看界面组件 $($iuiDragPath.Replace('\','/')) 语句 a（第 2 行）:", '```', 'a = Text("拖拽甲")', '```') -join "`n"
    foreach ($mode in @('work', 'chat')) {
      $destination = if ($mode -eq 'work') {
        Wait-Control $window 'CLI 终端' $group
      } else {
        Invoke-WorkbenchControl $window '聊天模式'
        $null = Wait-Control $window '聊天工作区' $group
        if (-not (Get-Control $window '代码预览' $group)) { Invoke-WorkbenchControl $window '代码与文件' }
        Wait-IuiRowOrder $window '拖拽乙' '拖拽甲'
        Wait-Control $window '会话草稿' $edit
      }
      Invoke-IuiPointerDrag $window '拖拽甲' $destination -CliHint
      for ($attempt = 0; $attempt -lt 50; $attempt++) {
        $dragDraft = (Get-Content -LiteralPath $draftFile -Raw | ConvertFrom-Json).text
        if ($dragDraft -ceq "原有草稿  `n$reference") { break }
        Start-Sleep -Milliseconds 100
      }
      if ($dragDraft -cne "原有草稿  `n$reference") { throw "Dropping the IUI grip in $mode did not append the original component reference. Draft: $dragDraft" }
      if (Test-Path -LiteralPath (Join-Path $workspace 'iui-input.txt')) { throw 'Dragging the source reference sent it to the Agent.' }
      (Wait-Control $window '会话草稿' $edit).GetCurrentPattern($value).SetValue('原有草稿  ')
    }
    Invoke-WorkbenchControl $window '切换到工作模式'
    Invoke-WorkbenchControl $window 'review.shui' $treeItem
    $null = Wait-Control $window '外部更新后的正文' $text
    Write-Verbose 'Open the standalone IUI with a bound Agent.'
    Invoke-WorkbenchControl $window '打开独立编辑器窗口'
    $standalone = Wait-IuiEditorWindow $gpui
    $tabType = [Windows.Automation.ControlType]::TabItem
    $null = Wait-Control $standalone 'review.shui' $tabType
    $null = Wait-Control $standalone '外部更新后的正文' $text 80
    $null = Wait-Control $standalone '收到参数 第二版' $text 80
    Invoke-WorkbenchControl $standalone '第一版'
    $null = Wait-Control $standalone '收到参数 第一版' $text
    $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
    $null = Wait-Control $window '收到参数 第一版' $text 80
    Invoke-WorkbenchControl $window '第二版'
    $null = Wait-Control $window '收到参数 第二版' $text
    Invoke-WorkbenchControl $window '打开独立编辑器窗口'
    $null = Wait-Control $standalone '收到参数 第二版' $text
    Invoke-WorkbenchControl $window '源码'
    $liveSource = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value)
    $diskSource = [IO.File]::ReadAllText($iuiSourcePath)
    $liveSource.SetValue($diskSource.Replace('外部更新后的正文', '主窗口尚未保存的正文'))
    $null = Wait-Control $standalone '主窗口尚未保存的正文' $text
    if ([IO.File]::ReadAllText($iuiSourcePath) -cne $diskSource) { throw 'Following the dirty source saved it prematurely.' }
    $liveSource.SetValue($diskSource)
    $null = Wait-Control $standalone '外部更新后的正文' $text
    Invoke-WorkbenchControl $window '界面预览'
    $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
    Invoke-WorkbenchControl $window '文件'
    Invoke-WorkbenchControl $window '独立夹具工作区' ([Windows.Automation.ControlType]::MenuItem)
    $null = Wait-Control $window '独立夹具工作区' $tabType
    Wait-ControlGone $window 'review.shui' $tabType
    $null = [GpuiWorkbenchInput]::SetForegroundWindow($standalone.Current.NativeWindowHandle)
    Invoke-WorkbenchControl $standalone '确认夹具'
    $null = Wait-Control $standalone '已填入原会话草稿' $text
    $saved = (Get-Content -LiteralPath $draftFile -Raw | ConvertFrom-Json).text
    if (!$saved.StartsWith("原有草稿  `n确认夹具") -or !$saved.Contains('第二版')) {
      throw 'The bound action did not append to the existing draft verbatim.'
    }
    # Let the other WebView read the state revision written by the standalone editor.
    $null = [GpuiWorkbenchInput]::SetForegroundWindow($handle)
    Invoke-WorkbenchControl $window '工作区'
    $null = Wait-Control $window '外部更新后的正文' $text
    Start-Sleep -Milliseconds 650
    Invoke-WorkbenchControl $window '确认夹具'
    $null = Wait-Control $window '该选择已填入草稿' $text
    if ((Get-Content -LiteralPath $draftFile -Raw | ConvertFrom-Json).text -cne $saved -or
        (Test-Path -LiteralPath (Join-Path $workspace 'iui-input.txt'))) {
      throw 'A duplicate changed the draft or the IUI action was sent to the Agent.'
    }
    Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
    $workerState = Join-Path $terminalData "agent-hosts/$($opened.session)/state.json"
    $workerPid = (Get-Content -LiteralPath $workerState -Raw | ConvertFrom-Json).process.pid
    @'
import json, pathlib, runpy, sys

protocol = runpy.run_path(sys.argv[1])
record = json.loads(pathlib.Path(sys.argv[2]).read_bytes())
pid = record["process"]["pid"]
assert protocol["identity"](pid) == record["process"]
protocol["rpc"](record, "terminate")
protocol["wait_for"](lambda: protocol["identity"](pid) != record["process"], 15)
'@ | python - (Join-Path $root 'scripts/check-agent-host.py') $workerState
    if ($LASTEXITCODE -ne 0) { throw 'The offline IUI Agent did not exit.' }
    Wait-ControlGone $window '终止终端' $button
    Invoke-WorkbenchControl $window '确认夹具'
    $null = Wait-Control $window '原会话已结束，未填入草稿' $text
    $null = $gpui.CloseMainWindow()
    if (-not $gpui.WaitForExit(5000)) { throw 'The IUI workbench did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Invoke-WorkbenchControl $window 'review.shui' $treeItem
    $null = Wait-Control $window '编辑器状态 已保存😀 / 空' $text
    $null = Wait-Control $window '第二版' $text
    Invoke-WorkbenchControl $window '确认夹具'
    $null = Wait-Control $window '已记录选择，未绑定原会话' $text
    if ((Get-Content -LiteralPath $draftFile -Raw | ConvertFrom-Json).text -cne $saved) {
      throw 'Closing or restarting the Agent redirected the IUI result.'
    }
    Invoke-WorkbenchControl $window '打开独立编辑器窗口'
    Write-Verbose 'Reopen the standalone IUI after restarting the main application.'
    $standalone = Wait-IuiEditorWindow $gpui
    $null = Wait-Control $standalone 'review.shui' $tabType
    $null = Wait-Control $standalone '外部更新后的正文' $text 80
    $null = Wait-Control $standalone '编辑器状态 已保存😀 / 空' $text
    Assert-EditorHtmlDownload $standalone (Join-Path $workspace 'standalone-embedded-export.bin')
    Invoke-WorkbenchControl $standalone '绑定代码预览'
    $standaloneCode = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value)
    $null = Wait-Control $standalone '收到绑定内容' $text
    if ($standaloneCode.Current.Value -cne '内嵌绑定内容') { throw 'The editor nested in a standalone IUI did not update the code buffer.' }
    $standaloneCode.SetValue('nested file')
    Invoke-WorkbenchControl $standalone '关闭标签 review.shui'
    Wait-ControlGone $standalone 'review.shui' $tabType
    $null = Wait-Control $window 'review.shui' $tabType
    Invoke-WorkbenchControl $window '文件'
    Invoke-WorkbenchControl $window '关闭当前标签' ([Windows.Automation.ControlType]::MenuItem)
    Wait-ControlGone $window 'review.shui' $tabType
    Write-Verbose 'Reopen the source and verify it gets a fresh standalone tab.'
    Invoke-WorkbenchControl $window 'review.shui' $treeItem
    $null = Wait-Control $standalone 'review.shui' $tabType
    $null = Wait-Control $standalone '编辑器内容' $group
    Invoke-WorkbenchControl $window '打开独立编辑器窗口'
    Invoke-WorkbenchControl $standalone 'review.shui'
    $null = Wait-Control $standalone '外部更新后的正文' $text 80
    $standaloneHandle = [IntPtr]$standalone.Current.NativeWindowHandle
    Send-FocusedEditorKey $standalone (Wait-Control $standalone '外部更新后的正文' $text) 0x70
    $null = Wait-Control $standalone '文件资源管理器' $group
    [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
    Wait-ControlGone $standalone '文件资源管理器' $group
    Send-FocusedEditorKey $standalone (Wait-Control $standalone '外部更新后的正文' $text) 0x73
    $null = Wait-Control $standalone '编辑器选择' $group
    Invoke-WorkbenchControl $standalone 'embedded-fixture'
    $null = Wait-Control $standalone '页面登记 embedded-fixture nested' $text
    $null = Wait-Control $standalone '相对脚本已加载 / 相对数据已加载 / 相对样式已加载' $text
    $null = Wait-Control $standalone '相对图片已加载' $text
    $null = Wait-Control $standalone '拒绝读取工作区外的文件' $text
    [IO.File]::WriteAllText((Join-Path $workspace 'nested/watched.txt'), 'standalone watch proof')
    $null = Wait-Control $standalone '收到范围内文件变化' $text
    $null = Wait-Control $standalone '编辑器状态 已保存😀 / 空' $text
    Assert-EditorHtmlDownload $standalone (Join-Path $workspace 'standalone-editor-export.bin')
    Invoke-WorkbenchControl $standalone '打开相对文件' $link
    $linked = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value)
    if ($linked.Current.Value.Trim() -cne 'one') { throw 'The standalone editor link did not open the relative file.' }
    Write-Verbose 'Open the standalone file tree from WebView focus and verify the wide and narrow layouts.'
    Send-FocusedEditorKey $standalone (Wait-Control $standalone '页面登记 embedded-fixture nested' $text) 0x70
    Assert-StandaloneExplorerLayout $standalone $false
    Click-Control (Wait-Control $standalone 'nested' $treeItem) $standaloneHandle
    $null = Wait-Control $standalone 'check.txt' $treeItem
    [IO.File]::WriteAllText((Join-Path $workspace 'nested/standalone-file.txt'), 'opened from the standalone tree')
    Invoke-WorkbenchControl $standalone '刷新资源管理器'
    Invoke-WorkbenchControl $standalone 'standalone-file.txt' $treeItem
    $selectedFile = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern($value)
    if ($selectedFile.Current.Value -cne 'opened from the standalone tree') { throw 'The standalone file tree did not open its selected file.' }
    $selectedFile.SetValue('saved from the standalone tree')
    Invoke-WorkbenchControl $standalone 'check.txt' $treeItem
    $null = Wait-Control $standalone '请先保存当前代码预览的修改' $text
    if ($selectedFile.Current.Value -cne 'saved from the standalone tree') { throw 'Switching files discarded the current edit.' }
    Invoke-WorkbenchControl $standalone '保存'
    $selectedPath = Join-Path $workspace 'nested/standalone-file.txt'
    for ($attempt = 0; $attempt -lt 30 -and [IO.File]::ReadAllText($selectedPath) -cne 'saved from the standalone tree'; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ([IO.File]::ReadAllText($selectedPath) -cne 'saved from the standalone tree') {
      throw "The standalone editor did not save the selected file. Contents=$([IO.File]::ReadAllText($selectedPath))."
    }
    Invoke-WorkbenchControl $standalone '收起所有文件夹'
    Wait-ControlGone $standalone 'standalone-file.txt' $treeItem
    Click-Control (Wait-Control $standalone 'nested' $treeItem) $standaloneHandle
    if ([GpuiWorkbenchInput]::IsZoomed($standaloneHandle)) {
      Invoke-WorkbenchControl $standalone '最大化或还原'
      for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::IsZoomed($standaloneHandle); $attempt++) {
        Start-Sleep -Milliseconds 100
      }
      if ([GpuiWorkbenchInput]::IsZoomed($standaloneHandle)) { throw 'The standalone editor did not restore from maximized state.' }
    }
    [GpuiWorkbenchInput]::ResizeWindow($standaloneHandle, 660, 740)
    Start-Sleep -Milliseconds 400
    Assert-StandaloneExplorerLayout $standalone $true
    [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
    Wait-ControlGone $standalone '文件资源管理器' $group
    [GpuiWorkbenchInput]::PressWindowKey($standaloneHandle, 0x70, 0x3b)
    $null = Wait-Control $standalone 'standalone-file.txt' $treeItem
    [GpuiWorkbenchInput]::ResizeWindow($standaloneHandle, 1200, 800)
    Start-Sleep -Milliseconds 400
    Assert-StandaloneExplorerLayout $standalone $false
    Invoke-WorkbenchControl $standalone '绑定代码预览'
    $standaloneCode = (Wait-Control $standalone '代码编辑器' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $null = Wait-Control $standalone '收到绑定内容' $text
    if ($standaloneCode.Current.Value -cne '内嵌绑定内容') { throw 'The shared bridge did not update the separate editor code buffer.' }
    $standaloneCode.SetValue('nested file')
    Invoke-WorkbenchControl $standalone '关闭编辑器窗口'
    $null = Wait-Control $window 'review.shui' ([Windows.Automation.ControlType]::TabItem)
    [pscustomobject]@{ Pid = $gpui.Id; HostPid = $workerPid; Iui = 'passed'; StandaloneIui = 'passed'; StandaloneExplorer = 'passed'; EmbeddedEditor = 'passed'; EditorResources = 'passed'; EditorStorage = 'passed'; EditorDownloads = 'passed'; State = 'passed'; Reload = 'passed'; DraftBinding = 'passed'; Reopen = 'passed'; PointerDrag = 'passed'; Exe = $exePath }
    return
  }
  if ($Files) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $edit = [Windows.Automation.ControlType]::Edit
    $value = [Windows.Automation.ValuePattern]::Pattern
    Invoke-WorkbenchControl $window '文件管理器'
    $surface = (Wait-Control $window '文件管理器' $group).Current.BoundingRectangle
    $tree = (Wait-Control $window '文件资源管理器' $group).Current.BoundingRectangle
    $grid = (Wait-Control $window '文件网格' $group).Current.BoundingRectangle
    $preview = (Wait-Control $window '代码预览' $group).Current.BoundingRectangle
    $choose = (Wait-Control $window '选择目录' $button).Current.BoundingRectangle
    $rail = (Wait-Control $window '活动栏' $group).Current.BoundingRectangle
    $scale = $rail.Width / 44
    if ($tree.Left -lt $surface.Left -or $tree.Right -ge $grid.Left -or
        [Math]::Abs($grid.Right - $preview.Left) -gt 2 * $scale -or
        [Math]::Abs($grid.Width / ($grid.Width + $preview.Width) - 0.425) -gt 0.01 -or
        [Math]::Abs($choose.Width / $scale - 24) -gt 1.5 -or
        [Math]::Abs($grid.Top - $tree.Top - 30 * $scale) -gt 2 * $scale) {
      throw "Unexpected file manager layout. Surface=$surface Tree=$tree Grid=$grid Preview=$preview"
    }
    Wait-ControlGone $window 'CLI 终端' $group
    $image = [Windows.Automation.ControlType]::Image
    $null = Wait-Control $window 'silent.webm 缩略图' $image 60
    if ([GpuiWorkbenchInput]::NativeVideoWindow($handle) -ne [IntPtr]::Zero) {
      throw 'A video thumbnail started a native playback window.'
    }
    Invoke-WorkbenchControl $window '选择目录'
    Wait-FixturePickerEntry $window 'disposable'
    Select-TestWorkspaceFolder $window (Join-Path $workspace 'nested')
    $null = Wait-Control $window 'check.txt' $button
    $null = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TreeItem)
    Invoke-WorkbenchControl $window '导入文件到当前目录'
    Wait-FixturePickerEntry $window '选择 文件.txt'
    Select-TestWorkspaceFolder $window '"check.txt" "选择 文件.txt"' -FilePicker
    foreach ($name in @('check.txt', '选择 文件.txt')) {
      $copyName = [IO.Path]::GetFileNameWithoutExtension($name) + '_copy1.txt'
      $null = Wait-Control $window $copyName $button
      $source = Join-Path $workspace "nested/$name"
      $imported = Join-Path $workspace "nested/$copyName"
      if ((Get-FileHash -LiteralPath $source).Hash -ne (Get-FileHash -LiteralPath $imported).Hash) {
        throw 'The file picker did not import the selected file into the active directory.'
      }
    }
    [IO.File]::WriteAllText((Join-Path $workspace 'nested/refresh-fixture.txt'), 'external change')
    $repaired = Join-Path $workspace 'nested/repair.webm'
    $null = Wait-Control $window 'repair.webm' $button
    Wait-ControlGone $window 'repair.webm 缩略图' $image
    [IO.File]::Copy((Join-Path $workspace 'silent.webm'), $repaired, $true)
    Invoke-WorkbenchControl $window '刷新'
    $null = Wait-Control $window 'refresh-fixture.txt' $button
    $null = Wait-Control $window 'refresh-fixture.txt' ([Windows.Automation.ControlType]::TreeItem)
    $null = Wait-Control $window 'repair.webm 缩略图' $image 60
    [IO.File]::WriteAllText($repaired, 'corrupt after successful decoding')
    Invoke-WorkbenchControl $window '刷新'
    Wait-ControlGone $window 'repair.webm 缩略图' $image
    $null = Wait-Control $window 'repair.webm' $button
    Invoke-WorkbenchControl $window '上一级'
    Invoke-WorkbenchControl $window 'notes.txt'
    $editor = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($value)
    if ($editor.Current.Value.Trim() -ne 'one') { throw 'The grid did not open the fixture in the existing editor.' }
    Assert-Foreground $handle
    [Windows.Forms.SendKeys]::SendWait('^a')
    $null = Wait-Control $window '取消选择 first.png' $button
    [GpuiWorkbenchInput]::PressWindowKey($handle, 0x1B, 0x01)
    $null = Wait-Control $window '选择 first.png' $button
    Invoke-WorkbenchControl $window 'notes.txt'
    $null = Wait-Control $window '复制选中项' $button -Enabled
    Invoke-WorkbenchControl $window '复制选中项'
    $null = Wait-Control $window '粘贴到当前目录' $button -Enabled
    Invoke-WorkbenchControl $window '粘贴到当前目录'
    $copy = Join-Path $workspace 'notes_copy1.txt'
    $null = Wait-Control $window 'notes_copy1.txt' $button
    if ((Get-FileHash -LiteralPath $copy).Hash -ne (Get-FileHash -LiteralPath $notes).Hash) { throw 'File manager copy differed from the source.' }
    Invoke-WorkbenchControl $window 'notes_copy1.txt'
    $null = Wait-Control $window '取消选择 notes_copy1.txt' $button
    Invoke-WorkbenchControl $window '删除选中项'
    Invoke-WorkbenchControl $window '取消'
    Wait-ControlGone $window '删除' $button
    if (-not (Test-Path -LiteralPath $copy)) { throw 'Cancelling file deletion changed the fixture.' }
    Invoke-WorkbenchControl $window '剪切选中项'
    Invoke-WorkbenchControl $window 'nested'
    $null = Wait-Control $window 'check.txt' $button
    Invoke-WorkbenchControl $window '粘贴到当前目录'
    $null = Wait-Control $window 'notes_copy1.txt' $button
    $moved = Join-Path $workspace 'nested/notes_copy1.txt'
    if ((Test-Path -LiteralPath $copy) -or -not (Test-Path -LiteralPath $moved)) { throw 'File manager cut and paste did not move the fixture.' }
    Invoke-WorkbenchControl $window '上一级'
    Invoke-WorkbenchControl $window '选择 disposable'
    $null = Wait-Control $window '取消选择 disposable' $button
    Invoke-WorkbenchControl $window '删除选中项'
    $confirmation = (Wait-Control $window '输入删除确认' $edit).GetCurrentPattern($value)
    Invoke-WorkbenchControl $window '删除'
    if (-not (Test-Path -LiteralPath (Join-Path $workspace 'disposable'))) { throw 'Folder deletion bypassed the typed confirmation.' }
    $confirmation.SetValue('删除')
    Invoke-WorkbenchControl $window '删除'
    Wait-ControlGone $window 'disposable' $button
    if (Test-Path -LiteralPath (Join-Path $workspace 'disposable')) { throw 'Confirmed folder deletion did not reach the fixture on disk.' }
    Wait-ControlGone $window '删除' $button
    Start-Sleep -Milliseconds 250
    Invoke-WorkbenchControl $window 'first.png'
    $null = Wait-Control $window '媒体预览' $group
    Wait-GalleryName $window 'first.png'
    Invoke-WorkbenchControl $window '下一张'
    if ($Media) {
      Wait-GalleryName $window 'pixel.png'
      Invoke-WorkbenchControl $window '下一张'
    }
    Wait-GalleryName $window 'second.png'
    Invoke-WorkbenchControl $window '放大'
    $null = Wait-Control $window '缩放 125%，重置缩放' $button
    Invoke-WorkbenchControl $window '缩放 125%，重置缩放'
    $null = Wait-Control $window '缩放 100%，重置缩放' $button
    $stage = (Wait-Control $window '媒体画面' $group).Current.BoundingRectangle
    $picture = Wait-Control $window '当前图片' $group
    $origin = $picture.Current.BoundingRectangle
    [GpuiWorkbenchInput]::DragWindow($handle, $stage.X + $stage.Width / 2, $stage.Y + $stage.Height / 2, 48)
    for ($attempt = 0; $attempt -lt 25 -and $picture.Current.BoundingRectangle.Left -lt $origin.Left + 20; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ($picture.Current.BoundingRectangle.Left -lt $origin.Left + 20) { throw 'Dragging an image did not move it within the media stage.' }
    [GpuiWorkbenchInput]::ScrollWindow($handle, $stage.X + $stage.Width / 2, $stage.Y + $stage.Height / 2, 120)
    $null = Wait-Control $window '缩放 110%，重置缩放' $button
    Invoke-WorkbenchControl $window '下一张'
    Wait-GalleryName $window 'silent.webm'
    $child = Wait-NativeVideoWindow $window
    $range = (Wait-Control $window '播放进度' ([Windows.Automation.ControlType]::Slider) -Enabled).GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern)
    for ($attempt = 0; $attempt -lt 30 -and $range.Current.Value -lt 0.25; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ($range.Current.Value -lt 0.25) { throw 'The gallery video did not start automatically.' }
    Invoke-WorkbenchControl $window '放大'
    $null = Wait-Control $window '缩放 125%，重置缩放' $button
    if ((Wait-NativeVideoWindow $window) -ne $child) { throw 'Zooming replaced the active native video surface.' }
    Invoke-WorkbenchControl $window '下一张'
    Wait-GalleryName $window 'first.png'
    Assert-NativeVideoClosed $child
    $null = Wait-Control $window '缩放 100%，重置缩放' $button
    Invoke-WorkbenchControl $window '上一张'
    $child = Wait-NativeVideoWindow $window
    Invoke-WorkbenchControl $window '关闭媒体预览'
    Wait-ControlGone $window '媒体预览' $group
    Assert-NativeVideoClosed $child
    $savedClipboard = [Windows.Forms.Clipboard]::GetDataObject()
    $clipboardSequence = $null
    $replacement = [Drawing.Bitmap]::new(11, 9)
    $photo = Join-Path $workspace 'first.png'
    $priorPhoto = (Get-FileHash -LiteralPath $photo).Hash
    try {
      $replacement.SetPixel(0, 0, [Drawing.Color]::DarkCyan)
      [Windows.Forms.Clipboard]::SetImage($replacement)
      $clipboardSequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
      $null = Wait-Control $window '用剪贴板图片覆盖选中图片' $button -Enabled
      Invoke-WorkbenchControl $window '用剪贴板图片覆盖选中图片'
      for ($attempt = 0; $attempt -lt 35 -and (Get-FileHash -LiteralPath $photo).Hash -eq $priorPhoto; $attempt++) {
        Start-Sleep -Milliseconds 100
      }
      $replaced = [Drawing.Bitmap]::new($photo)
      try {
        if ($replaced.Width -ne 11 -or $replaced.Height -ne 9) { throw 'The selected fixture image was not replaced from the clipboard.' }
      } finally { $replaced.Dispose() }
    } finally {
      $replacement.Dispose()
      if ($null -ne $clipboardSequence -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $clipboardSequence) {
        if ($savedClipboard) { [Windows.Forms.Clipboard]::SetDataObject($savedClipboard, $true) }
        else { [Windows.Forms.Clipboard]::Clear() }
      }
    }
    $query = (Wait-Control $window '搜索当前项目文件' $edit).GetCurrentPattern($value)
    $query.SetValue('notes_copy1')
    Invoke-WorkbenchControl $window 'nested/notes_copy1.txt'
    $null = Wait-Control $window 'notes_copy1.txt' ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window '切回工作区'
    $null = Wait-Control $window 'CLI 终端' $group
    $null = Wait-Control $window 'notes_copy1.txt' ([Windows.Automation.ControlType]::TabItem)
    Wait-ControlGone $window '文件网格' $group
    [pscustomobject]@{ Pid = $gpui.Id; FileManager = 'passed'; ContextualPickers = 'passed'; RefreshTree = 'passed'; FileOperations = 'passed'; VideoThumbnails = 'passed'; Media = 'passed'; Exe = $exePath }
    return
  }
  if ($ScriptTools) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $tab = [Windows.Automation.ControlType]::TabItem
    $link = [Windows.Automation.ControlType]::Hyperlink
    Invoke-WorkbenchControl $window '脚本工具'
    $null = Wait-Control $window '脚本工具箱' $group
    $list = (Wait-Control $window '已登记脚本' $group).Current.BoundingRectangle
    $extension = (Wait-Control $window '脚本扩展界面' $group).Current.BoundingRectangle
    if ($extension.Left -lt $list.Right) { throw 'The tool extension did not appear to the right of the list.' }
    $null = Wait-Control $window '项目流式夹具' $button
    Wait-ControlGone $window '全局夹具' $button
    Invoke-WorkbenchControl $window '执行流式夹具'
    $null = Wait-Control $window 'nested/check.txt:2:3' $link 80
    Invoke-WorkbenchControl $window 'nested/check.txt:2:3' $link
    $null = Wait-Control $window 'check.txt' $tab
    $codeEditor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
    $codeValue = $codeEditor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $originalCode = $codeValue.Current.Value
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      if ($codeValue.Current.Value.Replace("`r", '') -ceq "first line`nse定位cond line") { break }
      Start-Sleep -Milliseconds 100
    }
    if ($attempt -eq 20) { throw 'The result link did not move the native code caret to line 2, column 3.' }
    $codeValue.SetValue($originalCode)
    $null = Wait-Control $window 'check.txt' $tab
    $proof = Get-Content -LiteralPath (Join-Path $workspace 'script-tool-proof.txt') -Encoding utf8
    if ($proof[0] -cne '中文 x=y' -or $proof[1].Replace('\','/') -ne $workspace.Replace('\','/')) {
      throw 'The native tool did not run in the selected workspace with its original Unicode argument.'
    }
    Invoke-WorkbenchControl $window '全部'
    $null = Wait-Control $window '全局夹具' $button
    $null = Wait-Control $window 'nested/check.txt:2:3' $link
    Invoke-WorkbenchControl $window '全局'
    $null = Wait-Control $window '全局夹具' $button
    $null = Wait-Control $window '全局扩展已加载' $button
    Wait-ControlGone $window '项目流式夹具' $button
    $firstPid = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (-not $gpui.WaitForExit(6000)) { throw 'The first GPUI toolbox fixture did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Invoke-WorkbenchControl $window '脚本工具'
    $null = Wait-Control $window '全局扩展已加载' $button
    Wait-ControlGone $window '项目流式夹具' $button
    Invoke-WorkbenchControl $window '关闭脚本工具箱'
    Wait-ControlGone $window '脚本工具箱' $group
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '插件' $tab
    $null = Wait-Control $window 'Skill 脚本使用统计' $group
    $null = Wait-Control $window '累计调用 2 次' $group 100
    $null = Wait-Control $window '脚本活跃度 · 每日' $group
    $null = Wait-Control $window '每日脚本调用折线图' ([Windows.Automation.ControlType]::Image)
    $null = Wait-Control $window '脚本调用占比环形图' ([Windows.Automation.ControlType]::Image)
    $entries = $window.FindAll([Windows.Automation.TreeScope]::Descendants,
        [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $group)) |
      ForEach-Object { $_.Current.Name }
    if (!($entries -match '^000-gpui-usage-fixture/scripts/probe\.py · 2 次 · .*Codex 1 · 脚本工具 1$') -or
        !($entries -match '^000-gpui-usage-fixture/scripts/idle\.py · 0 次 · 从未调用')) {
      $fixtureRows = $entries -match '^000-gpui-usage-fixture/'
      throw "The script ranking lost the usage source or unused script. Fixture rows: $($fixtureRows -join ' / ')"
    }
    Invoke-WorkbenchControl $window '每周'
    $null = Wait-Control $window '脚本活跃度 · 每周' $group
    Invoke-WorkbenchControl $window '近 30 日'
    Invoke-WorkbenchControl $window '刷新脚本统计'
    $null = Wait-Control $window '刷新脚本统计' $button 100 -Enabled
    $null = Wait-Control $window '累计调用 2 次' $group
    [pscustomobject]@{ FirstPid = $firstPid; Pid = $gpui.Id; ScriptTools = 'passed'; Streaming = 'passed'; Reopen = 'passed'; SkillUsage = 'passed'; Exe = $exePath }
    return
  }
  if ($Memo) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $edit = [Windows.Automation.ControlType]::Edit
    $menuItem = [Windows.Automation.ControlType]::MenuItem
    $value = [Windows.Automation.ValuePattern]::Pattern
    Invoke-WorkbenchControl $window '备忘录'
    $memoBounds = (Wait-Control $window '备忘录' $group).Current.BoundingRectangle
    $left = (Wait-Control $window '备忘录分类' $group).Current.BoundingRectangle
    $right = (Wait-Control $window '备忘录列表' $group).Current.BoundingRectangle
    if ($left.Left -lt $memoBounds.Left -or $right.Right -gt $memoBounds.Right -or
        $left.Right -ge $right.Left -or [Math]::Abs($left.Top - $right.Top) -gt 2) {
      throw 'The memo window did not place category, editor, and note list in the original order.'
    }
    $title = (Wait-Control $window '备忘录标题' $edit).GetCurrentPattern($value)
    $body = (Wait-Control $window '备忘录正文' $edit).GetCurrentPattern($value)
    if ($title.Current.Value -cne '原版备忘录' -or $body.Current.Value -cne '## 旧版正文') {
      throw 'The native memo did not restore the original selected record.'
    }
    Invoke-WorkbenchControl $window '预览'
    $null = Wait-Control $window '返回编辑模式' $button
    Wait-ControlGone $window '备忘录正文' $edit
    Invoke-WorkbenchControl $window '返回编辑模式'
    $body = (Wait-Control $window '备忘录正文' $edit).GetCurrentPattern($value)
    $title = (Wait-Control $window '备忘录标题' $edit).GetCurrentPattern($value)
    $title.SetValue('GPUI 更新标题')
    $body.SetValue("## GPUI 正文`n保留旧附件")
    Invoke-WorkbenchControl $window '关闭备忘录'
    Wait-ControlGone $window '备忘录' $group
    Invoke-WorkbenchControl $window '备忘录'
    $null = Wait-Control $window 'GPUI 更新标题' $button
    Invoke-WorkbenchControl $window '全部'
    $memoSearch = (Wait-Control $window '搜索备忘录' $edit).GetCurrentPattern($value)
    $memoSearch.SetValue('unique-memo-query')
    $null = Wait-Control $window '其他备忘录' $button
    Wait-ControlGone $window 'GPUI 更新标题' $button
    Invoke-WorkbenchControl $window '日期'
    Invoke-WorkbenchControl $window '近7天' $menuItem
    Wait-ControlGone $window '其他备忘录' $button
    Invoke-WorkbenchControl $window '近7天'
    Invoke-WorkbenchControl $window '清除日期筛选' $menuItem
    $null = Wait-Control $window '其他备忘录' $button
    $memoSearch.SetValue('')
    $category = (Wait-Control $window '新分类' $edit).GetCurrentPattern($value)
    $category.SetValue('临时分类')
    Invoke-WorkbenchControl $window '创建分类'
    $null = Wait-Control $window '临时分类' $button
    Invoke-WorkbenchControl $window '新增备忘录'
    (Wait-Control $window '备忘录标题' $edit).GetCurrentPattern($value).SetValue('临时备忘录')
    (Wait-Control $window '备忘录正文' $edit).GetCurrentPattern($value).SetValue('临时正文')
    Invoke-WorkbenchControl $window '重命名分类：临时分类'
    (Wait-Control $window '分类名称' $edit).GetCurrentPattern($value).SetValue('新分类名')
    Invoke-WorkbenchControl $window '保存'
    $null = Wait-Control $window '新分类名' $button
    $null = Wait-Control $window '临时备忘录' $button
    Invoke-WorkbenchControl $window '删除备忘录'
    Wait-ControlGone $window '临时备忘录' $button
    Invoke-WorkbenchControl $window '原版分类'
    $null = Wait-Control $window 'GPUI 更新标题' $button
    $firstPid = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (-not $gpui.WaitForExit(5000)) { throw 'The first GPUI memo fixture did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    Write-Verbose "Reopened GPUI memo process: $($gpui.Id)"
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    Invoke-WorkbenchControl $window '备忘录'
    $title = (Wait-Control $window '备忘录标题' $edit).GetCurrentPattern($value)
    $body = (Wait-Control $window '备忘录正文' $edit).GetCurrentPattern($value)
    if ($title.Current.Value -cne 'GPUI 更新标题' -or $body.Current.Value -cne "## GPUI 正文`n保留旧附件") {
      throw 'Reopening GPUI did not restore the selected memo and its edits.'
    }
    @'
import json, sqlite3, sys
with sqlite3.connect(sys.argv[1]) as db:
    title, body, attachments, category, created_at = db.execute(
        "SELECT title, content, attachments, category, created_at FROM memos WHERE id = 'legacy-memo'"
    ).fetchone()
    assert (title, body, json.loads(attachments), category, created_at) == (
        "GPUI 更新标题", "## GPUI 正文\n保留旧附件", ["kept-image.png"], "原版分类", "2020-01-01T00:00:00Z"
    )
    assert db.execute("SELECT name FROM memo_categories WHERE name = '新分类名'").fetchone()
    assert db.execute("SELECT count(*) FROM memos").fetchone()[0] == 2
    assert json.loads(db.execute("SELECT json FROM app_settings").fetchone()[0])["memoLastSelectedId"] == "legacy-memo"
'@ | python -X utf8 - $legacyDb
    if ($LASTEXITCODE -ne 0) { throw 'Memo writes did not preserve the v0.1.42 SQLite shape and attachments.' }
    [pscustomobject]@{ FirstPid = $firstPid; Pid = $gpui.Id; Memo = 'passed'; LegacyData = 'passed'; Reopen = 'passed'; Exe = $exePath }
    return
  }
  if ($PromptHistory) {
    $button = [Windows.Automation.ControlType]::Button
    $edit = [Windows.Automation.ControlType]::Edit
    $group = [Windows.Automation.ControlType]::Group
    $item = [Windows.Automation.ControlType]::ListItem
    $valuePattern = [Windows.Automation.ValuePattern]::Pattern
    $recordPath = Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory |
      ForEach-Object { Join-Path $_.FullName 'state.json' } | Select-Object -First 1
    $record = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
    $workerPid = $record.process.pid
    $draftPath = Join-Path $terminalData "terminal-drafts/$($record.session.id).json"
    $null = Wait-Control $window 'PROMPT_HISTORY_FIXTURE_READY' $group 65
    if ($TerminalSettings) {
      Check-TerminalSettings $window $settingsInstruction $terminalData
      [pscustomobject]@{ Pid = $gpui.Id; HostPid = $workerPid; TerminalSettings = 'passed'; GlobalInstructions = 'passed'; CommandTranslation = 'passed'; Exe = $exePath }
      return
    }
    if ($ComposerAttachments) {
      Invoke-WorkbenchControl $window '聊天模式'
      Check-ComposerAttachments $window $handle $workspace $draftPath $notes
      [pscustomobject]@{ Pid = $gpui.Id; HostPid = $workerPid; Attachments = 'passed'; Exe = $exePath }
      return
    }
    Write-Verbose 'Verify work-mode links, selection, clipboard, raw keys and scrollback in one terminal.'
    $null = Wait-Control $window 'nested/check.txt:1:3' $group
    Start-Sleep -Milliseconds 400
    $terminalLink = (Wait-Control $window 'nested/check.txt:1:3' $group).Current.BoundingRectangle
    [GpuiWorkbenchInput]::ClickWindow($handle, $terminalLink.X + 18, $terminalLink.Y + $terminalLink.Height / 2)
    Wait-EditorText $window 'nested file'
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    Wait-EditorText $window 'ne定位sted file'
    Set-OpenEditorText $window 'nested file'
    $selectionBounds = (Wait-Control $window 'copy from pty' $group).Current.BoundingRectangle
    $selectionY = $selectionBounds.Y + $selectionBounds.Height / 2
    [GpuiWorkbenchInput]::DragWindow($handle, $selectionBounds.Left + 1, $selectionY, $selectionBounds.Height * 9)
    Invoke-WorkbenchControl $window '添加到对话框'
    $expectedDraft = "[CLI 渲染选中内容]`ncopy from pty"
    for ($attempt = 0; $attempt -lt 25; $attempt++) {
      $actualDraft = (Get-ComposerText $window).Current.Value.Replace("`r`n", "`n")
      if ($actualDraft -ceq $expectedDraft) { break }
      Start-Sleep -Milliseconds 100
    }
    if ($actualDraft -cne $expectedDraft) {
      throw "Terminal selection was not appended to the current Agent draft. Got $($actualDraft | ConvertTo-Json -Compress)."
    }
    (Get-ComposerText $window).SetValue('')
    $savedClipboard = [Windows.Forms.Clipboard]::GetDataObject()
    try {
      [GpuiWorkbenchInput]::DragWindow($handle, $selectionBounds.Left + 1, $selectionY, $selectionBounds.Height * 9)
      $null = Wait-Control $window '添加到对话框' $button
      Assert-Foreground $handle
      [Windows.Forms.SendKeys]::SendWait('^c')
      Wait-ControlGone $window '添加到对话框' $button
      if ([Windows.Forms.Clipboard]::GetText() -cne 'copy from pty') { throw 'Ctrl+C did not copy the terminal selection.' }
      [Windows.Forms.SendKeys]::SendWait('^v')
      Assert-ComposerTranscript @('copy from pty')
      [Windows.Forms.SendKeys]::SendWait('^c')
      Assert-ComposerProof 'native-menu-event.txt' 'terminal:interrupt'
    } finally {
      if ([Windows.Forms.Clipboard]::GetText() -ceq 'copy from pty') {
        if ($savedClipboard) { [Windows.Forms.Clipboard]::SetDataObject($savedClipboard, $true) }
        else { [Windows.Forms.Clipboard]::Clear() }
      }
    }
    [Windows.Forms.SendKeys]::SendWait('%{RIGHT}')
    Assert-ComposerProof 'native-menu-event.txt' 'terminal:alt-right'
    [Windows.Forms.SendKeys]::SendWait('+{HOME}')
    $null = Wait-Control $window 'terminal scrollback start' $group
    [Windows.Forms.SendKeys]::SendWait('+{END}')
    $null = Wait-Control $window 'PROMPT_HISTORY_FIXTURE_READY' $group
    Write-Verbose 'Verify workspace isolation, seven-day filtering, and legacy/native deduplication.'
    (Get-ComposerText $window).SetValue('/prompt')
    Invoke-WorkbenchControl $window '发送'
    $query = (Wait-Control $window '搜索提示词' $edit).GetCurrentPattern($valuePattern)
    $null = Wait-Control $window '真实 CLI 提示词' $item 120
    $null = Wait-Control $window '旧版保存提示词' $item
    $results = Wait-Control $window '提示词历史结果' ([Windows.Automation.ControlType]::List)
    $items = $results.FindAll([Windows.Automation.TreeScope]::Children, [Windows.Automation.Condition]::TrueCondition)
    $names = @($items | ForEach-Object { $_.Current.Name })
    if ($names.Count -ne 3 -or @($names | Where-Object { $_ -ceq '重复提示词' }).Count -ne 1) {
      throw "Prompt history did not filter and deduplicate workspace entries: $($names -join ', ')."
    }
    $query.SetValue('找不到的提示词')
    Wait-ViewMessage $window '没有匹配的提示词'
    $query.SetValue('真实 CLI')
    Wait-ControlGone $window '旧版保存提示词' $item
    Invoke-WorkbenchControl $window '真实 CLI 提示词' $item
    Wait-ControlGone $window '搜索提示词' $edit
    if ((Get-ComposerText $window).Current.Value -cne '真实 CLI 提示词' -or
        (Get-Content -LiteralPath $draftPath -Raw | ConvertFrom-Json).text -cne '真实 CLI 提示词' -or
        (Test-Path -LiteralPath (Join-Path $workspace 'composer-input.txt'))) {
      throw 'Selecting a prompt did not keep it in the unsent draft.'
    }

    (Get-ComposerText $window).SetValue('/fixture-shared')
    Invoke-WorkbenchControl $window '/fixture-shared 项目指令'
    if ((Get-ComposerText $window).Current.Value -cne '引用项目命令草稿' -or
        (Test-Path -LiteralPath (Join-Path $workspace 'composer-input.txt'))) {
      throw 'The work-mode composer did not fill the inherited command draft.'
    }

    Write-Verbose 'Verify acknowledged submission recording and prompt reuse in chat mode.'
    $message = 'GPUI本机确认发送的提示词'
    (Get-ComposerText $window).SetValue($message)
    Invoke-WorkbenchControl $window '发送'
    Assert-ComposerProof 'composer-input.txt' $message
    Assert-ComposerEmpty $window $draftPath
    Invoke-WorkbenchControl $window '聊天模式'
    $null = Wait-Control $window '聊天工作区' $group
    (Get-ComposerText $window).SetValue('/pro')
    Invoke-WorkbenchControl $window '/prompt 提示词历史'
    $null = Wait-Control $window $message $item 120
    Invoke-WorkbenchControl $window '关闭提示词历史' $button
    Wait-ControlGone $window '搜索提示词' $edit
    if ((Get-ComposerText $window).Current.Value -cne '/pro' -or (Get-FileHash -LiteralPath $legacyDb).Hash -ne $legacyDbHash) {
      throw 'Closing prompt history changed the draft or legacy database.'
    }

    Write-Verbose 'Verify registered command precedence, category filtering, and draft-only selection.'
    (Get-ComposerText $window).SetValue('/fixture')
    $null = Wait-Control $window '/fixture-shared 项目指令' $button
    Invoke-WorkbenchControl $window '全局指令'
    Wait-ControlGone $window '/fixture-review 项目指令' $button
    Invoke-WorkbenchControl $window '/fixture-global 全局指令'
    if ((Get-ComposerText $window).Current.Value -cne '全局命令草稿') { throw 'Global command did not fill the draft.' }
    (Get-ComposerText $window).SetValue('/fixture-review')
    Invoke-WorkbenchControl $window '全部'
    Invoke-WorkbenchControl $window '预览 fixture-review'
    $null = Wait-Control $window 'commands.json' ([Windows.Automation.ControlType]::TabItem)
    if ((Get-ComposerText $window).Current.Value -cne '/fixture-review') { throw 'Command source preview changed the draft.' }
    Invoke-WorkbenchControl $window '/fixture-review 项目指令'
    if ((Get-ComposerText $window).Current.Value -cne "本项目命令草稿`n保留第二行" -or
        [IO.File]::ReadAllText((Join-Path $workspace 'composer-input.txt')).Trim() -cne $message) {
      throw 'The project override did not fill the multiline draft or was sent when selected.'
    }

    Write-Verbose 'Verify Skill ordering, selection/removal and combined PTY submission.'
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '配置' ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window '全局 Skill 位置 最下面'
    Invoke-WorkbenchControl $window '最上面' ([Windows.Automation.ControlType]::MenuItem)
    $null = Wait-Control $window '全局 Skill 位置 最上面' $button
    $order = Get-Content -LiteralPath (Join-Path $terminalData 'skill-scope-order.json') -Raw | ConvertFrom-Json
    if ($order -cne 'globalFirst') { throw 'The Skill order preference was not saved.' }
    Invoke-WorkbenchControl $window '返回工作区'
    (Get-ComposerText $window).SetValue('/skill')
    $globalSkill = Wait-Control $window '/fixture-global-skill 全局 Skills' $button
    $projectSkill = Wait-Control $window '/fixture-project-skill 项目 Skills' $button
    if ($globalSkill.Current.BoundingRectangle.Y -ge $projectSkill.Current.BoundingRectangle.Y) {
      throw 'The command list did not apply the global-first order.'
    }
    Invoke-WorkbenchControl $window '预览 fixture-global-skill'
    $null = Wait-Control $window 'SKILL.md' ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window '源码'
    $skillSource = (Wait-Control $window '代码编辑器' $edit).GetCurrentPattern($valuePattern).Current.Value
    if ($skillSource -notmatch 'name: fixture-global-skill') { throw 'Skill preview did not open the global source.' }
    if ((Get-ComposerText $window).Current.Value -cne '/skill') { throw 'Global Skill preview changed the draft.' }
    Invoke-WorkbenchControl $window '/fixture-global-skill 全局 Skills'
    $null = Wait-Control $window '移除 Skill fixture-global-skill' $button
    Invoke-WorkbenchControl $window '移除 Skill fixture-global-skill'
    Wait-ControlGone $window '移除 Skill fixture-global-skill' $button
    (Get-ComposerText $window).SetValue('/fixture-project-skill')
    Invoke-WorkbenchControl $window '/fixture-project-skill 项目 Skills'
    $null = Wait-Control $window '移除 Skill fixture-project-skill' $button
    (Get-ComposerText $window).SetValue('/fixture-global-skill')
    Invoke-WorkbenchControl $window '/fixture-global-skill 全局 Skills'
    $null = Wait-Control $window '移除 Skill fixture-global-skill' $button
    $savedSkills = (Get-Content -LiteralPath $draftPath -Raw | ConvertFrom-Json).skills
    if ($savedSkills.Count -ne 2 -or $savedSkills[0].name -cne 'fixture-project-skill' -or
        $savedSkills[1].name -cne 'fixture-global-skill') {
      throw "Skills were not kept with the session draft: $($savedSkills.name -join ', ')."
    }
    $skillMessage = '提交两个离线 Skills'
    (Get-ComposerText $window).SetValue($skillMessage)
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      $savedDraft = Get-Content -LiteralPath $draftPath -Raw | ConvertFrom-Json
      if ($savedDraft.text -ceq $skillMessage) { break }
      Start-Sleep -Milliseconds 100
    }
    if ($savedDraft.text -cne $skillMessage) { throw 'The Skill message text was not saved before submission.' }
    Invoke-WorkbenchControl $window '发送'
    Assert-ComposerEmpty $window $draftPath

    Assert-ComposerTranscript @('使用fixture-project-skill、fixture-global-skill', 'fixture-project-skill/SKILL.md',
      'fixture-global-skill/SKILL.md', $skillMessage)

    Write-Verbose 'Verify the runtime Agent CLI catalog and forwarding to the isolated PTY.'
    (Get-ComposerText $window).SetValue('/fixture-native')
    Invoke-WorkbenchControl $window '/fixture-native Agent CLI'
    Assert-ComposerEmpty $window $draftPath
    Assert-ComposerTranscript @('/fixture-native')

    Write-Verbose 'Verify native model and effort screens, selection acknowledgement and draft preservation.'
    $savedMessage = '隔离模型切换前的草稿'
    (Get-ComposerText $window).SetValue($savedMessage)
    Invoke-WorkbenchControl $window '选择模型'
    $null = Wait-Control $window 'Fixture Model One' $item
    $send = Wait-Control $window '发送' $button
    if ($send.Current.IsEnabled) { throw 'Chat submission was enabled over a native menu.' }
    Invoke-WorkbenchControl $window 'Fixture Model Two' $item
    try {
      $null = Wait-Control $window 'High' $item
    } catch {
      $menuEvent = Join-Path $workspace 'native-menu-event.txt'
      if (Test-Path -LiteralPath $menuEvent) { Write-Verbose ([IO.File]::ReadAllText($menuEvent)) }
      $inputPath = Join-Path $workspace 'composer-input-transcript.txt'
      $inputStream = [IO.File]::Open($inputPath, 'Open', 'Read', 'ReadWrite')
      try {
        $position = $inputStream.Seek([Math]::Max(0, $inputStream.Length - 90), 'Begin')
        $inputReader = [IO.StreamReader]::new($inputStream, [Text.Encoding]::UTF8)
        Write-Verbose ($inputReader.ReadToEnd() | ConvertTo-Json -Compress)
      } finally { $inputStream.Dispose() }
      $elements = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition)
      $messages = @($elements | ForEach-Object { $_.Current.Name } | Where-Object { $_ -match 'CLI.*(更新|确认|变化|重试)' })
      if ($messages) { Write-Verbose ($messages -join ' | ') }
      throw
    }
    Assert-ComposerProof 'native-menu-event.txt' 'model:Fixture Model Two'
    Invoke-WorkbenchControl $window 'High' $item
    Wait-ControlGone $window 'High' $item
    Assert-ComposerProof 'native-menu-event.txt' 'effort:High'
    if ((Get-ComposerText $window).Current.Value -cne $savedMessage -or
        (Get-Content -LiteralPath $draftPath -Raw | ConvertFrom-Json).text -cne $savedMessage) {
      throw 'Changing native model options changed the unsent chat draft.'
    }

    Write-Verbose 'Verify per-session model catalog, search, and cached effort replay.'
    $modelButton = '选择模型 Fixture Model Two high'
    $null = Wait-Control $window $modelButton $button
    Invoke-WorkbenchControl $window '切换到工作模式'
    Invoke-WorkbenchControl $window '聊天模式'
    Invoke-WorkbenchControl $window $modelButton
    $null = Wait-Control $window '模型列表' $group
    $modelSearch = (Wait-Control $window '搜索模型' $edit).GetCurrentPattern($valuePattern)
    $modelSearch.SetValue('Fixture Model Two')
    Wait-ControlGone $window '切换模型 Fixture Extra 0' $button
    Invoke-WorkbenchControl $window '展开模型推理强度'
    Invoke-WorkbenchControl $window '推理强度 low'
    Assert-ComposerProof 'native-menu-event.txt' 'effort:Low'
    $modelButton = '选择模型 Fixture Model Two low'
    $null = Wait-Control $window $modelButton $button
    if ((Get-ComposerText $window).Current.Value -cne $savedMessage) { throw 'Applying a cached effort changed the chat draft.' }

    Write-Verbose 'Verify a stale cache entry never confirms a different model at the same menu position.'
    (Get-ComposerText $window).SetValue('/fixture-models-changed')
    Invoke-WorkbenchControl $window '/fixture-models-changed Agent CLI'
    Assert-ComposerProof 'native-menu-event.txt' 'model-catalog:changed'
    Invoke-WorkbenchControl $window $modelButton
    (Wait-Control $window '搜索模型' $edit).GetCurrentPattern($valuePattern).SetValue('Fixture Model Two')
    Wait-ControlGone $window '切换模型 Fixture Extra 0' $button
    Invoke-WorkbenchControl $window '切换模型 Fixture Model Two'
    $null = Wait-Control $window 'Fixture Replacement' $item
    Wait-ViewMessage $window 'CLI 当前列表中没有该模型，请从原生菜单重新选择'
    Assert-ComposerProof 'native-menu-event.txt' 'model-catalog:changed'
    Invoke-WorkbenchControl $window '取消菜单'
    Wait-ControlGone $window 'Fixture Replacement' $item

    (Get-ComposerText $window).SetValue('/fixture-context')
    Invoke-WorkbenchControl $window '/fixture-context Agent CLI'
    Assert-ComposerProof 'native-menu-event.txt' 'context:published'
    $usage = '上下文 1.6k / 200.0k · 1%'
    $null = Wait-Control $window $usage $button 100
    Invoke-WorkbenchControl $window $usage
    $null = Wait-Control $window '上下文用量' $group
    Invoke-WorkbenchControl $window $usage
    Wait-ControlGone $window '上下文用量' $group

    Write-Verbose 'Verify work-mode fallback, cancellation and the native queued-question shortcut.'
    (Get-ComposerText $window).SetValue('/fixture-config')
    Invoke-WorkbenchControl $window '/fixture-config Agent CLI'
    $notice = '当前 CLI 菜单需要在工作模式操作'
    $null = Wait-Control $window $notice $group
    Invoke-WorkbenchControl $window '切换到工作模式'
    Wait-ControlGone $window $notice $group
    Invoke-WorkbenchControl $window '聊天模式'
    $null = Wait-Control $window $notice $group
    Invoke-WorkbenchControl $window '取消菜单'
    Wait-ControlGone $window $notice $group
    Assert-ComposerProof 'native-menu-event.txt' 'config:cancelled'
    (Get-ComposerText $window).SetValue('/fixture-questions')
    Invoke-WorkbenchControl $window '/fixture-questions Agent CLI'
    Invoke-WorkbenchControl $window '回答 CLI 问题（shift+tab）'
    $null = Wait-Control $window $notice $group
    Assert-ComposerProof 'native-menu-event.txt' 'questions:opened'
    Invoke-WorkbenchControl $window '取消菜单'
    Wait-ControlGone $window $notice $group
    Assert-ComposerProof 'native-menu-event.txt' 'form:cancelled'

    Write-Verbose 'Verify inline question choices, retained notes across surfaces, and the real Claude hook reply.'
    (Get-ComposerText $window).SetValue('/fixture-inline')
    Invoke-WorkbenchControl $window '/fixture-inline Agent CLI'
    $form = 'CLI 待答问题'
    $null = Wait-Control $window $form $group
    $checkbox = [Windows.Automation.ControlType]::CheckBox
    $radio = [Windows.Automation.ControlType]::RadioButton
    $submit = '回复此 Plan'
    if ((Wait-Control $window $submit $button).Current.IsEnabled) { throw 'An unanswered question could be submitted.' }
    Click-MarkdownFirstLink $window '查看验证文件'
    Wait-EditorText $window 'nested file'
    Invoke-WorkbenchControl $window 'Fixture Lint' $checkbox
    Invoke-WorkbenchControl $window 'Fixture Tests' $checkbox
    $notes = '离线多选问题 补充说明或其他回答'
    (Wait-Control $window $notes $edit).GetCurrentPattern($valuePattern).SetValue('补充说明保留')
    (Get-ComposerText $window).SetValue('回复问题时保留的会话草稿')
    Invoke-WorkbenchControl $window '切换到工作模式'
    Wait-ControlGone $window $form $group
    Invoke-WorkbenchControl $window '聊天模式'
    $null = Wait-Control $window $form $group
    Invoke-WorkbenchControl $window '真实 CLI 提示词'
    Wait-ControlGone $window $form $group
    Invoke-WorkbenchControl $window 'Offline prompt-history fixture'
    $null = Wait-Control $window $form $group
    $note = (Wait-Control $window $notes $edit).GetCurrentPattern($valuePattern)
    if ($note.Current.Value -cne '补充说明保留') { throw 'The question note did not survive the mode and conversation switches.' }
    Invoke-EnabledWorkbenchButton $window $submit
    Wait-ControlGone $window $form $group
    $answer = Get-Content -LiteralPath (Join-Path $workspace 'inline-answer.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $decision = $answer.hookSpecificOutput.decision
    $question = '[查看验证文件](nested/check.txt#L1) 请选择离线验证项'
    if ($decision.behavior -cne 'allow' -or $decision.updatedInput.answers.$question -cne 'Fixture Lint, Fixture Tests, 补充说明保留') {
      throw 'The Claude hook did not receive the selected values and notes.'
    }
    if ((Get-ComposerText $window).Current.Value -cne '回复问题时保留的会话草稿') { throw 'Inline reply changed the chat draft.' }

    Write-Verbose 'Verify single-choice Plan approval and revision notes through the original host.'
    (Get-ComposerText $window).SetValue('/fixture-plan')
    Invoke-WorkbenchControl $window '/fixture-plan Agent CLI'
    $null = Wait-Control $window '计划审批' $group
    Invoke-WorkbenchControl $window '继续修改计划' $radio
    (Wait-Control $window '计划审批 补充说明或其他回答' $edit).GetCurrentPattern($valuePattern).SetValue('先复核离线结果')
    Invoke-EnabledWorkbenchButton $window $submit
    Wait-ControlGone $window $form $group
    $planAnswer = Get-Content -LiteralPath (Join-Path $workspace 'plan-answer-1.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $plan = $planAnswer.hookSpecificOutput.decision
    if ($plan.behavior -cne 'deny' -or $plan.message -cne '先复核离线结果') { throw 'The Plan revision did not reach the Claude hook.' }
    Write-Verbose 'Verify affirmative Plan approval.'
    (Get-ComposerText $window).SetValue('/fixture-plan')
    Invoke-WorkbenchControl $window '/fixture-plan Agent CLI'
    $null = Wait-Control $window '计划审批' $group
    Invoke-WorkbenchControl $window '批准并执行' $radio
    Invoke-EnabledWorkbenchButton $window $submit
    Wait-ControlGone $window $form $group
    $approval = (Get-Content -LiteralPath (Join-Path $workspace 'plan-answer-2.json') -Raw -Encoding UTF8 | ConvertFrom-Json).hookSpecificOutput.decision
    if ($approval.behavior -cne 'allow' -or $approval.updatedInput.plan -cne '按离线夹具方案执行') {
      throw 'The Plan approval did not reach the Claude hook.'
    }

    Write-Verbose 'Verify text Plan detection, three decisions, per-choice notes and one PTY receipt.'
    Invoke-WorkbenchControl $window '切换到工作模式'
    $null = Wait-Control $window '代码预览' $group
    (Get-ComposerText $window).SetValue('/fixture-proposal')
    Invoke-WorkbenchControl $window '/fixture-proposal Agent CLI'
    Assert-ComposerProof 'native-menu-event.txt' 'proposal:printed'
    Wait-ControlGone $window 'Plan 决策' $group
    Invoke-WorkbenchControl $window '聊天模式'
    try {
      $null = Wait-Control $window 'Plan 决策' $group
    } catch {
      @'
import json, pathlib, sys
sys.dont_write_bytecode = True
sys.path.insert(0, str(pathlib.Path(sys.argv[1]).parent))
from importlib import import_module
rpc = import_module('check-agent-host').rpc
state = json.loads(pathlib.Path(sys.argv[2]).read_text(encoding='utf-8'))
snapshot = rpc(state, 'buffer')
print(json.dumps(snapshot['buffer'][-900:], ensure_ascii=False))
'@ | python -X utf8 - (Join-Path $root 'scripts/check-agent-host.py') $recordPath
      throw
    }
    Wait-ViewMessage $window '决策1 / 决策3'
    if ((Wait-Control $window '发送回执' $button).Current.IsEnabled) { throw 'An incomplete Plan could be submitted.' }
    $planDraft = 'Plan 回执之外的会话草稿'
    (Get-ComposerText $window).SetValue($planDraft)
    Click-MarkdownFirstLink $window '查看方案文件'
    Wait-EditorText $window "one`r`n"
    Invoke-WorkbenchControl $window '是'
    (Wait-Control $window '是 的补充' $edit).GetCurrentPattern($valuePattern).SetValue('保留第一项说明')
    Invoke-WorkbenchControl $window '下一个'
    Wait-ViewMessage $window '决策2 / 决策3'
    Invoke-WorkbenchControl $window '否'
    (Wait-Control $window '否 的补充' $edit).GetCurrentPattern($valuePattern).SetValue('只改本轮范围')
    Invoke-WorkbenchControl $window '上一个'
    Wait-ViewMessage $window '决策1 / 决策3'
    if ((Wait-Control $window '是 的补充' $edit).GetCurrentPattern($valuePattern).Current.Value -cne '保留第一项说明') {
      throw 'The Plan note did not survive changing decisions.'
    }
    Invoke-WorkbenchControl $window '下一个'
    Wait-ViewMessage $window '决策2 / 决策3'
    Invoke-WorkbenchControl $window '下一个'
    Wait-ViewMessage $window '决策3 / 决策3'
    Invoke-WorkbenchControl $window '跳过'
    Invoke-EnabledWorkbenchButton $window '发送回执'
    Wait-ControlGone $window 'Plan 决策' $group
    Assert-ComposerTranscript @('采纳决策1：保留离线测试。', '补充：保留第一项说明', '拒绝决策2：只做当前工作。', '补充：只改本轮范围', '跳过决策3', '请据此继续。')
    Assert-ComposerProof 'native-menu-event.txt' 'proposal:repainted'
    Invoke-WorkbenchControl $window '切换到工作模式'
    Invoke-WorkbenchControl $window '聊天模式'
    Wait-ControlGone $window 'Plan 决策' $group
    $receiptPath = Join-Path $terminalData "plan-receipts/$($record.session.id).json"
    $savedReceipts = @(Get-Content -LiteralPath $receiptPath -Raw | ConvertFrom-Json)
    if ($savedReceipts.Count -ne 1 -or (Get-ComposerText $window).Current.Value -cne $planDraft) {
      throw 'The text Plan receipt was not recorded exactly once or it changed the chat draft.'
    }

    Write-Verbose 'Verify native Agent edit review, dirty-editor protection, keep, and partial batch undo.'
    (Get-ComposerText $window).SetValue('/fixture-edits')
    Invoke-WorkbenchControl $window '/fixture-edits Agent CLI'
    Assert-ComposerProof 'native-menu-event.txt' 'chat-edits:published'
    $changePanel = 'Agent 文件改动'
    $null = Wait-Control $window $changePanel $group
    Invoke-WorkbenchControl $window '3 个文件 +3 -3'
    $null = Wait-Control $window '改动目录 review' $button
    Invoke-WorkbenchControl $window '查看改动 review/edit.txt'
    $null = Wait-Control $window 'Agent 改动差异' $group
    Invoke-WorkbenchControl $window '统一视图'
    $null = Wait-Control $window '并排视图' $button
    Invoke-WorkbenchControl $window '打开源码'
    Wait-ControlGone $window 'Agent 改动差异' $group
    $editedPath = Join-Path $workspace 'review/edit.txt'
    $disk = "keep above`nagent-current`nkeep below`n"
    Wait-EditorText $window $disk
    Set-OpenEditorText $window 'local unsaved draft'
    Wait-EditorText $window 'local unsaved draft'
    Invoke-WorkbenchControl $window '撤销 edit.txt'
    Wait-ViewMessage $window 'review/edit.txt：编辑器有未保存的修改'
    if ([IO.File]::ReadAllText($editedPath) -cne $disk) { throw 'Undo changed a file with unsaved edits.' }
    Set-OpenEditorText $window $disk
    Wait-EditorText $window $disk
    Invoke-EnabledWorkbenchButton $window '保留 keep.txt'
    Wait-ControlGone $window '查看改动 review/keep.txt' $button
    if ([IO.File]::ReadAllText((Join-Path $workspace 'review/keep.txt')) -cne "accepted-current`n") { throw 'Keeping the change unexpectedly edited the file.' }
    Invoke-EnabledWorkbenchButton $window '全部撤销'
    Wait-ControlGone $window '查看改动 review/edit.txt' $button
    Wait-EditorText $window "keep above`nagent-before`nkeep below`n"
    if ([IO.File]::ReadAllText($editedPath) -cne "keep above`nagent-before`nkeep below`n" -or
        [IO.File]::ReadAllText((Join-Path $workspace 'review/unsafe.txt')) -cne "user overwrite`n") {
      throw 'Batch Undo did not preserve independent and conflicting content.'
    }
    Wait-ViewMessage $window 'review/unsafe.txt：当前文件与改动不匹配或匹配位置不唯一'
    Invoke-EnabledWorkbenchButton $window '全部保留'
    Wait-ControlGone $window $changePanel $group
    Write-Verbose 'Verify chat links open a selected source range and a Markdown heading.'
    $linkDraft = '跳转时保留的草稿'
    (Get-ComposerText $window).SetValue($linkDraft)
    Click-MarkdownFirstLink $window '打开行范围'
    $jump = "first line`nsecond line`nthird line`n"
    Wait-EditorText $window $jump
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    Wait-EditorText $window "first line`nse定位 line`nthird line`n"
    Set-OpenEditorText $window $jump
    Click-MarkdownFirstLink $window 'review/guide.md#setup'
    $null = Wait-Control $window 'guide.md' ([Windows.Automation.ControlType]::TabItem)
    Invoke-WorkbenchControl $window '源码'
    $guideSource = "# Guide`n`n# Setup`n`nLinked document`n"
    Wait-EditorText $window $guideSource
    Start-Sleep -Milliseconds ([Windows.Forms.SystemInformation]::DoubleClickTime + 50)
    Click-MarkdownFirstLink $window 'review/guide.md#setup'
    Start-Sleep -Milliseconds 150
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    Wait-EditorText $window "# Guide`n`n定位# Setup`n`nLinked document`n"
    Set-OpenEditorText $window $guideSource
    if ((Get-ComposerText $window).Current.Value -cne $linkDraft) { throw 'File links changed the chat draft.' }
    Invoke-WorkbenchControl $window '切换到工作模式'
    Invoke-WorkbenchControl $window '聊天模式'
    Wait-ControlGone $window $changePanel $group
    Check-ComposerAttachments $window $handle $workspace $draftPath $notes
    [pscustomobject]@{ Pid = $gpui.Id; HostPid = $workerPid; WorkTerminal = 'passed'; PromptHistory = 'passed'; SlashCommands = 'passed'; Skills = 'passed'; SourcePreviews = 'passed'; ChatFileLinks = 'passed'; NativeMenus = 'passed'; ModelControls = 'passed'; NativeQuestions = 'passed'; InlineQuestions = 'passed'; PlanHook = 'passed'; TextPlan = 'passed'; AgentEdits = 'passed'; Attachments = 'passed'; ChatAndWork = 'passed'; Exe = $exePath }
    return
  }
  if ($ExternalAgent) {
    $fixtures = Get-Content -LiteralPath (Join-Path $workspace 'external-fixtures.json') -Raw | ConvertFrom-Json
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $file = Join-Path $workspace 'external-claude-new.json'
    $provider = (Wait-Control $window 'Claude' $button 75).Current.BoundingRectangle
    [GpuiWorkbenchInput]::ClickWindow($handle, $provider.Left + $provider.Width / 2, $provider.Top + $provider.Height / 2, $true)
    for ($attempt = 0; $attempt -lt 70 -and !(Test-Path -LiteralPath $file); $attempt++) { Start-Sleep -Milliseconds 100 }
    $new = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($new.cwd -cne $workspace -or $new.term -cne 'xterm-256color' -or $new.args -contains '--resume') {
      throw 'Right-click did not start the detected provider in the external workspace console.'
    }

    Invoke-WorkbenchControl $window 'External Claude fixture'
    $null = Wait-Control $window 'claude-internal-ready' $group
    (Get-ComposerText $window).SetValue('Claude 未发送草稿')
    Invoke-WorkbenchControl $window '聊天模式'
    $null = Wait-Control $window '当前 Agent 会话' $group
    Invoke-EnabledWorkbenchButton $window '外部启动当前对话'
    $file = Join-Path $workspace 'external-claude-resume.json'
    for ($attempt = 0; $attempt -lt 70 -and !(Test-Path -LiteralPath $file); $attempt++) { Start-Sleep -Milliseconds 100 }
    $claude = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if (!($claude.args -contains $fixtures.claude.native) -or
        !(Get-Process -Id $fixtures.claude.host -ErrorAction SilentlyContinue) -or
        (Get-ComposerText $window).Current.Value -cne 'Claude 未发送草稿') {
      throw 'Claude external resume did not preserve the exact session, existing host and draft.'
    }

    Invoke-WorkbenchControl $window 'External Codex fixture'
    Invoke-WorkbenchControl $window '切换到工作模式'
    $null = Wait-Control $window '终端输出' $group
    $null = Wait-Control $window 'codex-internal-ready' $group
    (Get-ComposerText $window).SetValue('Codex 未发送草稿')
    $null = Wait-Control $window '移到外部继续' $button
    $disabled = Wait-Control $window '移到外部继续' $button
    if ($disabled.Current.IsEnabled) { throw 'Moving Codex was still possible with an unsent draft.' }
    (Get-ComposerText $window).SetValue('busy')
    Invoke-EnabledWorkbenchButton $window '发送'
    Assert-ComposerProof 'provider-busy.txt' 'codex'
    Assert-ComposerEmpty $window (Join-Path $terminalData "terminal-drafts/$($fixtures.codex.session).json")
    Invoke-EnabledWorkbenchButton $window '移到外部继续'
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
      $message = $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name } | Where-Object { $_ -like '*Codex 仍在运行任务*' } | Select-Object -First 1
      if ($message) { break }
      Start-Sleep -Milliseconds 100
    }
    $codexFile = Join-Path $workspace 'external-codex-resume.json'
    if (!$message -or (Test-Path -LiteralPath $codexFile) -or !(Get-Process -Id $fixtures.codex.host -ErrorAction SilentlyContinue)) {
      $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name } | Where-Object { $_ -like '*外部*' -or $_ -like '*原生会话*' } | ForEach-Object { Write-Verbose $_ }
      throw 'The Codex busy check did not preserve the running PTY.'
    }
    [IO.File]::WriteAllText((Join-Path $workspace 'provider-idle.txt'), 'ready')
    $null = Wait-Control $window 'codex-internal-ready' $group
    Invoke-EnabledWorkbenchButton $window '移到外部继续'
    for ($attempt = 0; $attempt -lt 150 -and !(Test-Path -LiteralPath $codexFile); $attempt++) { Start-Sleep -Milliseconds 100 }
    if (!(Test-Path -LiteralPath $codexFile)) {
      $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name } | Where-Object { $_ -match '外部|Codex' } | ForEach-Object { Write-Verbose $_ }
      if (Test-Path -LiteralPath (Join-Path $workspace 'codex-quit.txt')) { Write-Verbose 'The fixture received the graceful quit.' }
      throw 'The idle Codex did not open an external console.'
    }
    $codex = Get-Content -LiteralPath $codexFile -Raw | ConvertFrom-Json
    Assert-ComposerProof 'codex-quit.txt' 'graceful'
    if (!($codex.args -contains $fixtures.codex.native) -or !($codex.args -contains '--no-daemon')) {
      throw 'The Codex external session did not receive the exact native ID and direct-mode flag.'
    }
    $null = Wait-Control $window 'claude-internal-ready' $group
    Wait-ControlGone $window 'External Codex fixture' $button
    if ((Get-ComposerText $window).Current.Value -cne 'Claude 未发送草稿') {
      throw 'The remaining Claude terminal lost its draft after the Codex handoff.'
    }
    $consoles = @($new.console, $claude.console, $codex.console)
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(5000)) { throw 'The isolated GPUI window did not close.' }
    foreach ($consolePid in $consoles) {
      $console = Get-CimInstance Win32_Process -Filter "ProcessId=$consolePid"
      if ($console.Name -ine 'cmd.exe' -or $console.CommandLine -notlike "*$sandbox*") {
        throw 'An external fixture console did not survive its GPUI parent.'
      }
    }
    [pscustomobject]@{ Pid = $gpui.Id; Hosts = @($fixtures.claude.host,$fixtures.codex.host); Consoles = $consoles; ExternalNew = 'passed'; ClaudeResume = 'passed'; CodexDraftGuard = 'passed'; CodexBusyGuard = 'passed'; CodexHandoff = 'passed'; Exe = $exePath }
    return
  }
  if ($Chat) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $recordPath = Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory |
      ForEach-Object { Join-Path $_.FullName 'state.json' } | Select-Object -First 1
    $record = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
    $workerPid = $record.process.pid
    if (!(Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) { throw 'The isolated Claude worker exited before attaching.' }
    $null = Wait-Control $window '终止终端' $button
    $null = Wait-Control $window 'CHAT_FIXTURE_READY' $group 50
    (Get-ComposerText $window).SetValue('same-draft-after-view-switch')
    Invoke-WorkbenchControl $window '聊天模式'
    $null = Wait-Control $window '聊天工作区' $group
    $null = Wait-Control $window '会话和工作区' $group
    Wait-ControlGone $window '终端输出' $group
    Wait-ChatDocument $window 'live-answer-fixture'
    $null = Wait-Control $window 'live-prompt-fixture' $group 70
    $null = Wait-Control $window '本轮用量 1s · 约 100.0 tok/s · 1,100 tokens · 费用 —' $group
    Assert-Foreground $handle
    $chatClipboard = [Windows.Forms.Clipboard]::GetDataObject()
    $copySequence = $null
    try {
      foreach ($copy in @(@('复制消息', 'live-prompt-fixture'), @('复制回答', 'live-answer-fixture **原始 Markdown**'))) {
        $copyControl = Wait-Control $window $copy[0] $button -Enabled
        $bounds = $copyControl.Current.BoundingRectangle
        $previousSequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
        [GpuiWorkbenchInput]::ClickWindow($handle, $bounds.X + $bounds.Width / 2, $bounds.Y + $bounds.Height / 2)
        for ($attempt = 0; $attempt -lt 30 -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $previousSequence; $attempt++) {
          Start-Sleep -Milliseconds 100
        }
        if ([Windows.Forms.Clipboard]::GetText() -cne $copy[1]) {
          $observed = [Windows.Forms.Clipboard]::GetText()
          throw "Chat copy did not write the original text. $($copy[0]) Offscreen=$($copyControl.Current.IsOffscreen) Bounds=$($copyControl.Current.BoundingRectangle) FixturePrompt=$($observed -ceq 'live-prompt-fixture') FixtureAnswer=$($observed.StartsWith('live-answer-fixture'))"
        }
        $copySequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
      }
    } finally {
      if ($null -ne $copySequence -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $copySequence) {
        if ($chatClipboard) { [Windows.Forms.Clipboard]::SetDataObject($chatClipboard, $true) }
        else { [Windows.Forms.Clipboard]::Clear() }
      }
    }
    Invoke-WorkbenchControl $window '思考与工具调用 · 1 次'
    Invoke-WorkbenchControl $window 'Read'
    $null = Wait-Control $window 'fixture-tool-output' $group
    if ((Get-ComposerText $window).Current.Value -cne 'same-draft-after-view-switch') { throw 'Switching to the chat view changed the draft.' }
    Invoke-WorkbenchControl $window '发送'
    Assert-ComposerProof 'chat-input.txt' 'same-draft-after-view-switch'
    Wait-ChatDocument $window 'streamed-reply-fixture'
    (Get-ComposerText $window).SetValue('interrupt-turn-fixture')
    Invoke-WorkbenchControl $window '发送'
    $null = Wait-Control $window 'interrupt-turn-fixture' $group
    Invoke-WorkbenchControl $window '中断'
    Assert-ComposerProof 'chat-interrupt.txt' 'escape'
    Wait-ControlGone $window '中断' $button
    if (!(Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) { throw 'Interrupting one turn stopped the PTY.' }
    $edit = [Windows.Automation.ControlType]::Edit
    $renamed = '离线 Agent 会话'
    Invoke-WorkbenchControl $window '重命名对话'
    (Wait-Control $window '名称' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($renamed)
    Invoke-WorkbenchControl $window '确定'
    $null = Wait-Control $window $renamed $button
    (Get-ComposerText $window).SetValue('original-unsent')
    $draftBeforeScheduling = 'original-unsent'
    $valuePattern = [Windows.Automation.ValuePattern]::Pattern
    $null = Wait-Control $window '语音输入' $button -Enabled
    Invoke-WorkbenchControl $window '定时发送'
    $scheduleText = (Wait-Control $window '定时消息' $edit).GetCurrentPattern($valuePattern)
    $null = Wait-Control $window '使用当前输入' $button -Enabled
    Invoke-WorkbenchControl $window '使用当前输入'
    for ($attempt = 0; $attempt -lt 25 -and $scheduleText.Current.Value -cne $draftBeforeScheduling; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ($scheduleText.Current.Value -cne $draftBeforeScheduling) {
      throw "Scheduling did not copy the current draft. Scheduled=[$($scheduleText.Current.Value)] Draft=[$((Get-ComposerText $window).Current.Value)]"
    }
    $scheduleText.SetValue('scheduled-original')
    Invoke-WorkbenchControl $window '定时发送 0/5'
    Invoke-WorkbenchControl $window '编辑定时消息：scheduled-original'
    $scheduleText.SetValue('scheduled-now')
    Invoke-WorkbenchControl $window '立即发送'
    Assert-ComposerProof 'chat-scheduled.txt' 'scheduled-now'
    $null = Wait-Control $window '定时发送 0/5' $button
    $scheduleText.SetValue('scheduled-cancelled')
    Invoke-WorkbenchControl $window '定时发送 0/5'
    Invoke-WorkbenchControl $window '取消定时消息：scheduled-cancelled'
    Wait-ControlGone $window '编辑定时消息：scheduled-cancelled' $button
    $scheduleHours = (Wait-Control $window '小时' $edit).GetCurrentPattern($valuePattern)
    $scheduleMinutes = (Wait-Control $window '分钟' $edit).GetCurrentPattern($valuePattern)
    $scheduleHours.SetValue('6')
    $scheduleMinutes.SetValue('0')
    $scheduleText.SetValue('scheduled-replaced')
    Invoke-WorkbenchControl $window '定时发送 0/5'
    Invoke-WorkbenchControl $window '编辑定时消息：scheduled-replaced'
    $scheduleHours.SetValue('0')
    $scheduleMinutes.SetValue('1')
    $scheduleText.SetValue('scheduled-later')
    Invoke-WorkbenchControl $window '保存并重新计时'
    $null = Wait-Control $window '编辑定时消息：scheduled-later' $button
    if ((Get-ComposerText $window).Current.Value -cne $draftBeforeScheduling) { throw 'Scheduling changed the active draft.' }
    $null = Wait-Control $window 'archive-prompt-fixture' $button 120
    Invoke-WorkbenchControl $window 'archive-prompt-fixture'
    Wait-ChatDocument $window 'archive-answer-fixture'
    Invoke-WorkbenchControl $window '代码与文件'
    $null = Wait-Control $window '代码预览' $group
    $split = Wait-Control $window '调整聊天区域和代码预览宽度' ([Windows.Automation.ControlType]::Separator)
    $start = $split.Current.BoundingRectangle
    [GpuiWorkbenchInput]::DragWindow($handle, $start.Left, ($start.Top + $start.Height / 2), 48)
    for ($attempt = 0; $attempt -lt 20 -and $split.Current.BoundingRectangle.Left -le $start.Left + 20; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ($split.Current.BoundingRectangle.Left -le $start.Left + 20) {
      throw 'Dragging the chat preview splitter did not move it in the same direction.'
    }
    Invoke-WorkbenchControl $window '隐藏会话侧栏'
    Wait-ControlGone $window '会话和工作区' $group
    Invoke-WorkbenchControl $window '显示会话侧栏'
    $null = Wait-Control $window '会话和工作区' $group
    Wait-ControlGone $window '正在读取旧版草稿…' ([Windows.Automation.ControlType]::StatusBar)
    $draftElement = Wait-Control $window '历史会话草稿' $edit
    $draft = $draftElement.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $draft.SetValue('resume-archive-fixture')
    $tree = [Windows.Automation.ControlType]::TreeItem
    Invoke-WorkbenchControl $window 'notes.txt' $tree
    $source = Wait-Control $window '代码编辑器' $edit
    $source.SetFocus()
    Assert-Foreground $handle
    [Windows.Forms.SendKeys]::SendWait('^a')
    Invoke-WorkbenchControl $window '添加到对话框'
    $selectionPattern = '(?s)查看选取内容 .*notes\.txt 第 1 行:\s+```\s+one\s+```'
    for ($attempt = 0; $attempt -lt 25 -and $draft.Current.Value -notmatch $selectionPattern; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if ($draft.Current.Value -notmatch $selectionPattern) {
      throw 'The selected code was not appended to the archived chat draft with its path and line.'
    }
    $tabControl = Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::TabItem)
    $bounds = $tabControl.Current.BoundingRectangle
    [GpuiWorkbenchInput]::ClickWindow($handle, $bounds.X + $bounds.Width / 2, $bounds.Y + $bounds.Height / 2, $true)
    Invoke-WorkbenchControl $window '添加到对话框' ([Windows.Automation.ControlType]::MenuItem)
    for ($attempt = 0; $attempt -lt 25 -and ($draft.Current.Value.TrimEnd() -split "\r?\n")[-1] -cne 'notes.txt'; $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if (($draft.Current.Value.TrimEnd() -split "\r?\n")[-1] -cne 'notes.txt') { throw 'The tab did not insert its relative path into the archived draft.' }
    Invoke-WorkbenchControl $window 'history-reference.shui' $tree
    $null = Wait-Control $window '历史引用甲' ([Windows.Automation.ControlType]::Text) 80
    Invoke-IuiPointerDrag $window '历史引用甲' $draftElement -CliHint
    for ($attempt = 0; $attempt -lt 35; $attempt++) {
      $draftWithReference = $draft.Current.Value.Replace("`r`n", "`n")
      if ($draftWithReference -like '*查看界面组件*') { break }
      Start-Sleep -Milliseconds 100
    }
    if ($draftWithReference -notlike '*history-reference.shui*历史引用甲*') { throw 'Dropping a .shui component did not append to the archived draft.' }
    $initialClipboard = [Windows.Forms.Clipboard]::GetDataObject()
    $sequence = $null
    $bitmap = [Drawing.Bitmap]::new(3, 2)
    try {
      $bitmap.SetPixel(0, 0, [Drawing.Color]::DarkCyan)
      $draftElement = Wait-Control $window '历史会话草稿' $edit
      $draftElement.SetFocus()
      [Windows.Forms.Clipboard]::SetImage($bitmap)
      $sequence = [GpuiWorkbenchInput]::GetClipboardSequenceNumber()
      [Windows.Forms.SendKeys]::SendWait('^v')
      for ($attempt = 0; $attempt -lt 35; $attempt++) {
        $archivedText = $draft.Current.Value.Replace("`r`n", "`n")
        if ($archivedText -match '(?m)^图片路径：(.+)$') { $imagePath = $Matches[1]; break }
        Start-Sleep -Milliseconds 100
      }
      if (!$imagePath -or !(Test-Path -LiteralPath $imagePath -PathType Leaf) -or
          !$archivedText.StartsWith($draftWithReference + "`n")) {
        throw "Clipboard image did not append a workspace path to the archive. Focus=$($draftElement.Current.HasKeyboardFocus). Draft=$($archivedText | ConvertTo-Json -Compress)"
      }
    } finally {
      $bitmap.Dispose()
      if ($null -ne $sequence -and [GpuiWorkbenchInput]::GetClipboardSequenceNumber() -eq $sequence) {
        if ($initialClipboard) { [Windows.Forms.Clipboard]::SetDataObject($initialClipboard, $true) }
        else { [Windows.Forms.Clipboard]::Clear() }
      }
    }
    Invoke-WorkbenchControl $window $renamed
    if ((Get-ComposerText $window).Current.Value -cne 'original-unsent') { throw 'Opening an archive changed the active draft.' }
    Invoke-WorkbenchControl $window 'archive-prompt-fixture'
    $draft = (Wait-Control $window '历史会话草稿' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    if ($draft.Current.Value.Replace("`r`n", "`n") -cne $archivedText) { throw 'Returning to the archive lost its draft.' }
    Invoke-WorkbenchControl $window '发送'
    Assert-ComposerProof 'archive-input.txt' $archivedText
    Assert-ComposerProof 'chat-input.txt' 'same-draft-after-view-switch'
    Assert-ComposerProof 'resume-id.txt' ([IO.File]::ReadAllText((Join-Path $sandbox 'native-archive-fixture.txt')).Trim())
    Wait-ChatDocument $window 'archive-resumed-answer'
    $workers = @(Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory)
    if ($workers.Count -ne 2) { throw "Expected two same-provider PTYs, found $($workers.Count)." }
    $resumed = $workers | Where-Object Name -ne $record.session.id
    $resumedPid = (Get-Content -LiteralPath (Join-Path $resumed.FullName 'state.json') -Raw | ConvertFrom-Json).process.pid
    Invoke-WorkbenchControl $window 'archive-prompt-fixture'
    $draft = (Wait-Control $window '历史会话草稿' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    if ($draft.Current.Value -cne '') { throw 'The acknowledged archive draft was not cleared.' }
    $storedArchive = @(Get-ChildItem -LiteralPath (Join-Path $terminalData 'history-drafts') -Filter '*.json')
    if ($storedArchive.Count -ne 1 -or (Get-Content -LiteralPath $storedArchive[0].FullName -Raw | ConvertFrom-Json).text -cne '') {
      throw 'Clearing a sent archive draft did not record an empty local value.'
    }
    Invoke-WorkbenchControl $window '切换到工作模式'
    $null = Wait-Control $window '终端输出' $group
    $null = Wait-Control $window 'ARCHIVE_FIXTURE_READY' $group 50
    if (!(Get-Process -Id $resumedPid -ErrorAction SilentlyContinue) -or
        @(Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory).Count -ne 2) {
      throw 'Switching an archive to work mode did not attach the resumed host.'
    }
    $scheduledFile = Join-Path $workspace 'chat-scheduled.txt'
    $dueWait = [Diagnostics.Stopwatch]::StartNew()
    do {
      $sent = [IO.File]::ReadAllLines($scheduledFile)
      if ($sent -contains 'scheduled-later') { break }
      Start-Sleep -Milliseconds 200
    } while ($dueWait.Elapsed.TotalSeconds -lt 65)
    if (($sent -join ',') -cne 'scheduled-now,scheduled-later') { throw "Scheduled delivery was missing or duplicated. $sent" }
    Invoke-WorkbenchControl $window $renamed
    $null = Wait-Control $window 'CHAT_FIXTURE_READY' $group 50
    if (!(Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) { throw 'Switching views interrupted the attached PTY.' }
    if ((Get-ComposerText $window).Current.Value -cne 'original-unsent') { throw 'The resumed session changed the original draft.' }
    $firstPid = $gpui.Id
    Invoke-WorkbenchControl $window '关闭窗口'
    if (!$gpui.WaitForExit(5000)) { throw 'The isolated chat workbench did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    $tab = [Windows.Automation.ControlType]::TabItem
    $null = Wait-Control $window $renamed $tab
    $null = Wait-Control $window 'Claude Code' $tab
    Invoke-WorkbenchControl $window $renamed
    $null = Wait-Control $window 'CHAT_FIXTURE_READY' $group 50
    if ((Get-ComposerText $window).Current.Value -cne 'original-unsent' -or
        !(Get-Process -Id $workerPid -ErrorAction SilentlyContinue) -or
        !(Get-Process -Id $resumedPid -ErrorAction SilentlyContinue)) {
      throw 'Reopening did not reconnect both same-provider hosts and their drafts.'
    }
    [pscustomobject]@{FirstPid=$firstPid;Pid=$gpui.Id;HostPid=$workerPid;ResumedPid=$resumedPid;Chat='passed';ChatCopy='passed';TurnUsage='passed';Interrupt='passed';Schedule='passed';CodeSelection='passed';TabPath='passed';History='passed';ArchiveDraft='passed';Rename='passed';SamePty='passed';Resume='passed';Reconnect='passed';Exe=$exePath}
    return
  }
  if ($Composer) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $edit = [Windows.Automation.ControlType]::Edit
    Invoke-WorkbenchControl $window '终端'
    $null = Wait-Control $window '终止终端' $button
    $output = (Wait-Control $window '终端输出' $group).Current.BoundingRectangle
    $composerBounds = (Wait-Control $window 'CLI 对话输入区' $group).Current.BoundingRectangle
    $scale = (Wait-Control $window '活动栏' $group).Current.BoundingRectangle.Width / 44.0
    if ([Math]::Abs($output.Bottom - $composerBounds.Top) -gt 1 -or
        [Math]::Abs($output.Left - $composerBounds.Left) -gt 1 -or
        [Math]::Abs($output.Right - $composerBounds.Right) -gt 1 -or
        $composerBounds.Height / $scale -lt 57) {
      throw "The input area is not aligned below the terminal. Output=$output Composer=$composerBounds"
    }
    $statePath = Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory |
      ForEach-Object { Join-Path $_.FullName 'state.json' } | Select-Object -First 1
    $record = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    $workerPid = $record.process.pid
    $draftPath = Join-Path $terminalData "terminal-drafts/$($record.session.id).json"
    Invoke-WorkbenchControl $window '快捷短语'
    Invoke-WorkbenchControl $window '旧版短语'
    if ((Get-ComposerText $window).Current.Value -cne '既有输入') { throw 'Selecting an inherited phrase did not insert its text.' }
    Invoke-WorkbenchControl $window '使用当前输入'
    $title = (Wait-Control $window '标题（可选）' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $title.SetValue('本机短语')
    Invoke-WorkbenchControl $window '保存快捷短语'
    $null = Wait-Control $window '本机短语' $button
    Invoke-WorkbenchControl $window '快捷短语'
    $draft = 'echo FIRST>composer-first.txt', 'echo SECOND>composer-second.txt' -join [char]10
    (Get-ComposerText $window).SetValue($draft)
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      if ((Test-Path -LiteralPath $draftPath) -and (Get-Content -LiteralPath $draftPath -Raw | ConvertFrom-Json).text -ceq $draft) { break }
      Start-Sleep -Milliseconds 100
    }
    if ((Get-Content -LiteralPath $draftPath -Raw | ConvertFrom-Json).text -cne $draft) {
      throw 'The composer did not save its multiline draft.'
    }
    if (Test-Path -LiteralPath (Join-Path $workspace 'composer-first.txt')) {
      throw 'Editing the composer sent text to the PTY before submission.'
    }
    $firstPid = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (!$gpui.WaitForExit(5000) -or !(Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) {
      throw 'Closing the isolated workbench interrupted the PTY.'
    }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    $null = Wait-Control $window '终止终端' $button
    if ((Get-ComposerText $window).Current.Value -cne $draft) { throw 'Reconnecting lost the saved draft.' }
    Invoke-WorkbenchControl $window '快捷短语'
    $null = Wait-Control $window '本机短语' $button
    Invoke-WorkbenchControl $window '删除快捷短语 本机短语'
    Wait-ControlGone $window '本机短语' $button
    $null = Wait-Control $window '旧版短语' $button
    if ((Get-FileHash -LiteralPath $legacyDb).Hash -ne $legacyDbHash) { throw 'Quick phrase changes modified the original settings.' }
    Invoke-WorkbenchControl $window '快捷短语'
    Invoke-WorkbenchControl $window '会话草稿' $edit
    [GpuiWorkbenchInput]::PressWindowKey($handle, 0x0D, 0x1C)
    Assert-ComposerProof 'composer-first.txt' 'FIRST'
    Assert-ComposerProof 'composer-second.txt' 'SECOND'
    Assert-ComposerEmpty $window $draftPath
    (Get-ComposerText $window).SetValue('echo CLICK>composer-click.txt')
    Invoke-WorkbenchControl $window '发送'
    Assert-ComposerProof 'composer-click.txt' 'CLICK'
    Assert-ComposerEmpty $window $draftPath
    (Get-ComposerText $window).SetValue('echo UNSENT>composer-unsent.txt')
    Invoke-WorkbenchControl $window '清空当前输入'
    Assert-ComposerEmpty $window $draftPath
    if (Test-Path -LiteralPath (Join-Path $workspace 'composer-unsent.txt')) { throw 'Clearing a draft submitted the text.' }
    Invoke-WorkbenchControl $window '终止终端'
    [pscustomobject]@{FirstPid=$firstPid;Pid=$gpui.Id;HostPid=$workerPid;Composer='passed';Exe=$exePath}
    return
  }
  if ($Workspaces) {
    $firstPid = $gpui.Id
    $workerPid = Check-WorkspaceTabs $window $handle
    if (-not $SkipWorkspaceRestart) {
      $null = $gpui.CloseMainWindow()
      if (-not $gpui.WaitForExit(3000)) { throw 'The isolated workspace test window did not close.' }
      $gpui = [Diagnostics.Process]::Start($launch)
      Write-Verbose "Restarted isolated GPUI process: $($gpui.Id)"
      $handle = Wait-WorkbenchWindow $gpui
      $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
      $null = Wait-Control $window '项目乙' ([Windows.Automation.ControlType]::TabItem)
      $null = Wait-Control $window 'other.txt' ([Windows.Automation.ControlType]::TreeItem)
    }
    if ((Get-FileHash -LiteralPath $legacyDb).Hash -ne $legacyDbHash) { throw 'GPUI modified the inherited history database.' }
    [pscustomobject]@{ FirstPid = $firstPid; Pid = $gpui.Id; Workspaces = 'passed'; Search = 'passed'; FileWatch = 'passed'; Storage = 'passed'; HostPid = $workerPid; Exe = $exePath }
    return
  }
  if ($Layout) {
    Check-WorkspaceLayout $window
    [pscustomobject]@{ Pid = $gpui.Id; Layout = 'passed'; Exe = $exePath }
  }
  if ($LegacyLayout) {
    Check-LegacyWorkspaceLayout $window
    if ((Get-FileHash -LiteralPath $legacyDb).Hash -ne $legacyDbHash) { throw 'GPUI changed the original settings database.' }
    [pscustomobject]@{ Pid = $gpui.Id; LegacyLayout = 'passed'; Exe = $exePath }
  }
  if ($Git) {
    Check-GitReview $window
    $replayPids = Check-GitReplay $window $handle $sandbox
    Check-TreeKeyboard $window $handle
    [pscustomobject]@{ Pid = $gpui.Id; ReplayPids = $replayPids; Git = 'passed'; Replay = 'passed'; FileTreeKeyboard = 'passed'; Exe = $exePath }
  }
  if ($Appearance) {
    $initialTheme = if ($LegacyLayout) { 'Catppuccin Mocha Glass' } else { 'GitHub Dark' }
    Check-Appearance $window $initialTheme (-not $LegacyLayout)
    $firstPid = $gpui.Id
    $null = $gpui.CloseMainWindow()
    if (-not $gpui.WaitForExit(3000)) { throw 'The isolated preference test window did not close.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    $saved = Get-Content -LiteralPath (Join-Path $terminalData 'appearance.json') -Raw | ConvertFrom-Json
    if ($saved.themeId -ne 'superhigh-light' -or $saved.fontStyleId -ne 'system' -or $saved.activityBarVisible -ne [bool]$LegacyLayout) {
      throw 'GPUI did not persist the chosen appearance.'
    }
    Open-AppearanceSettings $window 'SuperHigh Paper' '系统字体'
    Invoke-WorkbenchControl $window '返回工作区'
    $null = Wait-Control $window '代码预览' ([Windows.Automation.ControlType]::Group)
    if ($LegacyLayout -and (Get-FileHash -LiteralPath $legacyDb).Hash -ne $legacyDbHash) {
      throw 'Saving GPUI appearance modified the original settings database.'
    }
    [pscustomobject]@{ FirstPid = $firstPid; Pid = $gpui.Id; Appearance = 'passed'; Exe = $exePath }
  }
  if ($MobileHost) {
    $button = [Windows.Automation.ControlType]::Button
    $tab = [Windows.Automation.ControlType]::TabItem
    $group = [Windows.Automation.ControlType]::Group
    $edit = [Windows.Automation.ControlType]::Edit
    $reservation = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $reservation.Start()
    try { $mobilePort = $reservation.LocalEndpoint.Port } finally { $reservation.Stop() }
    $token = [Guid]::NewGuid().ToString('N')
    $base = "http://127.0.0.1:$mobilePort"
    $auth = @{ Authorization = "Bearer $token" }
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '手机端' $tab
    $null = Wait-Control $window '手机端内容' $group
    (Wait-Control $window '监听端口' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue([string]$mobilePort)
    (Wait-Control $window '连接令牌' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($token)
    Invoke-WorkbenchControl $window '启动'
    $null = Wait-Control $window '停止' $button -Enabled
    $options = Invoke-WebRequest "$base/api/mobile/status" -Method Options -Headers @{ Origin = 'https://localhost'; 'Access-Control-Request-Method'='GET'; 'Access-Control-Request-Headers'='authorization' } -SkipHttpErrorCheck -TimeoutSec 5
    $denied = Invoke-WebRequest "$base/api/mobile/status" -SkipHttpErrorCheck -TimeoutSec 5
    $page = Invoke-WebRequest "$base/mobile/" -TimeoutSec 5
    if ($options.StatusCode -ne 204 -or $options.Headers['Access-Control-Allow-Headers'] -notmatch 'Authorization' -or
        $denied.StatusCode -ne 401 -or $page.Headers['Content-Type'] -notmatch 'text/html') {
      throw 'Mobile static page, token gate or native-app preflight failed.'
    }
    $installedPage = Join-Path (Split-Path -Parent $exePath) 'dist-mobile/index.mobile.html'
    if (Test-Path -LiteralPath $installedPage -PathType Leaf) {
      $page.RawContentStream.Position = 0
      if ((Get-FileHash -InputStream $page.RawContentStream).Hash -ne (Get-FileHash -LiteralPath $installedPage).Hash) {
        throw 'The mobile host did not serve the installed frontend.'
      }
    }
    $status = Invoke-RestMethod "$base/api/mobile/status" -Headers $auth -TimeoutSec 5
    if ($status.activeProjectPath -ne $workspace.Replace('\','/') -or $status.recentProjectCount -ne 2) {
      throw 'The mobile status did not use the real GPUI workspace history.'
    }
    $selected = Invoke-RestMethod "$base/api/mobile/view" -Method Post -Headers $auth -ContentType 'application/json' -Body (@{operation='workspace'; root=$mobileWorkspace} | ConvertTo-Json -Compress) -TimeoutSec 5
    if (!$selected.ok) { throw 'The mobile workspace switch failed.' }
    $null = Wait-Control $window 'mobile-note.txt' ([Windows.Automation.ControlType]::TreeItem)
    $relativeFile = Join-Path $mobileWorkspace 'mobile-note.txt'
    $listing = Invoke-RestMethod "$base/api/mobile/dirs?path=$([uri]::EscapeDataString($mobileWorkspace))" -Headers $auth -TimeoutSec 5
    $file = Invoke-WebRequest "$base/api/mobile/files/text?path=$([uri]::EscapeDataString($relativeFile))" -Headers $auth -TimeoutSec 5
    $foundText = Invoke-RestMethod "$base/api/mobile/search?root=$([uri]::EscapeDataString($mobileWorkspace))&q=fixture" -Headers $auth -TimeoutSec 5
    $unlisted = Invoke-WebRequest "$base/api/mobile/dirs?path=$([uri]::EscapeDataString($sandbox))" -Headers $auth -SkipHttpErrorCheck -TimeoutSec 5
    if ($listing.entries[0].name -ne 'mobile-note.txt' -or $file.Content -cne 'GPUI mobile fixture content' -or !$foundText.textMatches -or $unlisted.StatusCode -ne 403) {
      throw 'Authenticated workspace files, search and workspace boundaries failed.'
    }
    $opened = Invoke-RestMethod "$base/api/mobile/view" -Method Post -Headers $auth -ContentType 'application/json' -Body (@{operation='file'; root=$mobileWorkspace; path=$relativeFile} | ConvertTo-Json -Compress) -TimeoutSec 5
    if (!$opened.ok) { throw 'The mobile file open did not reach the workbench.' }
    $null = Wait-Control $window 'mobile-note.txt' $tab
    $status = Invoke-RestMethod "$base/api/mobile/status" -Headers $auth -TimeoutSec 5
    if ($status.viewState.filePath -ne $relativeFile.Replace('\','/')) { throw 'The active file did not sync to the mobile status.' }
    $session = Invoke-RestMethod "$base/api/mobile/terminals" -Method Post -Headers $auth -ContentType 'application/json' -Body (@{cwd=$mobileWorkspace; providerKind='local'} | ConvertTo-Json -Compress) -TimeoutSec 12
    $null = Wait-Control $window '命令提示符' $button
    $list = Invoke-RestMethod "$base/api/mobile/terminals" -Headers $auth -TimeoutSec 5
    if ($session.id -notin $list.id) { throw 'The phone-created session did not appear in the real PTY list.' }
    $bufferUrl = "$base/api/mobile/terminals/buffer?sessionId=$($session.id)"
    $before = Invoke-RestMethod $bufferUrl -Headers $auth -TimeoutSec 5
    $sent = Invoke-RestMethod "$base/api/mobile/terminals/input" -Method Post -Headers $auth -ContentType 'application/json' -Body (@{sessionId=$session.id; input="echo MOBILE_PTY_OK>mobile-pty-proof.txt`rtype mobile-pty-proof.txt`r"} | ConvertTo-Json -Compress) -TimeoutSec 5
    $after = Invoke-RestMethod "$bufferUrl&after=$($before.endByte)&waitMs=1000&cols=$($before.cols)&rows=$($before.rows)" -Headers $auth -TimeoutSec 5
    $proof = Join-Path $mobileWorkspace 'mobile-pty-proof.txt'
    for ($attempt = 0; $attempt -lt 45 -and !(Test-Path -LiteralPath $proof); $attempt++) { Start-Sleep -Milliseconds 100 }
    if (!$sent.ok -or $after.endByte -le $before.endByte -or !(Test-Path -LiteralPath $proof) -or (Get-Content -LiteralPath $proof).Trim() -ne 'MOBILE_PTY_OK') {
      throw 'Writing to the phone-created PTY did not reach the exact workspace.'
    }
    $stopped = Invoke-RestMethod "$base/api/mobile/terminals/close" -Method Post -Headers $auth -ContentType 'application/json' -Body (@{sessionId=$session.id} | ConvertTo-Json -Compress) -TimeoutSec 20
    if (!$stopped.ok) { throw 'The phone-created PTY could not be closed.' }
    if ($MobileNotices) {
      Check-MobileNotices $base $auth $gpui.Id $workspace $externalBin $externalHome
    }
    if ($MobilePreferences) {
      Check-MobilePreferences $base $auth $window $mobileWorkspace
    }
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '手机端' $tab
    $null = Wait-Control $window '手机端内容' $group
    Invoke-WorkbenchControl $window '生成新令牌'
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      $newToken = (Wait-Control $window '连接令牌' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
      if ($newToken -and $newToken -ne $token) { break }
      Start-Sleep -Milliseconds 100
    }
    $oldReply = Invoke-WebRequest "$base/api/mobile/status" -Headers $auth -SkipHttpErrorCheck -TimeoutSec 5
    $newReply = Invoke-WebRequest "$base/api/mobile/status" -Headers @{Authorization="Bearer $newToken"} -SkipHttpErrorCheck -TimeoutSec 5
    if ($newToken -eq $token -or $oldReply.StatusCode -ne 401 -or $newReply.StatusCode -ne 200) {
      throw "Mobile token rotation did not revoke the old credential (old HTTP $($oldReply.StatusCode), new HTTP $($newReply.StatusCode))."
    }
    if ($MobilePreferences) {
      $null = $gpui.CloseMainWindow()
      if (!$gpui.WaitForExit(5000)) { throw 'The isolated desktop did not close for the persistence check.' }
      $gpui = [Diagnostics.Process]::Start($launch)
      $handle = Wait-WorkbenchWindow $gpui
      $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
      $reopened = Invoke-RestMethod "$base/api/mobile/status" -Headers @{Authorization="Bearer $newToken"} -TimeoutSec 5
      if ($reopened.themeId -ne 'superhigh-light' -or $reopened.fontStyleId -ne 'system' -or @($reopened.hiddenCliProviderIds).Count -or
          (Get-FileHash -LiteralPath (Join-Path $terminalData 'super-high.db')).Hash -ne $mobileLegacyHash) {
        throw 'The GPUI preferences did not survive restarting with the old database intact.'
      }
      Invoke-WorkbenchControl $window '设置'
      Invoke-WorkbenchControl $window '手机端' $tab
    }
    Invoke-WorkbenchControl $window '停止'
    $null = Wait-Control $window '启动' $button -Enabled
    [pscustomobject]@{ Pid=$gpui.Id; MobileHost='passed'; ProjectSync='passed'; Files='passed'; PTY='passed'; MobileNotices=if ($MobileNotices) { 'passed' }; DesktopNotices=if ($MobileNotices) { 'passed' }; MobilePreferences=if ($MobilePreferences) { 'passed' }; TokenRotation='passed'; Exe=$exePath }
    return
  }
  if ($Automation) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $edit = [Windows.Automation.ControlType]::Edit
    $tab = [Windows.Automation.ControlType]::TabItem
    $storageDate = (Get-Date).AddDays(2).ToString("yyyy-MM-ddTHH:mm")
    $registryPath = Join-Path $workspace '.superhigh/automation.json'
    [IO.Directory]::CreateDirectory((Split-Path -Parent $registryPath)) | Out-Null
    $proof = Join-Path $workspace 'automation-proof.txt'
    $due = (Get-Date).AddMinutes(1)
    $due = $due.AddSeconds(-$due.Second).AddMilliseconds(-$due.Millisecond)
    if (($due - (Get-Date)).TotalSeconds -lt 10) { $due = $due.AddMinutes(1) }
    @{
      version = 1
      tasks = @(@{ id='old-fixture'; scope='project'; title='既有项目任务'; enabled=$true;
        schedule=@{ kind='once'; at=$due.ToString("yyyy-MM-ddTHH:mm") };
        action=@{ kind='command'; command='Add-Content -LiteralPath "automation-proof.txt" -Value $env:SUPERHIGH_WORKSPACE -Encoding UTF8' } })
    } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $registryPath -Encoding utf8NoBOM

    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '自动任务' $tab
    $null = Wait-Control $window '自动任务内容' $group
    $null = Wait-Control $window '定时关闭或重启电脑' $button
    $null = Wait-Control $window '既有项目任务' $button
    Invoke-WorkbenchControl $window '全局'
    Wait-ControlGone $window '既有项目任务' $button
    Invoke-WorkbenchControl $window '新建'
    $null = Wait-Control $window '编辑自动任务' $group
    (Wait-Control $window '任务名称' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('全局验收任务')
    (Wait-Control $window '执行时间' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($storageDate.Replace('T',' '))
    (Wait-Control $window '命令（PowerShell）' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('exit 0')
    Invoke-WorkbenchControl $window '保存'
    $null = Wait-Control $window '全局验收任务' $button
    $globalRegistry = Join-Path $terminalData 'automation.json'
    $stored = (Get-Content -LiteralPath $globalRegistry -Raw | ConvertFrom-Json).tasks[0]
    if ($stored.scope -ne 'global' -or $stored.enabled -or $stored.schedule.at -cne $storageDate -or $stored.action.command -cne 'exit 0') {
      throw 'GPUI did not write a legacy-compatible automation task.'
    }
    Invoke-WorkbenchControl $window '全局验收任务启用'
    $null = Wait-Control $window '全局验收任务启用' $button -Enabled
    if (!(Get-Content -LiteralPath $globalRegistry -Raw | ConvertFrom-Json).tasks[0].enabled) { throw 'The task toggle was not saved.' }
    Invoke-WorkbenchControl $window '全局验收任务'
    (Wait-Control $window '任务名称' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('已经编辑的任务')
    Invoke-WorkbenchControl $window '保存'
    $null = Wait-Control $window '已经编辑的任务' $button
    Invoke-WorkbenchControl $window '删除已经编辑的任务'
    $null = Wait-Control $window '取消' $button
    Invoke-WorkbenchControl $window '取消'
    $null = Wait-Control $window '已经编辑的任务' $button
    Invoke-WorkbenchControl $window '删除已经编辑的任务'
    Invoke-WorkbenchControl $window '删除'
    Wait-ControlGone $window '已经编辑的任务' $button
    if ((Get-Content -LiteralPath $globalRegistry -Raw | ConvertFrom-Json).tasks.Count -ne 0) { throw 'The deleted task remains in the registry.' }
    Invoke-WorkbenchControl $window '返回工作区'
    while ((Get-Date) -lt $due.AddSeconds(12) -and !(Get-Item -LiteralPath $proof -ErrorAction SilentlyContinue).Length) { Start-Sleep -Milliseconds 300 }
    if (!(Test-Path -LiteralPath $proof)) { throw 'The GPUI scheduler did not run the existing project task.' }
    $proofLines = @(Get-Content -LiteralPath $proof)
    $executedPath = if ($proofLines.Count -eq 1) { $proofLines[0] }
    if ($executedPath -and $executedPath.StartsWith('\\?\')) { $executedPath = $executedPath.Substring(4) }
    if ($executedPath -ine $workspace) {
      throw 'The existing automation did not run exactly once in its workspace.'
    }
    Invoke-WorkbenchControl $window '设置'
    Invoke-WorkbenchControl $window '自动任务' $tab
    $null = Wait-Control $window '自动任务内容' $group
    Invoke-WorkbenchControl $window '项目'
    $null = Wait-Control $window '既有项目任务' $button
    $success = $false
    for ($attempt = 0; $attempt -lt 200 -and !$success; $attempt++) {
      $success = !!($window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        Where-Object { $_.Current.Name -like '*上次结果：成功*' })
      if (!$success) { Start-Sleep -Milliseconds 100 }
    }
    if (!$success) { throw 'The GPUI settings did not show the completed run.' }
    [pscustomobject]@{ Pid = $gpui.Id; Automation = 'passed'; ScheduledProject = 'passed'; Exe = $exePath }
    return
  }
  if (($Git -or $Layout -or $LegacyLayout -or $Appearance -or $EditorCommands -or $EditorPicker -or $EditorEncoding -or $EditorSaving -or $EditorFileActions) -and -not ($Terminal -or $Markdown -or $AgentMenu -or $Search)) {
    if ($EditorCommands) {
      [GpuiWorkbenchInput]::SetForegroundWindow($handle) | Out-Null
      Check-SourceEditor $window $handle
    }
    if ($EditorEncoding) { Check-EditorEncoding $window }
    if ($EditorSaving) { Check-EditorSaving $window }
    if ($EditorFileActions) { Check-EditorFileActions $window }
    if ($EditorCommands -or $EditorPicker) { Check-EditorPicker $window $handle }
    return
  }
  Focus-WorkbenchFixture $window $handle
  Click-Control (Wait-Control $window 'nested' ([Windows.Automation.ControlType]::TreeItem)) $handle
  $nested = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TreeItem)
  Click-Control (Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::TreeItem)) $handle
  $null = Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::TabItem)
  Click-Control $nested $handle
  $null = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TabItem)
  $openFiles = Wait-Control $window '打开文件标签列表' ([Windows.Automation.ControlType]::Button)
  Click-Control $openFiles $handle
  $fileMenuType = [Windows.Automation.ControlType]::Menu
  $normalMenu = (Wait-Control $window '已打开的文件' $fileMenuType).Current.BoundingRectangle
  $normalCli = (Wait-Control $window 'CLI 终端' ([Windows.Automation.ControlType]::Group)).Current.BoundingRectangle
  if ([Math]::Abs($normalMenu.Right - $normalCli.Right) -gt 2 -or
      [Math]::Abs($normalMenu.Top - $openFiles.Current.BoundingRectangle.Top) -gt 2) {
    throw "The file menu does not meet the normal CLI divider and trigger. Menu=$normalMenu CLI=$normalCli"
  }
  $openedFile = Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::MenuItem)
  $openedFileBounds = $openedFile.Current.BoundingRectangle
  Assert-Foreground $handle
  if (-not [GpuiWorkbenchInput]::SetCursorPos($openedFileBounds.X + $openedFileBounds.Width / 2, $openedFileBounds.Y + $openedFileBounds.Height / 2)) {
    throw 'The open file list row is unreachable.'
  }
  $editorValuePattern = [Windows.Automation.ValuePattern]::Pattern
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    $editor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
    if ($editor.GetCurrentPattern($editorValuePattern).Current.Value.Trim() -ceq 'one') { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 20) { throw 'Hovering the open file list did not preview the file.' }
  [GpuiWorkbenchInput]::SetCursorPos($nested.Current.BoundingRectangle.X + 2, $nested.Current.BoundingRectangle.Y + 2) | Out-Null
  for ($attempt = 0; $attempt -lt 20; $attempt++) {
    $editor = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
    if ($editor.GetCurrentPattern($editorValuePattern).Current.Value.Trim() -ceq 'nested file') { break }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 20) { throw 'Leaving the file list did not restore the previously selected file.' }
  Click-Control (Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::MenuItem)) $handle
  Wait-ControlGone $window 'notes.txt' ([Windows.Automation.ControlType]::MenuItem)
  Invoke-WorkbenchControl $window '切换左右布局'
  $null = Check-WorkspaceAlignment $window $true
  $openFiles = Wait-Control $window '打开文件标签列表' ([Windows.Automation.ControlType]::Button)
  Click-Control $openFiles $handle
  $swappedMenu = (Wait-Control $window '已打开的文件' $fileMenuType).Current.BoundingRectangle
  $swappedCli = (Wait-Control $window 'CLI 终端' ([Windows.Automation.ControlType]::Group)).Current.BoundingRectangle
  if ([Math]::Abs($swappedMenu.Left - $swappedCli.Left) -gt 2 -or
      [Math]::Abs($swappedMenu.Top - $openFiles.Current.BoundingRectangle.Top) -gt 2) {
    throw "The file menu does not meet the mirrored CLI divider and trigger. Menu=$swappedMenu CLI=$swappedCli"
  }
  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('{ESC}')
  Wait-ControlGone $window '已打开的文件' $fileMenuType
  Invoke-WorkbenchControl $window '切换左右布局'
  $null = Check-WorkspaceAlignment $window $false
  Start-Sleep -Milliseconds 200
  $code = Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)
  Click-Control $code $handle
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $focused = [Windows.Automation.AutomationElement]::FocusedElement
    if ($focused.Current.ProcessId -eq $gpui.Id -and $focused.Current.Name -eq '代码编辑器') { break }
    if ($attempt -eq 2) {
      Invoke-WorkbenchControl $window 'notes.txt' ([Windows.Automation.ControlType]::TabItem)
    }
    Start-Sleep -Milliseconds 100
  }
  if ($attempt -eq 30) {
    throw "The code editor did not receive keyboard focus. Editor=$($code.Current.BoundingRectangle), focused PID=$($focused.Current.ProcessId) ($($focused.Current.ControlType.ProgrammaticName))."
  }

  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('^{HOME}')
  [GpuiWorkbenchInput]::EnterText('验证')
  $null = Wait-Control $window 'notes.txt •' ([Windows.Automation.ControlType]::TabItem)
  [Windows.Forms.SendKeys]::SendWait('^s')
  $expected = [BitConverter]::ToString($encoding.GetPreamble() + $encoding.GetBytes("验证one`r`n"))
  for ($attempt = 0; $attempt -lt 30; $attempt++) {
    $actual = [BitConverter]::ToString([IO.File]::ReadAllBytes($notes))
    if ($actual -eq $expected) { break }
    Start-Sleep -Milliseconds 100
  }
  if ($actual -ne $expected) { throw "Ctrl+S produced $actual. Expected fixture bytes $expected." }

  Assert-Foreground $handle
  [Windows.Forms.SendKeys]::SendWait('{F1}')
  Start-Sleep -Milliseconds 250
  if (Get-Control $window 'notes.txt' ([Windows.Automation.ControlType]::TreeItem)) { throw 'F1 did not hide the file tree.' }
  [Windows.Forms.SendKeys]::SendWait('{F1}')
  $null = Wait-Control $window 'notes.txt' ([Windows.Automation.ControlType]::TreeItem)
  [GpuiWorkbenchInput]::EnterText('暂存')
  $null = Wait-Control $window 'notes.txt •' ([Windows.Automation.ControlType]::TabItem)
  Click-Control (Wait-Control $window '关闭文件标签 notes.txt' ([Windows.Automation.ControlType]::Button)) $handle
  Click-Confirmation $gpui.Id '取消'
  $null = Wait-Control $window 'notes.txt •' ([Windows.Automation.ControlType]::TabItem)
  Start-Sleep -Milliseconds 250
  Click-Control (Wait-Control $window '代码编辑器' ([Windows.Automation.ControlType]::Edit)) $handle
  [Windows.Forms.SendKeys]::SendWait('^w')
  Click-Confirmation $gpui.Id '放弃修改并关闭'
  Start-Sleep -Milliseconds 250
  if (Get-Control $window 'notes.txt •' ([Windows.Automation.ControlType]::TabItem)) { throw 'The confirmed close did not remove the dirty tab.' }
  $null = Wait-Control $window 'check.txt' ([Windows.Automation.ControlType]::TabItem)
  if ([BitConverter]::ToString([IO.File]::ReadAllBytes($notes)) -ne $expected) { throw 'Discarding the tab wrote the unsaved document.' }
  if ($Search) {
    Enter-Search $window $handle '^p' 'target.yaml:2:4'
    $null = Wait-Control $window 'target.yaml' ([Windows.Automation.ControlType]::Button)
    [Windows.Forms.SendKeys]::SendWait('{ENTER}')
    $null = Wait-Control $window 'target.yaml' ([Windows.Automation.ControlType]::TabItem)
    [GpuiWorkbenchInput]::EnterText('定位')
    $null = Wait-Control $window 'target.yaml •' ([Windows.Automation.ControlType]::TabItem)
    [Windows.Forms.SendKeys]::SendWait('^s')
    $null = Wait-Control $window 'target.yaml' ([Windows.Automation.ControlType]::TabItem)
    if ([IO.File]::ReadAllText($searchFile) -cne "# first`r`n句😀定位needle: yes`r`n") {
      throw 'Filename search did not place the editor caret at the requested UTF-16 location.'
    }
    [GpuiWorkbenchInput]::EnterText('暂态')
    $null = Wait-Control $window 'target.yaml •' ([Windows.Automation.ControlType]::TabItem)
    Enter-Search $window $handle '^+g' '暂态 .yaml'
    Click-Control (Wait-Control $window 'nested/target.yaml:2:6' ([Windows.Automation.ControlType]::Button)) $handle
    Wait-ControlGone $window 'nested/target.yaml:2:6' ([Windows.Automation.ControlType]::Button)
    $null = Wait-Control $window 'target.yaml •' ([Windows.Automation.ControlType]::TabItem)
    Assert-Foreground $handle
    [GpuiWorkbenchInput]::EnterText('写入')
    [Windows.Forms.SendKeys]::SendWait('^s')
    $null = Wait-Control $window 'target.yaml' ([Windows.Automation.ControlType]::TabItem)
    $searchText = [IO.File]::ReadAllText($searchFile)
    if ($searchText -cne "# first`r`n句😀定位写入暂态needle: yes`r`n") {
      throw "Content search edited the existing buffer at the wrong location: $($searchText | ConvertTo-Json -Compress)."
    }
    [IO.File]::WriteAllText((Join-Path $workspace 'external-spot-a.yaml'), 'external')
    [IO.File]::WriteAllText((Join-Path $workspace 'external-spot-b.yaml'), 'external')
    Enter-Search $window $handle '^p' 'external-spot'
    $first = Wait-Control $window 'external-spot-a.yaml' ([Windows.Automation.ControlType]::Button)
    $second = Wait-Control $window 'external-spot-b.yaml' ([Windows.Automation.ControlType]::Button)
    $secondName = if ($first.Current.BoundingRectangle.Y -lt $second.Current.BoundingRectangle.Y) {
      $second.Current.Name
    } else {
      $first.Current.Name
    }
    [Windows.Forms.SendKeys]::SendWait('{DOWN}{ENTER}')
    $null = Wait-Control $window $secondName ([Windows.Automation.ControlType]::TabItem)
    Enter-Search $window $handle '^p' 'external-spot'
    $null = Wait-Control $window $secondName ([Windows.Automation.ControlType]::Button)
    [Windows.Forms.SendKeys]::SendWait('{ESC}')
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      if (-not (Get-Control $window $secondName ([Windows.Automation.ControlType]::Button))) { break }
      Start-Sleep -Milliseconds 100
    }
    if ($attempt -eq 30) {
      throw 'Escape did not dismiss the search results.'
    }
  }
  if ($Markdown) {
    $button = [Windows.Automation.ControlType]::Button
    $group = [Windows.Automation.ControlType]::Group
    $edit = [Windows.Automation.ControlType]::Edit
    $tree = [Windows.Automation.ControlType]::TreeItem
    Click-Control (Wait-Control $window 'readme.md' $tree) $handle
    Wait-ControlGone $window 'MD标题 目录面板' $group
    Invoke-WorkbenchControl $window 'MD标题 目录'
    $panel = Wait-Control $window 'MD标题 目录面板' $group
    $query = (Wait-Control $panel '搜索MD标题' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    Wait-ControlGone $panel 'Fixture' $button
    Wait-ControlGone $panel 'Fenced example' $button
    $query.SetValue('深处')
    Wait-ControlGone $panel 'First heading' $button
    Click-Control (Wait-Control $panel '深处标题' $button) $handle
    $null = Wait-Control $window '源码' $button
    Invoke-WorkbenchControl $window '源码'
    $panel = Wait-Control $window 'MD标题 目录面板' $group
    Click-Control (Wait-Control $panel '深处标题' $button) $handle
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    Wait-EditorText $window ($markdownNavigationSource.Replace('## 深处标题', '定位## 深处标题'))
    Set-OpenEditorText $window $markdownNavigationSource
    Invoke-WorkbenchControl $window '渲染'
    $panel = Wait-Control $window 'MD标题 目录面板' $group
    $query = (Wait-Control $panel '搜索MD标题' $edit).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    $query.SetValue('')
    Click-Control (Wait-Control $window 'navigation.yml' $tree) $handle
    $yamlPanel = Wait-Control $window 'YAML 目录面板' $group
    Wait-ControlGone $yamlPanel 'nested' $button
    Click-Control (Wait-Control $yamlPanel '目标: 键' $button) $handle
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      $focused = [Windows.Automation.AutomationElement]::FocusedElement
      if ($focused.Current.ProcessId -eq $gpui.Id -and $focused.Current.Name -eq '代码编辑器') { break }
      Start-Sleep -Milliseconds 100
    }
    if ($attempt -eq 30) { throw 'The YAML outline did not return focus to the native editor.' }
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    Wait-EditorText $window ($yamlNavigationSource.Replace('"目标: 键"', '定位"目标: 键"'))
    Set-OpenEditorText $window $yamlNavigationSource

    $yamlError = $null
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty, $button)
    for ($attempt = 0; $attempt -lt 45; $attempt++) {
      $yamlError = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition) |
        Where-Object { $_.Current.Name -like 'YAML 第 5 行：*' } |
        Select-Object -First 1
      if ($yamlError) { break }
      Start-Sleep -Milliseconds 100
    }
    if (!$yamlError) { throw 'The YAML syntax warning did not report the malformed line.' }
    $warning = $yamlError.Current.Name
    Click-Control $yamlError $handle
    [GpuiWorkbenchInput]::TypeWindowText($handle, '定位')
    Wait-EditorText $window ($yamlNavigationSource.Replace("`tbad", "定位`tbad"))
    Set-OpenEditorText $window ($yamlNavigationSource.Replace("`t", '  '))
    Wait-ControlGone $window $warning $button
    $null = Wait-Control (Wait-Control $window 'YAML 目录面板' $group) '目标: 键' $button
    Set-OpenEditorText $window $yamlNavigationSource
    Click-Control (Wait-Control $window 'readme.md' ([Windows.Automation.ControlType]::TabItem)) $handle
    $initialOutline = (Wait-Control $window 'MD标题 目录面板' $group).Current.BoundingRectangle
    [GpuiWorkbenchInput]::DragWindow($handle, ($initialOutline.Left + $initialOutline.Width / 2), ($initialOutline.Top + 12), -36)
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
      $position = (Wait-Control $window 'MD标题 目录面板' $group).Current.BoundingRectangle
      if ($position.Left -lt $initialOutline.Left - 10) { break }
      Start-Sleep -Milliseconds 100
    }
    if ($attempt -eq 30) { throw 'Dragging the Markdown outline did not change its position.' }
    Check-EditorColors $window $handle
    Check-MarkdownReader $window $handle
    [pscustomobject]@{ Pid = $gpui.Id; MarkdownOutline='passed'; MarkdownReader='passed'; YamlOutline='passed'; YamlDiagnostics='passed'; EditorColors='passed'; Exe=$exePath }
  }
  if ($AgentMenu) {
    Click-Control (Wait-Control $window 'Agent' ([Windows.Automation.ControlType]::Button)) $handle
    $null = Wait-Control $window 'Codex' ([Windows.Automation.ControlType]::Button)
    $null = Wait-Control $window 'Claude Code' ([Windows.Automation.ControlType]::Button)
    Assert-Foreground $handle
    [Windows.Forms.SendKeys]::SendWait('{ESC}')
    Start-Sleep -Milliseconds 250
  }
  if ($Terminal) {
    Click-Control (Wait-Control $window '终端' ([Windows.Automation.ControlType]::Button)) $handle
    $null = Wait-Control $window '终止终端' ([Windows.Automation.ControlType]::Button)
    $statePath = Get-ChildItem -LiteralPath (Join-Path $terminalData 'agent-hosts') -Directory |
      ForEach-Object { Join-Path $_.FullName 'state.json' } | Select-Object -First 1
    $workerPid = (Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json).process.pid
    $viewport = Wait-Control $window '终端输出' ([Windows.Automation.ControlType]::Group)
    Click-Control $viewport $handle
    [GpuiWorkbenchInput]::EnterText('echo GPUI_PTY_OK>gpui-proof.txt')
    [Windows.Forms.SendKeys]::SendWait('{ENTER}')
    $proof = Join-Path $workspace 'gpui-proof.txt'
    for ($attempt = 0; $attempt -lt 30 -and -not (Test-Path -LiteralPath $proof); $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if (-not (Test-Path -LiteralPath $proof) -or ([IO.File]::ReadAllText($proof).Trim() -ne 'GPUI_PTY_OK')) {
      throw 'The command did not write its probe file in the workspace.'
    }
    [GpuiWorkbenchInput]::EnterText('type gpui-proof.txt')
    [Windows.Forms.SendKeys]::SendWait('{ENTER}')
    $null = Wait-Control $viewport 'GPUI_PTY_OK' ([Windows.Automation.ControlType]::Group)

    $null = $gpui.CloseMainWindow()
    if (-not $gpui.WaitForExit(5000)) { throw 'The workbench would not close with its PTY detached.' }
    if (-not (Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) { throw 'Closing the workbench interrupted the PTY.' }
    $gpui = [Diagnostics.Process]::Start($launch)
    $handle = Wait-WorkbenchWindow $gpui
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    [GpuiWorkbenchInput]::SetForegroundWindow($handle) | Out-Null
    $stop = Wait-Control $window '终止终端' ([Windows.Automation.ControlType]::Button)
    $viewport = Wait-Control $window '终端输出' ([Windows.Automation.ControlType]::Group)
    $null = Wait-Control $viewport 'GPUI_PTY_OK' ([Windows.Automation.ControlType]::Group)
    Click-Control $stop $handle
    for ($attempt = 0; $attempt -lt 50 -and (Get-Process -Id $workerPid -ErrorAction SilentlyContinue); $attempt++) {
      Start-Sleep -Milliseconds 100
    }
    if (Get-Process -Id $workerPid -ErrorAction SilentlyContinue) { throw 'The PTY host did not exit from the GPUI stop action.' }
  }
  if ($EditorCommands) {
    Check-SourceEditor $window $handle
  }
  if ($EditorEncoding) { Check-EditorEncoding $window }
  if ($EditorSaving) { Check-EditorSaving $window }
  if ($EditorFileActions) { Check-EditorFileActions $window }
  if ($EditorCommands -or $EditorPicker) { Check-EditorPicker $window $handle }
  [pscustomobject]@{ Pid = $gpui.Id; Tree = 'passed'; Tabs = 'passed'; EncodedSave = 'passed'; ExplorerToggle = 'passed'; DirtyTabClose = 'passed'; Search = if ($Search) { 'passed' }; Markdown = if ($Markdown) { 'passed' }; Editor = if ($EditorCommands) { 'passed' }; AgentMenu = if ($AgentMenu) { 'passed' }; Pty = if ($Terminal) { 'passed' }; Reconnect = if ($Terminal) { 'passed' }; HostPid = $workerPid }
} finally {
  if ($gpui -and -not $gpui.HasExited) {
    $null = $gpui.CloseMainWindow()
    if (-not $gpui.WaitForExit(3000)) {
      Stop-Process -Id $gpui.Id
      $null = $gpui.WaitForExit(3000)
    }
  }
  if ($channelWorker) {
    if (!$channelWorker.HasExited) {
      [IO.File]::WriteAllText((Join-Path $channelFolder 'stop'), '')
      if (!$channelWorker.WaitForExit(3000)) { $channelWorker.Kill() }
    }
    if (!$channelWorker.WaitForExit(3000)) { throw 'The isolated channel fixture did not stop.' }
    $channelWorker.Dispose()
  }
  if ($DshEditor -and $dshFixture) { Stop-DshFixture $dshFixture }
  if ($DesktopViewer -and $viewerRegistryPath -match '\ASoftware\\SuperHigh\\GPUIViewerTests\\[a-f0-9]{32}\z') {
    [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($viewerRegistryPath, $false)
  }
  if ($gpui -and (Get-Process -Id $gpui.Id -ErrorAction SilentlyContinue)) { throw 'The isolated GPUI test process did not exit.' }
  if ($bbModelFixture) {
    $owned = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
      $_.CommandLine -and $_.CommandLine.IndexOf($bbModelTemp, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $_.CommandLine.IndexOf($bbModelFixture, [StringComparison]::OrdinalIgnoreCase) -ge 0
    })
    foreach ($process in $owned) {
      $live = Get-Process -Id $process.ProcessId -ErrorAction SilentlyContinue
      if (!$live -or [Math]::Abs(($live.StartTime - $process.CreationDate).TotalMilliseconds) -gt 1) { continue }
      Write-Verbose "Isolated BBModel server PID $($process.ProcessId), started $($process.CreationDate)"
      $live.Kill()
      if (!$live.WaitForExit(3000)) { throw 'The isolated Blockbench preview service did not exit.' }
    }
    if ($owned -and (Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ProcessId -in $owned.ProcessId -and $_.CreationDate -in $owned.CreationDate })) {
      throw 'An isolated Blockbench preview process remains.'
    }
    Get-ChildItem -LiteralPath $bbModelFixture -Directory -ErrorAction SilentlyContinue |
      Where-Object LinkType -eq 'Junction' | ForEach-Object { [IO.Directory]::Delete($_.FullName) }
  }
  if ($Git) {
    Get-FixtureReplay $sandbox | ForEach-Object { Stop-Process -Id $_.ProcessId }
    Wait-FixtureReplay $sandbox -Stopped
  }
  if ($ExternalAgent -or $MobileNotices) {
    Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object {
      $_.CommandLine -like "*$sandbox*" -and $_.CommandLine -like '*external-roaming*'
    } | ForEach-Object { Stop-Process -Id $_.ProcessId }
  }
  if (($PreviewNavigation -or $Terminal -or $MultiTerminal -or $Workspaces -or $Composer -or $Chat -or $PromptHistory -or $Iui -or $ExternalAgent -or $MobileHost) -and (Test-Path -LiteralPath $terminalData)) {
    @'
import json
import pathlib
import runpy
import sys

protocol = runpy.run_path(sys.argv[1])
for path in pathlib.Path(sys.argv[2]).glob("agent-hosts/*/state.json"):
    record = json.loads(path.read_bytes())
    pid = record["process"]["pid"]
    if protocol["identity"](pid) == record["process"]:
        protocol["rpc"](record, "terminate")
        protocol["wait_for"](lambda: protocol["identity"](pid) != record["process"], 15)
'@ | python - (Join-Path $root 'scripts/check-agent-host.py') $terminalData
    if ($LASTEXITCODE -ne 0) { throw 'The isolated PTY fixture did not close.' }
  }
  $fixture = Get-Item -LiteralPath $sandbox
  $tmpRoot = (Get-Item -LiteralPath $sandboxRoot).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
  if ($fixture.LinkType -or $fixture.Parent.FullName -ne $tmpRoot -or $fixture.Name -notmatch '^gpui-workbench-[a-f0-9]{32}$') {
    throw 'GPUI smoke-test fixture path changed.'
  }
  for ($attempt = 0; $attempt -lt 30 -and (Test-Path -LiteralPath $fixture.FullName); $attempt++) {
    try {
      Remove-Item -LiteralPath $fixture.FullName -Recurse -Force
    } catch [System.IO.IOException] {
      if ($attempt -eq 29) { throw }
      Start-Sleep -Milliseconds 100
    }
  }
}
