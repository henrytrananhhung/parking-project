/**
 * Shared part of the sustained load test: the workload (70% reserve / 20% parking availability / 10% deposit at a
 * constant arrival rate), the outcome classes, the metrics and the acceptance thresholds.
 *
 * Used by:
 *   ../local/sustained-load.js  the disposable local stack (local/run-load-test.sh): JWTs signed with the stack's test secret
 *   ../gcp/sustained-load.js    the deployed Cloud Run service (gcp/run-load-test.ps1): tokens issued by the service itself
 *   ../gcp/race-test.js         imports SPACES and dashboard() only
 *
 * Only the target, the test users and the setup checks differ between the two; everything that decides what is
 * measured and what passes lives here, so local and GCP results stay comparable.
 */

import http from 'k6/http';
import exec from 'k6/execution';
import { fail } from 'k6';
import { Counter } from 'k6/metrics';

export const SPACES = 80;
const BUSINESS_CODES = ['SPACE_ALREADY_RESERVED', 'VEHICLE_ALREADY_RESERVED', 'INSUFFICIENT_BALANCE'];

// ══════════════════════════════════════════════════════════════════
// Metrics
// ══════════════════════════════════════════════════════════════════

// Outcome classes (separate counters, never mixed), tagged with the endpoint (name) and the code or status.
// sent (started_iterations) = completed_requests = success + business + capacity + failure, per endpoint (name);
// scheduled = sent + dropped_iterations (k6 had no free VU when the request was due, so it was never sent).
const success = new Counter('success'); //   2xx
const business = new Counter('business'); // 409 with a named business code: an expected answer
const capacity = new Counter('capacity'); // 503 (lock / permit / pool timeout, Redis down) and 429: load shedding
// Anything else, tagged kind: unexpected_http (any other status, 5xx included) or no_response (status 0: a timeout or a
// network error, no HTTP answer at all).
const failure = new Counter('failure');

const startedIterations = new Counter('started_iterations'); // requests sent in the window, tagged name
const completedRequests = new Counter('completed_requests'); // tagged name, and window:measure (within DURATION) or drain

// 409 is an expected answer; 503, 429, other codes and network errors count in http_req_failed.
http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 409));

// ══════════════════════════════════════════════════════════════════
// Settings and options
// ══════════════════════════════════════════════════════════════════

/**
 * Test settings from the environment (same variables and defaults for every target): RATE (iterations/s),
 * DURATION (180s, 3m, 2m30s), PRE_VUS / MAX_VUS, OPEN_SECONDS (requests started earlier are tagged phase:open),
 * CONNECT_SECONDS (connect phase before the window, see loadOptions; default `defaults.connectSeconds`, else 0).
 */
export function settings(defaults = {}) {
  const rate = Number(__ENV.RATE || 1500);
  const duration = __ENV.DURATION || '180s';
  const durationSeconds = seconds(duration);
  const preVus = Number(__ENV.PRE_VUS || 2000);
  const maxVus = Math.max(Number(__ENV.MAX_VUS || 2000), preVus);
  const connectSeconds = Number(__ENV.CONNECT_SECONDS || defaults.connectSeconds || 0);
  return {
    rate,
    duration,
    durationSeconds,
    scheduled: rate * durationSeconds,
    preVus,
    maxVus,
    openSeconds: Number(__ENV.OPEN_SECONDS || 10),
    connectSeconds,
    // 10% more iterations than pre-allocated VUs: k6 hands its idle VUs out in turn, so every one gets at least one.
    // VUs above PRE_VUS (up to MAX_VUS) are only created when needed, and open their connection on their first request.
    connectRate: connectSeconds > 0 ? Math.ceil((preVus * 1.1) / connectSeconds) : 0,
  };
}

const reported = ['count>=0']; // no target: makes k6 print the (sub-)metric
const reportedLatency = ['max>=0'];
const ENDPOINTS = ['reserve', 'spaces', 'deposit'];

/** Reported-only thresholds of the connect phase: they make k6 keep and print its sub-metrics. */
const connectThresholds = {
  'http_reqs{name:connect}': reported,
  'http_req_failed{name:connect}': ['rate>=0'],
  'http_req_duration{name:connect}': reportedLatency,
};

/**
 * The arrival schedule of the scenario that runs `exec`. With CONNECT_SECONDS > 0 it starts with a connect phase:
 * connectRate iterations/s for CONNECT_SECONDS, in which the script sends connectRequest instead of its workload, so
 * every pre-allocated VU opens its HTTPS connection before the window. Then the rate jumps to RATE for DURATION (no
 * ramp). Without it, the first PRE_VUS requests each open a new connection from one machine within a second or two:
 * in every GCP run at 1,500/s that burst failed requests with "unexpected EOF" 11-12 s later, while the race test,
 * which connects its VUs over 20 s first, had none. Real users have the page open before 8 PM, from many machines.
 * One scenario, not two: k6 gives every scenario its own VUs, so connections opened in a separate scenario would not
 * carry over.
 *
 * Measured locally (k6 2.4.0, 1,500/s): ramping-arrival-rate starts about 15 fewer iterations than scheduled in the
 * first second at the high rate, neither sent nor counted as dropped (constant-arrival-rate: exact). The report shows
 * them as the scheduling discrepancy: target - started - dropped.
 */
