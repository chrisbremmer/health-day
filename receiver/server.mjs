import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { configuration, validateZone } from './config.mjs'
import { pathToFileURL } from 'node:url'

function valid(day) {
  if (!day || typeof day !== 'object' ||
      Object.keys(day).some(k => !['date','steps','weight_lb'].includes(k))) return false
  const { date, steps, weight_lb: weight } = day
  return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date) &&
    (steps !== undefined || weight !== undefined) &&
    (steps === undefined || (Number.isSafeInteger(steps) && steps >= 0)) &&
    (weight === undefined || (Number.isFinite(weight) && weight > 0))
}

export function receiver(file, token, zone, readToken) {
  if (readToken !== undefined && (!/^[a-f0-9]{64}$/.test(readToken) || readToken === token))
    throw Error('Use an independent random READ_TOKEN')
  const reader = readToken && Buffer.from('Bearer ' + readToken)
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw Error('Set a random 64-character lowercase hex TOKEN')
  validateZone(zone)
  const expected = Buffer.from('Bearer ' + token)
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS days (
    zone TEXT NOT NULL, date TEXT NOT NULL, steps INTEGER, weight_lb REAL,
    PRIMARY KEY(zone,date)) STRICT`)
  db.exec('CREATE TABLE IF NOT EXISTS sync_clock (zone TEXT PRIMARY KEY, captured INTEGER NOT NULL) STRICT')
  const clock = db.prepare('SELECT captured FROM sync_clock WHERE zone=?')
  const advance = db.prepare('INSERT OR REPLACE INTO sync_clock VALUES (?,?)')
  const recent = db.prepare('SELECT date,steps,weight_lb FROM days WHERE zone=? ORDER BY date DESC LIMIT 14')
  const save = db.prepare(`INSERT INTO days VALUES (?, ?, ?, ?)
    ON CONFLICT(zone,date) DO UPDATE SET
    steps=coalesce(excluded.steps,days.steps),
    weight_lb=coalesce(excluded.weight_lb,days.weight_lb)
    WHERE (excluded.steps IS NOT NULL AND excluded.steps IS NOT days.steps)
       OR (excluded.weight_lb IS NOT NULL AND excluded.weight_lb IS NOT days.weight_lb)`)

  const server = createServer({requestTimeout: 15000}, async (req,res) => {
    function finish(status) {
      res.writeHead(status, {'Cache-Control':'no-store', Connection:'close'})
      res.end()
    }
    const auth = Buffer.from(req.headers.authorization ?? '')
    if (req.url !== '/v1/days') return finish(404)
    if (req.method === 'GET' && reader) {
      if (auth.length !== reader.length || !timingSafeEqual(auth,reader)) return finish(401)
      try {
        const days = recent.all(zone).map(row => Object.fromEntries(
          Object.entries(row).filter(([,value]) => value !== null)))
        res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'private, no-store',Connection:'close'})
        return res.end(JSON.stringify({zone,days}))
      } catch { return finish(500) }
    }
    if (req.method !== 'POST') return finish(404)
    if (auth.length !== expected.length || !timingSafeEqual(auth,expected)) return finish(401)
    if (req.headers['content-type']?.split(';',1)[0].trim().toLowerCase() !== 'application/json') return finish(415)
    const stamp = req.headers['x-captured-at']
    const captured = stamp === undefined ? undefined : Number(stamp)
    if (stamp !== undefined && (!/^\d{13}$/.test(stamp) || captured > Date.now()+300000)) return finish(422)
    let body
    try {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 16384) return finish(413)
        chunks.push(chunk)
      }
      body = JSON.parse(Buffer.concat(chunks).toString())
    } catch { return finish(400) }
    if (body?.zone !== zone || Object.keys(body).length !== 2 ||
        !Array.isArray(body.days) || body.days.length < 1 || body.days.length > 31 ||
        !body.days.every(valid) || new Set(body.days.map(d => d.date)).size !== body.days.length)
      return finish(422)
    try {
      db.exec('BEGIN IMMEDIATE')
      const previous = clock.get(zone)?.captured
      if (previous !== undefined && (captured === undefined || captured < previous)) {
        db.exec('ROLLBACK')
        return finish(409)
      }
      // A newer capture still closes the replay window when all measurements match.
      if (captured !== undefined && captured !== previous) advance.run(zone,captured)
      for (const day of body.days) save.run(zone, day.date, day.steps ?? null, day.weight_lb ?? null)
      db.exec('COMMIT')
    } catch {
      if (db.isTransaction) db.exec('ROLLBACK')
      return finish(500)
    }
    finish(204)
  })
  server.once('close', () => db.close())
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.umask(0o077)
  const {file, token, zone, readToken} = configuration(process.env)
  receiver(file, token, zone, readToken).listen(8787, '127.0.0.1')
}
