/*
 * Chapters 1 and 2 of the sequence page: short slide decks, played with the same controls as the diagrams.
 *   1. Redis key design: why the four key families look the way they do.
 *   2. Redis and PostgreSQL structures: how Alice's reservation of space 15 for $10 is stored.
 * Plain text by default; elements with class "tk" appear only in the technical layer, "pl" only in plain mode.
 * Every value comes from the model (the 3B "Successful reservation" scenario, run once, silently), so the numbers
 * match 3B exactly. The facts were checked against the backend (develop), the Flyway migrations V1-V4,
 * application.yaml, infra/gcp/deploy-cloud-run.ps1 and the Redisson 4.8.0 sources (see FIDELITY.md).
 */
(function (g) {
  'use strict';
  const PW = g.PW;
  const R = PW.Redis;
  const W = PW.World;
  const T = PW.time;
  const C = PW.C;
  const money = PW.money;

  const V = (text) => ({ kind: 'verified', text });
  const I = (text) => ({ kind: 'impl', text });
  const EX = { kind: 'example', text: 'Ids, times and values are from the 3B simulation of Alice\'s reservation (illustrative)' };

  // ------------------------------------------------------------------------------------------- example data
  let memo = null;
  /** Alice reserves space 15 for $10: the model's own run, read once. */
  function data() {
    if (memo) return memo;
    const sc = PW.seqScenario('success');
    const w = sc.setup();
    const w0 = PW.clone(w);
    PW.runSilently(w, sc.specs(w));
    const date = W.targetDate(w);
    const hash = w.redis.keys[R.hashName(date)];
    const res = w.pg.reservations.find((r) => r.space_id === 15 && r.reservation_date === date);
    const veh = w.pg.vehicles.find((v) => v.id === res.vehicle_id);
    const pay = w.pg.ledger.find((l) => l.reservation_id === res.id);
    const n = C.permits[w.profile];
    const t = w0.t;
    const alice = W.person(1);
    memo = {
      date, t, n, alice, res, veh, pay,
      day: `${Number(date.slice(8))} Dec`,
      before: w0.pg.wallets.find((x) => x.user_id === 1).balance_cents,
      after: w.pg.wallets.find((x) => x.user_id === 1).balance_cents,
      hashName: R.hashName(date), lockName: R.lockName(date, 15), reloadName: R.reloadName(date), semName: R.semName(n),
      s15: hash.fields['s:15'], v7: hash.fields[`v:${res.vehicle_id}`], complete: Number(hash.fields.complete),
      fieldCount: Object.keys(hash.fields).length, expireAt: hash.expireAt,
      taken: Object.keys(hash.fields).filter((f) => f.startsWith('s:')).length,
      owner: (label, inst, id) => PW.SeqState.owner({ label, inst, id }),
    };
    return memo;
  }
  const clock = (t) => T.clock(t);
  const expiry = (d) => `${Number(T.plusDays(d.date, 3).slice(8))} Dec, 00:00 UTC`;

  // ------------------------------------------------------------------------------------------- small parts
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  /** A key drawn as its parts, each named underneath. parts: [[text, role, name]] */
  const keyline = (parts, big) => `<div class="keyline${big ? ' big' : ''}">${parts.map(([t, role, name]) =>
    `<span class="seg seg-${role}"><code>${esc(t)}</code><small>${esc(name)}</small></span>`).join('')}</div>`;
  const KEYS = (d) => ({
    cache: [['parking:', 'app', 'app'], ['reservations:', 'what', 'what'], [d.date, 'day', 'which day']],
    lock: [['parking:', 'app', 'app'], ['lock:', 'what', 'what'], [`${d.date}:`, 'day', 'which day'], ['15', 'space', 'which space']],
    reload: [['parking:', 'app', 'app'], ['reservations:', 'what', 'what'], [`${d.date}:`, 'day', 'which day'], ['reload', 'role', 'its job']],
    sem: [['parking:', 'app', 'app'], ['permits:', 'what', 'what'], ['reservation:', 'what', 'for what'], [String(d.n), 'size', 'how many']],
  });
  /** The fact card on the right: [label, value, technical?] */
  const facts = (rows) => `<dl class="facts">${rows.map(([k, v, tk]) => `<div class="${tk ? 'tk' : ''}"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  const who = (u, text) => `<span class="tok u${u}">${esc(text)}</span>`;
  const bullets = (list) => `<ul class="why">${list.map((x) => `<li>${x}</li>`).join('')}</ul>`;
  /** A Redis structure: name, type, then field / value rows (value parts can be explained underneath). */
  const rstruct = (o) => `<section class="rs">
      <header><span class="rs-name">${o.title}</span><span class="type">${o.type}</span>${o.ttl ? `<span class="ttl">${o.ttl}</span>` : ''}</header>
      <div class="rs-key tk"><code>${esc(o.key)}</code></div>
      ${o.rows ? `<table class="rt">${o.rows.map(([f, v, ex]) => `<tr><th><code>${esc(f)}</code></th><td><code>${esc(v)}</code>${ex ? `<div class="ex">${ex}</div>` : ''}</td></tr>`).join('')}</table>` : ''}
      ${o.body || ''}
      ${o.why ? `<p class="rs-why">${o.why}</p>` : ''}
    </section>`;
  /** A value split into coloured parts that match their source columns. */
  const parts = (list) => `<span class="vparts">${list.map(([t, c, name]) => `<span class="vp c${c}"><code>${esc(t)}</code><small>${esc(name)}</small></span>`).join('<code class="colon">:</code>')}</span>`;

  // ------------------------------------------------------------------------------------------- chapter 1
  const keyDesign = {
    id: 'keys', ch: '1', title: 'Redis key design',
    slides: [
      {
        id: 'families', menu: '1. Four key families',
        title: 'Four Redis key families, one naming rule',
        note: 'Every key starts with "parking" and says what it holds; per-day keys also name the day. Separate keys keep each job independent, and each one ends on its own schedule.',
        evidence: [I('Key names: ReservationStateCache, SpaceLocks, DbPermits (develop)'), EX],
        render(d) {
          const K = KEYS(d);
          const row = (k, name, what, life) => `<div class="fam"><div class="fam-k">${keyline(K[k])}</div><div class="fam-t"><b>${name}</b><span>${what}</span></div><div class="life">${life}</div></div>`;
          return `<div class="one">
            <div class="fams">
              ${row('cache', 'Reservation cache', 'Who holds which space on that day', `kept until ${expiry(d)}`)}
              ${row('lock', 'Space lock', 'One request at a time for space 15', 'freed at unlock · 20 s lease')}
              ${row('reload', 'Reload lock', 'One server at a time rebuilds the cache', 'freed at unlock · 10 s lease')}
              ${row('sem', 'Reservation permits', `At most ${d.n} booking transactions at once`, 'no expiry · each permit 15 s')}
            </div>
            <p class="foot pl">The first is a <b>copy of data</b> from PostgreSQL. The other three only <b>coordinate</b> requests: they hold no reservation data.</p>
            <p class="foot tk">Types: cache = HASH · space lock = Redisson fair lock (HASH + LIST + ZSET + one channel per waiter) · reload lock = Redisson lock (HASH) · permits = Redisson expirable semaphore (STRING + ZSET + channel). Built in ReservationStateCache.java:69/247, SpaceLocks.java:85, DbPermits.java:124.</p>
          </div>`;
        },
      },
      {
        id: 'cache', menu: '2. Reservation cache: by date',
        title: 'Reservations are grouped by date',
        note: 'The 8 PM competition is always for one day. One hash per day holds what that day\'s requests need, and the whole day expires together.',
        evidence: [I('ReservationStateCache.java:52-60 (fields), 173 (HMGET), 219 (HGETALL), 342-351 (fresh), 416-418 (expiry)'), V('QueryCountIT: board from the cache = 0 statements'), EX],
        render(d) {
          const K = KEYS(d);
          const prev = T.plusDays(d.date, -1);
          const next = T.plusDays(d.date, 1);
          return `<div class="two">
            <div class="pic">
              ${keyline(K.cache, true)}
              <div class="days">
                <div class="daybox dim"><b>${Number(prev.slice(8))} Dec</b><span>yesterday's competition: its own key</span></div>
                <div class="daybox on"><b>${d.day}</b><span>tomorrow: being reserved now</span>
                  <code>s:15 → car 7 · Alice · …345</code><code>v:7 → space 15 · Alice · $10</code><code class="more">+ ${d.taken - 1} more spaces, and a "complete" stamp</code></div>
                <div class="daybox dim"><b>${Number(next.slice(8))} Dec</b><span>no key until its day is reserved</span></div>
              </div>
              ${bullets([
                '<b>One read answers both questions</b> for a reservation: is space 15 taken, and does this car already have a space that day?',
                '<b>One read draws the board</b>: the whole day\'s hash.',
                `<b>The day ends together</b>: the key expires ${expiry(d)}, three days after the day.`,
              ])}
            </div>
            ${facts([
              ['Holds', 'Committed reservations only, written after the commit'],
              ['Expires', `${expiry(d)} (the date + 3 days)`],
              ['Refresh', 'No timer. A board request that finds the copy missing or older than 60 s rebuilds it from PostgreSQL'],
              ['Invalidation', 'Never needed: reservations are never cancelled and cars never change owner, so a stored fact stays true'],
              ['Missing entry', 'Means "unknown", never "free": the request goes on to the lock and PostgreSQL'],
              ['Commands', 'HMGET key s:15 v:7 final · HGETALL key · HMSET + PEXPIREAT after a commit or a reload', true],
              ['Other rebuilds', 'When the hash reaches 2 × 80 fields, and after PostgreSQL refuses a space the cache had missed', true],
            ])}
          </div>`;
        },
      },
      {
        id: 'lock', menu: '3. Space lock: one per space',
        title: 'Each parking space has its own lock',
        note: 'Only requests for the same space wait for each other. Requests for different spaces run side by side.',
        evidence: [V('ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances'), V('ConcurrencyControlIT.lockWaitIsBoundedAndATimedOutWaiterLeavesTheQueue'), I('SpaceLocks.java:20-33, 85-94; application.yaml:82-83'), EX],
        render(d) {
          const K = KEYS(d);
          return `<div class="two">
            <div class="pic">
              ${keyline(K.lock, true)}
              <div class="cmp">
                <div class="cmp-col dim"><h4>If one lock covered every space</h4>
                  <div class="lane"><span class="lane-n">all</span>${who(1, 'Alice · 15')}${who(2, 'Bob · 16')}${who(3, 'Carol · 15')}${who(4, 'Dan · 42')}</div>
                  <p>Bob and Dan would wait for requests about other spaces.</p></div>
                <div class="cmp-col on"><h4>One lock per space and day</h4>
                  <div class="lane"><span class="lane-n">15</span>${who(1, 'Alice')}<i class="then">then</i>${who(3, 'Carol')}</div>
                  <div class="lane"><span class="lane-n">16</span>${who(2, 'Bob')}</div>
                  <div class="lane"><span class="lane-n">42</span>${who(4, 'Dan')}</div>
                  <p>Three spaces, three lines, at the same time.</p></div>
              </div>
              ${bullets([
                '<b>First come, first served</b>: the line follows the order in which requests reached Redis.',
                '<b>Waits at most 10 s</b>, then answers 503 "try again". Nothing was written.',
                '<b>A 20 s lease</b> frees the lock if a server crashes. It frees the lock, never the space: PostgreSQL still decides.',
              ])}
            </div>
            ${facts([
              ['Protects', 'One space: only one request at a time checks and books it'],
              ['Why the date', 'Tomorrow\'s competition never meets another day\'s'],
              ['Lifetime', 'Deleted at unlock; the 20 s lease ends it if the holder crashes'],
              ['Redisson call', 'getFairLock(name).tryLock(10 s wait, 20 s lease)', true],
              ['Also in Redis', 'redisson_lock_queue:{name} LIST · redisson_lock_timeout:{name} ZSET · one wake-up channel per waiter', true],
            ])}
          </div>`;
        },
      },
      {
        id: 'reload', menu: '4. Reload lock: one rebuild',
        title: 'Only one server rebuilds the cache at a time',
        note: 'The reload lock stops two servers rewriting the same cache at once. It does not stop reads: a server that finds it taken reads the board from PostgreSQL itself.',
        evidence: [I('ReservationStateCache.reload: tryLock(0, 10 s) (java:247, 398-405); databaseOccupancy 1 s memo (379-396)'), EX],
        render(d) {
          const K = KEYS(d);
          return `<div class="two">
            <div class="pic">
              ${keyline(K.reload, true)}
              <p class="lead">The cache for ${d.day} is older than 60 s. Three servers get a board request at the same moment.</p>
              <div class="servers">
                <div class="srv on"><b>Server A</b><span class="ok">takes the reload lock</span><ol><li>reads every reservation from PostgreSQL</li><li>rewrites the cache</li><li>releases the lock</li></ol></div>
                <div class="srv"><b>Server B</b><span class="warn">lock taken: does not wait</span><ol><li>reads the board from PostgreSQL</li><li>reuses that answer for 1 s</li></ol></div>
                <div class="srv"><b>Server C</b><span class="warn">lock taken: does not wait</span><ol><li>reads the board from PostgreSQL</li><li>reuses that answer for 1 s</li></ol></div>
              </div>
              ${bullets([
                '<b>One writer</b>: two servers never rewrite the same cache at the same time.',
                '<b>Nobody waits</b> for the lock: the board answer is never delayed by another server\'s rebuild.',
                '<b>The next requests</b> read the fresh cache, with no database query.',
              ])}
            </div>
            ${facts([
              ['Protects', 'The cache rebuild, not PostgreSQL reads'],
              ['Wait', 'None: tried once'],
              ['Lifetime', 'Deleted at unlock; a 10 s lease ends it if the server crashes'],
              ['Key', d.reloadName, true],
              ['Redisson call', 'getLock(name).tryLock(0 s wait, 10 s lease)', true],
              ['Fallback query', 'parkingSpaces.findOccupancy(date), kept 1 s per instance', true],
            ])}
          </div>`;
        },
      },
      {
        id: 'sem', menu: '5. Permits: shared by all',
        title: 'All servers share one permit pool',
        note: `At most ${d0().n} reservation transactions run at once, however many servers Cloud Run starts. A limit per server would grow with every new server.`,
        evidence: [I('DbPermits.java:1-24 (why), 124-126 (name), 134 (tryAcquire 3 s / 15 s); deploy-cloud-run.ps1: 10 permits, pool 10, max 10 instances'), EX],
        render(d) {
          const K = KEYS(d);
          const slots = (used) => `<div class="pslots">${Array.from({ length: d.n }, (_, i) => `<i class="${i < used.length ? `u${used[i]}` : ''}"></i>`).join('')}</div>`;
          return `<div class="two">
            <div class="pic">
              ${keyline(K.sem, true)}
              <div class="pool"><span>One pool in Redis, used by every server:</span>${slots(['A', 'A', 'B', 'C'])}<small>${d.n - 4} of ${d.n} free · <em class="sa">A</em> <em class="sb">B</em> <em class="sc">C</em> = the server holding the permit</small></div>
              <table class="scale">
                <tr><th>Servers running</th><td>1</td><td>3</td><td>10</td></tr>
                <tr class="dim"><th>If each server had its own ${d.n}</th><td>${d.n}</td><td>${3 * d.n}</td><td>${10 * d.n}</td></tr>
                <tr class="on"><th>One shared pool</th><td>${d.n}</td><td>${d.n}</td><td>${d.n}</td></tr>
              </table>
              <p class="cap">Booking transactions that may run at the same time. Cloud Run can start up to 10 servers.</p>
            </div>
            ${facts([
              ['Protects', 'PostgreSQL from too many booking transactions at once'],
              ['Size', `${d.n} on GCP (4 by default). The size is in the name, so a new size starts a new pool`],
              ['Wait', 'Up to 3 s for a permit, then 503 "try again"'],
              ['Lifetime', 'The key never expires. Each permit ends 15 s after it was taken, so a crashed server cannot keep one'],
              ['Redisson call', 'getPermitExpirableSemaphore(name).tryAcquire(3 s wait, 15 s lease); tryRelease(id)', true],
              ['Soft lease', 'A transaction still running after 15 s lets one more start; each server\'s connection pool stays the hard limit', true],
            ])}
          </div>`;
        },
      },
    ],
  };
  /** Values needed while the slide list is built (the permit count). */
  function d0() {
    return { n: C.permits.gcp };
  }

  // ------------------------------------------------------------------------------------------- chapter 2
  const structures = {
    id: 'structures', ch: '2', title: 'Redis and PostgreSQL structures',
    slides: [
      {
        id: 'rcache', menu: '1. Redis: the reservation',
        title: 'Redis: Alice\'s reservation in the cache',
        note: 'After Alice\'s transaction commits, two fields are written together: one answers "who has space 15?", the other "does car 7 have a space?".',
        evidence: [I('ReservationStateCache.java:52-60, 116-118, 137-139, 193-199'), EX],
        render(d) {
          return `<div class="two">
            <div class="pic">
              ${rstruct({
                title: `Reservation cache for ${d.day}`, type: 'HASH', ttl: `expires ${expiry(d)}`, key: d.hashName,
                rows: [
                  ['s:15', d.s15, `${parts([['7', 1, 'car id'], ['1', 2, 'Alice (user id)'], ['345', 3, 'last 3 of plate']])}`],
                  ['v:7', d.v7, `${parts([['15', 4, 'space'], ['1', 2, 'Alice (user id)'], [String(d.res.id), 5, 'reservation id'], ['1000', 6, '$10.00 in cents']])}`],
                  ['complete', String(d.complete), `<span class="plain-ex">time of the last full copy from PostgreSQL (${clock(d.complete)})</span>`],
                  ['…', `${d.fieldCount - 3} more fields`, `<span class="plain-ex">the other ${d.taken - 1} reservations of that day, two fields each</span>`],
                ],
              })}
              <p class="foot">No <code>final</code> field yet: it is added only when all 80 spaces are taken. The full plate is never stored.</p>
            </div>
            <div class="side">
              <h4>Why a hash</h4>
              ${bullets([
                '<b>One key per day</b>: everything about that day in one place.',
                '<b>Several fields in one read</b>: a reservation checks s:15 and v:7 together.',
                '<b>One expiry</b> for the whole day.',
              ])}
              <div class="tk code-box">HMSET ${esc(d.hashName)} s:15 "${d.s15}" v:7 "${d.v7}"<br>PEXPIREAT ${esc(d.hashName)} ${d.expireAt}<br>HMGET ${esc(d.hashName)} s:15 v:7 final</div>
            </div>
          </div>`;
        },
      },
      {
        id: 'rlock', menu: '2. Redis: lock and waiting line',
        title: 'Redis: the lock and the waiting line',
        note: 'Alice\'s request holds space 15\'s lock; Bob and Carol wait. Redisson keeps this in three small structures, and wakes the next in line with a message.',
        evidence: [I('Redisson 4.8.0 RedissonFairLock.java:53-61, 138-139, 188-280 (sources jar)'), V('ConcurrencyControlIT.spaceLockGrantsWaitersInArrivalOrderAcrossInstances'), EX],
        render(d) {
          const lease = d.t + C.lockLeaseMs;
          const bob = lease + C.lockWaitMs;
          const carol = bob + C.lockWaitMs;
          const A = d.owner('Alice', 'A', 'r1');
          const B = d.owner('Bob', 'B', 'r2');
          const Cc = d.owner('Carol', 'C', 'r3');
          return `<div class="grid4">
            ${rstruct({
              title: 'The lock', type: 'HASH', ttl: 'lease 20 s', key: d.lockName,
              rows: [[A, '1', `<span class="plain-ex">${who(1, 'Alice\'s request')} holds it, once</span>`]],
              why: 'A hash counts how many times the same request took the lock (re-entry). The lease removes the key if the server dies.',
            })}
            ${rstruct({
              title: 'The waiting line', type: 'LIST', key: `redisson_lock_queue:{${d.lockName}}`,
              body: `<div class="queue"><span class="qend">front</span>${who(2, 'Bob')}<i>→</i>${who(3, 'Carol')}<span class="qend">back</span></div><div class="tk mono-list">1) "${B}"<br>2) "${Cc}"</div>`,
              why: 'A list keeps arrival order: new waiters join at the back, the front goes next.',
            })}
            ${rstruct({
              title: 'Wait deadlines', type: 'ZSET', key: `redisson_lock_timeout:{${d.lockName}}`,
              rows: [[`Bob`, clock(bob), `<span class="plain-ex">lock lease end + 10 s</span>`], [`Carol`, clock(carol), `<span class="plain-ex">Bob's deadline + 10 s</span>`]],
              body: `<div class="tk mono-list">"${B}" → ${bob}<br>"${Cc}" → ${carol}</div>`,
              why: 'Sorted by time. A waiter whose server died is dropped when its deadline passes; when the lock is taken, everyone\'s deadline moves 10 s earlier.',
            })}
            ${rstruct({
              title: 'Wake-up message', type: 'PUB/SUB', key: `redisson_lock__channel:{${d.lockName}}:${B}`,
              body: `<div class="wake">${who(1, 'Alice')} unlocks <i>→</i> message to <b>Bob's own channel</b> <i>→</i> ${who(2, 'Bob')} takes the lock</div>`,
              why: 'One channel per waiter, so only the next in line wakes up. Nobody polls Redis.',
            })}
          </div>`;
        },
      },
      {
        id: 'rsem', menu: '3. Redis: permits',
        title: 'Redis: the database permits',
        note: `One shared counter says how many booking transactions may still start. Each permit taken is listed with the time it ends.`,
        evidence: [I('Redisson 4.8.0 RedissonPermitExpirableSemaphore.java:54-56, 383-401, 612-630; DbPermits.java:86-102, 134'), EX],
        render(d) {
          const pid = 'e3b0c4429f8a41d2b7e6a1f0c35d9b87';
          const ends = d.t + C.permitLeaseMs;
          return `<div class="two">
            <div class="pic grid2">
              ${rstruct({
                title: 'Permits left', type: 'STRING', ttl: 'no expiry', key: d.semName,
                body: `<div class="left-count"><b>${d.n - 1}</b><span>of ${d.n} free while Alice's transaction runs</span></div><div class="pslots">${Array.from({ length: d.n }, (_, i) => `<i class="${i === 0 ? 'uA' : ''}"></i>`).join('')}</div>`,
                why: 'One number for every server. Taking a permit subtracts 1, giving it back adds 1, in one atomic step.',
              })}
              ${rstruct({
                title: 'Permits taken', type: 'ZSET', key: `{${d.semName}}:timeout`,
                rows: [['Alice\'s permit', `ends ${clock(ends)}`, '<span class="plain-ex">15 s after it was taken</span>']],
                body: `<div class="tk mono-list">"${pid}" → ${ends}<br>(16 random bytes; id illustrative)</div>`,
                why: 'Sorted by end time. The next request first returns any permit whose time has passed, so a crashed server cannot keep one.',
              })}
            </div>
            <div class="side">
              <h4>When Alice is done</h4>
              ${bullets([
                '<b>Released</b> right after the transaction: the count goes back to 10.',
                '<b>A message</b> on the pool\'s channel tells waiting servers to try again.',
                '<b>No permit within 3 s</b>: the request answers 503 "try again", before touching PostgreSQL.',
              ])}
              <div class="tk code-box">channel: redisson_sc:{${esc(d.semName)}}<br>acquire: zrangebyscore … 0..now → zrem + incrby (return ended permits); decrby 1; zadd now+15000 id<br>release: zrem id → incrby 1; publish</div>
            </div>
          </div>`;
        },
      },
      {
        id: 'er', menu: '4. PostgreSQL: the tables',
        title: 'PostgreSQL: the tables and how they connect',
        note: 'Six tables. A reservation links a user, a car and a space for one date; the wallet and the payment records hold the money.',
        evidence: [I('Flyway V1__schema.sql, V3__deposit_idempotency_key.sql, V4__entity_id_and_version.sql')],
        render() {
          const t = (id, name, cols, more) => `<section class="ert" id="er-${id}" data-ov="1"><h4>${name}</h4><ul class="pl">${cols.map((c) => `<li>${c}</li>`).join('')}</ul><ul class="tk">${more.map((c) => `<li>${c}</li>`).join('')}</ul></section>`;
          const pk = (c) => `<b class="pk">${c}</b>`;
          const fk = (c, to) => `<span class="fk">${c}</span> <small>→ ${to}</small>`;
          return `<div class="er" id="er">
            <svg class="er-links" aria-hidden="true"></svg>
            ${t('vehicles', 'vehicles', [pk('id'), fk('user_id', 'users'), 'plate <small>unique</small>'],
              [pk('id') + ' bigserial', 'user_id bigint → users', 'plate varchar(20) UNIQUE', 'created_at, version', 'idx_vehicles_user_id'])}
            ${t('users', 'users', [pk('id'), 'username <small>unique</small>'],
              [pk('id') + ' bigserial', 'username varchar(50) UNIQUE', 'password_cipher text', 'created_at, version'])}
            ${t('wallets', 'wallets', [pk('id'), fk('user_id', 'users'), 'balance_cents <small>≥ 0</small>'],
              [pk('id') + ' bigserial', 'user_id bigint → users, UNIQUE', 'balance_cents bigint, CHECK ≥ 0', 'updated_at, version'])}
            ${t('spaces', 'parking_spaces', [pk('id') + ' <small>1 to 80</small>'],
              [pk('id') + ' bigint identity (seeded 1-80)', 'version'])}
            ${t('reservations', 'reservations', [pk('id'), fk('space_id', 'parking_spaces'), fk('vehicle_id', 'vehicles'), fk('user_id', 'users'), 'reservation_date', 'price_cents'],
              [pk('id') + ' bigserial', 'space_id bigint → parking_spaces', 'vehicle_id bigint → vehicles', 'user_id bigint → users', 'reservation_date date', 'price_cents bigint', 'created_at, version', 'UNIQUE (space_id, reservation_date)', 'UNIQUE (vehicle_id, reservation_date)', 'idx_reservations_user_id'])}
            ${t('ledger', 'wallet_transactions', [pk('id'), fk('user_id', 'users'), 'type <small>DEPOSIT or RESERVATION</small>', 'amount_cents', fk('reservation_id', 'reservations')],
              [pk('id') + ' bigserial', 'user_id bigint → users', 'type varchar(20) CHECK', 'amount_cents bigint', 'reservation_id bigint → reservations (null for deposits)', 'idempotency_key uuid, UNIQUE (user_id, key)', 'created_at, version', 'idx_wallet_transactions_user_id'])}
            <span class="erl" data-a="users" data-b="vehicles" data-ov="1">1 user · many cars</span>
            <span class="erl" data-a="users" data-b="wallets" data-ov="1">1 user · 1 wallet</span>
            <span class="erl" data-a="users" data-b="reservations" data-ov="1">1 user · many</span>
            <span class="erl" data-a="vehicles" data-b="reservations" data-ov="1">1 car · 1 per date</span>
            <span class="erl" data-a="spaces" data-b="reservations" data-ov="1">1 space · 1 per date</span>
            <span class="erl" data-a="reservations" data-b="ledger" data-ov="1">1 reservation<br>1 payment</span>
            <span class="erl" data-a="users" data-b="ledger" data-ov="1">1 user · many records</span>
          </div>`;
        },
        after: drawLinks,
      },
      {
        id: 'rows', menu: '5. PostgreSQL: rows and guards',
        title: 'PostgreSQL: Alice\'s reservation and its guards',
        note: 'One transaction writes the reservation, takes $10 and records the payment. Database rules make a double booking or a negative balance impossible.',
        evidence: [V('ReservationConcurrencyIT.failedReservationsRollBackCompletely'), V('QueryCountIT.reservationIssuesOnlyTheStatementsItNeeds (4 statements)'), I('ReservationBookingService.java:61-110; ReservationRepository.java:33-40; WalletRepository.java:46-51; V1__schema.sql:26, 42-43'), EX],
        render(d) {
          return `<div class="two">
            <div class="pic">
              <div class="txbox"><div class="txl">BEGIN</div>
                <div class="row-card"><h4>reservations <small>new row</small></h4><p>id <b>${d.res.id}</b> · space <b>15</b> · car <b>7</b> (${d.veh.plate}) · Alice · <b>${d.date}</b> · <b>${money(d.res.price_cents)}</b></p><code class="tk">INSERT … ON CONFLICT DO NOTHING RETURNING id → ${d.res.id}</code></div>
                <div class="row-card"><h4>wallets <small>Alice's row</small></h4><p>balance <b>${money(d.before)}</b> → <b>${money(d.after)}</b></p><code class="tk">UPDATE wallets SET balance_cents = balance_cents - 1000 WHERE user_id = 1 AND balance_cents &gt;= 1000 → 1 row</code></div>
                <div class="row-card"><h4>wallet_transactions <small>new row</small></h4><p>id <b>${d.pay.id}</b> · Alice · RESERVATION · <b>−${money(-d.pay.amount_cents)}</b> · for reservation <b>${d.pay.reservation_id}</b></p><code class="tk">INSERT INTO wallet_transactions (user_id, type, amount_cents, reservation_id) …</code></div>
              <div class="txl">COMMIT <span>all three, or none</span></div></div>
            </div>
            <div class="side">
              <h4>What protects it</h4>
              <ol class="guards">
                <li><b>One booking per space per day</b><span>unique rule on (space, date)</span><code class="tk">uk_reservations_space_date</code></li>
                <li><b>One space per car per day</b><span>unique rule on (car, date)</span><code class="tk">uk_reservations_vehicle_date</code></li>
                <li><b>No negative balance</b><span>take $10 only where the balance is at least $10; a check keeps it ≥ 0</span><code class="tk">ck_wallets_balance_non_negative</code></li>
                <li><b>All or nothing</b><span>any failure rolls back all three writes</span></li>
              </ol>
              <p class="foot">If the insert conflicts, no row comes back. That can be either unique rule, so one read of the car's reservation tells which: a repeat of its own booking, or 409.</p>
            </div>
          </div>`;
        },
      },
      {
        id: 'both', menu: '6. How the two relate',
        title: 'PostgreSQL decides; Redis remembers and coordinates',
        note: 'Alice\'s committed row is the truth. Redis keeps a copy of it for fast answers, and coordinates requests that arrive at the same moment.',
        evidence: [I('ReservationStateCache javadoc (java:40-66); ReservationService.java:104-140, 164-222'), V('RedisUnavailableIT.reservationsFailClosedWithoutTouchingPostgreSqlWhileDepositsKeepWorking'), V('ReservationCoordinationIT.lostCacheWriteIsRepairedFromPostgreSql'), EX],
        render(d) {
          const col = (name, val, c) => `<span class="pgc c${c}"><small>${name}</small><code>${esc(val)}</code></span>`;
          return `<div class="two">
            <div class="pic">
              <div class="map">
                <div class="map-pg"><h4>PostgreSQL · reservations</h4><div class="pgrow">${col('id', d.res.id, 5)}${col('space_id', 15, 4)}${col('vehicle_id', 7, 1)}${col('user_id', 1, 2)}${col('date', d.date, 7)}${col('price_cents', 1000, 6)}${col('plate (vehicles)', d.veh.plate, 3)}</div></div>
                <div class="map-arrow">copied after the commit ↓</div>
                <div class="map-redis"><h4>Redis · ${esc(d.hashName)}</h4>
                  <div class="mrow"><code class="f">s:15</code>${parts([['7', 1, 'vehicle_id'], ['1', 2, 'user_id'], ['345', 3, 'end of plate']])}</div>
                  <div class="mrow"><code class="f">v:7</code>${parts([['15', 4, 'space_id'], ['1', 2, 'user_id'], [String(d.res.id), 5, 'id'], ['1000', 6, 'price_cents']])}</div>
                  <p class="cap">The date is in the key name.</p></div>
              </div>
            </div>
            <div class="side roles">
              <div class="role pg"><h4>PostgreSQL: the source of truth</h4><p><b>Decides</b> with unique rules, the balance check and transactions.</p><p><b>Keeps</b> every reservation and payment, for good.</p></div>
              <div class="role rd"><h4>Redis: speed and coordination</h4><p><b>Remembers</b> a copy of committed reservations, so most answers need no database query.</p><p><b>Coordinates</b> requests with locks and permits.</p></div>
              <div class="role lost"><h4>If Redis loses its data</h4><p>Nothing is lost: the copy is rebuilt from PostgreSQL. While Redis is down, the board reads PostgreSQL and reservations answer 503 "try again".</p></div>
            </div>
          </div>`;
        },
      },
    ],
  };

  /** ER diagram: a line between related tables, its label at the middle (positions are read after layout). */
  function drawLinks(el) {
    const box = el.querySelector('#er');
    if (!box) return;
    const svg = box.querySelector('.er-links');
    svg.innerHTML = '';
    svg.setAttribute('width', box.clientWidth);
    svg.setAttribute('height', box.clientHeight);
    const rect = (id) => {
      const e = box.querySelector(`#er-${id}`);
      return { x: e.offsetLeft, y: e.offsetTop, w: e.offsetWidth, h: e.offsetHeight };
    };
    /** Where the segment from the box centre towards (tx, ty) leaves the box. */
    const edge = (r, tx, ty) => {
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const dx = tx - cx;
      const dy = ty - cy;
      const s = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
      return [cx + dx * s, cy + dy * s];
    };
    for (const l of box.querySelectorAll('.erl')) {
      const a = rect(l.dataset.a);
      const b = rect(l.dataset.b);
      const [x1, y1] = edge(a, b.x + b.w / 2, b.y + b.h / 2);
      const [x2, y2] = edge(b, a.x + a.w / 2, a.y + a.h / 2);
      const ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      for (const [k, v] of Object.entries({ x1, y1, x2, y2 })) ln.setAttribute(k, v);
      svg.append(ln);
      for (const [x, y] of [[x1, y1], [x2, y2]]) {
        const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        c.setAttribute('cx', x);
        c.setAttribute('cy', y);
        c.setAttribute('r', 5);
        svg.append(c);
      }
      l.style.left = `${(x1 + x2) / 2 - l.offsetWidth / 2 + Number(l.dataset.dx || 0)}px`;
      l.style.top = `${(y1 + y2) / 2 - l.offsetHeight / 2 + Number(l.dataset.dy || 0)}px`;
    }
  }

  const CHAPTERS = [keyDesign, structures];
  PW.SeqChapters = CHAPTERS;
  PW.seqChapter = (id) => CHAPTERS.find((c) => c.id === id);
  PW.seqChapterData = data;
})(globalThis);
