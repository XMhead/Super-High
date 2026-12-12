import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const textExtensions = new Set(['.md', '.json', '.yaml', '.yml', '.toml', '.py', '.ps1', '.mjs', '.js', '.ts', '.txt', '.sh'])
const productRoots = ['program files', 'program files (x86)', 'programdata', 'windows']
const fixtureNames = new Set(['fixture', 'fixtures', 'example', 'examples', 'sample', 'samples', 'alice', 'bob', 'test', 'tests'])

// A fixture exemption applies only to a test file and a recognizably synthetic path.
// Standard OS/product locations and variable-based examples are portable references.
export function isPersonalPath(value, filename, fixtureFiles = []) {
  const normalized = value.replaceAll('\\', '/').replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  const windows = /^[a-z]:\//i.test(normalized)
  const unixUser = /^\/(?:home|Users)\//.test(normalized)
  if (!windows && !unixUser) return false
  const relative = windows ? normalized.slice(3) : normalized.replace(/^\/(?:home|Users)\//, '')
  if (!relative) return false
  if (/^(?:[<$%{]|\.\.\.|…)/.test(relative)) return false
  if (windows && /^Users\/(?:[<$%{]|\.\.\.|…)/i.test(relative)) return false
  if (windows && productRoots.some(root => relative.toLowerCase() === root || relative.toLowerCase().startsWith(`${root}/`))) return false
  const normalizedFile = filename.replaceAll('\\', '/')
  const fixtureFile = fixtureFiles.includes(normalizedFile) || /(?:^|\/)(?:test_[^/]+|[^/]+[._-](?:test|spec))\.[^/]+$/.test(normalizedFile)
  const segments = relative.toLowerCase().split('/')
  const syntheticRoot = fixtureNames.has(segments[0]) || (segments[0] === 'users' && fixtureNames.has(segments[1]))
  const genericRoot = ['workspace', 'project', 'repo'].includes(segments[0])
  const fixtureMarker = segments.some(segment => fixtureNames.has(segment) || /^fixture[._-]/i.test(segment))
  if (fixtureFile && (syntheticRoot || (genericRoot && fixtureMarker))) return false
  return true
}

export function audit(root, skillRoots, fixtureFiles = []) {
  const failures = []
  let files = 0
  function visit(directory) {
    if (!fs.existsSync(directory)) return
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (['.git', '__pycache__', 'node_modules'].includes(entry.name)) continue
      const absolute = path.join(directory, entry.name)
      const relative = path.relative(root, absolute).replaceAll('\\', '/')
      if (entry.isSymbolicLink()) {
        failures.push({ path: relative, reason: 'bundled-skill-link' })
      } else if (entry.isDirectory()) visit(absolute)
      else if (entry.isFile() && textExtensions.has(path.extname(entry.name).toLowerCase())) {
        files++
        const lines = fs.readFileSync(absolute, 'utf8').split(/\r?\n/)
        for (let index = 0; index < lines.length; index++) {
          // Inspect every path start, even when several paths share a prose line.
          const starts = [...lines[index].matchAll(/\b[A-Za-z]:(?:\\+|\/)|(?<![A-Za-z]:)\/(?:home|Users)\//g)]
          const candidates = starts.map(match => lines[index].slice(match.index).split(/["'`|]/, 1)[0].trim())
          if (candidates.some(value => isPersonalPath(value.trim(), relative, fixtureFiles))) {
            // Report location/reason only: do not echo private path contents.
            failures.push({ path: relative, line: index + 1, reason: 'personal-absolute-path' })
          }
        }
      }
    }
  }
  for (const item of skillRoots) {
    const target = path.resolve(root, item)
    const relative = path.relative(root, target)
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Skill root must stay inside the inspected tree')
    visit(target)
  }
  return { ok: failures.length === 0, files, failures }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [rootArgument, manifestArgument] = process.argv.slice(2)
  if (!rootArgument || !manifestArgument) {
    console.error('Usage: node audit-portable-skills.mjs <public-tree> <private-manifest.json>')
    process.exitCode = 2
  } else {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestArgument, 'utf8').replace(/^\uFEFF/, ''))
      const result = audit(path.resolve(rootArgument), manifest.portableSkillRoots ?? [], manifest.portableSkillFixtureFiles ?? [])
      console.log(JSON.stringify(result))
      process.exitCode = result.ok ? 0 : 1
    } catch (error) {
      console.error(error.message)
      process.exitCode = 2
    }
  }
}
