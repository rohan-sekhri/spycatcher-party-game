// Node 24. Pass a running local preview origin as the first argument.
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'

assert(process.argv[2], 'Usage: node tests/multiplayer.mjs http://localhost:3000')
const endpoint = new URL('/api/game', process.argv[2])
assert(['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname), 'Use a local test server')
const sessions = []
function player(name) {
  const p = { name, token: crypto.randomUUID() }
  sessions.push(p)
  return p
}
const group = ['Alex', 'Bao', 'Cleo', 'Devi', 'Eli'].map(player)
const [host, guest] = group
const outsider = player('Fred')
const removed = player('Gia')
const departed = player('Hana')
let code, round = 0, requests = 0

async function post(p, action, extra = {}) {
  const payload = { action, token: p.token, ...(action === 'create' ? {} : { code }),
    ...(['create', 'join'].includes(action) ? { name: p.name } : { round }), ...extra }
  const label = action + ' by ' + p.name
  requests++
  const res = await fetch(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', Origin: endpoint.origin },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(15000)
  })
  const raw = await res.text()
  for (const session of sessions) assert(!raw.includes(session.token), label + ' leaked a session token')
  let data
  try { data = JSON.parse(raw) }
  catch { assert.fail(label + ' returned non-JSON HTTP ' + res.status) }
  if (action !== 'peek') assert(data.card == null, label + ' disclosed a private card')
  if (!res.ok) assert(typeof data.error === 'string' && data.error.length, label + ' needs an error message')
  if (res.ok && data.me && p.id) assert.equal(data.me, p.id, label + ' switched seats')
  return { ok: res.ok, status: res.status, data, label }
}

async function ok(p, action, extra, retries = 0) {
  for (let i = 0; ; ++i) {
    const r = await post(p, action, extra)
    if (r.ok) return r.data
    if (i >= retries || ![409, 423, 503].includes(r.status))
      assert.fail(r.label + ' failed with HTTP ' + r.status + ' ' + r.data.error)
    await pause(40 * (i + 1) + Math.random() * 60)
  }
}
async function denied(...args) {
  const r = await post(...args)
  assert(!r.ok && r.status >= 400 && r.status < 500, r.label + ' should be rejected, got ' + r.status)
}
const state = (p = host) => ok(p, 'state')
const each = fn => Promise.all(group.map(fn))
const ids = list => list.map(p => p.id).sort()
const noSecret = (data, location) => {
  assert(!JSON.stringify(data).toLowerCase().includes(location.toLowerCase()), 'Location disclosed too early')
}
function verifyRoom(s, phase) {
  assert.equal(s.code, code)
  assert.equal(s.host, host.id)
  assert.equal(s.round, round)
  assert.equal(s.phase, phase)
  assert.deepEqual(ids(s.players), ids(group))
  if (phase !== 'result') assert(s.result == null, 'Premature result')
}

const initial = await ok(host, 'create')
code = initial.code
host.id = initial.me
assert(code && host.id)
assert.equal(initial.round, 0)
assert.equal(initial.phase, 'lobby')
await denied(host, 'start', { revision: initial.revision })
await denied(outsider, 'state')
await denied(player('Alex'), 'join')
await denied(player(' aLeX '), 'join')
await Promise.all([...group.slice(1), removed, departed].map(async p => {
  p.id = (await ok(p, 'join', {}, 6)).me
  assert(p.id)
}))
assert.equal(new Set(ids([...group, removed, departed])).size, 7)
await denied(guest, 'remove', { target: removed.id })
await ok(host, 'remove', { target: removed.id })
await denied(removed, 'state')
await ok(departed, 'leave')
await denied(departed, 'state')
verifyRoom(await state(), 'lobby')
await denied(host, 'start', { revision: initial.revision })
await denied(guest, 'start', { revision: (await state()).revision })
console.log('PASS lobby, concurrent joins, unique names, authorization, removal and stale roster')

async function play(catchSpy) {
  const lobby = await state()
  verifyRoom(lobby, 'lobby')
  const starts = await Promise.all([1, 2].map(() => post(host, 'start', { revision: lobby.revision })))
  assert(starts.some(r => r.ok), 'Neither simultaneous start succeeded')
  round++
  for (const r of starts) {
    if (r.ok) verifyRoom(r.data, 'deal')
    else assert(r.status >= 400 && r.status < 500)
  }
  await denied(outsider, 'join')
  await denied(removed, 'peek')
  await denied(outsider, 'peek')
  await denied(host, 'remove', { target: guest.id })
  await denied(guest, 'reset')
  await denied(host, 'vote')
  await denied(guest, 'seen', { round: round - 1 })
  const polls = await each(p => state(p))
  for (const s of polls) verifyRoom(s, 'deal')
  const peeks = await each(p => ok(p, 'peek'))
  const cards = peeks.map(s => s.card)
  assert(cards.every(c => typeof c?.spy === 'boolean'))
  assert.equal(cards.filter(c => c.spy).length, 1)
  const spyIndex = cards.findIndex(c => c.spy)
  const spy = group[spyIndex]
  const regulars = group.filter(p => p !== spy)
  const places = cards.filter(c => !c.spy).map(c => c.location)
  const location = places[0]
  assert(typeof location === 'string' && location.trim().length)
  assert.equal(places.length, group.length - 1)
  assert.equal(new Set(places).size, 1)
  assert(cards[spyIndex].location == null)
  noSecret(peeks[spyIndex], location)
  polls.forEach(s => noSecret(s, location))
  const repeat = await each(p => ok(p, 'peek'))
  assert.deepEqual(repeat.map(s => s.card), cards, 'Refresh changed a card')
  await ok(guest, 'seen')
  const duplicate = await post(guest, 'seen')
  assert(duplicate.ok || duplicate.status === 409 || duplicate.status === 400)
  assert.equal((await state()).seen, 1)
  await Promise.all(group.filter(p => p !== guest).map(p => ok(p, 'seen', {}, 5)))
  const talk = await state(spy)
  verifyRoom(talk, 'talk')
  assert.equal(talk.seen, group.length)
  noSecret(talk, location)
  await denied(guest, 'vote')
  await ok(host, 'vote')
  verifyRoom(await state(), 'vote')
  await denied(guest, 'cast', { target: guest.id })
  await denied(guest, 'cast', { target: removed.id })
  await denied(outsider, 'cast', { target: guest.id })
  const accused = catchSpy ? spy : regulars[0]
  const rest = group.filter(p => p !== accused)
  await ok(accused, 'cast', { target: rest[0].id })
  const retry = await post(accused, 'cast', { target: rest[0].id })
  assert(retry.ok || retry.status === 409 || retry.status === 400)
  const vote = await state(spy)
  assert.equal(vote.voted, 1)
  noSecret(vote, location)
  await Promise.all(rest.map(p => ok(p, 'cast', { target: accused.id }, 5)))
  if (catchSpy) {
    const guess = await state(spy)
    verifyRoom(guess, 'guess')
    assert(guess.locations.includes(location))
    assert.deepEqual(guess.locations, [...guess.locations].sort())
    noSecret({...guess, locations: undefined}, location)
    await denied(regulars[0], 'guess', { target: location })
    await ok(spy, 'guess', { target: location })
  }
  const results = await each(p => state(p))
  for (const s of results) {
    verifyRoom(s, 'result')
    assert.equal(s.result.spy, spy.id)
    assert.equal(s.result.location, location)
    assert.equal(s.result.winner, 'spy')
  }
  await denied(guest, 'reset')
  const reset = await ok(host, 'reset')
  verifyRoom(reset, 'lobby')
  await denied(guest, 'peek')
  await denied(guest, 'cast', { target: host.id })
  console.log('PASS round ' + round + ', exactly one spy, four identical locations, private cards, ' +
    (catchSpy ? 'caught spy guessed correctly' : 'wrong player accused') + ', replay')
}
await play(true)
await play(false)
console.log('PASS ' + requests + ' local requests across two rounds')
