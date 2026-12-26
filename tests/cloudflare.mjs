// Node 24. Use only with your own deployed Worker or local Wrangler server.
import { randomUUID } from 'node:crypto'

function check(ok, message) {
  if (!ok) throw new Error(message)
}

const arg = process.argv[2] || ''
if (!/^(?:https:\/\/(?:[a-z0-9-]+\.)+workers\.dev|http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?)\/?$/i.test(arg) || !URL.canParse(arg)) {
  console.error('Specify an HTTPS workers.dev origin or HTTP loopback origin.')
  process.exit(2)
}
const url = new URL('/api/game', arg)
const origin = 'https://rohan-sekhri.github.io'
const seats = ['Red', 'Green', 'Blue', 'Gold'].map(name => ({ name, token: randomUUID() }))
const options = () => ({ signal: AbortSignal.timeout(15000), redirect: 'error' })
const allowed = res => res.headers.get('access-control-allow-origin') === origin
let code, round = 0, revision = 0, ballot = 0, phase, joined = 0

async function send(i, action, target, cleanup = false) {
  const res = await fetch(url, {
    ...options(), method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ protocol: 3, ...seats[i], action, code, round, revision, ballot, target })
  })
  check(res.ok, action + ' returned HTTP ' + res.status)
  const raw = await res.text()
  let state
  try { state = JSON.parse(raw) }
  catch { throw new Error(action + ' did not return JSON') }
  if (action === 'create') code = state.code
  if (action === 'create' || action === 'join') joined = i + 1
  if (action === 'leave') {
    check(state.left === true, 'Leave failed')
    return
  }
  ;({ round, revision, phase, ballot } = state)
  if (cleanup) return state
  check(allowed(res), action + ' lacks Pages CORS headers')
  check(/no-store/i.test(res.headers.get('cache-control')), 'Cacheable game response')
  check(!seats.some(s => raw.includes(s.token)), 'Exposed player token')
  check(state.code === code && state.players.length === joined, 'Unexpected roster')
  check(action === 'peek' || !state.card, 'Unexpected private card')
  if (phase !== 'result') check(!state.result && !state.deal && !state.location && !state.locations && !state.spy && !state.ballots, 'Premature reveal')
  return state
}

async function deal(ids) {
  check((await send(0, 'start')).phase === 'deal', 'Deal failed')
  const peeks = []
  for (const i of seats.keys()) peeks.push(await send(i, 'peek'))
  const spies = peeks.filter(p => p.card?.spy === true)
  const places = peeks.filter(p => p.card?.spy === false).map(p => p.card.location)
  const place = places[0]
  check(spies.length === 1 && places.length === seats.length - 1 && typeof place === 'string' &&
    place.trim() && places.every(x => x === place), 'Invalid deal')
  check(!('location' in spies[0].card) && !JSON.stringify(spies[0]).includes(place), 'Spy saw location')
  const spy = ids.indexOf(spies[0].me)
  for (const i of seats.keys()) {
    const poll = await send(i, 'state')
    check(poll.me === ids[i] && !JSON.stringify(poll).includes(place), 'Poll privacy failed')
    await send(i, 'seen')
  }
  const talk = await send(spy, 'state')
  check(phase === 'talk' && talk.mySpy === true && talk.remainingMs > 0 && talk.remainingMs <= 5 * 60_000, 'Timed discussion failed')
  check(!JSON.stringify(talk).includes(place) && talk.players.every(p => !p.out), 'Discussion leaked the location or kept spectators')
  return { spy, place }
}

async function test() {
  const response = await fetch(url, {
    ...options(), method: 'OPTIONS', headers: {
      origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type'
    }
  })
  check(response.ok && allowed(response) &&
    /\bPOST\b/i.test(response.headers.get('access-control-allow-methods')) &&
    /\bcontent-type\b/i.test(response.headers.get('access-control-allow-headers')), 'Pages preflight failed')
  const ids = []
  for (const i of seats.keys()) ids.push((await send(i, i ? 'join' : 'create')).me)
  check(new Set(ids).size === seats.length, 'Missing distinct seats')
  check((await send(0, 'duration', '5')).minutes === 5, 'Host time setting failed')
  const { spy, place } = await deal(ids)
  const [caller, out] = [...seats.keys()].filter(i => i !== 0 && i !== spy)
  const vote = await send(caller, 'vote')
  check(vote.phase === 'vote' && vote.calledBy === ids[caller], 'Guest could not open voting')
  for (const i of seats.keys()) await send(i, 'cast', ids[i === out ? caller : out])
  const spectator = await send(out, 'state')
  check(spectator.phase === 'talk' && spectator.lastVote?.accused === ids[out] &&
    spectator.players.find(p => p.id === ids[out])?.out, 'Elimination failed')
  await send(caller, 'vote')
  for (const i of seats.keys()) if (i !== out) await send(i, 'cast', ids[i === spy ? caller : spy])
  const caught = (await send(out, 'state')).result
  check(caught?.reason === 'caught' && caught.spy === ids[spy] && caught.location === place && caught.winner === 'group', 'Spy capture failed')
  for (const approve of [true, false]) {
    await send(0, 'reset')
    const next = await deal(ids)
    const [first, second, last] = [...seats.keys()].filter(i => i !== next.spy)
    if (approve) {
      // The eliminated guest breaks a split decision.
      await send(first, 'vote')
      for (const i of seats.keys()) await send(i, 'cast', ids[i === last ? first : last])
      check((await send(last, 'state')).players.find(p => p.id === ids[last]).out, 'Missing spectator')
    }
    const guess = approve ? 'The local ' + next.place : next.place
    const start = await send(next.spy, 'guess', guess)
    check(start.phase === 'review' && start.review.eligible === 3 && !start.review.canJudge &&
      start.review.location === next.place && start.review.guess === guess, 'Guess not submitted for review')
    await send(first, 'judge', 'accept')
    const other = await send(second, 'state')
    check(other.review.submitted === 1 && !other.review.myDecision && !other.review.decisions, 'Vote privacy failed')
    await send(second, 'judge', 'reject')
    const deciding = await send(last, 'state')
    check(deciding.review.canJudge && deciding.remainingMs === start.remainingMs, 'Missing vote or clock ran during review')
    await send(last, 'judge', approve ? 'accept' : 'reject')
    const { result } = await send(next.spy, 'state')
    check(result?.reason === 'guess' && result.spy === ids[next.spy] && result.location === next.place &&
      result.guess === guess && result.winner === (approve ? 'spy' : 'group') &&
      result.review?.accepted === (approve ? 2 : 1) && result.review?.rejected === (approve ? 1 : 2),
      'Incorrect result for group decision')
  }
}

try {
  await test()
} catch (error) {
  console.error('Smoke test failed:', error.cause?.code || error.message || error.name)
  process.exitCode = 1
} finally {
  if (code) {
    const attempt = async (...args) => {
      try { await send(...args, undefined, true) }
      catch { console.error('Could not confirm cleanup step:', args[1]); process.exitCode = 1 }
    }
    await attempt(0, 'state')
    if (phase !== 'lobby') await attempt(0, 'reset')
    for (let i = joined - 1; i >= 0; i--) await attempt(i, 'leave')
  }
}
if (!process.exitCode) console.log('PASS Pages CORS, timed four-player deals, guest voting, elimination, capture, spectator judgement, both majorities and cleanup.')
