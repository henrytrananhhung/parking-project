/**
 * Parking reservation — the 8 PM race against the DEPLOYED Cloud Run service (k6). Run it through
 *   run-load-test.ps1 race NAME [-RaceUsers 1000]      (README.md, section 4)
 *
 * Requirement verified: 1,000 concurrent users compete at 8 PM for next-day parking (first come, first served, one
 * space per vehicle, paid at once), and the board shows the 80 numbered spaces with their availability and, for a
 * reserved space, the last 3 characters of its plate.
 *
 * RACE_USERS (1000) of the users seeded by run-load-test.ps1 seed (one vehicle and $100 each), one virtual user each:
 *   1. gets ready before the race: at a random moment between READY_SECONDS + 5 and 5 s before the race moment it
 *      opens its HTTPS connection (GET /api/wallet), as a user opens the page before 8 PM, so the race measures the
 *      service and not 1,000 connection handshakes;
 *   2. at the race moment, all at once (+ 0..SPREAD_MS ms of reaction time, default 0): reserves a random space;
 *   3. if that space is taken (409 SPACE_ALREADY_RESERVED): reads the board and tries a free space, up to MAX_ATTEMPTS
 *      in all; stops when the board shows no free space. A network error or a 503 retries the SAME request (the
 *      client cannot know whether it was processed; reservations are idempotent, so a processed one is replayed).
 *      Every reserve request carries a User-Agent k6-race/<run>/<racer>/<space>/<attempt>/<try>: Cloud Run's request
 *      logs record it, so the report can order each space's requests by the time Cloud Run received them.
 * A racer who loses is "lot full" when its last board read showed no free space, "attempts used up" when it showed
 * free spaces after MAX_ATTEMPTS: both are expected business rejections (every answer was a 409), reported apart.
 * The demo profile (gcp,demo) keeps the window open all day: the race moment SIMULATES 8 PM (RACE_AT_MS can put it at
 * an exact clock time). That reservations are refused before 20:00 and open at 20:00 is proven by
 * ReservationWindowTest and ReservationWindowIT, not by this race.
 *
 * Afterwards (teardown), only through the public API, as users see it:
 *   - the board: spaces 1..80, each once, all reserved, each with a plate suffix of at most 3 characters;
 *   - every racer's own reservations (GET /api/reservations/me): exactly 80 racers hold one, nobody holds two, on 80
 *     different spaces, and each board suffix is the last 3 characters of its holder's plate. The winners' suffixes must
 *     differ (seed-test-users.js gives every user its own), otherwise that last check could not tell them apart.
 * It prints the board before the race (setup) and after it: 8 rows of 10 spaces with their suffix.
 *
 * Pass (functional only): every racer took part and was ready before the race, exactly min(RACE_USERS, 80) winners,
 * every other racer an expected business rejection, no unexpected answer (technical error), no board or holder
 * mismatch. Latency, throughput and failed-request rates are reported, never pass/fail.
 *
 * Variables: BASE_URL (https), USERS_FILE (./.session/users.json), RACE_USERS (1000), PREP_SECONDS (30: from the end of
 * setup to the race moment), RACE_AT_MS (optional: the race moment as epoch ms, at least PREP_SECONDS after setup),
 * READY_SECONDS (20), SPREAD_MS (0), MAX_ATTEMPTS (5).
 * LOCAL_TEST=yes accepts an http BASE_URL: only to try this script against the disposable local stack (run-load-test.sh).
 */

import http from 'k6/http';
import encoding from 'k6/encoding';
import exec from 'k6/execution';
import { fail, sleep } from 'k6';
import { SharedArray } from 'k6/data';
import { Counter, Trend } from 'k6/metrics';
import { SPACES, dashboard } from '../shared/sustained-load-workload.js';

// ══════════════════════════════════════════════════════════════════
// Configuration
// ══════════════════════════════════════════════════════════════════

