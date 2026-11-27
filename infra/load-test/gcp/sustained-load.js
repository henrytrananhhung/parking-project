/**
 * Parking reservation — sustained load test (k6) against the DEPLOYED Cloud Run service, run from your machine.
 * 1,500 TPS for 180 s by default. Run it through run-load-test.ps1 (README.md, "GCP: Cloud Run").
 *
 * Same workload (70% reserve / 20% parking availability / 10% deposit), outcome classes and thresholds as the local
 * ../local/sustained-load.js: both come from ../shared/sustained-load-workload.js. What differs:
 *   - one BASE_URL, the Cloud Run https URL: Cloud Run itself spreads the requests over the instances;
 *   - the users come from USERS_FILE, written by seed-test-users.js (run-load-test.ps1 seed). They were registered through the public
 *     API, and their tokens were issued by the service at registration: the JWT signing key never leaves Secret
 *     Manager. Vehicle ids come from the same file (they are not the user ids on a shared database);
 *   - setup: as locally, the opening race must start with all 80 spaces free (run-load-test.ps1 reset removes the previous
 *     benchmark's reservations); the window must be open and the tokens must outlive the run.
 *
 * One k6 run, one scenario, two phases: the connect phase (CONNECT_SECONDS, GET /api/wallet only: every pre-allocated VU
 * opens its HTTPS connection gradually, no reservation, no balance change), then the measured window at RATE for
 * DURATION over the same connections. Connect requests (name:connect) count in none of the window's figures.
 *
 * Variables: BASE_URL, USERS_FILE (./.session/users.json), RATE, DURATION, PRE_VUS, MAX_VUS, OPEN_SECONDS (as in the
 * local test), CONNECT_SECONDS (20 here, 0 locally; see arrivalScenario in ../shared/sustained-load-workload.js).
 */

import encoding from 'k6/encoding';
import { fail } from 'k6';
import { SharedArray } from 'k6/data';
import {
  SPACES, settings, loadOptions, iteration, dashboard, logWindowStart, connecting, connectRequest,
} from '../shared/sustained-load-workload.js';

// ══════════════════════════════════════════════════════════════════
// Configuration
// ══════════════════════════════════════════════════════════════════

const BASE_URL = (__ENV.BASE_URL || '').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+$/.test(BASE_URL)) {
  throw new Error(`BASE_URL must be the Cloud Run service URL, e.g. https://parking-reservation-....run.app (got "${BASE_URL}")`);
}
const USERS_FILE = __ENV.USERS_FILE || './.session/users.json';
const S = settings({ connectSeconds: 20 });
const HINT = 'is BASE_URL right and are the seeded tokens still valid (run-load-test.ps1 preflight)?';

// ══════════════════════════════════════════════════════════════════
// Test data: the seeded users ({ t: token, v: vehicle id }), shared read-only by all VUs
// ══════════════════════════════════════════════════════════════════

const SEED = new SharedArray('seed', () => {
  const file = JSON.parse(open(USERS_FILE));
  return [{ baseUrl: file.baseUrl, tag: file.tag, count: file.users.length }];
})[0];
const USERS = new SharedArray('users', () => JSON.parse(open(USERS_FILE)).users);

// ══════════════════════════════════════════════════════════════════
// Options
// ══════════════════════════════════════════════════════════════════

export const options = loadOptions(S);

// ══════════════════════════════════════════════════════════════════
// Setup: refuse a target that cannot give meaningful results
// ══════════════════════════════════════════════════════════════════

export function setup() {
  if (USERS.length === 0) {
    fail(`${USERS_FILE} holds no users: use run-load-test.ps1 seed first.`);
  }
  if (SEED.baseUrl && SEED.baseUrl.replace(/\/+$/, '') !== BASE_URL) {
    fail(`The users in ${USERS_FILE} were seeded on ${SEED.baseUrl}, not on ${BASE_URL}.`);
  }
  const expiresAt = tokenExpiry(USERS[0].t);
  const runEnds = Date.now() + (S.connectSeconds + S.durationSeconds + 120) * 1000;
  if (expiresAt < runEnds) {
    fail(`The seeded tokens expire at ${new Date(expiresAt).toISOString()}, before this run ends: `
        + 'use run-load-test.ps1 cleanup and seed again.');
  }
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
        + 'use run-load-test.ps1 reset first.');
  }
  if (S.connectSeconds > 0) {
    console.log(`connect phase: ${S.connectRate}/s for ${S.connectSeconds} s (GET /api/wallet, name:connect), then the window`);
  }
  // The start of the measured window: logged for the reports, and handed to the VUs (setup data) so the same instant
  // separates connect requests from window requests.
  return { date: board.date, free, reservedBefore: reserved, windowStart: logWindowStart(S) };
}

// ══════════════════════════════════════════════════════════════════
// Scenarios
// ══════════════════════════════════════════════════════════════════

/** A random seeded user: a connect request during the connect phase, then one workload request (shared workload). */
export function load(data) {
  const user = USERS[Math.floor(Math.random() * USERS.length)];
  if (connecting(S, data.windowStart)) {
    connectRequest(BASE_URL, user.t);
    return;
  }
  iteration(S, BASE_URL, { token: user.t, vehicleId: user.v }, data.windowStart);
}

// ══════════════════════════════════════════════════════════════════
// Teardown
// ══════════════════════════════════════════════════════════════════

export function teardown(data) {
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
