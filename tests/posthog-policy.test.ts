import test from 'node:test'
import assert from 'node:assert/strict'
import { allowedPilotEvent, safePostHogConfig, sendPilotEvents } from '../server/posthog-policy.ts'
const token = 'phc_synthetic_test'
const host = 'https://us.i.posthog.com'
const row = { id: '00000000-0000-4000-8000-000000000001', at: 0, event: 'visit', distinct_id: 'synthetic-hmac' }
test('PostHog pilot mode only allows explicit smoke logins and known events', () => {
  assert.equal(allowedPilotEvent('test','smoke_deploy','visit',false,'synthetic-id','synthetic-id'),true)
  assert.equal(allowedPilotEvent('test','smoke_deploy','visit'),false)
  assert.equal(allowedPilotEvent('test','smoke_deploy','visit',false,'unapproved','synthetic-id'),false)
  for (const login of ['real_user','admin','demo','qa_dossym','loaduser_test']) assert.equal(allowedPilotEvent('test',login,'visit',false,'synthetic-id','synthetic-id'),false)
  assert.equal(allowedPilotEvent('off','smoke_deploy','visit'),false)
  assert.equal(allowedPilotEvent('live','smoke_deploy','visit'),false)
  assert.equal(allowedPilotEvent('test','smoke_deploy','password_changed'),false)
  assert.equal(allowedPilotEvent('test','smoke_deploy','visit',true),false)
})
test('valid config is pinned to supported cloud hosts', () => {
  assert.equal(safePostHogConfig(token,host),true)
  assert.equal(safePostHogConfig(token,'https://attacker.example'),false)
  assert.equal(safePostHogConfig('invalid',host),false)
})
test('event envelope contains only pseudonym and allowlisted event metadata', async () => {
  const extra = { ...row, email:'do-not-export@example.test', text:'secret goal' }
  const ok = await sendPilotEvents(token,host,[extra],async (url,init) => {
    assert.equal(url, host + '/batch')
    assert.equal(init?.redirect,'error')
    const json = JSON.parse(String(init?.body))
    assert.deepEqual(json.batch[0], {
      event:'ant_visit', distinct_id: 'synthetic-hmac', timestamp:'1970-01-01T00:00:00.000Z',
      uuid:row.id, properties:{$process_person_profile:false,environment:'synthetic_pilot'},
    })
    assert.equal(JSON.stringify(json).includes('secret goal'),false)
    return new Response('ok',{status:200})
  })
  assert.equal(ok,true)
})
test('failure leaves batch unacknowledged, invalid destinations and oversized batches do not fetch', async () => {
  assert.equal(await sendPilotEvents(token,host,[row],async()=>new Response('fail',{status:503})),false)
  let sent = false
  const fetcher = async () => { sent = true; return new Response('ok') }
  assert.equal(await sendPilotEvents(token,'https://bad.example',[row],fetcher),false)
  assert.equal(await sendPilotEvents(token,host,Array(21).fill(row),fetcher),false)
  assert.equal(await sendPilotEvents(token,host,[{...row,event:'unknown'}],fetcher),false)
  assert.equal(sent,false)
})
