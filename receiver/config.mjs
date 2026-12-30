import { readFileSync } from 'node:fs'

export function databasePath(env) {
  const file = env.DAY_DB ?? 'health.sqlite'
  if (!file.trim()) throw Error('Set DAY_DB to a database path')
  return file
}

export function validateZone(zone) {
  if (!zone) throw Error('Set DAY_ZONE to an IANA time zone')
  new Intl.DateTimeFormat('en', { timeZone: zone })
}

function credential(env, name) {
  const fileKey = 'DAY_' + name + '_FILE'
  if (env[fileKey] === undefined) return env[name]
  if (env[name] !== undefined) throw Error('Set only one of ' + name + ' or ' + fileKey)
  try {
    return readFileSync(env[fileKey], 'utf8').trim()
  } catch {
    throw Error('Cannot read ' + fileKey)
  }
}

export function configuration(env) {
  return {
    file: databasePath(env),
    zone: env.DAY_ZONE,
    token: credential(env, 'TOKEN'),
    readToken: credential(env, 'READ_TOKEN')
  }
}
