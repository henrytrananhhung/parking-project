/**
 * Parking reservation — spike test (k6) against the DEPLOYED Cloud Run service, from the load-generator VM.
 * RATE requests/s (1,500) for DURATION (180 s) from the first second: k6 constant-arrival-rate, no warm-up, no
 * connection initialization, no ramp-up. Every VU opens its own HTTPS connection with its first request.
 * Run it through vm-gcp/vm-spike-test.ps1 (README.md, "The two VM tests"); vm-gcp/run-spike.sh runs it on the VM.
 *
 * Reused unchanged from ../shared/sustained-load-workload.js: the settings, the scenario options (loadOptions with the
 * connect phase off = constant-arrival-rate at RATE for DURATION), the workload (70% reserve / 20% parking
 * availability / 10% deposit), the outcome classes and the reported sub-metrics. What differs from ../gcp/sustained-load.js:
 *   - no connect phase: the measured window is k6's own scenario, from exec.scenario.startTime (the same instant for
 *     every VU) to DURATION later. The first iteration logs it as window-start=<unix ms>;
 *   - no pass/fail: every threshold only makes k6 keep and report a (sub-)metric, so k6's exit code says whether the
 *     run executed, not whether the numbers are good;
 *   - per-second evidence on the scenario clock: sent_by_second{sec:N} (counted when the request starts),
 *     completed_by_second{sec:N} (counted when it ends, window and drain alike), technical failures by the second the
 *     request was sent (http_req_failed{sent_sec:N}), and the send/completion offsets (min = first, max = last).
 *
 * HTTP requests outside the measured window: setup sends one GET /api/spaces (name:setup) from k6's setup VU, on its
 * own connection, which the load VUs do not use; it logs setup-check-at=<unix ms> when it sends it. Teardown sends one
 * more after the scenario.
 *
 * Variables: BASE_URL, USERS_FILE (./users.json), RATE, DURATION, PRE_VUS, MAX_VUS, OPEN_SECONDS (as in the sustained
 * test). CONNECT_SECONDS is ignored: always 0 here.
 *
 * Preparation mode (PREPARE=1; vm-spike-test.ps1 run-prepared, run by run-spike.sh as its own k6 process BEFORE the
 * measured one, so none of its connections is reused): PREPARE_RATE requests/s (200) for PREPARE_SECONDS (20) with
 * PREPARE_VUS (50), read-only: 50% GET /api/spaces, 50% GET /api/wallet, seeded users, tags name:prepare-spaces and
 * name:prepare-wallet. Backend paths (reviewed 2026-11-30): /api/wallet = one SELECT in a read-only transaction, no
 * Redis; /api/spaces = one Redis HGETALL of the reservation cache, and when that cache's "complete" stamp is older than
 * 60 s, one refresh (reload lock, SELECT, HMSET + PEXPIREAT of the cache hash, values copied from PostgreSQL). Neither
 * changes reservations, wallets, the ledger, space locks or reservation permits. Same setup checks and teardown read
 * as the measured run; report-only thresholds. Without PREPARE=1 nothing of this mode is used.
 */

import http from 'k6/http';
import exec from 'k6/execution';
import encoding from 'k6/encoding';
import { fail } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Gauge } from 'k6/metrics';
import { SPACES, settings, loadOptions, iteration, dashboard } from '../shared/sustained-load-workload.js';

// ══════════════════════════════════════════════════════════════════
// Configuration
// ══════════════════════════════════════════════════════════════════

const BASE_URL = (__ENV.BASE_URL || '').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+$/.test(BASE_URL)) {
  throw new Error(`BASE_URL must be the Cloud Run service URL, e.g. https://parking-reservation-....run.app (got "${BASE_URL}")`);
}
const USERS_FILE = __ENV.USERS_FILE || './users.json';
// The shared settings with the connect phase forced off: loadOptions then builds constant-arrival-rate from second 0.
const S = { ...settings(), connectSeconds: 0, connectRate: 0 };
const GRACEFUL_SECONDS = 35; // loadOptions' gracefulStop: the last completions come at most this long after the window
const HINT = 'is BASE_URL right and are the seeded tokens still valid (run-load-test.ps1 preflight)?';
// Preparation mode (PREPARE=1) only; see the header.
const PREPARE = __ENV.PREPARE === '1';
const P = {
  seconds: Number(__ENV.PREPARE_SECONDS || 20),
  rate: Number(__ENV.PREPARE_RATE || 200),
  vus: Number(__ENV.PREPARE_VUS || 50),
};