function arrivalScenario(s, exec) {
  const arrivals = s.connectSeconds > 0
    ? {
      executor: 'ramping-arrival-rate',
      startRate: s.connectRate,
      timeUnit: '1s',
      stages: [
        { target: s.connectRate, duration: `${s.connectSeconds}s` },
        { target: s.rate, duration: '0s' }, // jump, no ramp
        { target: s.rate, duration: s.duration },
      ],
    }
    : { executor: 'constant-arrival-rate', rate: s.rate, timeUnit: '1s', duration: s.duration };
  return {
    ...arrivals,
    preAllocatedVUs: s.preVus,
    maxVUs: s.maxVus,
    gracefulStop: '35s', // longer than the 30 s request timeout: no started iteration is cut off
    exec,
  };
}

/** Reported-only thresholds that keep one sub-metric per endpoint and outcome (read by the report and time series). */
function outcomeThresholds() {
  const t = {};
  for (const name of ENDPOINTS) {
    for (const metric of ['started_iterations', 'completed_requests', 'success', 'business', 'capacity', 'failure']) {
      t[`${metric}{name:${name}}`] = reported;
    }
    t[`failure{name:${name},kind:no_response}`] = reported;
  }
  return t;
}

/** The measured scenario "load" (exec: load, after the connect phase of arrivalScenario) and its pass criteria. */
export function loadOptions(s) {
  return {
    scenarios: { load: arrivalScenario(s, 'load') },
    setupTimeout: '1m',
    summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
    thresholds: {
      // The arrival rate was really sustained (dropped = no free VU when an iteration was due). started_iterations,
      // not k6's iterations: that one also counts the connect phase. k6 counts dropped_iterations for the whole
      // scenario, so a connect-phase drop would count too (at connectRate it needs every pre-allocated VU busy for
      // PRE_VUS / connectRate seconds): the report splits the drops by phase and flags any in the connect phase.
      started_iterations: [`count>=${Math.ceil(s.scheduled * 0.99)}`],
      dropped_iterations: [`count<=${Math.floor(s.scheduled * 0.001)}`],
      // Technical failures: capacity + failure < 1% of the window's requests (tagged stage:window, so connect requests
      // do not count; without a connect phase every request of the scenario is a window request, as before).
      [s.connectSeconds > 0 ? 'http_req_failed{stage:window}' : 'http_req_failed{scenario:load}']: ['rate<0.01'],
      failure: ['count==0'],
      // Latency per endpoint.
      'http_req_duration{name:reserve}': ['p(95)<1000', 'p(99)<2000'],
      'http_req_duration{name:spaces}': ['p(95)<1000', 'p(99)<2000'],
      'http_req_duration{name:deposit}': ['p(95)<1000', 'p(99)<2000'],
      // Reported only.
      'http_req_duration{name:reserve,phase:open}': reportedLatency,
      'http_req_duration{name:reserve,phase:steady}': reportedLatency,
      'http_req_duration{name:spaces,phase:open}': reportedLatency,
      'http_req_duration{name:spaces,phase:steady}': reportedLatency,
      'http_req_duration{name:deposit,phase:open}': reportedLatency,
      'http_req_duration{name:deposit,phase:steady}': reportedLatency,
      'completed_requests{window:measure}': reported,
      'completed_requests{window:drain}': reported,
      success: reported,
      'success{name:reserve}': reported,
      'success{name:spaces}': reported,
      'success{name:deposit}': reported,
      business: reported,
      'business{code:SPACE_ALREADY_RESERVED}': reported,
      'business{code:VEHICLE_ALREADY_RESERVED}': reported,
      'business{code:INSUFFICIENT_BALANCE}': reported,
      capacity: reported,
      'capacity{status:503}': reported,
      'capacity{status:429}': reported,
      'failure{kind:no_response}': reported,
      'failure{kind:unexpected_http}': reported,
      ...outcomeThresholds(),
      ...connectThresholds,
    },
  };
}

// ══════════════════════════════════════════════════════════════════
// Load scenario — 70% reserve / 20% parking availability / 10% deposit
// ══════════════════════════════════════════════════════════════════

/**
 * One iteration = exactly one request, for `user` ({ token, vehicleId }) against `baseUrl`. `windowStartMs`: the
 * instant logWindowStart returned in setup (passed as setup data); without it, the scenario start + CONNECT_SECONDS.
 */
