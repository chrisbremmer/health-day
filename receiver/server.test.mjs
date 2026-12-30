import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { receiver } from './server.mjs'

const token = 'a'.repeat(64), zone = 'America/New_York', date = '2026-03-08'
async function setup(t) {
  const dir = mkdtempSync(tmpdir() + '/days-')
  const file = dir + '/test.sqlite'
  const server = receiver(file,token,zone)
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const db = new DatabaseSync(file)
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    db.close()
    rmSync(dir,{recursive:true})
  })
  async function post(days, auth = token, tz = zone, type = 'application/json') {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/v1/days',{
      method:'POST', headers:{authorization:'Bearer ' + auth,'content-type':type},
      body:typeof days === 'string' ? days : JSON.stringify({zone:tz, days})
    })
    return response.status
  }
  return { post, db, rows: () => db.prepare('SELECT * FROM days').all().map(r => ({...r})) }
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