// ══════════════════════════════════════════════════════════════════
// Test data: the seeded users ({ t: token, v: vehicle id }), shared read-only by all VUs
// ══════════════════════════════════════════════════════════════════

const SEED = new SharedArray('seed', () => {
  const file = JSON.parse(open(USERS_FILE));
  return [{ baseUrl: file.baseUrl, tag: file.tag, count: file.users.length }];
})[0];
const USERS = new SharedArray('users', () => JSON.parse(open(USERS_FILE)).users);

// ══════════════════════════════════════════════════════════════════
// Metrics (scenario clock: milliseconds since exec.scenario.startTime)
// ══════════════════════════════════════════════════════════════════

const sentBySecond = new Counter('sent_by_second'); //           tag sec: second the request started
const completedBySecond = new Counter('completed_by_second'); // tag sec: second it ended (any outcome)
// Gauges, not trends: only their min and max are needed, and a gauge keeps no samples to sort.
const sendOffset = new Gauge('send_offset_ms'); //               min = first request sent, max = last
const completionOffset = new Gauge('completion_offset_ms'); //   max = last request completed
const prepareResponses = new Counter('prepare_responses'); //    preparation only: tags name and class (2xx...none)

// ══════════════════════════════════════════════════════════════════
// Options
// ══════════════════════════════════════════════════════════════════

const counted = ['count>=0']; // reported only: makes k6 keep and print the (sub-)metric
const timed = ['max>=0'];

function spikeOptions() {
  const base = loadOptions(S);
  const thresholds = { ...base.thresholds };
  // No connect phase here.
  for (const key of Object.keys(thresholds)) {
    if (key.includes('name:connect')) delete thresholds[key];
  }
  // The sustained test's pass/fail limits, kept as reported-only metrics: no automatic verdict.
  Object.assign(thresholds, {
    started_iterations: counted,
    dropped_iterations: counted,
    'http_req_failed{scenario:load}': ['rate>=0'],
    failure: counted,
    'http_req_duration{name:reserve}': timed,
    'http_req_duration{name:spaces}': timed,
    'http_req_duration{name:deposit}': timed,
    'http_reqs{name:setup}': counted,
  });
  // Connection setup of a cold start (every VU connects on its first request), whole run and per phase.
  for (const metric of ['http_req_blocked', 'http_req_connecting', 'http_req_tls_handshaking', 'http_req_waiting']) {
    thresholds[`${metric}{phase:open}`] = timed;
    thresholds[`${metric}{phase:steady}`] = timed;
  }
  // Every second of the window (sent, failures by send second; k6 can start one last request at exactly DURATION) and
  // of the drain (completed).
  for (let sec = 0; sec <= S.durationSeconds; sec++) {
    thresholds[`sent_by_second{sec:${sec}}`] = counted;
    thresholds[`http_req_failed{sent_sec:${sec}}`] = ['rate>=0'];
  }
  for (let sec = 0; sec <= S.durationSeconds + GRACEFUL_SECONDS; sec++) {
    thresholds[`completed_by_second{sec:${sec}}`] = counted;
  }
  return {
    ...base,
    summaryTrendStats: ['avg', 'min', 'med', 'p(95)', 'p(99)', 'max'],
    thresholds,
  };
}

/** Preparation mode: read-only GETs at a constant rate; report-only thresholds keep the per-endpoint figures. */
function prepareOptions() {
  const thresholds = { 'http_reqs{name:setup}': counted, dropped_iterations: counted, iterations: counted };
  for (const name of ['prepare-spaces', 'prepare-wallet']) {
    thresholds[`http_reqs{name:${name}}`] = counted;
    thresholds[`http_req_failed{name:${name}}`] = ['rate>=0'];
    thresholds[`http_req_duration{name:${name}}`] = timed;
    for (const cls of ['2xx', '3xx', '4xx', '5xx', 'none']) thresholds[`prepare_responses{name:${name},class:${cls}}`] = counted;
  }
  return {
    scenarios: {
      prepare: {
        executor: 'constant-arrival-rate', rate: P.rate, timeUnit: '1s', duration: `${P.seconds}s`,
        preAllocatedVUs: P.vus, maxVUs: P.vus, gracefulStop: '15s', exec: 'prepare',
      },
    },
    setupTimeout: '1m',
    summaryTrendStats: ['avg', 'min', 'med', 'p(95)', 'p(99)', 'max'],
    thresholds,
  };
}

export const options = PREPARE ? prepareOptions() : spikeOptions();

