import { readFileSync } from 'node:fs'
import { database, addUser, passwordValid, audit } from './core.js'
import { importMap } from './field.js'
import { staffKeys } from './mfa.js'

export async function provisionDemo(db, password) {
  if (!/^[a-f0-9]{32}$/.test(password))
    throw Error('Missing demo owner credential')
  const owner = db.one("SELECT * FROM users WHERE email='owner@demo.test'")
  if (
    owner &&
    (owner.role !== 'Owner' || !(await passwordValid(owner, password)))
  )
    throw Error('Check demo owner account and credential file')
  if (!owner) {
    await addUser(db, {
      email: 'owner@demo.test',
      name: 'Demo owner',
      role: 'Owner',
      password,
    })
    db.tx(() => {
      db.run(
        "INSERT OR IGNORE INTO payroll_access SELECT id FROM users WHERE role='Finance' AND email IN ('finance@demo.test','checker@demo.test')",
      )
      const noc = db.one(
        "SELECT * FROM users WHERE email='nocc@demo.test' AND role='NOCC'",
      )
      if (!noc || db.one('SELECT 1 FROM network_assets')) return
      const sampled = new Date().toISOString()
      const assets = ['Server', 'OLT', 'ODC', 'ODP'].map((kind, i) => ({
        kind,
        name: kind + '-DEMO',
        status: 'Sample',
        specification: [
          'Core services',
          'GPON',
          'Passive cabinet',
          '1:8 splitter',
        ][i],
        lat: Number((-7.97 + i * 0.003).toFixed(6)),
        lon: 112.66 + [0, 0.012, 0.009, 0.016][i],
        ports: 8,
        used: 5,
        reserved: 1,
        damaged: 1,
        parent: i ? ['Server', 'OLT', 'ODC'][i - 1] + '-DEMO' : '',
        sampled,
        onu: i === 1 ? '5 online · 1 offline' : '',
        alarm: i === 1 ? '1 loss of signal' : '',
      }))
      importMap(db, noc, { assets })
    })
  }
}
if (import.meta.main) {
  const demo = process.argv[2] === 'demo'
  if (demo && process.env.PREVENTIX_MODE !== 'demo-2117')
    throw Error('Demo setup only')
  const db = database(demo ? 'data/synthetic.sqlite' : 'data/preventix.sqlite')
  try {
    if (demo) {
      if (db.one('PRAGMA application_id').application_id !== 0x41525944)
        throw Error('Wrong database')
      const [email, password] = readFileSync(0, 'utf8').trim().split(' ')
      if (email !== 'owner@demo.test') throw Error('Invalid owner credentials')
      await provisionDemo(db, password)
    } else {
      const email = process.argv[3]?.toLowerCase()
      if (
        process.env.PREVENTIX_MODE !== 'uat' ||
        !staffKeys(process.env.STAFF_TOTP_FILE)?.has(email)
      )
        throw Error('Enroll the staff account in UAT MFA first')
      if (process.argv[2] === 'owner') {
        if (db.one("SELECT 1 FROM users WHERE role='Owner'"))
          throw Error('Owner already provisioned')
        await addUser(db, {
          name: 'Owner',
          role: 'Owner',
          email,
          password: readFileSync(0, 'utf8').trim(),
        })
      } else if (
        ['grant-payroll', 'revoke-payroll'].includes(process.argv[2])
      ) {
        const user = db.one(
          "SELECT id FROM users WHERE role='Finance' AND email=?",
          email,
        )
        if (!user) throw Error('Finance account required')
        db.tx(() => {
          db.run(
            process.argv[2] === 'grant-payroll'
              ? 'INSERT OR IGNORE INTO payroll_access VALUES(?)'
              : 'DELETE FROM payroll_access WHERE uid=?',
            user.id,
          )
          db.run('DELETE FROM sessions WHERE uid=?', user.id)
          audit(db, 'Server', process.argv[2], String(user.id))
        })
      } else throw Error('Specify owner, grant-payroll or revoke-payroll')
    }
  } finally {
    db.close()
  }
}
