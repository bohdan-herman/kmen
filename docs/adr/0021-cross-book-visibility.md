# 0021 — Cross-book visibility: the client of a held policy, the policy of an assigned deadline

- Status: accepted (2026-12-14)
- Deciders: project author
- Amends: [ADR 0004](0004-authorisation-rls-enforced-prisma.md) (the OWN_BOOK read policies of
  `clients` and `policies`), architecture §6.2

## Context

The QA pass of the verification phase (docs/qa/crud-and-filters.md) found that
the book's two ownership columns can disagree, and that designed actions make
them disagree:

- a manager files a policy for advisor B on advisor A's existing client
  (policy form), bulk-assigns A's policies to B, or moves a client from A to B
  (client form) — the policy's `advisor_id` is then B, its client's is A;
- a manager assigns a deadline of B's book to A (Termíny, "own book or
  assigned", §6.2).

RLS let an advisor read only rows whose `advisor_id` was theirs. B's book,
policy detail, inbox, payouts and deadlines all read the client's name as a
required relation and failed for the whole screen (QA-03, QA-12, QA-30,
QA-31). A saw the assigned deadline in nothing and could not act on it
(QA-41).

## Options

1. **Tie the columns together**: a client's advisor must equal the advisor of
   every policy of that client (refuse the policy form, bulk assign and client
   move otherwise, or cascade the change). Refuses real cases — a household
   whose car and home policies are handled by two advisors — and turns a bulk
   reassignment into a silent move of other policies.
2. **Make every read tolerate a hidden client** (optional relation, "—" for
   the name). Keeps RLS as it is, but every list shows a policy without its
   client, and the deadline assignee still sees nothing.
3. **Widen the read rule in the database**: a member reads the client of any
   policy they can read, and the policy of a deadline assigned to them.
   Writes stay own-book only.

## Decision

Option 3, in migration `20261214120000_cross_book_visibility`:

- `policies_select`: manager, **or** own book, **or** the policy has a
  `deadline_actions` row assigned to the current user;
- `clients_select`: manager, **or** own book, **or** the client of a policy
  the current user can read (the sub-select runs under `policies`' own RLS, so
  the two rules compose).

INSERT, UPDATE and DELETE policies are unchanged: reading a colleague's client
or policy never lets an advisor edit it.

Lists keep showing an advisor their own book, so the application scopes them
explicitly on top of RLS:

- the book (`listPolicies`, `bookTotals`) filters `advisor_id` = the advisor;
  an assigned colleague's policy is reached from Termíny and its detail page;
- the client list, client search and the policy form's client picker show the
  advisor's own clients (`clientBookOf`); the book search still finds the
  advisor's policies by the name of any client they can read;
- an advisor files a policy only for their own client, except that saving an
  existing policy keeps the client it already has.

Exceptions are unchanged: an exception assigned to a colleague carries its own
line values and does not need the policy.

## Consequences

- Every screen that shows a policy also shows its client, for every role.
- An advisor learns the name (and the contact fields) of a colleague's client
  only when they hold one of that client's policies or a manager assigned them
  a deadline on it — both decisions a manager made.
- The isolation suite tests both arms in SQL under `kmen_user`
  (`tests/isolation/clients.test.ts`, `tests/isolation/policies.test.ts`):
  the row becomes readable, stays read-only, and disappears with the policy or
  the assignment.
- Both sub-selects are uncorrelated (one hashed sub-plan per query) and run
  only for advisors; managers short-circuit on `is_manager()`.

## Update (2026-12-15, security re-check SEC-22, QA-43)

Because reads now follow rows, the rows that grant them are written only
inside the writer's book: for anyone but a manager, a policy's client must be
in the writer's book when the policy is filed or its client changes
(trigger `policies_client_in_book`), and a deadline action is inserted only
for a policy in the writer's book and unassigned (`deadline_actions_insert`,
helper `app.policy_in_current_book()`). Migration
`20261215110000_own_book_writes`.
