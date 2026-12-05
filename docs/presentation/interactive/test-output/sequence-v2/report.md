# Sequence page v2: browser test results

85 of 85 checks passed (Chromium headless, file://, network blocked). Generated 2026-12-05 12:55.

| Target | Check | Result | Detail |
|---|---|---|---|
| v2-source | Landing page and the four chapter tabs | pass | opens on chapter 1; tabs 1, 2, 3A, 3B in that order; each tab opens its chapter |
| v2-source | Chapters 1-2: slide counts and controls | pass | keys 5, structures 10 slides; Next / Previous / Reset / menu / keys / Autoplay; Overview disabled |
| v2-source | Chapters 1-2: commands, constraint names and Redisson keys only in the technical layer | pass | 8 technical terms only with T; plain 12137 chars, technical 15272 chars |
| v2-source | Chapters 1-2: key examples and Alice's values equal the 3B success run | pass | keys for 2026-12-04; s:15 = 7:1:345, v:7 = 15:1:524:1000, reservation 524, wallet $25.00 -> $15.00, payment 925 |
| v2-source | Same-space step: agreed wording on the page | pass | title and note use the agreed wording; the car check is not drawn in presentation mode |
| v2-source | every scenario reaches its expected end (HTTP, wallets, locks) | pass | 21 scenarios |
| v2-source | scenario menu: two diagrams, Main flows / Advanced, untested labelled | pass | 3A 8 + 3B 13 scenarios, grouped Main / Advanced, untested labelled |
| v2-source | Next / Previous restore the exact state | pass | 12 forward, 11 back, identical states |
| v2-source | Presentation groups: execution order kept, decisions end a group, technical = one step per press | pass | FIFO 39 -> 26 presses; hit 5->3, miss 9->4, stale 9->4, busy 20->15, instances 19->13, soldout 10->6, redisdown3a 5->4, oom3a 7->5, success 15->7, same 25->16, parallel 30->27, permits 8->7, low 13->8, locktimeout 21->12, lost 18->9, redisdown 3->3, oom 6->5, diskfull 12->8, retry 4->3, taken 4->3 |
| v2-source | Captions, changed-first state panel, "Final state" label | pass | standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview |
| v2-source | Overview of a long scenario stays readable | pass | long scenario: compact rows, labels 16 px, not scaled; short scenario: normal layout |
| v2-source | Reset and the first/last step | pass | Reset to 0; Previous disabled at start, Next at the end |
| v2-source | Autoplay runs to the end and stops | pass | plays to the end, then stops |
| v2-source | Overview shows the whole sequence; Esc leaves it | pass | 25 arrows rows shown at once |
| v2-source | Technical toggle keeps the state and shows raw keys only on demand | pass | 26 story steps / 51 technical steps; raw keys only in technical mode |
| v2-source | State panel collapses and reopens; diagram ~75 % | pass | diagram 73% of the width with the panel open |
| v2-source | Keyboard controls | pass | → ← End Home O S Esc |
| v2-source | Fullscreen button | pass | button calls the Fullscreen API without errors |
| v2-source | Every slide and step readable at 1920x1080 (no clipped caption, title, panel, label or slide text) | pass | 654 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| v2-source | Every slide and step readable at 1366x768 (no clipped caption, title, panel, label or slide text) | pass | 654 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| v2-source | 1366x768: stage scales, arrow labels stay legible | pass | stage scale 0.71; arrow labels 13.5 px on screen |
| v2-source | No console errors, no network requests (works offline) | pass | 0 console errors, 0 network requests |
| v2-source | v2: widgets present (cache, refresh lock, local copy, space lock, permits) | pass | 9 scenarios: cache age, refresh lock, local copy, space lock, permits widgets present |
| v2-source | v2: lock widget follows Next / Previous / Reset / Autoplay | pass | holder + FIFO line equal the model at every press, forward and back; Reset; Autoplay end: fifo 26, same 16, locktimeout 12 |
| v2-source | v2: a sent notification is distinct from the channel of the next one | pass | 2 messages actually sent (Bob → Alice, Alice → Carol); the future channel labelled separately on 5 steps |
| v2-source | v2: busy shows query, reuse at 400 ms, query again after 1 s | pass | No copy on this server: PostgreSQL queried, kept for 1 s / Reused this server's copy (400 ms old, under 1 s). No PostgreSQL query / Its copy is 1.5 s old (over 1 s): PostgreSQL queried again  (Board queries to PostgreSQL from server A so far: 2) |
| v2-source | v2: 3B "Cache write lost" shows the PostgreSQL refusal and the refresh lock during repair | pass | refresh lock shown in 3B on 1 presses (Alice holds it during the repair); double booking refused by PostgreSQL |
| v2-source | v2: plain layer stays simple; technical layer shows keys, structures and identities | pass | plain: no keys or commands; technical: keys, structure types, identity table (user / instance / client / thread / permit id) |
| v2-source | v2: panel has no sideways overflow at 1920x1080 (both modes, every step) | pass | 620 panel states, no sideways overflow; tallest panel: plain 1.51, technical 1.88 screens |
| v2-source | v2: panel has no sideways overflow at 1366x768 (both modes, every step) | pass | 620 panel states, no sideways overflow; tallest panel: plain 1.51, technical 1.88 screens |
| v2-source | v2: plain-mode panel height stays close to the original page | pass | tallest plain panel, original → v2: stale 1.00→1.00, busy 1.00→1.00, instances 1.00→1.24, success 1.00→1.04, same 1.08→1.16, fifo 1.23→1.34, locktimeout 1.08→1.13, permits 1.00→1.06, lost 1.03→1.19 |
| v2-source | v2 demos: own Previous / Next / Reset / Play, arrow keys step first, footer moves slides | pass | demo-cache 9 steps; demo-fair 27 steps; demo-reload 10 steps; demo-permits 10 steps: buttons, ←/→, T, Reset, example tabs, Play/Pause, footer independent, ends hand over to the slides |
| v2-source | v2 demos: page equals the model, no clipping, at 1920x1080 | pass | 112 demo steps (both modes): ZSET values, permit counter and Pub/Sub message equal the model; nothing clipped, no slide scroll, no label overlap |
| v2-source | v2 demos: page equals the model, no clipping, at 1366x768 | pass | 112 demo steps (both modes): ZSET values, permit counter and Pub/Sub message equal the model; nothing clipped, no slide scroll, no label overlap |
| v2-source | v2 focus: highlighted participants follow the model on every press | pass | header box, column background, lifeline and activation bars equal PW.SeqFocus on every press (both modes): fifo, same, busy, instances, locktimeout, lost, parallel, permits |
| v2-source | v2 focus: strong highlighting measured from computed colours (both modes) | pass | computed colours: acting box contrast ≥ 4.5 with white text on every press, faults stay deep coral while involved (16 presses), waiting/notified filled, acting column strongest, solid activation bars |
| v2-source | v2 focus: answered requests are shown finished (3A answers carry their status in step.http) | pass | busy: every browser whose board answer (200, in step.http) arrived shows ✓ 200, never "request sent" alone |
| v2-source | v2: the read-only car check is invisible in Technical OFF and complete in Technical ON (rendered DOM) | pass | car check not drawn in Technical OFF (no row, server↔PostgreSQL arrow, label or PostgreSQL highlight; no gap; also Overview, mode switching, Previous, Reset, Autoplay); fully drawn in Technical ON: same: plain 16 presses, decision → 409 adjacent (rows 23→24), technical SELECT at step 30; fifo: plain 26 presses, decision → 409 adjacent (rows 37→38), technical SELECT at step 48; taken: plain 3 presses, decision → 409 adjacent (rows 2→3), technical SELECT at step 5 |
| v2-source | v2: slide navigation and demo-step navigation are named differently | pass | chapters: "Previous slide / Next slide"; scenarios: "Previous / Next"; demo buttons: "◀ Step / Step ▶" in a framed "Demo step n of N" group |
| v2-source | v2 demos: acting caller, timing only where needed, changed structures and Pub/Sub channels (computed styles) | pass | 112 demo steps: acting caller filled (text contrast ≥ 4.5), clock and time axis only on timed steps, changed structures marked, others dimmed; Pub/Sub lane and the channel concerned filled on SUBSCRIBE / UNSUBSCRIBE / PUBLISH, receivers marked, dashed border kept |
| v2-source | v2 demos: Pub/Sub highlighting comes from the steps (fair lock, reload lock, permits) | pass | channel activity per demo (highlighted / SUBSCRIBE, UNSUBSCRIBE or PUBLISH steps): fair 15/15, reload 1/1, permits 5/5 |
| v2-source | v2: review screenshots (both modes, both sizes) | pass | 468 screenshots in test-output/sequence-v2/screens |
| v2-source | v2: no console errors, no network requests | pass | 0 console errors, 0 network requests |
| v2-single-file | Landing page and the four chapter tabs | pass | opens on chapter 1; tabs 1, 2, 3A, 3B in that order; each tab opens its chapter |
| v2-single-file | Chapters 1-2: slide counts and controls | pass | keys 5, structures 10 slides; Next / Previous / Reset / menu / keys / Autoplay; Overview disabled |
| v2-single-file | Chapters 1-2: commands, constraint names and Redisson keys only in the technical layer | pass | 8 technical terms only with T; plain 12137 chars, technical 15272 chars |
| v2-single-file | Chapters 1-2: key examples and Alice's values equal the 3B success run | pass | keys for 2026-12-04; s:15 = 7:1:345, v:7 = 15:1:524:1000, reservation 524, wallet $25.00 -> $15.00, payment 925 |
| v2-single-file | Same-space step: agreed wording on the page | pass | title and note use the agreed wording; the car check is not drawn in presentation mode |
| v2-single-file | every scenario reaches its expected end (HTTP, wallets, locks) | pass | 21 scenarios |
| v2-single-file | scenario menu: two diagrams, Main flows / Advanced, untested labelled | pass | 3A 8 + 3B 13 scenarios, grouped Main / Advanced, untested labelled |
| v2-single-file | Next / Previous restore the exact state | pass | 12 forward, 11 back, identical states |
| v2-single-file | Presentation groups: execution order kept, decisions end a group, technical = one step per press | pass | FIFO 39 -> 26 presses; hit 5->3, miss 9->4, stale 9->4, busy 20->15, instances 19->13, soldout 10->6, redisdown3a 5->4, oom3a 7->5, success 15->7, same 25->16, parallel 30->27, permits 8->7, low 13->8, locktimeout 21->12, lost 18->9, redisdown 3->3, oom 6->5, diskfull 12->8, retry 4->3, taken 4->3 |
| v2-single-file | Captions, changed-first state panel, "Final state" label | pass | standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview |
| v2-single-file | Overview of a long scenario stays readable | pass | long scenario: compact rows, labels 16 px, not scaled; short scenario: normal layout |
| v2-single-file | Reset and the first/last step | pass | Reset to 0; Previous disabled at start, Next at the end |
| v2-single-file | Autoplay runs to the end and stops | pass | plays to the end, then stops |
| v2-single-file | Overview shows the whole sequence; Esc leaves it | pass | 25 arrows rows shown at once |
| v2-single-file | Technical toggle keeps the state and shows raw keys only on demand | pass | 26 story steps / 51 technical steps; raw keys only in technical mode |
| v2-single-file | State panel collapses and reopens; diagram ~75 % | pass | diagram 73% of the width with the panel open |
| v2-single-file | Keyboard controls | pass | → ← End Home O S Esc |
| v2-single-file | Fullscreen button | pass | button calls the Fullscreen API without errors |
| v2-single-file | Every slide and step readable at 1920x1080 (no clipped caption, title, panel, label or slide text) | pass | 654 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| v2-single-file | Every slide and step readable at 1366x768 (no clipped caption, title, panel, label or slide text) | pass | 654 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| v2-single-file | 1366x768: stage scales, arrow labels stay legible | pass | stage scale 0.71; arrow labels 13.5 px on screen |
| v2-single-file | No console errors, no network requests (works offline) | pass | 0 console errors, 0 network requests |
| v2-single-file | v2: widgets present (cache, refresh lock, local copy, space lock, permits) | pass | 9 scenarios: cache age, refresh lock, local copy, space lock, permits widgets present |
| v2-single-file | v2: lock widget follows Next / Previous / Reset / Autoplay | pass | holder + FIFO line equal the model at every press, forward and back; Reset; Autoplay end: fifo 26, same 16, locktimeout 12 |
| v2-single-file | v2: a sent notification is distinct from the channel of the next one | pass | 2 messages actually sent (Bob → Alice, Alice → Carol); the future channel labelled separately on 5 steps |
| v2-single-file | v2: busy shows query, reuse at 400 ms, query again after 1 s | pass | No copy on this server: PostgreSQL queried, kept for 1 s / Reused this server's copy (400 ms old, under 1 s). No PostgreSQL query / Its copy is 1.5 s old (over 1 s): PostgreSQL queried again  (Board queries to PostgreSQL from server A so far: 2) |
| v2-single-file | v2: 3B "Cache write lost" shows the PostgreSQL refusal and the refresh lock during repair | pass | refresh lock shown in 3B on 1 presses (Alice holds it during the repair); double booking refused by PostgreSQL |
| v2-single-file | v2: plain layer stays simple; technical layer shows keys, structures and identities | pass | plain: no keys or commands; technical: keys, structure types, identity table (user / instance / client / thread / permit id) |
| v2-single-file | v2: panel has no sideways overflow at 1920x1080 (both modes, every step) | pass | 620 panel states, no sideways overflow; tallest panel: plain 1.51, technical 1.88 screens |
| v2-single-file | v2: panel has no sideways overflow at 1366x768 (both modes, every step) | pass | 620 panel states, no sideways overflow; tallest panel: plain 1.51, technical 1.88 screens |
| v2-single-file | v2: plain-mode panel height stays close to the original page | pass | tallest plain panel, original → v2: stale 1.00→1.00, busy 1.00→1.00, instances 1.00→1.24, success 1.00→1.04, same 1.08→1.16, fifo 1.23→1.34, locktimeout 1.08→1.13, permits 1.00→1.06, lost 1.03→1.19 |
| v2-single-file | v2 demos: own Previous / Next / Reset / Play, arrow keys step first, footer moves slides | pass | demo-cache 9 steps; demo-fair 27 steps; demo-reload 10 steps; demo-permits 10 steps: buttons, ←/→, T, Reset, example tabs, Play/Pause, footer independent, ends hand over to the slides |
| v2-single-file | v2 demos: page equals the model, no clipping, at 1920x1080 | pass | 112 demo steps (both modes): ZSET values, permit counter and Pub/Sub message equal the model; nothing clipped, no slide scroll, no label overlap |
| v2-single-file | v2 demos: page equals the model, no clipping, at 1366x768 | pass | 112 demo steps (both modes): ZSET values, permit counter and Pub/Sub message equal the model; nothing clipped, no slide scroll, no label overlap |
| v2-single-file | v2 focus: highlighted participants follow the model on every press | pass | header box, column background, lifeline and activation bars equal PW.SeqFocus on every press (both modes): fifo, same, busy, instances, locktimeout, lost, parallel, permits |
| v2-single-file | v2 focus: strong highlighting measured from computed colours (both modes) | pass | computed colours: acting box contrast ≥ 4.5 with white text on every press, faults stay deep coral while involved (16 presses), waiting/notified filled, acting column strongest, solid activation bars |
| v2-single-file | v2 focus: answered requests are shown finished (3A answers carry their status in step.http) | pass | busy: every browser whose board answer (200, in step.http) arrived shows ✓ 200, never "request sent" alone |
| v2-single-file | v2: the read-only car check is invisible in Technical OFF and complete in Technical ON (rendered DOM) | pass | car check not drawn in Technical OFF (no row, server↔PostgreSQL arrow, label or PostgreSQL highlight; no gap; also Overview, mode switching, Previous, Reset, Autoplay); fully drawn in Technical ON: same: plain 16 presses, decision → 409 adjacent (rows 23→24), technical SELECT at step 30; fifo: plain 26 presses, decision → 409 adjacent (rows 37→38), technical SELECT at step 48; taken: plain 3 presses, decision → 409 adjacent (rows 2→3), technical SELECT at step 5 |
| v2-single-file | v2: slide navigation and demo-step navigation are named differently | pass | chapters: "Previous slide / Next slide"; scenarios: "Previous / Next"; demo buttons: "◀ Step / Step ▶" in a framed "Demo step n of N" group |
| v2-single-file | v2 demos: acting caller, timing only where needed, changed structures and Pub/Sub channels (computed styles) | pass | 112 demo steps: acting caller filled (text contrast ≥ 4.5), clock and time axis only on timed steps, changed structures marked, others dimmed; Pub/Sub lane and the channel concerned filled on SUBSCRIBE / UNSUBSCRIBE / PUBLISH, receivers marked, dashed border kept |
| v2-single-file | v2 demos: Pub/Sub highlighting comes from the steps (fair lock, reload lock, permits) | pass | channel activity per demo (highlighted / SUBSCRIBE, UNSUBSCRIBE or PUBLISH steps): fair 15/15, reload 1/1, permits 5/5 |
| v2-single-file | v2: no console errors, no network requests | pass | 0 console errors, 0 network requests |
