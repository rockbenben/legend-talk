# Roundtable scheduling and verification

[roundtableState.ts](../src/utils/roundtableState.ts) derives the current phase from the transcript. The UI and request planner share this decision. The hook owns streaming, cancellation and the current job. A job holds one queue and a remaining round budget. The next queue depends on the committed moderator decision.

| Phase | Allowed action |
| --- | --- |
| idle | Start with a topic and a panel |
| draft | Edit or confirm the chair's focus |
| guests | Resume unfinished speakers in snapshot order, then synthesize |
| host | Resume just the unfinished synthesis in its existing message |
| ready | Continue the saved question or route a legacy discussion |
| exchange | Reopen a premature opening conclusion for one exchange |
| chair | Answer the moderator before scheduling more guests |
| closed | Supply a new directive or nominate a guest with a question |

A summary never advances a round. A guest snapshot records the question, source and seats for that round. A moderator checkpoint proposes the next round. Removing a seat changes eligibility for future requests. It leaves completed evidence intact. A new host message carries `moderatorPending` until its visible reply and checkpoint are committed. Older transcripts without this field still accept a nonempty synthesis following an unversioned guest speech. A pre-existing partial with exactly the same legacy shape cannot be distinguished retroactively.

## Reading older transcripts

[roundtableHistory.ts](../src/utils/roundtableHistory.ts) preserves legacy semantics at the point where history would otherwise be lost. Starting another intervention archives the complete edited objective on its original chair message. An unconfirmed draft stays editable. When an earlier card has already been removed, a rewind or branch can recover its confirmed wording from the next intervention's snapshot. New directives never enter that prefix.

When replaying an old round without a guest snapshot or a routing checkpoint, the planner starts with all current seats and excludes finished speakers. A retried speaker still seated goes first. A saved modern selection takes priority, including in a conversation that began on an older client.

Replay stores the finished prefix and the exact pending order together. On reload the unfinished guest takes priority over a stale seat order and retains the original message ID. Interrupted fragments stay visible but do not supply numbered evidence. Early routed histories lacking completion flags throughout a settled round use the completed synthesis as evidence of completion before a cut.

A branch at a chair intervention recovers its wording from the following card or the next intervention's snapshot. A guest or moderator turn confirms the scope. Summaries alone leave the card editable and the branch idle until confirmation.

## Repeat the checks

```sh
npm run test
node scripts/i18n-audit.mjs
npm run build
python scripts/verify-roundtable.py
```

- [Bounded verification](../tests/utils/roundtableState.test.ts) enumerates 15 ordered nonempty subsets of three guests. Their 33 interrupted guest positions and 15 host positions cross eight live-seat masks, two budget policies and two summary choices, giving 1,536 cases. Two replacements keep a legal panel in every mask. Assertions check queue order, unique eligible speakers, budget, question, grounding and message identity. Another 32 cases cover moderator status, opening phase, question presence and summaries. These finite checks do not cover arbitrary event histories.
- [Hook tests](../tests/hooks/useRoundtable.test.tsx) exercise request order and storage across retries, empty streams, changed seats, imported legacy messages and focus changes. [Store tests](../tests/stores/conversations.test.ts) check branching and remapped references.
- The legacy model adds 6,144 cases covering 24 four-seat orders, 16 replacement masks, four replay positions, one or two preceding rounds and optional summaries. Another 16 cases cross scope metadata, started vs draft, summary presence and whether the card still exists.
- The transition model checks 1,536 replay sequences across all 24 orders and four positions, with empty or partial output, current or stale snapshots, optional summaries and opening or later rounds. It serializes and resumes twice before checking host evidence. Another 16 sequences check chair cuts, reload and continuation with visible or archived cards, drafts or confirmed scopes, and summaries before or after the turn.
- [Browser verification](../scripts/verify-roundtable.py) needs Python Playwright and its Chromium binary. It serves the production build on loopback with a local streaming fixture and blocks other origins. At 1440 and 390 pixels it nominates a guest, stops the host, replaces the guest, reloads, resumes and regenerates. It checks server disconnect, request counts, persisted IDs and prompt evidence. It does not test external providers.
- At each width the browser also refines a legacy focus across a reload and regenerates round two from each of four seats, checking the preserved prefix, actual speakers and number of requests.
- The four additional scenarios at each width stop and reload a replay led by the first or last seat, then branch from a chair message with a visible or archived card. They assert message identity, statement numbering and the scope sent to guests and host.
