// Run from a trusted UAT shell only. Does not start Preventix or touch SQLite.
import { parseConfig, inspectMapping } from '../server/zabbix.js'

try {
  const config = parseConfig(process.env)
  if (!config) throw Error()
  const reports = await inspectMapping(config)
  for (const { router, ages, problems } of reports) {
    console.log(
      'Router #' + router,
      problems.length ? problems.join(' / ') : 'Metadata OK',
      'Sample ages in seconds',
      ages,
    )
    if (problems.length) process.exitCode = 1
  }
  if (!process.exitCode)
    console.log(
      'Compare interface, direction, rate conversion and values against the physical devices before acceptance.',
    )
} catch {
  console.error(
    'Check the approved HTTPS API, read token, configured router list and item permissions.',
  )
  process.exitCode = 1
}