const BASE_URL = (__ENV.BASE_URL || '').replace(/\/+$/, '');
const URL_RULE = __ENV.LOCAL_TEST === 'yes' ? /^https?:\/\/[^/]+$/ : /^https:\/\/[^/]+$/;
if (!URL_RULE.test(BASE_URL)) {
  throw new Error(`BASE_URL must be the Cloud Run service URL, e.g. https://parking-reservation-....run.app (got "${BASE_URL}")`);
}
const USERS_FILE = __ENV.USERS_FILE || './.session/users.json';
const RACE_USERS = Number(__ENV.RACE_USERS || 1000);
const PREP_SECONDS = Number(__ENV.PREP_SECONDS || 30);
const RACE_AT_MS = Number(__ENV.RACE_AT_MS || 0);
// From the start of the test to the race moment (at least PREP_SECONDS): the scenario must last that long.
const WAIT_SECONDS = Math.max(PREP_SECONDS, Math.ceil((RACE_AT_MS - Date.now()) / 1000));
const READY_SECONDS = Math.min(Number(__ENV.READY_SECONDS || 20), PREP_SECONDS - 5);
const SPREAD_MS = Number(__ENV.SPREAD_MS || 0);
const MAX_ATTEMPTS = Number(__ENV.MAX_ATTEMPTS || 5);
const SAME_REQUEST_RETRIES = 3;
const WINNERS = Math.min(RACE_USERS, SPACES);
const HINT = 'is BASE_URL right and are the seeded tokens still valid (run-load-test.ps1 preflight)?';

const SEED = new SharedArray('seed', () => {
  const file = JSON.parse(open(USERS_FILE));
  return [{ baseUrl: file.baseUrl, tag: file.tag, count: file.users.length }];
})[0];
const USERS = new SharedArray('users', () => JSON.parse(open(USERS_FILE)).users);

// ══════════════════════════════════════════════════════════════════
// Metrics
// ══════════════════════════════════════════════════════════════════

const participants = new Counter('race_participants'); //       racers who sent their first click
const spacesWon = new Counter('spaces_won'); //                 racers who got a space
const raceLost = new Counter('race_lost'); //                   expected business rejections: lot full + attempts used up
const lotFull = new Counter('race_lot_full'); //                lost, and the last board read showed no free space
const attemptsUsedUp = new Counter('race_attempts_used_up'); // lost after MAX_ATTEMPTS while the board showed free spaces
const unexpected = new Counter('unexpected_outcomes'); //       technical errors and any other answer, tagged with the code
const lateStarters = new Counter('late_starters'); //           racers not ready when the race started
const spaceTakenRetries = new Counter('space_taken_retries'); // 409 SPACE_ALREADY_RESERVED, then another free space
const sameRequestRetries = new Counter('same_request_retries'); // network error or 503: the same request again
const boardMismatches = new Counter('board_mismatches'); //     teardown checks that failed, tagged with the check
const clickOffset = new Trend('race_click_offset', true); //    first click: ms after the race moment
const timeToResult = new Trend('race_time_to_result', true); // race moment -> final answer, tagged won / lost

// 409 is an expected answer in a race; network errors, 503 and anything else count in http_req_failed.
http.setResponseCallback(http.expectedStatuses(200, 201, 409));

// Thresholds that can never fail: k6 then puts these (tagged) metrics into the summary export, for the report.
const reported = ['count>=0'];
const reportedTrend = ['max>=0'];
export const options = {
  scenarios: {
    race: {
      executor: 'per-vu-iterations',
      vus: RACE_USERS,
      iterations: 1,
      maxDuration: `${WAIT_SECONDS + 150}s`,
      gracefulStop: '35s',
    },
  },
  setupTimeout: '1m',
  teardownTimeout: '3m',
  summaryTrendStats: ['min', 'avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  thresholds: {
    // Pass/fail: functional correctness only.
    race_participants: [`count==${RACE_USERS}`],
    spaces_won: [`count==${WINNERS}`],
    race_lost: [`count==${RACE_USERS - WINNERS}`],
    board_mismatches: ['count==0'],
    unexpected_outcomes: ['count==0'],
    late_starters: ['count==0'],
    // Reported only: outcomes, retries, request counts, latency (informational, never pass/fail).
    race_lot_full: reported,
    race_attempts_used_up: reported,
    space_taken_retries: reported,
    same_request_retries: reported,
    'http_reqs{name:race_reserve}': reported,
    'http_reqs{name:race_board}': reported,
    'http_reqs{name:race_reserve,status:200}': reported,
    'http_reqs{name:race_reserve,status:201}': reported,
    'http_reqs{name:race_reserve,status:409}': reported,
    'http_reqs{name:race_reserve,status:503}': reported,
    'http_reqs{name:race_reserve,status:0}': reported,
    'http_req_failed{name:race_reserve}': ['rate>=0'],
    'http_req_duration{name:race_reserve}': reportedTrend,
    'http_req_duration{name:race_reserve,attempt:first}': reportedTrend,
    'http_req_duration{name:race_board}': reportedTrend,
    race_click_offset: reportedTrend,
    'race_time_to_result{outcome:won}': reportedTrend,
    'race_time_to_result{outcome:lost}': reportedTrend,
  },
};

