// The phone's copy of lib/finance-mode.ts — see that file for what the switch
// means.
//
// The phone runs linked finance only (user, 28 Nov 2026: "we're not going to
// be using team credits anymore"). It has no Top Up, no credit balance and no
// credit Settle Payments: money is payment requests, the team card and the
// team's linked bank account, all on the Team Finance screen. The shared lib/
// code that still branches on this flag (the availability gate, the joining
// fee, notification links) takes its linked branch on the phone.
//
// The server must be on linked finance too (NEXT_PUBLIC_FINANCE_MODE=linked
// in Vercel) before a phone build carrying this reaches anyone: every
// /api/finance/* route answers 503 while the server is on credit, and
// /api/tournaments/join refuses the phone's card entry there (see its credit
// branch) rather than debit credit the phone can't show.
export const LINKED_FINANCE = true;
