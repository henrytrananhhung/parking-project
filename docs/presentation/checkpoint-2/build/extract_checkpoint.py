"""Read-only fact extraction for the checkpoint-2 deck: checkpoint-1 results, test counts and code facts.

Writes <out.json>. Every value carries its source file. Stops (exit 1) if a value the slides state no longer matches
the evidence or the code, so a stale slide cannot be built.

Usage: python extract_checkpoint.py <repo-root> <out.json>
No network, no GCP, no writes outside <out.json>.
"""
import glob
import json
import re
import sys
from pathlib import Path

ROOT = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
EVD = ROOT / "docs/presentation/evidence"
JAVA = ROOT / "backend/src/main/java/com/parking"
YAML = ROOT / "backend/src/main/resources/application.yaml"
DEPLOY = ROOT / "infra/gcp/deploy-cloud-run.ps1"
problems = []


def rel(p: Path) -> str:
    return p.resolve().relative_to(ROOT).as_posix()


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8-sig")


def num(s: str) -> float:
    return float(s.replace(",", ""))


def find(pattern: str, path: Path, conv=num, group=1, flags=re.M):
    m = re.search(pattern, read(path), flags)
    if not m:
        raise SystemExit(f"pattern not found in {rel(path)}: {pattern}")
    return conv(m.group(group))


def expect(label: str, actual, wanted):
    if actual != wanted:
        problems.append(f"{label}: found {actual!r}, the deck states {wanted!r}")


# ---------------------------------------------------------------- checkpoint 1: race-1000-vm
race = EVD / "race-1000-vm.report.txt"
r = {
    "source": rel(race),
    "racers": find(r"Racers who took part\s+:\s+([\d,]+)", race, lambda x: int(num(x))),
    "won": find(r"Spaces won\s+:\s+(\d+)", race, int),
    "lotFull": find(r"Expected business rejections\s+:\s+(\d+)", race, int),
    "techErrors": find(r"Technical errors\s+:\s+(\d+)", race, int),
    "completionS": find(r"Race completion time\s+:\s+([\d.]+) s", race),
    "reserveSent": find(r"Reserve requests\s+:\s+([\d,]+) sent", race, lambda s: int(num(s))),
    "busy503": find(r"(\d+) busy \(503\)", race, int),
    "retried": find(r"Lost their place in line\s+:\s+(\d+) reserve answers 503", race, int),
    "unanswered": find(r"(\d+) without an answer", race, int),
    "failedPct": find(r"Failed reserve requests\s+:\s+([\d.]+)%", race),
    "wonByFirst": find(r"Won by the first request\s+:\s+(\d+) of 80", race, int),
    "earlier409": find(r"(\d+) requests received earlier for those spaces were answered 409", race, int),
    "winnerLagMedianMs": find(r"received ([\d.]+) ms \(median\)", race),
    "winnerLagMaxMs": find(r"/ ([\d.]+) ms \(max\) after", race),
    "redisContradicting": find(r"Redis cache entries contradicting PostgreSQL \(wrong or extra\): (\d+)", EVD / "race-1000-vm.report.txt", int),
    "audit": find(r"Money and booking audit\s+:\s+(\w+)", race, str),
    "simulated": "SIMULATED opening" in read(race),
    "date": "29 Nov 2026",
}
expect("race racers", r["racers"], 1000)
expect("race won", r["won"], 80)
expect("race lot full", r["lotFull"], 920)
expect("race final technical errors", r["techErrors"], 0)
expect("race 503s retried", (r["busy503"], r["retried"]), (4, 4))
expect("race completion", r["completionS"], 5.40)
expect("race audit", r["audit"], "CONSISTENT")

# ---------------------------------------------------------------- checkpoint 1: vm-1500-180s-min3
rep = EVD / "vm-1500-180s-min3.report.txt"
dia = EVD / "vm-1500-180s-min3.diagnostics.txt"
req_line = re.search(r"requests: sent ([\d,]+); answered ([\d,]+) = success ([\d,]+) \(2xx\) \+ expected business rejections ([\d,]+) \(409\) \+ capacity (\d+) \(503/429\) \+ unexpected HTTP (\d+); no response (\d+)", read(dia))
if not req_line:
    raise SystemExit(f"request breakdown not found in {rel(dia)}")