// ══════════════════════════════════════════════════════════════════
// Setup: a meaningful race needs an open window, an empty lot and valid tokens
// ══════════════════════════════════════════════════════════════════

export function setup() {
  if (RACE_USERS < 1 || RACE_USERS > USERS.length) {
    fail(`RACE_USERS must be 1..${USERS.length} (the users in ${USERS_FILE}).`);
  }
  if (SEED.baseUrl && SEED.baseUrl.replace(/\/+$/, '') !== BASE_URL) {
    fail(`The users in ${USERS_FILE} were seeded on ${SEED.baseUrl}, not on ${BASE_URL}.`);
  }
  const raceAt = RACE_AT_MS || Date.now() + PREP_SECONDS * 1000;
  if (raceAt < Date.now() + PREP_SECONDS * 1000) {
    fail(`The race moment ${new Date(raceAt).toISOString()} is less than ${PREP_SECONDS} s away: the racers need that `
        + 'time to get ready. Choose a later -RaceAt.');
  }
  if (tokenExpiry(USERS[0].t) < raceAt + 300 * 1000) {
    fail('The seeded tokens expire before this race ends: use run-load-test.ps1 cleanup and seed again.');
  }
  const board = dashboard(BASE_URL, USERS[0].t, HINT);
  if (!board.open) {
    fail(`The reservation window is closed (opens ${board.opensAt} ${board.timezone}): deploy with -Profiles gcp,demo.`);
  }
  const reserved = board.spaces.filter((s) => s.reserved).length;
  if (board.spaces.length !== SPACES || reserved > 0) {
    fail(`Expected ${SPACES} free spaces for ${board.date}, found ${board.spaces.length} with ${reserved} reserved: `
        + 'use run-load-test.ps1 reset first.');
  }
  console.log(`race: ${RACE_USERS} racers (seed batch ${SEED.tag}, users 1-${RACE_USERS}) for ${board.date}; `
      + `${SPACES}/${SPACES} spaces free; race moment ${new Date(raceAt).toISOString()}`);
  printBoard(`board before the race (${board.date}): 0/${board.spaces.length} reserved`, board);
  // run: this race's id in the User-Agent of its reserve requests (Cloud Run request logs).
  return { date: board.date, raceAt, run: raceAt.toString(36) };
}

// ══════════════════════════════════════════════════════════════════
// One racer
// ══════════════════════════════════════════════════════════════════

