# Sequence page: browser test results

35 of 35 checks passed (Chromium headless, file://, network blocked). Generated 2026-12-03 16:04.

| Target | Check | Result | Detail |
|---|---|---|---|
| source | every scenario reaches its expected end (HTTP, wallets, locks) | pass | 21 scenarios |
| source | scenario menu: two diagrams, Main flows / Advanced, untested labelled | pass | 3A 8 + 3B 13 scenarios, grouped Main / Advanced, untested labelled |
| source | Next / Previous restore the exact state | pass | 12 forward, 11 back, identical states |
| source | Presentation groups: execution order kept, decisions end a group, technical = one step per press | pass | FIFO 41 -> 26 presses; hit 5->3, miss 9->4, stale 9->4, busy 13->10, instances 19->13, soldout 10->6, redisdown3a 5->4, oom3a 7->5, success 15->7, same 27->16, parallel 30->27, permits 8->7, low 13->8, locktimeout 21->12, lost 18->9, redisdown 3->3, oom 6->5, diskfull 12->8, retry 4->3, taken 6->3 |
| source | Captions, changed-first state panel, "Final state" label | pass | standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview |
| source | Overview of a long scenario stays readable | pass | long scenario: compact rows, labels 16 px, not scaled; short scenario: normal layout |
| source | Reset and the first/last step | pass | Reset to 0; Previous disabled at start, Next at the end |
| source | Autoplay runs to the end and stops | pass | plays to the end, then stops |
| source | Overview shows the whole sequence; Esc leaves it | pass | 27 arrows rows shown at once |
| source | Technical toggle keeps the state and shows raw keys only on demand | pass | 26 story steps / 51 technical steps; raw keys only in technical mode |
| source | State panel collapses and reopens; diagram ~75 % | pass | diagram 73% of the width with the panel open |
| source | Keyboard controls | pass | → ← End Home O S Esc |
| source | Fullscreen button | pass | button calls the Fullscreen API without errors |
| source | Every step readable at 1920x1080 (no clipped caption, title, panel or label) | pass | 604 states, nothing clipped |
| source | Every step readable at 1366x768 (no clipped caption, title, panel or label) | pass | 604 states, nothing clipped |
| source | 1366x768: stage scales, arrow labels stay legible | pass | stage scale 0.71; arrow labels 13.5 px on screen |
| source | Screenshots | pass | 19 screenshots in test-output/sequence/screens |
| source | No console errors, no network requests (works offline) | pass | 0 console errors, 0 network requests |
| single-file | every scenario reaches its expected end (HTTP, wallets, locks) | pass | 21 scenarios |
| single-file | scenario menu: two diagrams, Main flows / Advanced, untested labelled | pass | 3A 8 + 3B 13 scenarios, grouped Main / Advanced, untested labelled |
| single-file | Next / Previous restore the exact state | pass | 12 forward, 11 back, identical states |
| single-file | Presentation groups: execution order kept, decisions end a group, technical = one step per press | pass | FIFO 41 -> 26 presses; hit 5->3, miss 9->4, stale 9->4, busy 13->10, instances 19->13, soldout 10->6, redisdown3a 5->4, oom3a 7->5, success 15->7, same 27->16, parallel 30->27, permits 8->7, low 13->8, locktimeout 21->12, lost 18->9, redisdown 3->3, oom 6->5, diskfull 12->8, retry 4->3, taken 6->3 |
| single-file | Captions, changed-first state panel, "Final state" label | pass | standalone 3A caption; simultaneous requests named; changed items on top; "Final state" in overview |
| single-file | Overview of a long scenario stays readable | pass | long scenario: compact rows, labels 16 px, not scaled; short scenario: normal layout |
| single-file | Reset and the first/last step | pass | Reset to 0; Previous disabled at start, Next at the end |
| single-file | Autoplay runs to the end and stops | pass | plays to the end, then stops |
| single-file | Overview shows the whole sequence; Esc leaves it | pass | 27 arrows rows shown at once |
| single-file | Technical toggle keeps the state and shows raw keys only on demand | pass | 26 story steps / 51 technical steps; raw keys only in technical mode |
| single-file | State panel collapses and reopens; diagram ~75 % | pass | diagram 73% of the width with the panel open |
| single-file | Keyboard controls | pass | → ← End Home O S Esc |
| single-file | Fullscreen button | pass | button calls the Fullscreen API without errors |
| single-file | Every step readable at 1920x1080 (no clipped caption, title, panel or label) | pass | 604 states, nothing clipped |
| single-file | Every step readable at 1366x768 (no clipped caption, title, panel or label) | pass | 604 states, nothing clipped |
| single-file | 1366x768: stage scales, arrow labels stay legible | pass | stage scale 0.71; arrow labels 13.5 px on screen |
| single-file | No console errors, no network requests (works offline) | pass | 0 console errors, 0 network requests |
