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
let code, round = 0, ballot = 0, requests = 0

async function post(p, action, extra = {}) {
  const payload = { protocol: 3, action, ballot, token: p.token, ...(action === 'create' ? {} : { code }),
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
  if (data.phase !== 'result') {
    for (const key of ['spy','location','locations','deal','ballots','result','caught'])
      assert(!(key in data), label + ' exposed ' + key)
  }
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
const noSecret = ({code: roomCode, ...data}, location) => {
  // A random room code can happen to contain a short place name such as SPA.
  assert.equal(roomCode, code)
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
await denied(guest, 'duration', { target: '12' })
for (const target of ['0', '31', '1.5']) await denied(host, 'duration', { target })
await ok(host, 'duration', { target: '12' })
assert.equal((await state(guest)).minutes, 12)
console.log('PASS lobby, concurrent joins, unique names, authorization, removal and stale roster')

async function play(outcome) {
  const lobby = await state()
  verifyRoom(lobby, 'lobby')
  assert(lobby.players.every(p => !p.out))
  assert.equal(lobby.minutes, 12)
  const starts = await Promise.all([1, 2].map(() => post(host, 'start', { revision: lobby.revision })))
  assert.equal(starts.filter(r => r.ok).length, 1, 'Expected exactly one start')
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
  await denied(host, 'duration', { target: '7' })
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
  ballot = talk.ballot
  assert.equal(ballot, 0)
  assert(talk.remainingMs > 0 && talk.remainingMs <= 12 * 60_000)
  assert.equal(talk.seen, group.length)
  noSecret(talk, location)
  const [caller, innocent] = regulars.filter(p => p !== host)
  assert.equal(talk.mySpy, true)
  assert.equal((await state(caller)).mySpy, false)
  await denied(spy, 'vote')
  await denied(caller, 'guess', { target: location })
  await denied(spy, 'guess', { target: '   ' })
  await denied(spy, 'guess', { target: 'x'.repeat(81) })
  if (outcome === 'caught') {
    const openVote = async () => {
      const start = await ok(caller, 'vote')
      verifyRoom(start, 'vote')
      assert.equal(start.calledBy, caller.id)
      assert.equal(start.ballot, ++ballot)
      assert.equal((await state()).remainingMs, start.remainingMs)
      await denied(spy, 'guess', { target: location })
      await denied(caller, 'cast', { target: spy.id, ballot: ballot - 1 })
    }
    await openVote()
    await denied(guest, 'cast', { target: guest.id })
    await denied(guest, 'cast', { target: removed.id })
    await denied(outsider, 'cast', { target: guest.id })
    // A 2–2–1 split starts a new ballot restricted to the two leaders.
    const [other, last] = regulars.filter(p => p !== caller && p !== innocent)
    const votes = [[caller, innocent], [innocent, caller], [other, caller], [last, spy], [spy, innocent]]
    await Promise.all(votes.map(([p, target]) => ok(p, 'cast', { target: target.id }, 5)))
    const tie = await state()
    verifyRoom(tie, 'vote')
    assert.deepEqual([...tie.runoff].sort(), ids([caller, innocent]))
    assert.equal(tie.ballot, ++ballot)
    assert.equal(tie.voted, 0)
    assert(tie.players.every(p => !p.out))
    await denied(other, 'cast', { target: spy.id })
    await denied(other, 'cast', { target: caller.id, ballot: ballot - 1 })
    await ok(innocent, 'cast', { target: caller.id })
    const retry = await post(innocent, 'cast', { target: caller.id })
    assert(retry.ok || retry.status === 409 || retry.status === 400)
    assert.equal((await state(innocent)).myVote, caller.id)
    const vote = await state(spy)
    assert.equal(vote.voted, 1)
    assert(!vote.myVote)
    noSecret(vote, location)
    const active = group.filter(p => p !== innocent)
    await Promise.all(active.map(p => ok(p, 'cast', { target: innocent.id }, 5)))
    const resumed = await state(innocent)
    verifyRoom(resumed, 'talk')
    assert.equal(resumed.lastVote.accused, innocent.id)
    assert.deepEqual(ids(resumed.players.filter(p => p.out)), [innocent.id])
    assert(resumed.remainingMs <= talk.remainingMs)
    await denied(caller, 'vote', { ballot: 0 })
    await denied(spy, 'guess', { target: location, ballot: 0 })
    await denied(innocent, 'vote')
    await denied(innocent, 'peek')
    await denied(innocent, 'guess', { target: location })
    await openVote()
    await denied(innocent, 'cast', { target: spy.id })
    await denied(spy, 'cast', { target: innocent.id })
    await Promise.all(active.map(p => ok(p, 'cast', { target: p === spy ? caller.id : spy.id }, 5)))
  } else {
    const target = outcome === 'correct' ? 'A local ' + location : location
    const pending = await ok(spy, 'guess', { target })
    verifyRoom(pending, 'review')
    assert.equal(pending.ballot, ++ballot)
    assert.equal(pending.review.location, location)
    assert.equal(pending.review.guess, target)
    assert(!pending.review.canJudge)
    await denied(spy, 'judge', {target: 'accept'})
    await denied(outsider, 'judge', {target: 'reject'})
    await denied(caller, 'judge', {target: 'accept', ballot: ballot - 1})
    await denied(spy, 'guess', {target: location})
    const verdict = outcome === 'correct' ? 'accept' : 'reject'
    const [a, ...others] = regulars
    const concurrent = await Promise.all([1, 2].map(() => post(a, 'judge', {target: verdict})))
    assert.equal(concurrent.filter(r => r.ok).length, 1)
    assert.equal((await state(a)).review.myDecision, verdict)
    const seen = (await state(spy)).review
    assert.equal(seen.submitted, 1)
    assert(!seen.myDecision && !seen.decisions)
    await Promise.all(others.map((p, i) => ok(p, 'judge', {target: i === 0 ? 'reject' : verdict}, 5)))
  }
  await denied(spy, 'guess', { target: location })
  const results = await each(p => state(p))
  for (const s of results) {
    verifyRoom(s, 'result')
    assert.equal(s.result.spy, spy.id)
    assert.equal(s.result.location, location)
    assert.equal(s.result.reason, outcome === 'caught' ? 'caught' : 'guess')
    assert.equal(s.result.winner, outcome === 'correct' ? 'spy' : 'group')
    if (outcome === 'caught') assert.equal(s.result.accused, spy.id)
    else {
      assert(s.result.guess)
      assert.deepEqual(s.result.review, outcome === 'correct' ?
        {accepted: 3, rejected: 1} : {accepted: 0, rejected: 4})
      assert(!s.review && !s.result.decisions)
    }
  }
  await denied(guest, 'reset')
  const reset = await ok(host, 'reset')
  verifyRoom(reset, 'lobby')
  assert(reset.players.every(p => !p.out))
  ballot = reset.ballot
  await denied(guest, 'peek')
  await denied(guest, 'cast', { target: host.id })
  console.log('PASS round ' + round + ', exactly one spy, four identical locations, private cards, ' +
    (outcome === 'caught' ? 'tie, elimination, spectator restrictions and capture' : outcome + ' spy guess') + ', replay')
}
await play('caught')
await play('correct')
await play('wrong')
for (const p of [...group].reverse()) await ok(p, 'leave')
await denied(host, 'state')
console.log('PASS ' + requests + ' local requests across three rounds and cleanup')