export default function (data) {
  const racer = exec.vu.idInTest;
  const user = USERS[racer - 1];

  // 1. Ready: open the connection at a random moment of the last READY_SECONDS (+5) before the race (with the default
  //    race moment that is right away; with RACE_AT_MS a later moment, so no connection idles for minutes).
  const early = data.raceAt - (READY_SECONDS + 5) * 1000 - Date.now();
  if (early > 0) {
    sleep(early / 1000);
  }
  sleep(Math.random() * READY_SECONDS);
  http.get(`${BASE_URL}/api/wallet`, params(user, 'race_prepare'));
  const reaction = SPREAD_MS > 0 ? Math.random() * SPREAD_MS : 0;
  const wait = data.raceAt + reaction - Date.now();
  if (wait > 0) {
    sleep(wait / 1000);
  } else {
    lateStarters.add(1);
  }

  // 2. The race.
  participants.add(1);
  clickOffset.add(Date.now() - data.raceAt);
  let space = 1 + Math.floor(Math.random() * SPACES);
  let full = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const res = reserve(user, `${data.run}/${racer}/${space}/${attempt}`, space, attempt === 1 ? 'first' : 'retry');
    if (res.status === 200 || res.status === 201) {
      spacesWon.add(1);
      timeToResult.add(Date.now() - data.raceAt, { outcome: 'won' });
      return;
    }
    const code = codeOf(res);
    if (res.status !== 409 || code !== 'SPACE_ALREADY_RESERVED') {
      technicalError(racer, res.status === 0 ? 'network/timeout' : `HTTP ${res.status} ${code}`);
      return;
    }
    // 3. Taken: look at the board and try a free space. After the last attempt this read decides lot full or not.
    spaceTakenRetries.add(1);
    const board = http.get(`${BASE_URL}/api/spaces`, params(user, 'race_board'));
    if (board.status !== 200) {
      technicalError(racer, `board HTTP ${board.status}`);
      return;
    }
    const free = board.json('spaces').filter((s) => !s.reserved).map((s) => s.id);
    if (free.length === 0) {
      full = true;
      break;
    }
    space = free[Math.floor(Math.random() * free.length)];
  }
  raceLost.add(1);
  (full ? lotFull : attemptsUsedUp).add(1);
  timeToResult.add(Date.now() - data.raceAt, { outcome: 'lost' });
}

// ══════════════════════════════════════════════════════════════════
// Teardown: what the users see
// ══════════════════════════════════════════════════════════════════

export function teardown(data) {
  const board = dashboard(BASE_URL, USERS[0].t, HINT);
  const problems = [];
  const mismatch = (check, detail) => {
    boardMismatches.add(1, { check });
    if (problems.length < 20) {
      problems.push(`${check}: ${detail}`);
    }
  };

  // The board: spaces 1..80, each once, all reserved, suffixes of at most 3 characters.
  const byId = {};
  for (const s of board.spaces) {
    if (byId[s.id]) {
      mismatch('space listed twice', s.id);
    }
    byId[s.id] = s;
  }
  for (let id = 1; id <= SPACES; id++) {
    const s = byId[id];
    if (!s) {
      mismatch('space missing from the board', id);
    } else if (WINNERS === SPACES && !s.reserved) { // 80 or more racers must fill the lot
      mismatch('space not reserved', id);
    } else if (s.reserved && !(typeof s.plateSuffix === 'string' && s.plateSuffix.length >= 1 && s.plateSuffix.length <= 3)) {
      mismatch('suffix not 1-3 characters', `${id}=${s.plateSuffix}`);
    } else if (!s.reserved && s.plateSuffix !== null) {
      mismatch('free space shows a plate', `${id}=${s.plateSuffix}`);
    }
  }
  if (board.spaces.length !== SPACES) {
    mismatch('board size', board.spaces.length);
  }

  // The racers' own reservations: exactly WINNERS holders, one each, distinct spaces, suffix = last 3 of the plate.
  const holders = [];
  for (let from = 0; from < RACE_USERS; from += 50) {
    const batch = [];
    for (let i = from; i < Math.min(from + 50, RACE_USERS); i++) {
      batch.push(['GET', `${BASE_URL}/api/reservations/me`, null, params(USERS[i], 'verify')]);
    }
    http.batch(batch).forEach((res, k) => {
      if (res.status !== 200) {
        mismatch('own reservations unreadable', `user ${from + k + 1}: HTTP ${res.status}`);
        return;
      }
      const mine = res.json().filter((r) => r.date === data.date);
      if (mine.length > 1) {
        mismatch('racer holds more than one space', `user ${from + k + 1}: ${mine.map((r) => r.spaceId).join(',')}`);
      }
      if (mine.length >= 1) {
        holders.push({ user: from + k + 1, space: mine[0].spaceId, plate: mine[0].plate });
      }
    });
  }
  if (holders.length !== WINNERS) {
    mismatch('winners holding a space', `${holders.length}, expected ${WINNERS}`);
  }
  // The suffix check below proves "each space shows its own winner" only if the winners' suffixes differ. A batch seeded
  // with plates that share their last 3 characters cannot show that, so the race fails instead of passing on it.
  const suffixes = new Set(holders.map((h) => h.plate.slice(-3)));
  if (suffixes.size < holders.length) {
    mismatch('winners share a plate suffix', `${holders.length} winners, ${suffixes.size} different suffixes: the test plates `
        + 'cannot tell the winners apart (seeded before plates got unique suffixes: run-load-test.ps1 cleanup, then seed)');
  }
  const spacesHeld = {};
  for (const h of holders) {
    if (spacesHeld[h.space]) {
      mismatch('space held by two racers', `space ${h.space}: users ${spacesHeld[h.space]} and ${h.user}`);
    }
    spacesHeld[h.space] = h.user;
    const s = byId[h.space];
    const expected = h.plate.length <= 3 ? h.plate : h.plate.slice(-3);
    if (!s || !s.reserved || s.plateSuffix !== expected) {
      mismatch('board suffix is not the holder plate', `space ${h.space}: board ${s ? s.plateSuffix : 'none'}, plate ends ${expected}`);
    }
  }

  const reserved = board.spaces.filter((s) => s.reserved).length;
  printBoard(`board after the race (${board.date}): ${reserved}/${board.spaces.length} reserved; `
      + `${holders.length} racers hold a space, on ${Object.keys(spacesHeld).length} different spaces`, board);
  if (problems.length === 0) {
    console.log('race: checks OK: spaces 1-80 each once, all reserved, each suffix = last 3 characters of its holder plate '
        + `(${WINNERS} different suffixes), one space per racer`);
  }
  problems.forEach((p) => console.log(`race: CHECK FAILED ${p}`));
}

