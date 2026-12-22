import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { X509Certificate } from 'node:crypto'

// One approved client. The VM forwards TCP directly, never trust proxy headers.
export function demoHttps(app, { host, client, directory }) {
  if (
    !isIPv4(host) ||
    !isIPv4(client) ||
    [host, client].some(
      (ip) => +ip.split('.')[0] === 0 || +ip.split('.')[0] >= 224,
    )
  )
    throw Error('Expected one server and one client IPv4 address')
  const keyPath = join(directory, 'server.key')
  if (statSync(keyPath).mode & 0o077)
    throw Error('The HTTPS key must be owner-only')
  const cert = readFileSync(join(directory, 'server.crt'))
  const leaf = new X509Certificate(cert)
  if (
    !leaf.checkIP(host) ||
    leaf.validToDate <= new Date() ||
    leaf.validFromDate > new Date()
  )
    throw Error('Invalid demo HTTPS certificate for this IP')
  const authority = host + ':18443'
  const listener = createServer(
    {
      key: readFileSync(keyPath),
      cert,
      minVersion: 'TLSv1.2',
      handshakeTimeout: 8000,
      headersTimeout: 10000,
      requestTimeout: 20000,
    },
    (req, res) => {
      if (
        req.headers.host !== authority ||
        (req.headers.origin && req.headers.origin !== 'https://' + authority) ||
        req.socket.remoteAddress !== client
      ) {
        res.writeHead(403, { 'Cache-Control': 'no-store', Connection: 'close' })
        res.end()
        return
      }
      app(req, res)
    },
  )
  listener.maxConnections = 64
  return listener
}
