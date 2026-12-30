import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { databasePath, validateZone } from './config.mjs'

// Use an exact zone match because the three-column CSV has no time zone field.
export function csv(file, zone) {
  validateZone(zone)
  const db = new DatabaseSync(file, {readOnly:true})
  try {
    const rows = db.prepare(`SELECT date, steps, weight_lb FROM days
      WHERE zone = ? AND (steps IS NOT NULL OR weight_lb IS NOT NULL)
      ORDER BY date DESC LIMIT 365`).all(zone)
    const lines = rows.reverse().map(row => [row.date, row.steps, row.weight_lb].join(','))
    return ['date,steps,weight_lb', ...lines].join('\r\n') + '\r\n'
  } finally {
    db.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(csv(databasePath(process.env), process.env.DAY_ZONE))
}