// ══════════════════════════════════════════════════════════════════
// Helpers
// ══════════════════════════════════════════════════════════════════

/**
 * POST /api/reservations; a network error or 503 retries the same request (after Retry-After for a 503). The User-Agent
 * k6-race/<run>/<racer>/<space>/<attempt>/<try> identifies every request in Cloud Run's request logs.
 */
function reserve(user, id, space, attempt) {
  let res;
  for (let i = 0; i <= SAME_REQUEST_RETRIES; i++) {
    if (i > 0) {
      sameRequestRetries.add(1, { reason: res.status === 0 ? 'network' : String(res.status) });
      sleep(Number(res.headers['Retry-After']) || 0.5);
    }
    res = http.post(`${BASE_URL}/api/reservations`, JSON.stringify({ spaceId: space, vehicleId: user.v }),
        params(user, 'race_reserve', { attempt }, `k6-race/${id}/${i}`));
    if (res.status !== 0 && res.status !== 503) {
      return res;
    }
  }
  return res;
}

function params(user, name, extraTags = {}, userAgent = undefined) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${user.t}` };
  if (userAgent) {
    headers['User-Agent'] = userAgent;
  }
  return { headers, tags: { name, ...extraTags }, timeout: '30s' };
}

/** 8 rows of 10 spaces with their suffix ("free" for a free space), after a heading line. */
function printBoard(heading, board) {
  const byId = {};
  board.spaces.forEach((s) => { byId[s.id] = s; });
  console.log(`race: ${heading}`);
  for (let row = 0; row < SPACES / 10; row++) {
    const cells = [];
    for (let id = row * 10 + 1; id <= row * 10 + 10; id++) {
      const s = byId[id];
      cells.push(`${String(id).padStart(2, '0')} ${s && s.reserved ? String(s.plateSuffix || '?').padEnd(3) : 'free'}`);
    }
    console.log(`race: board | ${cells.join(' | ')}`);
  }
}

/** An answer the race does not expect (network error, timeout, 5xx after the retries, any other code): counted and logged. */
function technicalError(racer, code) {
  unexpected.add(1, { code });
  console.log(`race: technical error, racer ${racer}: ${code}`);
}

function codeOf(res) {
  try {
    return res.json('code');
  } catch (e) {
    return 'unreadable';
  }
}

/** Expiry (epoch millis) of a JWT issued by the service; only read, never verified or re-signed. */
function tokenExpiry(token) {
  try {
    return JSON.parse(encoding.b64decode(token.split('.')[1], 'rawurl', 's')).exp * 1000;
  } catch (e) {
    fail('The seeded tokens are unreadable: use run-load-test.ps1 cleanup and seed again.');
  }
  return 0;
}
