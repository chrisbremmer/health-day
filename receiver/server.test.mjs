import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { receiver } from './server.mjs'

const token = 'a'.repeat(64), zone = 'America/New_York', date = '2026-03-08'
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
  return { server, get, post, db, rows: () => db.prepare('SELECT * FROM days').all().map(r => ({...r})) }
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
  const {execFileSync} = await import('node:child_process')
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
