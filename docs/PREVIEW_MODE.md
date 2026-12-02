# Preview mode — setup

Preview mode is the app on **Stripe test keys** against the **live database**, so
payments can be tried with test cards and no real money moves. What it does and
the rules that keep it safe are in `CLAUDE.md` → Preview mode. This is the
one-off setup.

## 1. A second Vercel project (the preview server)

1. Vercel → **Add New → Project** → import the same GitHub repo.
2. Name it **`unitr-preview`**, so its address is `https://unitr-preview.vercel.app`.
   If that name is taken, use another and use its address everywhere below.
3. Production branch: **`main`**. Every push then deploys the live site and the
   preview together, so the preview always runs the live code.
4. Environment variables (Production), copied from the live project **except**:

   | Variable | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | your **test** secret key (`sk_test_…`) |
   | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | your **test** publishable key (`pk_test_…`) |
   | `STRIPE_WEBHOOK_SECRET` | from step 2 below |
   | `STRIPE_CONNECT_WEBHOOK_SECRET` | from step 2 below |
   | `UNITR_PREVIEW` | `1` |
   | `PREVIEW_TESTERS` | the emails allowed to use it, comma-separated |

   Keep the same Supabase variables and `NEXT_PUBLIC_FINANCE_MODE=linked`.
   With `UNITR_PREVIEW=1` and a **live** key the server refuses everyone — that is
   deliberate.

## 2. Test-mode webhooks

In the Stripe dashboard, switch to **Test mode**, then Developers → Webhooks:

1. **Add endpoint** `https://unitr-preview.vercel.app/api/webhooks/stripe`,
   listening to **Your account**, with the same events as the live one. Copy its
   signing secret into `STRIPE_WEBHOOK_SECRET` on the preview project.
2. **Add endpoint** with the same URL, listening to **Connected accounts**, events
   `payment_intent.succeeded` and `charge.refunded`. Copy its signing secret into
   `STRIPE_CONNECT_WEBHOOK_SECRET`.
3. Redeploy the preview project.

Stripe Connect must be enabled in test mode too (Connect → get started, in test
mode), or linking a bank account in preview fails.

## 3. The database

Run `supabase_venue_payout_accounts.sql` in the Supabase SQL editor (needed for
venues in preview). Team accounts and team cards are already kept per mode.

## 4. The phone

The phone's update has to carry the preview address and the test publishable key.
When publishing an update from `mobile/`:

```powershell
$env:EXPO_PUBLIC_API_BASE_URL='https://unitr-omega.vercel.app'
$env:EXPO_PUBLIC_PREVIEW_API_BASE_URL='https://unitr-preview.vercel.app'
$env:EXPO_PUBLIC_STRIPE_TEST_PUBLISHABLE_KEY='pk_test_…'
npx eas-cli update --channel production --environment production --platform android --message "…"
```

Then Profile → **Preview mode** appears (for everyone, but only testers get past
it), and switching restarts the app with an amber "Preview mode" pill at the top.

## Testing

- Card `4242 4242 4242 4242`, any future expiry, any CVC. `4000 0025 0000 3155`
  asks for 3D Secure.
- Link a bank account in preview with Stripe's test details (sort code
  `10-88-00`, account `00012345`); identity checks accept test data.
- Test with a **test team**: a test payment marks a real request as paid.
- Team credit can't be spent or topped up in preview.
