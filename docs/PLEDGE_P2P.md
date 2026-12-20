# Word at stake / Цена слова — controlled pilot

`ff_pledge_p2p` is managed OFF by migration 006, including when `ANT_FLAGS=all`.
The feature records a voluntary commitment in KZT, not a payment, deposit, bank hold,
escrow or a financial balance. ANT never sends or receives money. The selected
recipient is a mutual friend, a current party member, or a manually named charity.
The configured pilot range is 100–20,000 KZT in whole tenge. No recurring or
group commitments, no self-review, no recipient-as-reviewer; the cancellation
window is 15 minutes. The goal and receipt review are separate operations.

When a goal succeeds, no transfer is needed. A failed goal is not payable before
the appeal window ends or an appeal is resolved against the owner. After a final
failure, the owner may make an external transfer voluntarily and submit an image
or PDF receipt after hiding unnecessary banking data. The assigned recipient
(or an administrator for a charity) manually confirms or rejects the receipt.
Confirmation is not evidence of bank settlement. No automatic reversals,
penalties, or new transfers are triggered by ANT. The owner retains access to
existing commitments when the flag is switched off. Outstanding or disputed
commitments prevent new financial commitments.

Storage: versioned `goal_pledges`, lifecycle `pledge_ledger`, existing encrypted
SQLite file storage; receipt access is limited to its owner, authorized recipient,
and staff. Rejected/cancelled receipts are deleted. Confirmed receipt contents
expire after 30 days, with a one-way digest retained to prevent exact replay.
Deleting either participant removes identifying pledge records and attached
receipt files; ANT has no funds to refund. Encrypted backups retain prior
snapshots under the existing backup retention policy. Receipt digests cannot
detect modified screenshots or verify actual banking transactions.

Admin metrics report recorded commitments, amounts awaiting manual settlement,
manually confirmed receipts and descriptive completion rates. These rates are
not causal evidence of improved completion. No receipt metadata or amounts are
sent to PostHog by this implementation.

Rollout: review the policy and user disclosures, pilot with synthetic accounts
only, then separately approve the feature flag for a narrowly scoped real pilot.
Keep the flag off until these gates are satisfied. Do not roll back migration 006
with real pledge data; disable creation while preserving existing records.

Validation: `npm run build`, `npm test`, `npm run test:pledge-ui`.