export function iteration(s, baseUrl, user, windowStartMs) {
  const r = Math.random();
  const name = r < 0.7 ? 'reserve' : (r < 0.9 ? 'spaces' : 'deposit');
  startedIterations.add(1, { name });
  if (name === 'reserve') {
    const space = 1 + Math.floor(Math.random() * SPACES);
    classify(s, windowStartMs, http.post(`${baseUrl}/api/reservations`, JSON.stringify({ spaceId: space, vehicleId: user.vehicleId }),
        params(s, windowStartMs, user.token, 'reserve')), 'reserve');
  } else if (name === 'spaces') {
    classify(s, windowStartMs, http.get(`${baseUrl}/api/spaces`, params(s, windowStartMs, user.token, 'spaces')), 'spaces');
  } else {
    const amount = 10 + Math.floor(Math.random() * 50); // $10-59, as in the teammate's test
    classify(s, windowStartMs, http.post(`${baseUrl}/api/wallet/deposits`, JSON.stringify({ amount }),
        params(s, windowStartMs, user.token, 'deposit', { 'Idempotency-Key': uuidv4() })), 'deposit');
  }
}

/**
 * Marks the start of the measured window for the reports and returns it (unix ms): the scenario starts right after
 * setup, and the window after its connect phase. Passed to the VUs as setup data, the same instant decides which
 * requests are connect requests and which belong to the window.
 */
export function logWindowStart(s) {
  const windowStartMs = Date.now() + s.connectSeconds * 1000;
  console.log(`window-start=${windowStartMs}`);
  return windowStartMs;
}

/** Whether the scenario is still in its connect phase: send connectRequest, not an iteration. */
export function connecting(s, windowStartMs) {
  return sinceWindowStart(s, windowStartMs) < 0;
}

/** Connect phase: one light read (GET /api/wallet, tagged name:connect) that opens this VU's connection. */
export function connectRequest(baseUrl, token) {
  http.get(`${baseUrl}/api/wallet`, { headers: { Authorization: `Bearer ${token}` }, tags: { name: 'connect' }, timeout: '30s' });
}

/** GET /api/spaces (setup and teardown only, tagged name:setup): { date, open, spaces: [{ reserved, ... }] }. */
export function dashboard(baseUrl, token, hint) {
  const res = http.get(`${baseUrl}/api/spaces`, {
    headers: { Authorization: `Bearer ${token}` }, tags: { name: 'setup' }, timeout: '30s',
  });
  if (res.status !== 200) {
    fail(`GET /api/spaces -> ${res.status}: ${hint}`);
  }
  return res.json();
}

// ══════════════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════════════

/** Milliseconds since the measured window started (negative during the connect phase). */
function sinceWindowStart(s, windowStartMs) {
  return Date.now() - (windowStartMs || exec.scenario.startTime + s.connectSeconds * 1000);
}

function classify(s, windowStartMs, res, name) {
  completedRequests.add(1, { name, window: sinceWindowStart(s, windowStartMs) <= s.durationSeconds * 1000 ? 'measure' : 'drain' });
  if (res.status >= 200 && res.status < 300) {
    success.add(1, { name });
  } else if (res.status === 503 || res.status === 429) {
    capacity.add(1, { name, status: String(res.status) });
  } else if (res.status === 409 && BUSINESS_CODES.includes(codeOf(res))) {
    business.add(1, { name, code: codeOf(res) });
  } else {
    const noResponse = res.status === 0;
    failure.add(1, {
      name,
      kind: noResponse ? 'no_response' : 'unexpected_http',
      code: noResponse ? 'network/timeout' : `HTTP ${res.status} ${codeOf(res)}`,
    });
  }
}

function codeOf(res) {
  try {
    return res.json('code');
  } catch (e) {
    return 'unreadable';
  }
}

function params(s, windowStartMs, token, name, extraHeaders = {}) {
  // Tags are set when the request starts: a window request that completes after the window still counts for it.
  const phase = sinceWindowStart(s, windowStartMs) < s.openSeconds * 1000 ? 'open' : 'steady';
  return {
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...extraHeaders },
    tags: { name, phase, stage: 'window' },
    timeout: '30s',
  };
}

/** k6 duration ("180s", "3m", "2m30s") in seconds. */
export function seconds(duration) {
  const parts = /^(?:(\d+)m)?(?:(\d+)s)?$/.exec(duration);
  if (!parts || (parts[1] === undefined && parts[2] === undefined)) {
    throw new Error(`DURATION must look like 180s, 3m or 2m30s: ${duration}`);
  }
  return Number(parts[1] || 0) * 60 + Number(parts[2] || 0);
}

export function uuidv4() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === 'x' ? r : (r % 4) + 8).toString(16);
  });
}
