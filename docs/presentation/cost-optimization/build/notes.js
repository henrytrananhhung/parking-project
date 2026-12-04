// Speaker notes for the cost-optimization deck. Rendered by build-deck.js into PowerPoint speaker notes.
// Main slides: time, say (spoken), labels (what is measured / estimated / hypothesis), qa, evidence.
// Appendix slides: use, points, evidence.
// Labels: [M] measured, [D] documentation or price list, [E] estimate, [H] hypothesis.
'use strict';

const R = 'infra/load-test/vm-gcp/results';

module.exports = {
  // ===================================================================== main
  cost: {
    time: '1:00',
    say: [
      'Thank you for the feedback. The question was: what can we change to reduce infrastructure cost, while keeping performance and stability?',
      'Here is where the money went. At list prices, the standing cost was about 298 dollars a month: Cloud SQL 140, three always-on Cloud Run instances 110, and Redis 47.',
      'Before changing anything, we looked at how much of each resource we actually used. Cloud SQL stood out: in fourteen load tests, CPU never went above 25 percent, and memory peaked at about half. Cloud Run had some memory headroom. Redis is almost idle, but it is already the smallest tier.',
      'Our rule was simple: find the cheapest setup that still passes every requirement, and prove it with the same tests and audits. Let us start with Cloud SQL.',
    ],
    labels: [
      'Costs: estimates at public list prices, not billing charges; asia-southeast1, 730 h/month [D]. Bastion, disks, network and active request time are not included. Cross-checked with the Google Cloud Pricing Calculator: $298.25 vs our $298.27 ({@aPricing}).',
      'CPU 25.1%: highest 1-minute value in 14 old-tier runs with a monitoring CSV [M].',
      'Memory 51%: Cloud Monitoring read on 2 Dec; the raw series was not archived locally [M, doc only].',
    ],
    qa: [
      ['Why not reduce the minimum instances instead?', 'We tried min 2 three ways (plain, pool 14, concurrency 250). The opening reached only 51-63% of the target throughput against our 90% threshold. Rejected. Appendix {@aRejected}.'],
      ['Are these the real bills?', 'No. They are estimates at public list prices for the configured resources, at 730 hours a month, with no discounts or credits. We cross-checked them with the official Google Cloud Pricing Calculator: it gives $298.25, two cents lower, because our figure includes an estimated backup. Active Cloud Run time adds about 6-10 cents per stress event, which is negligible. Appendix {@aPricing}.'],
    ],
    evidence: ['docs/cost-optimization.md sections 2, 3, 8, 17, 17.1', `${R}/*.monitoring.csv (old tier, 14 runs)`, 'docs/presentation/evidence/pricing-calculator/ (calculator estimates)'],
  },

  sqlWhy: {
    time: '1:30',
    say: [
      'Why did we move Cloud SQL from 2 vCPUs and 7.5 GB to 1 vCPU and 3.75 GB? Four measurements.',
      'First, CPU. The chart shows the highest one-minute CPU in every load test on the old machine. The top value was 25 percent of 2 vCPUs. That is about half a vCPU of real work, or roughly half of one vCPU.',
      'Second, memory. About half of the 7.5 GB was in use, but most of it was the PostgreSQL cache: 2.5 GB of shared buffers for a database of only 32 MB. Cloud SQL sizes that cache from RAM, so on the smaller machine it is 1.2 GB, which still holds the whole database many times over.',
      'Third, connections: at most 102, and the limit stays at 300. Fourth, throughput: about 150 to 185 transactions per second steady, and at most about 400 in an opening minute.',
      'So we picked the smallest machine with a dedicated core. The shared-core option is cheaper, but it has no SLA and too little memory for our connection budget.',
    ],
    labels: [
      'CPU, connections, transactions: raw 1-minute Cloud Monitoring values in the run CSVs [M].',
      '"About half of one vCPU" is a sizing estimate from 25% x 2 vCPU [E]. One-minute values can hide a few seconds of saturation, which is why we validated with full tests (next slide).',
      'shared_buffers and database size: pg_settings captured before and after the resize [M].',
      'Correction found while preparing this deck: the document says "<= 317 tx/s"; two earlier old-tier runs reached 388 and 398 tx/s in the opening minute. The slide shows the raw peak, 398.',
    ],
    qa: [
      ['Based on what factors did you decide to downgrade, and what is your proof?', 'Four measured factors: CPU peak 25% of 2 vCPU across 14 runs; memory mostly a cache 77 times the database size; connections 102 of 300; at most 398 tx/s. Then the proof: the same sustained, race and spike tests on the new machine, every requirement met, every audit consistent. Appendices {@aSqlTs} to {@aSqlSpike}.'],
      ['One-minute averages can hide short CPU spikes. How do you know 1 vCPU is enough?', 'We do not rely on the averages alone: the full tests on 1 vCPU are the proof. After the downgrade, CPU peaked at 34% in the same tests. The opening timeouts we saw happened while database CPU was low; their cause is not proven [H].'],
      ['Why keep max_connections at 300?', 'The deploy budget is 210 (10 instances x pool 10 x 2 + 10). Memory per connection is about 2.5 MiB, so 300 connections need roughly 1.75 GiB in total of 3.67 GiB [E]. Measured: 1,218 MiB at 100 connections. Appendix {@aSizing}.'],
      ['Why not 2 vCPU with 3.75 GB?', 'It saves only $26.82 a month. 1 vCPU passed all requirements, so it was not needed. It remains the fallback.'],
    ],
    evidence: [
      `${R}/*.monitoring.csv and infra/load-test/gcp/results/*.monitoring.csv (sql_cpu, sql_tps, sql_connections)`,
      `${R}/sql-downgrade/original/pg-settings.txt, after-resize/pg-settings.txt`,
      'docs/cost-optimization.md sections 3 and 4',
    ],
  },

  sqlVal: {
    time: '1:30',
    say: [
      'Then we proved it. Only the machine changed. We re-ran the same three tests with fresh data, and audited money and bookings after each one.',
      'Sustained load at 1,500 requests per second: practically no change. 99.97 percent throughput, nothing dropped, no errors; the p99 went up a little.',
      'The 1,000-user race: still exactly 80 winners and zero errors, but it took 6.9 seconds instead of 4.9. Part of that may be freshly started instances, but we count it as a regression.',
      'The spike from zero to 1,500 per second: the steady part is unchanged, but the first seconds are worse. Dropped iterations doubled, and timeouts went from 10 to 14 and 24. We ran it twice, so this is real.',
      'Two observations we report openly: a small swap-out with zero bytes in use, and one unexplained 76 percent memory sample.',
      'Correctness passed everywhere, and the saving is 69 dollars a month, 828 a year, 49 percent of Cloud SQL. So we kept it.',
    ],
    labels: [
      'All test numbers are from the k6 reports and database audits [M].',
      'Race regression: the new race ran on 2-minute-old instances; the baseline on hours-old instances. The two effects are not separated [H].',
      'Swap: 129 pages out, 8 in; swap in use 0 bytes in all 103 samples. Each swap-out came when about 30 connections closed: a correlation, not a proven cause.',
      '76% sample: one minute at 12:51 UTC during a revision swap; other memory metrics in the same sample disagree. Unexplained; not treated as a measurement error.',
      '$69.02 a month is an estimate at list prices [D], not a billing figure. The Google Cloud Pricing Calculator gives the same $69.02 ({@aPricing}).',
    ],
    qa: [
      ['Is a 42% slower race acceptable?', 'The requirement is a correct first-come-first-served race; it sets no time target. 6.9 s is inside our own 10 s threshold, with 80 winners and 0 errors. It is accepted provisionally and will be re-checked in the combined validation.'],
      ['What about the swap?', 'About half a MiB in total if pages are 4 KiB, and never any swap in use at a sample. The old machine never swapped, so we report it as a provisional exception, not as fine.'],
      ['How fast can you roll back?', 'One command, about 5 minutes with one restart, outside 20:00-24:00 local time. Flags, disk and data are kept.'],
    ],
    evidence: [
      `${R}/vm-1500-180s-min3.*, demo-race-1.*, prepared-spike/conc200-n2s8.* (before)`,
      `${R}/sql-downgrade/ds-a1-sus-1, ds-a1-race-1, ds-a1-spike-1, ds-a1-spike-2 (after)`,
      `${R}/sql-downgrade/summary.md, memory-and-swap-findings.md, *-memory.txt`,
    ],
  },

  run15: {
    time: '1:30',
    say: [
      'The next step is optional: Cloud Run memory from 2 GiB down to 1.5 GiB.',
      'Why try it? At 2 GiB we used at most about 47 percent under load, and the Java heap limit could drop from 1.5 to 1.15 GiB.',
      'Memory stayed healthy: peaks of 55 to 62 percent, well below our 85 percent limit, no out-of-memory errors, and short GC pauses.',
      'And it is fast in many cases. The 1,000-user race finished in 5.9 seconds, with 80 winners and zero errors. In the sustained test, the steady part stayed under 80 milliseconds at p99. All original requirements were met in all four runs.',
      'The cost is consistency. The opening of the sustained test, and of one of the two spikes, was slower. And in all three load runs, Cloud Run stopped sending traffic to one healthy instance, which caused a burst of slow requests. We do not know why.',
      'Those runs miss our own, stricter thresholds. So 1.5 GiB is feasible, saves 13.80 a month, and is not adopted for now.',
    ],
    labels: [
      'Original requirements (CLAUDE.md): 80 spaces, 1,000 users, FCFS, one space per vehicle, immediate payment, correctness. They set no latency or throughput target.',
      'Our thresholds were fixed before the runs and never loosened: e.g. steady p99 <= 100 ms in the spike, opening >= 90%, dropped <= 1,000 (spike) or <= 270 (sustained), k6 p99 < 2 s (sustained).',
      'Routing drop: measured in request logs, 3 of 3 load runs at 1.5 GiB, 0 of 3 at 2 GiB [M]. The cause is not logged; the link to 1.5 GiB is a hypothesis [H].',
      'Opening: spike-1 at 1.5 GiB was better than the baseline (98.0%); spike-2 was worse (78.4%). Run-to-run variance is unexplained.',
      '$13.80 a month is an estimate at list prices [D]. The calculator has no 1.5 GiB option, so its value is derived from a 2 GiB and a 1 GiB estimate; the 1 GiB estimate is a price reference only, not a tested configuration ({@aPricing}).',
    ],
    qa: [
      ['So did 1.5 GiB fail?', 'It met every original requirement. It missed our additional consistency thresholds in 3 of 4 runs. That is why we call it feasible with performance trade-offs, not adopted yet.'],
      ['Is the routing drop caused by the smaller memory?', 'We do not know. The instance was healthy, with no error, memory-limit or shutdown line. We saw it in every 1.5 GiB load run and never at 2 GiB, so it is a pattern, not a proven cause. Appendix {@aRouting}.'],
      ['Why not 1 GiB?', 'The heap would be 768 MiB, about what the app needs, and we have seen container peaks of 1,024-1,270 MiB. The out-of-memory risk is too high, so we did not test it.'],
      ['What would change the decision?', 'An explanation or fix for the routing drop, repeated runs showing the opening variance is not tied to 1.5 GiB, or a decision that the original requirements alone are the bar.'],
    ],
    evidence: [
      `${R}/mem15-study/ (summaries, routing-check-spikes.txt, rs-routing-sus.txt, gc-*.txt, *-mem-*.csv)`,
      `${R}/mem15-sus-1.*, mem15-race-1.*, prepared-spike/mem15-spike-1.*, mem15-spike-2.*`,
      'docs/cost-optimization.md sections 12, 13 and 15',
    ],
  },

  rec: {
    time: '1:15',
    say: [
      'To sum up. The original setup cost about 298 dollars a month. Today it costs 229: the Cloud SQL change saves 69 dollars a month, and the tests confirm it.',
      'If cost becomes the top priority, Cloud Run at 1.5 GiB saves another 13.80, for 82.82 in total, with the trade-offs we just saw.',
      'These are estimates at list prices, not bills. We checked them against Google\'s own Pricing Calculator, and the difference is two cents.',
      'Redis stays as it is. It is already the smallest tier; the only cheaper path is a migration to a different product, for about 20 dollars a month.',
      'My recommendation is to keep the current setup. Each decision came from measurements first, then validation with the same tests and audits, and every regression is on the table. We did not pick the cheapest option; we picked the cheapest one we could prove.',
      'The appendix has the raw charts and tables, if you would like to go deeper.',
    ],
    labels: [
      'Totals are estimates of the three standing items only (Cloud SQL, Cloud Run idle minimum instances, Redis) at public list prices, not billing charges [D].',
      'Cross-check, 3 Dec, official Google Cloud Pricing Calculator: original $298.25, current $229.23, optional $215.43 (derived). Each is $0.02 below our figure because ours includes an estimated backup (~0.2 GiB) [E]. Savings identical: $69.02, $13.80, $82.82.',
      '$69.02 is confirmed by validation; $13.80 is possible but not adopted.',
    ],
    qa: [
      ['How do we know your prices are right?', 'We rebuilt all three setups in Google\'s public Pricing Calculator, without signing in. Same unit prices, totals within two cents, same savings. The links open without sign-in. Appendix {@aPricing}.'],
      ['The calculator slide shows a 1 GiB estimate. Did you test 1 GiB?', 'No. The calculator offers only 1 GiB or 2 GiB, so we used 1 GiB purely as a price reference and took the midpoint for 1.5 GiB, because memory is billed per GiB-second. 1 GiB is not tested and not recommended: the heap would be about 768 MiB, and we have seen container peaks above 1 GiB.'],
      ['Is there anything else you could save?', 'The next idea is scheduled minimum instances: 3 around 8 PM, 1 otherwise. It is an estimate of about $70 a month, not started, and it needs a design and approval. It is not part of this recommendation.'],
      ['Why not move Redis to Valkey?', 'Valkey shared-core-nano is about $23 a month at the us-west8 price; the Singapore price is not verified. It is a different product with different networking and authentication. Not worth the risk for about $20-25 a month.'],
    ],
    evidence: ['docs/cost-optimization.md sections 8, 9, 11, 17 and 17.1', 'docs/presentation/evidence/pricing-calculator/ (calculator links, CSVs, screenshots)'],
  },

  // ===================================================================== appendix
  aidx: { use: 'Jump to the evidence a question needs.', points: ['Each entry is a link to its slide.'], evidence: [] },

  aSqlTs: {
    use: '"Show me the actual monitoring data" for the old Cloud SQL machine.',
    points: [
      'Per-minute Cloud SQL CPU and transactions/s in three old-tier runs: the sustained baseline, the spike baseline, and the run with the highest transactions/s.',
      'CPU stays around 20% while the load runs; steady transactions are 150-185/s, which is the 10% deposit share (reservations use no SQL once the lot is full).',
      'The 398 tx/s minute is the opening minute of a run from 27 Nov (warm-up plus opening).',
    ],
    evidence: [`${R}/vm-1500-180s-min3.monitoring.csv`, `${R}/prepared-spike/conc200-n2s8.monitoring.csv`, 'infra/load-test/gcp/results/gcp-1500-180s-min4-v2.monitoring.csv'],
  },
  aSqlRuns: {
    use: '"Was 25% just one test?"',
    points: ['Every old-tier run with a monitoring file: highest 1-minute CPU, transactions/s and connections. 14 runs, 27 Nov - 2 Dec.', 'Memory for the old machine comes from a Cloud Monitoring read on 2 Dec; that raw series was not archived, so it is shown as text only.'],
    evidence: [`${R}/*.monitoring.csv`, 'infra/load-test/gcp/results/*.monitoring.csv', 'docs/cost-optimization.md section 3'],
  },
  aSizing: {
    use: '"Show me the sizing calculation."',
    points: [
      'CPU: 25.1% x 2 vCPU = 0.50 vCPU, about 50% of 1 vCPU [E]; measured after: 34%.',
      'Memory: idle about 1 GiB + about 2.5 MiB per connection; 300 connections, about 1.75 GiB of 3.67 GiB [E]. Check: 30 -> 100 connections added about 200 MiB, about 2.8 MiB each [M].',
      'Connections: budget 210, peak 102, limit 300 kept.',
    ],
    evidence: [`${R}/sql-downgrade/after-resize/idle-memory.txt, spike-memory.txt`, 'docs/cost-optimization.md sections 3 and 4'],
  },
  aSqlMem: {
    use: '"What did memory and swap look like after the downgrade?"',
    points: [
      'Every raw memory sample from the resize to 13:52 UTC (gaps when nothing was read).',
      'Peak during tests 1,218 MiB (33%). The single 2,789 MiB sample at 12:51 is shown, not hidden; its cause is unexplained.',
      'Swap-outs (pages): 12:41 27, 12:51 29, 13:29 47 in this window; 22 at 12:31 and 4 at 13:28 were read separately. Total 129 out, 8 in; swap in use 0 bytes.',
    ],
    evidence: [`${R}/sql-downgrade/memory-and-swap-findings.md`, `${R}/sql-downgrade/*-memory.txt`, `${R}/sql-downgrade/race-db-metrics.txt`],
  },
  aSqlTable: {
    use: '"Give me all the before-and-after numbers."',
    points: ['Full table: same tests, only the machine tier changed. Regressions are marked in amber.'],
    evidence: [`${R}/sql-downgrade/summary.md`, 'k6 reports and audits of each run'],
  },
  aSqlSpike: {
    use: '"Where exactly is the spike regression?"',
    points: ['Completed requests in the first 1, 3, 5 and 10 seconds: the downgraded runs fall behind in seconds 3-5 and catch up by 10 s.', 'Database CPU per minute in the spike is higher on 1 vCPU (about 30% vs 20%) but far from saturated at 1-minute resolution.'],
    evidence: [`${R}/prepared-spike/conc200-n2s8.per-second.csv, ds-a1-spike-1.per-second.csv, ds-a1-spike-2.per-second.csv`, 'the matching *.monitoring.csv files'],
  },
  aRunTable: {
    use: '"Show me all the 1.5 GiB results."',
    points: ['Each 1.5 GiB run beside its 2 GiB baseline, with the verdict against our thresholds. All original requirements are met in every run.'],
    evidence: [`${R}/mem15-study/*-summary.md`, 'k6 reports and audits of each run'],
  },
  aRunOpening: {
    use: '"Is the JVM or garbage collection the problem at 1.5 GiB?"',
    points: [
      'Opening completions vary: spike-1 at 1.5 GiB was ahead of both 2 GiB runs, spike-2 was behind.',
      'GC is healthy: 0 full GCs; pauses under load at most about 98 ms; heap after GC at most 192 MiB of 1,152 MiB (the cost document says 177; the GC logs show 192 in the spike-1 opening). GC is too small to explain the slower openings.',
      'Long pauses of 1.3-9.2 s happened only on idle, CPU-throttled instances, outside the test windows.',
    ],
    evidence: [`${R}/prepared-spike/*.per-second.csv`, `${R}/mem15-study/gc-mem15-*.txt`],
  },
  aRouting: {
    use: '"What is this routing drop?"',
    points: [
      'From Cloud Run request logs: the share of each 10-second slot\'s first 1,000 log entries served by each instance.',
      'At 2 GiB, three instances share the traffic evenly for the whole run. At 1.5 GiB, one healthy min instance stops receiving traffic mid-run and a cold instance takes over; its first requests are slow.',
      'The instance logged no error, shutdown or memory-limit line. Cause not logged; the link to 1.5 GiB is a hypothesis.',
    ],
    evidence: [`${R}/mem15-study/routing-check-spikes.txt`, `${R}/mem15-study/rs-routing-sus.txt`],
  },
  aCosts: {
    use: '"How did you calculate the costs?"',
    points: [
      'Estimates at public list prices, not billing charges: asia-southeast1, Cloud Billing Catalog, read 2 Dec 2026; 730 h per month. Formulas on the slide.',
      'Independently cross-checked with the official Google Cloud Pricing Calculator: next slide, {@aPricing}.',
    ],
    evidence: ['docs/cost-optimization.md sections 2 and 17'],
  },
  aPricing: {
    use: '"Are your prices right?", "Where do the numbers come from?" or "Is this what you actually pay?"',
    points: [
      'We kept our own figures and used the public Google Cloud Pricing Calculator as an independent check: no sign-in, no billing account; Singapore, 730 h, no discounts; same assumptions in every estimate.',
      'Calculator totals: original $298.25, current $229.23, each $0.02 below ours. Our Cloud SQL figure adds one on-demand backup (~0.2 GiB x $0.112 = ~$0.02, an estimate); the calculator estimates use backup size 0. Everything else matches to the cent, and the calculator CSVs show the same unit prices.',
      'Savings are identical: $69.02 (Cloud SQL, adopted), $13.80 (1.5 GiB, potential), $82.82 combined (potential).',
      '1.5 GiB: the calculator offers 1 GiB or 2 GiB only. Estimate C uses 1 GiB as a price reference only. 1 GiB was NOT tested and is NOT recommended. Memory is billed linearly per GiB-second, so 1.5 GiB = midpoint of B and C = $215.43, a derived value.',
      'Min 3 is not in the calculator list, so it was entered as min 2 + min 1: same price, because billing is per instance.',
      'All of these are estimates, not billing charges. The calculator itself says so on every page (visible in the screenshots). Click a screenshot or a link to open the full breakdown; it needs no sign-in.',
    ],
    evidence: ['docs/presentation/evidence/pricing-calculator/ (estimate-*-breakdown.png, estimate-*.csv, calculator-results.json)', 'docs/cost-optimization.md section 17.1'],
  },
  aRejected: {
    use: '"Why not fewer instances or higher concurrency?"',
    points: ['Concurrency 300 and three min-2 variants were tested with the prepared spike and rejected: the opening collapsed. Two 2-vCPU instances serve about 470-480 requests/s each at the opening, and new instances become ready only after 11-19 s.'],
    evidence: [`${R}/prepared-spike/conc300-n2s8.*, m2-spike-1.*, m2p14-spike-1.*, m2p14c250-spike-1.*`, `${R}/min2-study/`],
  },
  aOpen: {
    use: '"What is still open?" and "How sure are you?"',
    points: ['Open issues with their status; label legend; where the evidence lives.'],
    evidence: ['docs/cost-optimization.md sections 18-20'],
  },
  aVideo04: {
    use: '"Show me the smaller database under the same load as Video 03" (Video 04), or "what exactly differed between the two runs?"',
    points: [
      'Video 04 re-ran the exact Video 03 test (same command, workload, Cloud Run settings and n2-standard-4 load generator) on 1 vCPU / 3.75 GB. One run each.',
      'Every number on the slide is read from the two run reports and the Cloud Monitoring points of each run [M]. The video shows only the headline; the detail is here.',
      'This run did better than Video 03 at the opening, but it also started with 4 instances up instead of 3 and a shorter reset gap, so it is not proof that the smaller database is faster. The earlier 1 vCPU spikes on the n2-standard-8 generator ({@aSqlTable}, {@aSqlSpike}) are the regression evidence.',
      'Cloud SQL memory is not on the Monitoring dashboard: it comes from the Monitoring API, recorded for both runs in sql-metrics.json.',
    ],
    evidence: [
      `${R}/prepared-spike/vm-spike-video03.*, vm-spike-sqldown-video04.*`,
      'docs/presentation/demo/raw/vm-spike-sqldown-video04/ (sql-config, preflight, run, console, verify, sql-metrics.json)',
      'docs/presentation/demo/04-sql-downgrade-comparison.mp4; docs/cost-optimization.md section 5.1',
    ],
  },
};