// ══════════════════════════════════════════════════════════════════
// Setup: the readiness checks of the sustained test (no warm-up)
// ══════════════════════════════════════════════════════════════════

export function setup() {
  if (USERS.length === 0) {
    fail(`${USERS_FILE} holds no users: use run-load-test.ps1 seed first.`);
  }
  if (SEED.baseUrl && SEED.baseUrl.replace(/\/+$/, '') !== BASE_URL) {
    fail(`The users in ${USERS_FILE} were seeded on ${SEED.baseUrl}, not on ${BASE_URL}.`);
  }
  const expiresAt = tokenExpiry(USERS[0].t);
  const runEnds = Date.now() + (S.durationSeconds + 120 + (PREPARE ? P.seconds : 0)) * 1000;
  if (expiresAt < runEnds) {
    fail(`The seeded tokens expire at ${new Date(expiresAt).toISOString()}, before this run ends: `
        + 'use run-load-test.ps1 cleanup and seed again.');
  }
  // The only request before the window: setup VU, its own connection. Logged when it is sent.
  console.log(`setup-check-at=${Date.now()}`);
  const board = dashboard(BASE_URL, USERS[0].t, HINT);
  if (!board.open) {
    fail(`The reservation window is closed (opens ${board.opensAt} ${board.timezone}): `
        + 'deploy with -Profiles gcp,demo, or run after the opening time.');
  }
  const reserved = board.spaces.filter((s) => s.reserved).length;
  const free = board.spaces.length - reserved;
  console.log(`seed batch ${SEED.tag}: ${USERS.length} users; ${board.date}: ${free}/${board.spaces.length} spaces free`);
  if (board.spaces.length !== SPACES || reserved > 0) {
    fail(`Expected ${SPACES} free spaces for ${board.date}, found ${board.spaces.length} with ${reserved} reserved: `
        + 'use vm-spike-test.ps1 reset first.');
  }
  return { date: board.date, free, reservedBefore: reserved };
}

// ══════════════════════════════════════════════════════════════════
// Scenario "load" (constant-arrival-rate, from loadOptions)
// ══════════════════════════════════════════════════════════════════

/** One request of the shared workload, timed on the scenario clock. */
export function load() {
  const start = exec.scenario.startTime;
  if (exec.scenario.iterationInTest === 0) {
    console.log(`window-start=${Math.floor(start)}`);
  }
  const sentMs = Date.now() - start;
  const sent = String(Math.floor(sentMs / 1000));
  // A VU tag: every metric of this request (http_req_failed included) carries the second it was sent in.
  exec.vu.metrics.tags.sent_sec = sent;
  sentBySecond.add(1, { sec: sent });
  sendOffset.add(sentMs);
  const user = USERS[Math.floor(Math.random() * USERS.length)];
  iteration(S, BASE_URL, { token: user.t, vehicleId: user.v }, start);
  const doneMs = Date.now() - start;
  completedBySecond.add(1, { sec: String(Math.floor(doneMs / 1000)) });
  completionOffset.add(doneMs);
}

/** Preparation mode only: one read-only request, 50% GET /api/spaces, 50% GET /api/wallet (see the header). */
export function prepare() {
  const user = USERS[Math.floor(Math.random() * USERS.length)];
  const spaces = Math.random() < 0.5;
  const name = spaces ? 'prepare-spaces' : 'prepare-wallet';
  const res = http.get(`${BASE_URL}${spaces ? '/api/spaces' : '/api/wallet'}`,
    { headers: { Authorization: `Bearer ${user.t}` }, tags: { name }, timeout: '10s' });
  prepareResponses.add(1, { name, class: res.status === 0 ? 'none' : `${Math.floor(res.status / 100)}xx` });
}

// ══════════════════════════════════════════════════════════════════
// Teardown
// ══════════════════════════════════════════════════════════════════

export function teardown() {
  const board = dashboard(BASE_URL, USERS[0].t, HINT);
  const reserved = board.spaces.filter((s) => s.reserved).length;
  console.log(`after the run: ${reserved}/${SPACES} spaces reserved for ${board.date}`);
}

// ══════════════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════════════

/** Expiry (epoch millis) of a JWT issued by the service; only read, never verified or re-signed. */
function tokenExpiry(token) {
  try {
    return JSON.parse(encoding.b64decode(token.split('.')[1], 'rawurl', 's')).exp * 1000;
  } catch (e) {
    fail('The seeded tokens are unreadable: use run-load-test.ps1 cleanup and seed again.');
  }
  return 0;
}
