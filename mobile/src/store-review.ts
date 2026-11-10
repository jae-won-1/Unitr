// Payment surfaces that were once kept out of store builds.
//
// TOP_UP — payments the web's way: "+ Top Up" beside the balance on the
//   captain's Team Money, and a shortfall in Challenge or Enter a tournament
//   opens that Top Up pre-filled with the gap, then retries.
//
//   Was `__DEV__` only (30 Sep), out of a worry that a stored balance topped up
//   by card reads to Apple / Google as a digital wallet that must use their own
//   billing. User's call, 10 Nov: v1 runs on team credit, so Top Up works on
//   the phone as on the web. Credit pays only for real-world football events
//   (Uniter-hosted in v1 — docs/LAUNCH_PLAN.md), which both stores exempt from
//   in-app billing; say so in the review notes. Set to false to put back the
//   named "Pay £X towards the buy-in" fallback.
export const TOP_UP = true;
