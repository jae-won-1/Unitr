// fetch for the server's Supabase clients that never uses Next's data cache.
//
// Next 14.2 caches a fetch() made inside an App Router route handler unless
// something opts it out — and `export const dynamic = "force-dynamic"` does
// NOT, for a route that only has a GET handler (it opts out pages, not route
// handlers). So every Supabase read in such a route was stored in Vercel's
// data cache and served back indefinitely: Team finance showed a payment
// request as unpaid and a stale balance for hours after the database had
// recorded the payment (user, 9 Dec), and a bank account or team card as
// unlinked for days. The server must always read the database as it is now.
export const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: "no-store" });
