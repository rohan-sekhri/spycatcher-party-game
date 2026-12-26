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
const seats = ['Red', 'Green', 'Blue'].map(name => ({ name, token: randomUUID() }))
const options = () => ({ signal: AbortSignal.timeout(15000), redirect: 'error' })
const allowed = res => res.headers.get('access-control-allow-origin') === origin
let code, round = 0, revision = 0, phase, joined = 0

async function send(i, action, target, cleanup = false) {
  const res = await fetch(url, {
    ...options(), method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ ...seats[i], action, code, round, revision, target })
  })
  check(res.ok, action + ' returned HTTP ' + res.status)
  const raw = await res.text()
  const state = JSON.parse(raw)
  if (action === 'create') code = state.code
  if (action === 'create' || action === 'join') joined = i + 1
  if (action === 'leave') {
    check(state.left === true, 'Leave failed')
    return
  }
  ;({ round, revision, phase } = state)
  if (cleanup) return state
  check(allowed(res), action + ' lacks Pages CORS headers')
  check(/no-store/i.test(res.headers.get('cache-control')), 'Cacheable game response')
  check(!seats.some(s => raw.includes(s.token)), 'Exposed player token')
  check(state.code === code && state.players.length === joined, 'Unexpected roster')
  check(action === 'peek' || !state.card, 'Unexpected private card')
  if (phase !== 'result') check(!state.result && !state.deal && !state.location && !state.spy, 'Premature reveal')
  return state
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
  check(new Set(ids).size === 3, 'Missing distinct seats')
  check((await send(0, 'start')).phase === 'deal', 'Deal failed')
  const peeks = []
  for (const i of seats.keys()) peeks.push(await send(i, 'peek'))
  const spies = peeks.filter(p => p.card?.spy === true)
  const places = peeks.filter(p => p.card?.spy === false).map(p => p.card.location)
  const place = places[0]
  check(spies.length === 1 && places.length === 2 && typeof place === 'string' &&
    place.trim() && places[1] === place, 'Invalid deal')
  check(!('location' in spies[0].card) && !JSON.stringify(spies[0]).includes(place), 'Spy saw location')
  const spy = ids.indexOf(spies[0].me)
  for (const i of seats.keys()) {
    const poll = await send(i, 'state')
    check(poll.me === ids[i] && !JSON.stringify(poll).includes(place), 'Poll privacy failed')
    await send(i, 'seen')
  }
  check(phase === 'talk', 'Missing discussion')
  await send(0, 'vote')
  for (const i of seats.keys()) await send(i, 'cast', ids[i === spy ? (i + 1) % 3 : spy])
  const guess = await send(spy, 'state')
  check(guess.phase === 'guess' && guess.caught === ids[spy] && guess.locations.includes(place), 'Vote failed')
  const { result } = await send(spy, 'guess', place)
  check(result?.spy === ids[spy] && result.location === place && result.winner === 'spy', 'Incorrect result')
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
if (!process.exitCode) console.log('PASS Pages CORS, private three-player deal, votes, correct guess and cleanup.')
