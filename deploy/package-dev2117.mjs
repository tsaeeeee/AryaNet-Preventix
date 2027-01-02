// Run after npm ci, tests and the Vite build on the build host, never on 2117.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

assert(process.argv[2], 'Specify an output .tgz outside the source tree')
const output = resolve(process.argv[2])
const staging = mkdtempSync(join(tmpdir(), 'preventix-'))
const json = (path) => JSON.parse(readFileSync(path, 'utf8'))
const lock = json('package-lock.json').packages
const seen = new Set()
const licenses = /^(license|licence|notice|copyright)(\..*)?$/i

function copyFile(path) {
  assert(lstatSync(path).isFile(), path)
  cpSync(path, join(staging, path))
}

function add(name) {
  if (seen.has(name)) return
  seen.add(name)
  const dir = 'node_modules/' + name
  const entry = lock[dir]
  assert(
    entry?.integrity && !entry.hasInstallScript && !entry.optionalDependencies,
    name,
  )
  assert.equal(json(dir + '/package.json').version, entry.version, name)
  for (const file of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(file.parentPath, file.name)
    if (
      ['@pdf-lib/upng', '@pdf-lib/standard-fonts', 'pako'].includes(name) &&
      path.startsWith(dir + '/dist/')
    )
      continue
    if (
      name === 'pdf-lib' &&
      !path.startsWith(dir + '/cjs/') &&
      file.parentPath !== dir
    )
      continue
    assert(
      !file.isSymbolicLink() &&
        !path.endsWith('.node') &&
        file.name !== 'node_modules',
      path,
    )
    if (
      file.isFile() &&
      (/\.(?:c?js|mjs|json)$/.test(file.name) || licenses.test(file.name))
    )
      copyFile(path)
  }
  for (const dep of Object.keys({
    ...entry.dependencies,
    ...entry.peerDependencies,
  })) {
    assert(
      !lock[dir + '/node_modules/' + dep],
      'Review nested dependency ' + dep,
    )
    add(dep)
  }
}

try {
  for (const dep of [
    'express',
    'express-rate-limit',
    'helmet',
    'zod',
    'pdf-lib',
    'jpeg-js',
  ])
    add(dep)
  for (const dep of [
    'vue',
    'vuetify',
    '@lucide/vue',
    '@fontsource-variable/plus-jakarta-sans',
  ]) {
    const dir = 'node_modules/' + dep
    const files = readdirSync(dir).filter((f) => licenses.test(f))
    assert(files.length, dep)
    for (const file of files) copyFile(join(dir, file))
  }
  copyFile('dist/index.html')
  copyFile('dist/aryanet.png')
  copyFile('dist/aryanet-tab.png')
  for (const asset of readdirSync('dist/assets')) {
    assert(/\.(js|css|woff2)$/.test(asset), asset)
    copyFile('dist/assets/' + asset)
  }
  execFileSync('tar', [
    '--sort=name',
    '--mtime=@0',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '--mode=u+rwX,go+rX,go-w',
    '-czf',
    output,
    '-C',
    staging,
    'dist',
    'node_modules',
  ])
  console.log(
    createHash('sha256').update(readFileSync(output)).digest('hex'),
    output,
  )
} finally {
  rmSync(staging, { recursive: true, force: true })
}