sent, answered, ok2xx, biz409, cap503, unexpected, noresp = (int(num(g)) for g in req_line.groups())
s = {
    "source": [rel(rep), rel(dia)],
    "tps": find(r"Actual average TPS\s+:\s+([\d,.]+)", rep),
    "pct": find(r"Achievement\s+:\s+([\d.]+)%", rep),
    "openingTps": find(r"Opening-phase TPS\s+:\s+([\d,]+)", rep),
    "steadyTps": find(r"Steady-state TPS\s+:\s+([\d,]+)", rep),
    "sent": sent, "answered": answered, "ok2xx": ok2xx, "biz409": biz409, "cap503": cap503,
    "unexpected": unexpected, "noResponse": noresp,
    "dropped": find(r"started [\d,]+; dropped (\d+)", dia, int),
    "schedulingGap": find(r"scheduling discrepancy (\d+)", dia, int),
    "p95": {k: find(rf"name:{k}\s+([\d,]+)\s+[\d,]+", dia, int) for k in ("reserve", "spaces", "deposit")},
    "p99": {k: find(rf"name:{k}\s+[\d,]+\s+([\d,]+)", dia, lambda x: int(num(x))) for k in ("reserve", "spaces", "deposit")},
    "scaling": find(r"Scaling behavior\s+:\s+([\d >-]+)", rep, str).strip(),
    "sqlCpuPeak": find(r"Cloud SQL CPU \(db-custom-2-7680\)\s+\d+%\s+(\d+)%", rep, int),
    "sqlConnPeak": find(r"Cloud SQL connections \(max 300\)\s+\d+\s+(\d+)", rep, int),
    "audit": find(r"Database consistency\s+:\s+(\w+)", rep, str),
    "date": "29 Nov 2026",
}
expect("sustained tps", s["tps"], 1499.4)
expect("sustained pct", s["pct"], 99.96)
expect("sustained sent = answered", s["sent"], s["answered"])
expect("sustained sent", s["sent"], 269914)
expect("sustained 503/429, unexpected, no response, dropped", (s["cap503"], s["unexpected"], s["noResponse"], s["dropped"]), (0, 0, 0, 0))
expect("sustained p99 reserve/spaces/deposit", tuple(s["p99"].values()), (1225, 1129, 1320))
expect("sustained scaling", s["scaling"], "3 -> 5 -> 3")
expect("sustained audit", s["audit"], "PASSED")

# ---------------------------------------------------------------- automated tests (JUnit XML of the last runs)
def junit(d: Path):
    t = f = e = sk = 0
    newest = ""
    for p in glob.glob(str(d / "*.xml")):
        head = Path(p).read_text(encoding="utf-8")[:3000]
        m = re.search(r"<testsuite [^>]*>", head).group(0)
        g = lambda k: int(re.search(k + r'="(\d+)"', m).group(1))
        t, f, e, sk = t + g("tests"), f + g("failures"), e + g("errors"), sk + g("skipped")
        ts = re.search(r'timestamp="([^"]+)"', m).group(1)
        newest = max(newest, ts)
    return {"tests": t, "failures": f, "errors": e, "skipped": sk, "lastRunUtc": newest, "source": rel(d)}


tests = {"unit": junit(ROOT / "backend/build/test-results/test"), "integration": junit(ROOT / "backend/build/test-results/integrationTest")}
expect("unit tests", (tests["unit"]["tests"], tests["unit"]["failures"] + tests["unit"]["errors"]), (80, 0))
expect("integration tests", (tests["integration"]["tests"], tests["integration"]["failures"] + tests["integration"]["errors"]), (81, 0))

# ---------------------------------------------------------------- code facts (develop working tree)
SVC = JAVA / "service/ReservationService.java"
CACHE = JAVA / "concurrency/ReservationStateCache.java"
LOCKS = JAVA / "concurrency/SpaceLocks.java"
PERMITS = JAVA / "concurrency/DbPermits.java"
BOOK = JAVA / "service/ReservationBookingService.java"
REPO = JAVA / "repository/ReservationRepository.java"
WALLET = JAVA / "repository/WalletRepository.java"
code = {}


def has(label: str, path: Path, pattern: str, flags=re.M | re.S):
    ok = re.search(pattern, read(path), flags) is not None
    code[label] = {"ok": ok, "source": rel(path)}
    if not ok:
        problems.append(f"code fact '{label}' not found in {rel(path)}")


