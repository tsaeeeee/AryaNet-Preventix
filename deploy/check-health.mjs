// Run on a separate monitoring host or via cron. No business data is sent.
import { connector } from '../server/jobs.js'
export async function probe(url, alert, transport = fetch) {
  let ok = false
  try {
    const r = await transport(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    ok = r.ok && (await r.json()).ok === true
  } catch {}
  if (!ok && alert)
    await alert({
      key: 'preventix-health-' + Math.floor(Date.now() / 900000),
      status: 'unhealthy',
    })
  return ok
}
if (import.meta.main) {
  const { HEALTH_URL, ALERT_URL, ALERT_TOKEN } = process.env
  if (
    !(await probe(
      HEALTH_URL || 'http://127.0.0.1:18092/api/health',
      connector(ALERT_URL, ALERT_TOKEN),
    ))
  ) {
    console.error('Preventix health check failed')
    process.exitCode = 1
  }
}
