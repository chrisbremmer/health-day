import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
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

export function receiver(file, token, zone) {
  if (!/^[a-f0-9]{64}$/.test(token ?? '')) throw Error('Set a random 64-character lowercase hex TOKEN')
  if (!zone) throw Error('Set DAY_ZONE to an IANA time zone')
  new Intl.DateTimeFormat('en', { timeZone: zone })
  const expected = Buffer.from('Bearer ' + token)
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE IF NOT EXISTS days (
    zone TEXT NOT NULL, date TEXT NOT NULL, steps INTEGER, weight_lb REAL,
    PRIMARY KEY(zone,date)) STRICT`)
  const save = db.prepare(`INSERT INTO days VALUES (?, ?, ?, ?)
    ON CONFLICT(zone,date) DO UPDATE SET
    steps=coalesce(excluded.steps,days.steps),
    weight_lb=coalesce(excluded.weight_lb,days.weight_lb)`)

  const server = createServer({requestTimeout: 15000}, async (req,res) => {
    function finish(status) {
      res.writeHead(status, {'Cache-Control':'no-store', Connection:'close'})
      res.end()
    }
    if (req.url !== '/v1/days' || req.method !== 'POST') return finish(404)
    const auth = Buffer.from(req.headers.authorization ?? '')
    if (auth.length !== expected.length || !timingSafeEqual(auth,expected)) return finish(401)
    if (req.headers['content-type'] !== 'application/json') return finish(415)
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
  receiver('health.sqlite', process.env.TOKEN, process.env.DAY_ZONE).listen(8787, '127.0.0.1')
}
