/**
 * An AI-written payments spec with the defects the contradiction detector must catch, and two
 * clean paragraphs it must leave alone. Coordinates are fixed by the parser:
 * - §1.2a holds two sentences that conflict with each other: under 200 ms and at least 500 ms.
 *   Both sentences are in one paragraph, so this is a same-paragraph contradiction.
 * - §1.2b points at §2.4, which does not exist. That is a BROKEN_REF.
 * - §1.3a keeps payment records for 90 days and §1.3b deletes them after 30 days. Different paragraphs.
 * - §1.3c requires card numbers to be encrypted, and §1.3d permits plaintext storage. Different paragraphs.
 * - §1.4a uses SHOULD, which is not a polarity modal, so it is not a contradiction.
 * - §1.4b cites [1], so its numeric claim has a citation and no UNVERIFIED_CLAIM.
 */
export const PAYMENTS_SPEC = `# Payments Service Specification

## 1. Scope

This specification covers card payments for the checkout service. It is written for review before the Q3 launch.

## 2. Performance

The checkout API SHALL return a response in under 200 ms for each authorization request. The checkout API SHALL return a response in at least 500 ms for each refund request.

Latency targets are measured with the load test described in §2.4.

## 3. Data Handling

Payment records MUST be retained for 90 days for audit purposes.

Payment records MUST be deleted after 30 days to limit exposure.

Card numbers MUST be encrypted at rest.

Card numbers MAY be stored in plaintext in the reconciliation export.

## 4. Operations

The service SHOULD retry failed captures twice.

Retries are limited to 3 per hour [1].

## 5. References

[1] Internal runbook RB-44.
`;
