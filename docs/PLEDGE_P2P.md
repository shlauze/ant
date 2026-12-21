# Word at stake / Цена слова

Migration 007 enables friend invitations, friends and optional KZT commitments for all accounts once. Demo visitors see a preview.
The feature records a voluntary commitment in KZT, not a payment, deposit, bank hold,
escrow or a financial balance. ANT never sends or receives money. The selected
recipient is a mutual friend, a current party member, or a listed fund ([DARA](https://www.dara.kz/howtohelp/online-donation/) or [AYALA](https://www.ayala.kz/ru/we-help-1/)).
The configured pilot range is 100–20,000 KZT in whole tenge. No recurring or
group commitments, no self-review, a mutual friend checks the goal and may also receive the transfer; the cancellation
window is 15 minutes. The goal and receipt review are separate operations.

All new goals use a friend. For free goals, select an existing friend or send
a review link after starting and approve the volunteer. Reviewers can be
replaced after a timeout without deleting reports. An older goal awaiting
staff review can use the same flow. A friend reviews appeals. Staff do not
decide the outcome of a goal. If the reviewer declines or fails to respond within
24 hours of the first report, the goal is voided without a transfer.
Approval releases the pledge. A missed deadline has a 48-hour appeal window.
Rejection of a timely report requires explicit agreement by the owner before
settlement, even after 48 hours. A disputed result stays on hold until the
owner accepts failure or the friend grants the appeal. An accepted appeal
without timely proof voids the goal. There is no automatic dispute settlement.
 After a final
failure, the owner may make an external transfer voluntarily and submit an image
or PDF receipt after hiding unnecessary banking data. The assigned recipient
(or an administrator for a charity) manually confirms or rejects the receipt.
Confirmation is not evidence of bank settlement. No automatic reversals,
penalties, or new transfers are triggered by ANT. The owner retains access to
existing commitments when the flag is switched off. Outstanding or disputed
commitments prevent new financial commitments.

Storage: versioned `goal_pledges`, lifecycle `pledge_ledger`, existing encrypted
SQLite file storage; receipt access is limited to its owner, authorized recipient,
and staff only for charity receipts. Rejected/cancelled receipts are deleted. Confirmed receipt contents
expire after 30 days, with a one-way digest retained to prevent exact replay.
Deleting either participant removes identifying pledge records and attached
receipt files; ANT has no funds to refund. Encrypted backups retain prior
snapshots under the existing backup retention policy. Receipt digests cannot
detect modified screenshots or verify actual banking transactions.

Admin metrics report recorded commitments, amounts awaiting manual settlement,
manually confirmed receipts and descriptive completion rates. These rates are
not causal evidence of improved completion. No receipt metadata or amounts are
sent to PostHog by this implementation.

Switch off `ff_pledge_p2p` to suspend new pledges while preserving active ones.
Do not roll back the pledge tables with live data.

Validation: `npm run build`, `npm test`, `npm run test:pledge-ui`.
