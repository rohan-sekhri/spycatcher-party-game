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
    body: JSON.stringify({ protocol: 3, ...seats[i], code, round, revision, ballot, action, target })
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
  url.searchParams.set('v', '3')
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
  assert(!view.decisions && !view.review?.decisions, 'Exposed group decisions')
  if (view.phase === 'review') {
    assert(!view.result && !view.locations, 'Premature result')
    assert.equal(view.remainingMs, paused)
    assert.equal(view.review.spy, ids[spy])
    assert.equal(view.review.location, place)
    assert.equal(view.review.guess, latest.review.guess)
    assert.equal(view.review.eligible, seats.length - 1)
    assert.equal(view.review.canJudge, i !== spy)
  } else if (view.phase !== 'result') {
    assert(!view.review && !view.result && !view.locations && (!place || !raw.includes(place)), 'Premature reveal')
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

async function deal() {
  place = spy = undefined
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
}

try {
  for (const i of seats.keys()) await send(i, i ? 'join' : 'create')
  const invalid = connect(crypto.randomUUID())
  assert((await wait(invalid.frames.next())).done, 'Unknown token received data')
  assert.equal((await wait(invalid.closed))[0].code, 4003)
  for (const seat of seats) channels.push(connect(seat.token))
  await all()
  await deal()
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
  for (const tie of [true, false]) {
    await deal()
    const [first, second] = seats.map((_, i) => i).filter(i => i !== spy)
    // An exact name can lose a tied vote. A different phrase can win by agreement.
    const guess = tie ? place : 'The ' + place.toLowerCase()
    const pending = await send(spy, 'guess', guess)
    assert.equal(pending.phase, 'review')
    assert.equal(pending.review.guess, guess)
    paused = pending.remainingMs
    assert(paused > 0)
    for (const { review } of await all()) {
      assert.equal(review.submitted, 0)
      assert.equal(review.myDecision, undefined)
    }
    await pause(100)
    await send(first, 'judge', 'accept')
    for (const view of await all()) {
      assert.equal(view.review.submitted, 1)
      assert.equal(view.review.myDecision, view.me === ids[first] ? 'accept' : undefined)
      if (view.me !== ids[first]) assert(!JSON.stringify(view).includes('"accept"'), 'Exposed a private decision')
      assert(!('accepted' in view.review || 'rejected' in view.review), 'Exposed interim totals')
    }
    await send(second, 'judge', tie ? 'reject' : 'accept')
    for (const { result } of await all()) {
      assert.equal(result.reason, 'guess')
      assert.equal(result.spy, ids[spy])
      assert.equal(result.location, place)
      assert.equal(result.guess, guess)
      assert.equal(result.winner, tie ? 'group' : 'spy')
      assert.deepEqual(result.review, tie ? { accepted: 1, rejected: 1 } : { accepted: 2, rejected: 0 })
    }
    await send(0, 'reset')
    await all()
  }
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
if (!process.exitCode) console.log('PASS WebSocket authentication, private push, paused clock, capture, group review, tied decision, removal and cleanup.')
