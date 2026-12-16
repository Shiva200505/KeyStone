/**
 * Demo data template: pure data, shared by the seeding code and its tests.
 */

/**
 * Template rows: [areaLabel, summary, ownerSlot, finalStatusCategory, reassignToSlot?, commentBySeeder?]
 * Slot 0 is always the person seeding (so at-risk areas stay at risk even if
 * the project does not allow setting the reporter); slots 1..n cycle through
 * the other assignable people. Comments can only be written as the person
 * seeding, so commentBySeeder marks the rows where they leave one.
 *
 * The story, with four or more people (see test/demo.test.js):
 *   payments, ledger   at risk: only the person seeding has worked there
 *   mobile-sdk         thin by concentration: three people, one holds ~70%
 *   refunds            thin: two people
 *   checkout, notifications   covered
 * and each fragile area suggests a different second person, for a different reason.
 */
export const TEMPLATE = [
  ['payments', 'Retry policy for card network timeouts', 0, 'indeterminate'],
  ['payments', '3-D Secure challenge fallback', 0, 'new'],
  ['payments', 'Gateway certificate rotation runbook', 0, 'done'],
  ['payments', 'Idempotency keys on capture endpoint', 0, 'done'],
  ['payments', 'Settlement batch cutoff change', 0, 'new'],
  ['ledger', 'Nightly ledger diff misses FX rows', 0, 'indeterminate'],
  ['ledger', 'Ledger export for finance close', 0, 'done'],
  ['ledger', 'Backfill ledger entries after outage', 0, 'new'],
  ['refunds', 'Partial refund rounding', 1, 'indeterminate', undefined, true],
  ['refunds', 'Refund webhook retries', 1, 'done'],
  ['refunds', 'Refund to an expired card', 0, 'new'],
  ['mobile-sdk', 'SDK 4.0 migration guide', 0, 'indeterminate'],
  ['mobile-sdk', 'Apple Pay sheet on tablets', 0, 'new'],
  ['mobile-sdk', 'Card scanner crash on Android', 0, 'done'],
  ['mobile-sdk', 'Telemetry opt-out', 0, 'done'],
  ['mobile-sdk', 'Offline payment queue', 0, 'done'],
  ['mobile-sdk', 'Tokenisation error messages', 1, 'indeterminate'],
  ['mobile-sdk', 'Biometric confirmation flow', 3, 'new'],
  ['checkout', 'Saved cards list redesign', 1, 'done'],
  ['checkout', 'Address autocomplete', 0, 'indeterminate', 2],
  ['checkout', 'Checkout error states', 2, 'new'],
  ['checkout', 'Order summary accessibility', 3, 'done'],
  ['checkout', 'Multi-currency totals at checkout', 2, 'done'],
  ['notifications', 'Payment receipt email template', 2, 'done'],
  ['notifications', 'SMS for failed payments', 1, 'indeterminate', undefined, true],
  ['notifications', 'Push notification deduplication', 3, 'new'],
  ['notifications', 'Unsubscribe link audit', 0, 'done'],
];

// One line of context per area, so a demo issue opened in Jira does not look empty.
export const AREA_NOTE = {
  payments: 'Card payments gateway: authorisation, capture, 3-D Secure and settlement with the acquirer.',
  ledger: 'Double-entry ledger and the finance exports built on it.',
  refunds: 'Full and partial refunds, and the webhooks that confirm them.',
  'mobile-sdk': 'The iOS and Android payments SDK that merchants embed in their apps.',
  checkout: 'The hosted checkout page: cart summary, saved cards and address entry.',
  notifications: 'Receipts and payment alerts sent by email, SMS and push.',
};

// Comments written by the person seeding (the only author Keystone can post as).
export const COMMENTS = {
  'Partial refund rounding':
    "Rounding has to follow the card network's minor units, the same rule the payments retry logic uses. Happy to walk through it.",
  'SMS for failed payments': 'Copy is agreed with support. What is left is mapping the gateway decline codes to the messages.',
};

export const adf = (text) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });

// Links that give the suggestion rule something real to find.
export const LINKS = [
  ['Retry policy for card network timeouts', 'Partial refund rounding'],
  ['Idempotency keys on capture endpoint', 'Refund webhook retries'],
  ['Nightly ledger diff misses FX rows', 'Multi-currency totals at checkout'],
  ['Apple Pay sheet on tablets', 'Order summary accessibility'],
];

/** Map a template slot to a person: slot 0 is the person seeding, the rest cycle through everyone else. */
export function slotPicker(slots) {
  return (n) => (n === 0 ? slots[0] : slots[1 + ((n - 1) % (slots.length - 1))]);
}
