// Node 24. One temporary room, no HTTP state polls during play.
import assert from 'node:assert/strict'
import { on, once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'

const origin = process.argv[2] || 'http://127.0.0.1:8787'
assert(/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/?$/.test(origin) ||
  /^https:\/\/spycatcher-api\.rohan-sekhri\.workers\.dev\/?$/.test(origin), 'Use localhost or the SpyCatcher Worker')
const api = new URL('/api/game', origin)
const seats = ['Amber', 'Teal', 'Lilac'].map(name => ({ name, token: crypto.randomUUID() }))
const ids = [], sockets = [], channels = [], votes = []
let latest = {}, place, spy, paused

async function send(i, action, target) {
  const { code, round, revision, ballot } = latest
  const response = await fetch(api, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Origin: 'https://rohan-sekhri.github.io' },
    body: JSON.stringify({ protocol: 2, ...seats[i], code, round, revision, ballot, action, target })
  })
  assert(response.ok, action + ' returned HTTP ' + response.status)
  const data = await response.json()
  if (action !== 'leave') latest = data
  if (action === 'create' || action === 'join') ids.push(data.me)
  return data
}

async function wait(promise) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Missing WebSocket event')), 15000)
  })
  try { return await Promise.race([promise, timeout]) }
  finally { clearTimeout(timer) }
}

function connect(token) {
  const url = new URL(api)
  url.protocol = api.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('room', latest.code)
  const ws = new WebSocket(url)
  sockets.push(ws)
  ws.onopen = () => ws.send(token)
  return { ws, frames: on(ws, 'message', { close: ['close', 'error'] }), closed: once(ws, 'close') }
}

async function snapshot(i) {
  const event = await wait(channels[i].frames.next())
  assert(!event.done, 'Socket closed before snapshot')
  const raw = event.value[0].data
  assert(!seats.some(p => raw.includes(p.token)), 'Exposed session token')
  const view = JSON.parse(raw)
  assert.equal(view.me, ids[i])
  assert.equal(view.revision, latest.revision)
  assert.equal(view.phase, latest.phase)
  assert(!view.card && !view.deal && !view.ballots && !view.spy && !view.location, 'Private data in push')
  if (view.phase !== 'result') {
    assert(!view.result && !view.locations && (!place || !raw.includes(place)), 'Premature reveal')
  }
  if (view.phase === 'talk') assert.equal(view.mySpy, i === spy)
  if (view.phase === 'vote') {
    assert.equal(view.remainingMs, paused)
    assert.equal(view.myVote, votes[i])
    assert.equal(view.voted, votes.filter(Boolean).length)
  }
  return view
}
const all = () => Promise.all(seats.map((_, i) => snapshot(i)))

try {
  for (const i of seats.keys()) await send(i, i ? 'join' : 'create')
  const invalid = connect(crypto.randomUUID())
  assert((await wait(invalid.frames.next())).done, 'Unknown token received data')
  assert.equal((await wait(invalid.closed))[0].code, 4003)
  for (const seat of seats) channels.push(connect(seat.token))
  await all()
  await send(0, 'start')
  await all()
  for (const i of seats.keys()) {
    const { card } = await send(i, 'peek')
    if (card.spy) spy = i
    else place = card.location
  }
  assert(place && spy !== undefined)
  for (const i of seats.keys()) {
    await send(i, 'seen')
    await all()
  }
  const caller = ids.findIndex((_, i) => i !== 0 && i !== spy)
  paused = (await send(caller, 'vote')).remainingMs
  assert(paused > 0)
  await all()
  await pause(250)
  channels[0].ws.send('.')
  await snapshot(0)
  for (const i of seats.keys()) {
    votes[i] = ids[i === spy ? caller : spy]
    await send(i, 'cast', votes[i])
    for (const view of await all()) {
      if (i !== ids.length - 1) continue
      assert.equal(view.result?.reason, 'caught')
      assert.equal(view.result.spy, ids[spy])
      assert.equal(view.result.location, place)
      assert.equal(view.result.winner, 'group')
    }
  }
  await send(0, 'reset')
  await all()
  await send(0, 'remove', ids.at(-1))
  const removed = channels.pop()
  ids.pop()
  assert.equal((await wait(removed.closed))[0].code, 4003)
} finally {
  for (const ws of sockets) ws.close()
  if (latest.code) {
    const clean = async (i, action) => {
      try { await send(i, action) }
      catch { console.error('Failed to clean up:', action); process.exitCode = 1 }
    }
    if (latest.phase !== 'lobby') {
      await clean(0, 'state')
      if (latest.phase !== 'lobby') await clean(0, 'reset')
    }
    for (let i = ids.length - 1; i >= 0; i--) await clean(i, 'leave')
  }
}
if (!process.exitCode) console.log('PASS WebSocket authentication, private push, paused clock, capture, removal and cleanup.')
