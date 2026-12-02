# Payments Ledger Spec

Owner: payments platform team. Status: draft for review.

## 1 Scope

The ledger SHALL retain every posted transaction for 7 years.

Retention of archived records is handled by the archive service.

## 2 Read latency

The ledger SHALL answer read requests within 100 ms at p99.

Read caching is described in §2.4b.

## 3 Retention limits

The ledger MUST NOT keep posted transactions longer than 30 days in hot storage.

The audit trail for disputes is kept in the archive, see §7.9b for the export format.

## 4 Latency targets

The ledger SHALL answer read requests within 250 ms at p99 under peak load.

Peak load is defined by the capacity plan.
