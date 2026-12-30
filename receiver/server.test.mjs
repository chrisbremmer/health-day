import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { configuration } from './config.mjs'
import { csv } from './export.mjs'
import { receiver } from './server.mjs'

const token = 'a'.repeat(64), zone = 'America/New_York', date = '2026-03-08'
function temporaryDirectory(t) {
  const dir = mkdtempSync(tmpdir() + '/days-')
  t.after(() => rmSync(dir,{recursive:true}))
  return dir
}

async function setup(t, readToken) {
  const dir = mkdtempSync(tmpdir() + '/days-')
  const file = dir + '/test.sqlite'
  const server = receiver(file,token,zone,readToken)
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const db = new DatabaseSync(file)
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    db.close()
    rmSync(dir,{recursive:true})
  })
  async function post(days, auth = token, tz = zone, type = 'application/json', stamp) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/v1/days',{
      method:'POST', headers:{...(stamp ? {'X-Captured-At':String(stamp)} : {}),authorization:'Bearer ' + auth,'content-type':type},
      body:typeof days === 'string' ? days : JSON.stringify({zone:tz, days})
    })
    return response.status
  }
  const get = key => fetch('http://127.0.0.1:' + server.address().port + '/v1/days',
    {headers:{authorization:'Bearer ' + key}})
  return { file, server, get, post, db, rows: () => db.prepare('SELECT * FROM days').all().map(r => ({...r})) }
}

test('configuration fails closed', () => {
  assert.throws(() => receiver(':memory:','short',zone))
  assert.throws(() => receiver(':memory:',token,'invalid'))
})
test('requires credentials and JSON', async t => {
  const {post,rows} = await setup(t)
  for (const bad of ['', 'b'.repeat(64)]) assert.equal(await post([],bad),401)
  assert.equal(await post([],token,zone,'text/plain'),415)
  assert.equal(await post('{'),400)
  assert.equal(await post('x'.repeat(17000)),413)
  assert.deepEqual(rows(),[])
})
test('rejects ambiguous or malformed batches before writing', async t => {
  const {post,rows} = await setup(t)
  const good = {date,steps:1}
  for (const bad of [null, [], [good,good], [{date}], [{...good,owner:'someone'}],
    [{date,steps:1.5}], [{date,weight_lb:null}], [{date,steps:-1}], [{date,weight_lb:0}],
    [good,{date:'2026-02-29',steps:1}]]) assert.equal(await post(bad),422)
  assert.equal(await post([good],token,'UTC'),422)
  assert.deepEqual(rows(),[])
})
test('replay, zero and partial corrections', async t => {
  const {post,rows} = await setup(t)
  for (let i=0;i<2;i++) assert.equal(await post([{date,steps:2,weight_lb:145.5}]),204)
  assert.equal(await post([{date,steps:0}]),204)
  assert.deepEqual(rows(),[{zone,date,steps:0,weight_lb:145.5}])
})
test('rolls back a failed batch', async t => {
  const {post,db,rows} = await setup(t)
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON days WHEN NEW.steps=2 BEGIN SELECT RAISE(ABORT,'test'); END")
  assert.equal(await post([{date,steps:1},{date:'2026-03-09',steps:2}]),500)
  assert.deepEqual(rows(),[])
})

test('Swift encoder to SQLite', {skip: !process.env.SWIFT_CHECK}, async t => {
  const body = execFileSync(process.env.SWIFT_CHECK, ['--json'], {encoding:'utf8'})
  const {post,rows} = await setup(t)
  assert.equal(await post(body),204)
  assert.deepEqual(rows().sort((a,b) => b.date.localeCompare(a.date)), [
    {zone,date,steps:0,weight_lb:null},
    {zone,date:'2026-03-07',steps:null,weight_lb:145.5}
  ])
})

test('read access is off by default', async t => {
  const {get} = await setup(t)
  assert.equal((await get(token)).status,404)
  assert.throws(() => receiver(':memory:',token,zone,token))
  assert.throws(() => receiver(':memory:',token,zone,''))
})

test('independent scopes, partial rows, limited history and rotation', async t => {
  const key = 'b'.repeat(64)
  const {post,get} = await setup(t,key)
  assert.equal(await post([{date,steps:1}],key),401)
  assert.equal((await get(token)).status,401)
  assert.equal((await get('c'.repeat(64))).status,401)
  const days = Array.from({length:16}, (_,i) => ({date:'2026-03-'+String(i+1).padStart(2,'0'), steps:i}))
  assert.equal(await post(days),204)
  const result = await get(key)
  assert.match(result.headers.get('cache-control'),/no-store/)
  assert.deepEqual(await result.json(),{zone,days:days.reverse().slice(0,14)})
})

test('reject older or undated snapshots after a timestamped upload', async t => {
  const {post,rows} = await setup(t)
  const now = Date.now()
  const send = (steps,stamp) => post([{date,steps}],token,zone,undefined,stamp)
  assert.equal(await send(1,now+3600000),422)
  assert.equal(await send(2,now),204)
  assert.equal(await send(2,now),204)
  assert.equal(await send(3,now-1),409)
  assert.equal(await send(4),409)
  assert.equal(rows()[0].steps,2)
})

