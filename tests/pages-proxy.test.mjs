import test from 'node:test'
import assert from 'node:assert/strict'
import { proxyApi } from '../functions/api/[[path]].js'
const env = { ANT_BACKEND_ORIGIN: 'https://backend.example.test', ANT_PAGES_ORIGIN: 'https://pages.example.test' }
const make = (path, options = {}) => new Request(env.ANT_PAGES_ORIGIN + path, options)
test('preserves session and conditional polling, never caches', async () => {
  const response = await proxyApi(make('/api/state?join=123', {headers:{cookie:'unrelated=secret; ant=abc', 'if-none-match':'etag', 'x-forwarded-for':'fake'}}), env, async (url, init) => {
    assert.equal(url, env.ANT_BACKEND_ORIGIN + '/api/state?join=123')
    assert.equal(init.headers.get('cookie'), 'ant=abc')
    assert.equal(init.headers.get('if-none-match'), 'etag')
    assert.equal(init.headers.get('x-forwarded-for'), null)
    assert.equal(init.redirect, 'manual')
    return new Response(null, {status:304,headers:{etag:'etag'}})
  })
  assert.equal(response.status,304)
  assert.equal(response.headers.get('cache-control'),'private, no-store')
})
test('validates POST origin and forwards authentication without replacing origin', async () => {
  const response = await proxyApi(make('/api/auth', {method:'POST',body:'{}',headers:{origin:env.ANT_PAGES_ORIGIN,'x-ant':'1',authorization:'Bearer token','content-type':'application/json'}}),env,async (url,init)=>{
    assert.equal(init.headers.get('origin'), env.ANT_PAGES_ORIGIN)
    assert.equal(init.headers.get('authorization'), 'Bearer token')
    assert.equal(await new Response(init.body).text(),'{}')
    return Response.json({ok:true},{headers:{'set-cookie':'ant=abc; Path=/; Secure; HttpOnly; SameSite=Lax'}})
  })
  assert.equal(response.status,200)
  assert.match(response.headers.get('set-cookie'),/HttpOnly/)
})
test('blocks cross-origin POST, absent origin, webhook, internal cron and preview',async()=>{
  const reject = ()=>{throw Error('fetch must not be called')}
  for (const origin of ['https://evil.example.test', null]) {
    const headers = {'x-ant':'1', ...(origin ? {origin} : {})}
    assert.equal((await proxyApi(make('/api/do',{method:'POST',headers}),env,reject)).status,403)
  }
  assert.equal((await proxyApi(make('/api/webhook',{method:'POST'}),env,reject)).status,404)
  assert.equal((await proxyApi(make('/api/internal/cron',{method:'POST'}),env,reject)).status,404)
  assert.equal((await proxyApi(new Request('https://preview.example.test/api/state'),env,reject)).status,403)
})
test('invalid origins and redirects fail closed',async()=>{
  assert.equal((await proxyApi(make('/api/health'),{...env,ANT_BACKEND_ORIGIN:'http://insecure.test'})).status,503)
  assert.equal((await proxyApi(make('/api/health'),env,async()=>Response.redirect('https://evil.test',302))).status,502)
})
