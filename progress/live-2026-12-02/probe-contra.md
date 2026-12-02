# Probe

## A

The API server SHALL retry a failed webhook at most 3 times.

The ledger SHALL answer read requests within 100 ms at p99.

The `data` field of an immutable ConfigMap MUST NOT be modified after creation.

Session tokens MUST expire after 15 minutes.

## B

The API server SHALL retry a failed webhook at most 5 times.

The ledger SHALL answer read requests within 250 ms at p99.

Operators MAY modify the `data` field of an immutable ConfigMap.

Session tokens MUST expire after 60 minutes.