test('Swift URLSession sends a timestamped update and refuses redirects',
  {skip: !process.env.SWIFT_TRANSFER}, async t => {
    const {promisify} = await import('node:util')
    const {execFile} = await import('node:child_process')
    const {createServer} = await import('node:http')
    const run = server => promisify(execFile)(process.env.SWIFT_TRANSFER,[String(server.address().port)])
    const {server,rows,post} = await setup(t)
    await run(server)
    assert.deepEqual(rows(),[{zone,date,steps:0,weight_lb:null}])
    assert.equal(await post([{date,steps:123}]),409)
    let calls = 0
    const redirect = createServer((req,res)=>{
      calls++
      if (calls === 1) res.writeHead(307,{Location:'/elsewhere'})
      else res.writeHead(204)
      res.end()
    })
    await new Promise(resolve=>redirect.listen(0,'127.0.0.1',resolve))
    t.after(()=>redirect.close())
    await assert.rejects(run(redirect))
    assert.equal(calls,1)
})

test('supports JSON parameters and case-insensitive media types', async t => {
  const {post} = await setup(t)
  for (const type of ['application/json; charset=utf-8','Application/JSON ; charset="UTF-8"']) {
    assert.equal(await post([{date,steps:0}],token,zone,type),204)
  }
  for (const type of ['text/plain; charset=utf-8','application/jsonp','application/json+extra']) {
    assert.equal(await post([{date,steps:1}],token,zone,type),415)
  }
})

test('unchanged measurements skip updates without losing stale-write protection', async t => {
  const {post,db,rows} = await setup(t)
  db.exec(`CREATE TABLE updates(n INTEGER);
    CREATE TRIGGER changed AFTER UPDATE ON days BEGIN INSERT INTO updates VALUES(1); END`)
  const count = () => db.prepare('SELECT count(*) AS n FROM updates').get().n
  const now = Date.now()
  const send = (row,stamp) => post([{date,...row}],token,zone,undefined,stamp)
  assert.equal(await send({steps:0},now-10),204)
  assert.equal(await send({steps:0},now),204)
  assert.equal(await send({steps:10},now-1),409)
  assert.equal(count(),0)
  assert.equal(await send({weight_lb:145.5},now+1),204)
  assert.equal(await send({steps:0,weight_lb:145.5},now+2),204)
  assert.equal(await send({weight_lb:145.5},now+3),204)
  assert.equal(count(),1)
  assert.equal(await send({steps:9},now+4),204)
  assert.equal(count(),2)
  assert.deepEqual(rows(),[{zone,date,steps:9,weight_lb:145.5}])
})

test('configurable paths and independent token files, with environment compatibility', t => {
  const dir = temporaryDirectory(t)
  const readToken = 'b'.repeat(64)
  const env = {DAY_DB:dir+'/custom.db', DAY_ZONE:zone,
    DAY_TOKEN_FILE:dir+'/write.token', DAY_READ_TOKEN_FILE:dir+'/read.token'}
  writeFileSync(env.DAY_TOKEN_FILE, token+'\n', {mode:0o600})
  writeFileSync(env.DAY_READ_TOKEN_FILE, readToken+'\r\n', {mode:0o600})
  assert.deepEqual(configuration(env),{file:env.DAY_DB,zone,token,readToken})
  assert.deepEqual(configuration({TOKEN:token,DAY_ZONE:zone}),
    {file:'health.sqlite',zone,token,readToken:undefined})
  assert.throws(()=>configuration({...env,TOKEN:token}),/only one/)
  assert.throws(()=>configuration({...env,READ_TOKEN:readToken}),/only one/)
  assert.throws(()=>configuration({...env,DAY_TOKEN_FILE:dir+'/missing'}),/Cannot read DAY_TOKEN_FILE/)
  assert.throws(()=>configuration({...env,DAY_DB:''}),/DAY_DB/)
})

test('read-only CLI exports just one zone, preserving zero, blanks and date order', async t => {
  const {post,file,db} = await setup(t)
  const header = 'date,steps,weight_lb\r\n'
  assert.equal(csv(file,zone),header)
  assert.equal(await post([{date,steps:0},{date:'2026-03-07',weight_lb:145.5}]),204)
  db.prepare('INSERT INTO days VALUES(?,?,?,?)').run('UTC',date,999,null)
  const stdout = execFileSync(process.execPath,[fileURLToPath(new URL('./export.mjs',import.meta.url))],
    {encoding:'utf8',env:{DAY_ZONE:zone,DAY_DB:file}})
  assert.equal(stdout,header+'2026-03-07,,145.5\r\n2026-03-08,0,\r\n')
  assert.equal(csv(file,'UTC'),header+'2026-03-08,999,\r\n')
  assert.throws(()=>csv(file))
  assert.throws(()=>csv(file,'bad-zone'))
  assert.throws(()=>csv(file+'.absent',zone))
  assert.equal(existsSync(file+'.absent'),false)
})

test('CSV keeps the latest 365 eligible dates in chronological order', async t => {
  const {file,db} = await setup(t)
  db.exec(`WITH RECURSIVE dates(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM dates WHERE n<365)
    INSERT INTO days SELECT 'UTC',date('2024-01-01','+'||n||' days'),n,NULL FROM dates`)
  const lines = csv(file,'UTC').trimEnd().split('\r\n')
  assert.equal(lines.length,366)
  assert.equal(lines[1],'2024-01-02,1,')
  assert.equal(lines.at(-1),'2024-12-31,365,')
})