has("reserve() never runs inside a transaction (NEVER)", SVC, r"@Transactional\(propagation = Propagation\.NEVER\)\s+public ReservationResponse reserve")
has("cache check before the lock, recheck under the lock", SVC, r"answerFromCommittedFacts\(\s*stateCache\.lookup.*?callWithLock\(date, spaceId, \(\) -> \{\s*Facts facts = stateCache\.lookup")
has("permit inside the lock, cache write after the permit is released", SVC, r"dbPermits\.callWithPermit\(.*?booking\.book\(.*?\);\s*//[^\n]*\n\s*stateCache\.recordConfirmed")
has("cached 'taken' answered by a vehicle-only DB read (space not re-checked)", SVC, r"if \(!vehicle\.hasReservation\(\)\) \{\s*throw new BusinessException\(ErrorCode\.SPACE_ALREADY_RESERVED\)")
has("sold-out day answered from cache", SVC, r"owner\.isPresent\(\) && facts\.dayFinal\(\)\) \{.*?answeredFromCache\(ErrorCode\.SPACE_ALREADY_RESERVED\)")
has("DB refused a space the cache thought free: reload", SVC, r"SPACE_ALREADY_RESERVED\) \{.*?reloadQuietly\(date\)")
has("fair lock per (date, space)", LOCKS, r'getFairLock\(lockName\(date, spaceId\)\).*?"parking:lock:" \+ date \+ ":" \+ spaceId')
has("explicit lease, no watchdog", LOCKS, r"lock\.tryLock\(wait\.toMillis\(\), lease\.toMillis\(\), TimeUnit\.MILLISECONDS\)")
has("ambiguous Redis error: retry resumes the same queue entry", LOCKS, r"Retrying from the same\s+// thread resumes the same entry")
has("permit semaphore name carries its size", PERMITS, r'"parking:permits:reservation:" \+ permits')
has("permit-expirable semaphore", PERMITS, r"getPermitExpirableSemaphore")
has("cache hash per date", CACHE, r'KEY_PREFIX = "parking:reservations:"')
has("reload lock per date, tryLock(0)", CACHE, r'getLock\(KEY_PREFIX \+ date \+ ":reload"\)')
has("reload lease 10 s", CACHE, r"RELOAD_LEASE = Duration\.ofSeconds\(10\)")
has("database fallback memo 1 s", CACHE, r"DATABASE_FALLBACK_TTL = Duration\.ofSeconds\(1\)")
has("reload merges, never removes", CACHE, r"Merges: entries\s+\* are never removed")
has("failed cache write only logged", CACHE, r'log\.warn\("Reservation \{\} committed but not cached')
has("insert ON CONFLICT DO NOTHING", REPO, r"ON CONFLICT DO NOTHING")
has("conditional debit", WALLET, r"balanceCents >= :amount")
has("no isolation level set (PostgreSQL default READ COMMITTED)", BOOK, r"@Transactional\n")
iso_files = [p for p in JAVA.rglob("*.java") if "Isolation." in read(p)]
code["no Isolation.* anywhere"] = {"ok": not iso_files, "source": "backend/src/main/java"}
if iso_files:
    problems.append(f"isolation level set in {iso_files}")

y = read(YAML)
cfg = {
    "lockWait": re.search(r"space-lock:\s*\n\s*wait-timeout: (\w+)", y).group(1),
    "lockLease": re.search(r"space-lock:\s*\n\s*wait-timeout: \w+\s*\n\s*lease: (\w+)", y).group(1),
    "permitsDefault": re.search(r"reservation-permits:\s*\n\s*permits: (\d+)", y).group(1),
    "permitWait": re.search(r"reservation-permits:\s*\n\s*permits: \d+\s*\n\s*wait-timeout: (\w+)", y).group(1),
    "permitLease": re.search(r"reservation-permits:\s*\n\s*permits: \d+\s*\n\s*wait-timeout: \w+\s*\n\s*lease: (\w+)", y).group(1),
    "cacheRefresh": re.search(r"cache-refresh-interval: (\w+)", y).group(1),
    "poolDefault": re.search(r"maximum-pool-size: \$\{DB_POOL_SIZE:(\d+)\}", y).group(1),
    "lockWaitRationale": "1,000 simultaneous" in y and "10 s gives ~3x headroom" in y,
    "source": rel(YAML),
}
expect("lock wait / lease", (cfg["lockWait"], cfg["lockLease"]), ("10s", "20s"))
expect("permit wait / lease", (cfg["permitWait"], cfg["permitLease"]), ("3s", "15s"))
expect("permits default", cfg["permitsDefault"], "4")
expect("cache refresh", cfg["cacheRefresh"], "60s")
d = read(DEPLOY)
deploy = {
    "permits": int(re.search(r"\[int\]\$ReservationPermits = (\d+)", d).group(1)),
    "pool": int(re.search(r"\[int\]\$DbPoolSize = (\d+)", d).group(1)),
    "maxInstances": int(re.search(r"\[int\]\$MaxInstances = (\d+)", d).group(1)),
    "concurrency": int(re.search(r"\[int\]\$Concurrency = (\d+)", d).group(1)),
    "budgetFormula": "$needed = 2 * $steady + $adminConnections" in d and "old and the new" in d,
    "source": rel(DEPLOY),
}
expect("deploy permits / pool / max / concurrency", (deploy["permits"], deploy["pool"], deploy["maxInstances"], deploy["concurrency"]), (10, 10, 10, 200))
expect("budget formula 2 × instances × pool + admin (deploy overlap)", deploy["budgetFormula"], True)

if problems:
    print("FACT CHECK FAILED:")
    for p in problems:
        print("  -", p)
    sys.exit(1)

OUT.write_text(json.dumps({"race": r, "sustained": s, "tests": tests, "code": code, "config": cfg, "deploy": deploy}, indent=1), encoding="utf-8")
print(f"checkpoint facts OK: {len(code)} code facts, race + sustained + tests verified -> {OUT.name}")
