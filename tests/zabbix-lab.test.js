import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  statSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { inspectMapping } from '../server/zabbix.js'

test('Commissioning requests metadata only on selected items and rejects mixed hosts, stale clocks and byte counters', async () => {
  const now = Math.floor(Date.now() / 1000)
  const cfg = {
    url: 'https://example.test/api_jsonrpc.php',
    token: 'test-only',
    routers: [{ uptime: '21', rx: '22', tx: '23' }],
  }
  const items = ['uptime', 'bps', 'bps'].map((units, i) => ({
    itemid: String(21 + i),
    hostid: '100',
    units,
    value_type: '3',
    lastvalue: '100',
    state: '0',
    status: '0',
    lastclock: String(now - 10 - i),
  }))
  const check = async () =>
    (
      await inspectMapping(
        cfg,
        async (url, options) => {
          const req = JSON.parse(options.body)
          assert.equal(req.method, 'item.get')
          assert.equal(options.redirect, 'error')
          assert.deepEqual(req.params.itemids, ['21', '22', '23'])
          assert.ok(req.params.output.includes('units'))
          return { ok: true, json: async () => ({ result: items }) }
        },
        now * 1000,
      )
    )[0]
  assert.deepEqual(await check(), {
    router: 1,
    ages: { uptime: 10, rx: 11, tx: 12 },
    problems: [],
  })
  items[2].units = 'Bps'
  items[1].lastclock = String(now - 301)
  items[2].hostid = '200'
  assert.equal((await check()).problems.length, 3)
  items.length = 0
  assert.match((await check()).problems.join(' '), /Missing/)
})

test('Lab is a private two-service project without the demo, API or network devices', () => {
  const spec = readFileSync('deploy/zabbix/compose.yaml', 'utf8')
  assert.match(spec, /internal: true/)
  assert.match(spec, /ZBX_LISTENIP: 127\.0\.0\.1/)
  assert.match(spec, /status=3 AND lastaccess/)
  assert.doesNotMatch(
    spec,
    /^\s*(ports|network_mode|privileged|build):|docker\.sock|18092|18443|ZABBIX_TOKEN/m,
  )
  assert.equal((spec.match(/<<: \*common/g) || []).length, 2)
  assert.match(spec, /mem_limit: 320m/)
  assert.match(spec, /memswap_limit: 320m/)
  assert.match(spec, /pull_policy: never/)
  const server = spec.split('  server:')[1]
  assert.doesNotMatch(server.split('\nnetworks:')[0], /bootstrap/)
})

test(
  'Lab launcher simulated Docker lifecycle guards capacity, pins digests, reuses credentials and stops only its own failed start',
  { skip: process.platform !== 'linux' || process.getuid() === 0 },
  (t) => {
    const home = mkdtempSync(join(tmpdir(), 'preventix-zabbix-'))
    t.after(() => rmSync(home, { force: true, recursive: true }))
    const state = join(home, '.local/share/aryanet-zabbix-lab')
    const tool = (name, s) =>
      writeFileSync(join(home, name), '#!/bin/bash\n' + s, { mode: 0o700 })
    tool(
      'awk',
      'if [[ "$*" == *"/proc/meminfo"* ]]; then echo "$RAM"; else /usr/bin/awk "$@"; fi',
    )
    tool('df', 'echo header; echo "dev 0 0 4000000"')
    tool(
      'docker',
      `
shift 2
echo "$*" >> "$HOME/actions"
case "$*" in
 'info --format '*) echo /var/lib/docker ;;
 'image inspect '*) name=\${!#}; printf '%s@sha256:%064d\\n' "\${name%:*}" 1 ;;
 'inspect '*) echo 'healthy 0' ;;
 'compose '*' ps -q '*) echo abc ;;
 'compose '*' exec '*) if [[ "$FAIL" != yes ]]; then echo ZABBIX_ENGINE_OK; fi ;;
esac`,
    )
    const invoke = (op, RAM = '1186', FAIL = 'no') =>
      spawnSync('bash', ['deploy/zabbix.sh', op], {
        encoding: 'utf8',
        env: { PATH: home + ':/usr/bin:/bin', HOME: home, RAM, FAIL },
      })
    const log = () => readFileSync(join(home, 'actions'), 'utf8')
    assert.equal(invoke('check').status, 0)
    assert.equal(existsSync(state), false)
    assert.equal(invoke('up', '700').status, 1)
    assert.doesNotMatch(log(), /pull | up |stop /)
    const up = invoke('up')
    assert.equal(up.status, 0, up.stderr)
    assert.match(up.stdout, /ZABBIX_ENGINE_OK/)
    assert.equal(statSync(state).mode & 0o777, 0o700)
    const read = (f) => readFileSync(join(state, f), 'utf8')
    const key = read('engine_password')
    assert.notEqual(key, read('bootstrap'))
    assert.ok(!log().includes(key.trim()))
    assert.equal((read('images.env').match(/@sha256:/g) || []).length, 2)
    assert.equal(invoke('status').status, 0)
    assert.equal(invoke('up', '1186', 'yes').status, 1)
    assert.match(log(), /stop server postgres/)
    assert.doesNotMatch(log(), /down|prune|dev2117|--volumes/)
    assert.equal((log().match(/pull /g) || []).length, 2)
    assert.equal(read('engine_password'), key)
  },
)
