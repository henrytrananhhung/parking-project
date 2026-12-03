# Sequence page: browser test results

45 of 45 checks passed (Chromium headless, file://, network blocked). Generated 2026-12-03 19:35.

| Target | Check | Result | Detail |
|---|---|---|---|
| source | Landing page and the four chapter tabs | pass | opens on chapter 1; tabs 1, 2, 3A, 3B in that order; each tab opens its chapter |
| source | Chapters 1-2: slide counts and controls | pass | keys 5, structures 6 slides; Next / Previous / Reset / menu / keys / Autoplay; Overview disabled |
| source | Chapters 1-2: commands, constraint names and Redisson keys only in the technical layer | pass | 8 technical terms only with T; plain 7844 chars, technical 10501 chars |
| source | Chapters 1-2: key examples and Alice's values equal the 3B success run | pass | keys for 2026-12-04; s:15 = 7:1:345, v:7 = 15:1:524:1000, reservation 524, wallet $25.00 -> $15.00, payment 925 |
| source | Same-space step: agreed wording on the page | pass | title, note and SQL arrow use the agreed wording |
| source | every scenario reaches its expected end (HTTP, wallets, locks) | pass | 21 scenarios |
| source | scenario menu: two diagrams, Main flows / Advanced, untested labelled | pass | 3A 8 + 3B 13 scenarios, grouped Main / Advanced, untested labelled |
| source | Next / Previous restore the exact state | pass | 12 forward, 11 back, identical states |
| source | Presentation groups: execution order kept, decisions end a group, technical = one step per press | pass | FIFO 41 -> 27 presses; hit 5->3, miss 9->4, stale 9->4, busy 13->10, instances 19->13, soldout 10->6, redisdown3a 5->4, oom3a 7->5, success 15->7, same 27->17, parallel 30->27, permits 8->7, low 13->8, locktimeout 21->12, lost 18->9, redisdown 3->3, oom 6->5, diskfull 12->8, retry 4->3, taken 6->4 |
| source | Captions, changed-first state panel, "Final state" label | pass | standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview |
| source | Overview of a long scenario stays readable | pass | long scenario: compact rows, labels 16 px, not scaled; short scenario: normal layout |
| source | Reset and the first/last step | pass | Reset to 0; Previous disabled at start, Next at the end |
| source | Autoplay runs to the end and stops | pass | plays to the end, then stops |
| source | Overview shows the whole sequence; Esc leaves it | pass | 27 arrows rows shown at once |
| source | Technical toggle keeps the state and shows raw keys only on demand | pass | 27 story steps / 51 technical steps; raw keys only in technical mode |
| source | State panel collapses and reopens; diagram ~75 % | pass | diagram 73% of the width with the panel open |
| source | Keyboard controls | pass | → ← End Home O S Esc |
| source | Fullscreen button | pass | button calls the Fullscreen API without errors |
| source | Every slide and step readable at 1920x1080 (no clipped caption, title, panel, label or slide text) | pass | 633 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| source | Every slide and step readable at 1366x768 (no clipped caption, title, panel, label or slide text) | pass | 633 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| source | 1366x768: stage scales, arrow labels stay legible | pass | stage scale 0.71; arrow labels 13.5 px on screen |
| source | Screenshots | pass | 63 screenshots in test-output/sequence/screens (44 chapter slides) |
| source | No console errors, no network requests (works offline) | pass | 0 console errors, 0 network requests |
| single-file | Landing page and the four chapter tabs | pass | opens on chapter 1; tabs 1, 2, 3A, 3B in that order; each tab opens its chapter |
| single-file | Chapters 1-2: slide counts and controls | pass | keys 5, structures 6 slides; Next / Previous / Reset / menu / keys / Autoplay; Overview disabled |
| single-file | Chapters 1-2: commands, constraint names and Redisson keys only in the technical layer | pass | 8 technical terms only with T; plain 7844 chars, technical 10501 chars |
| single-file | Chapters 1-2: key examples and Alice's values equal the 3B success run | pass | keys for 2026-12-04; s:15 = 7:1:345, v:7 = 15:1:524:1000, reservation 524, wallet $25.00 -> $15.00, payment 925 |
| single-file | Same-space step: agreed wording on the page | pass | title, note and SQL arrow use the agreed wording |
| single-file | every scenario reaches its expected end (HTTP, wallets, locks) | pass | 21 scenarios |
| single-file | scenario menu: two diagrams, Main flows / Advanced, untested labelled | pass | 3A 8 + 3B 13 scenarios, grouped Main / Advanced, untested labelled |
| single-file | Next / Previous restore the exact state | pass | 12 forward, 11 back, identical states |
| single-file | Presentation groups: execution order kept, decisions end a group, technical = one step per press | pass | FIFO 41 -> 27 presses; hit 5->3, miss 9->4, stale 9->4, busy 13->10, instances 19->13, soldout 10->6, redisdown3a 5->4, oom3a 7->5, success 15->7, same 27->17, parallel 30->27, permits 8->7, low 13->8, locktimeout 21->12, lost 18->9, redisdown 3->3, oom 6->5, diskfull 12->8, retry 4->3, taken 6->4 |
| single-file | Captions, changed-first state panel, "Final state" label | pass | standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview |
| single-file | Overview of a long scenario stays readable | pass | long scenario: compact rows, labels 16 px, not scaled; short scenario: normal layout |
| single-file | Reset and the first/last step | pass | Reset to 0; Previous disabled at start, Next at the end |
| single-file | Autoplay runs to the end and stops | pass | plays to the end, then stops |
| single-file | Overview shows the whole sequence; Esc leaves it | pass | 27 arrows rows shown at once |
| single-file | Technical toggle keeps the state and shows raw keys only on demand | pass | 27 story steps / 51 technical steps; raw keys only in technical mode |
| single-file | State panel collapses and reopens; diagram ~75 % | pass | diagram 73% of the width with the panel open |
| single-file | Keyboard controls | pass | → ← End Home O S Esc |
| single-file | Fullscreen button | pass | button calls the Fullscreen API without errors |
| single-file | Every slide and step readable at 1920x1080 (no clipped caption, title, panel, label or slide text) | pass | 633 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| single-file | Every slide and step readable at 1366x768 (no clipped caption, title, panel, label or slide text) | pass | 633 states (2 chapters + 21 scenarios, every slide and step, both modes), nothing clipped |
| single-file | 1366x768: stage scales, arrow labels stay legible | pass | stage scale 0.71; arrow labels 13.5 px on screen |
| single-file | No console errors, no network requests (works offline) | pass | 0 console errors, 0 network requests |
