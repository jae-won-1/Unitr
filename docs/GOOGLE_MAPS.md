# Google Maps — switching the maps on

The web app's maps (Home → Find Matches → Map, Book a Pitch, Find a Pitch) use
the Google Maps JavaScript API. Until the key below is set they show "The map
isn't switched on yet" and every list still works. The **Directions** buttons
need no key. They open `google.com/maps/dir/?api=1&destination=…`, which hands
off to the Google Maps app on a phone.

## 1. Google Cloud project

1. Go to <https://console.cloud.google.com/>, create a project (e.g. "Uniter"),
   and attach a billing account. Maps needs billing even inside the free usage.
2. **APIs & Services → Library**, enable:
   - **Maps JavaScript API** (the map and pins)
   - **Geocoding API** (typing a postcode or area; placing pitches that have
     no stored coordinates)
3. Optional: **Billing → Budgets & alerts**, add a small monthly budget with
   an email alert.

## 2. The API key

**Google Maps Platform → Keys & Credentials → Create credentials → API key**.
Then edit it:

- **Application restrictions → Websites**, add:
  - `https://unitr-omega.vercel.app/*`
  - the preview deployment's address, if it differs (docs/PREVIEW_MODE.md)
  - `http://localhost:3000/*` and `http://localhost:3001/*` for development
- **API restrictions → Restrict key**: Maps JavaScript API and Geocoding API only.

The key ships in the page, as every browser Maps key does. The website
restriction is what stops anyone else from using it.

## 3. Map ID (for the pins)

The pins are Advanced Markers, which need a Map ID. **Google Maps Platform →
Map Management → Create Map ID**, type **JavaScript**, **Vector**. Without one
the code uses Google's `DEMO_MAP_ID`, which works but is for development only.

## 4. Environment variables

In Vercel (Project → Settings → Environment Variables), for Production and
Preview, and in `.env.local`:

```
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=<the key>
NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID=<the Map ID>
```

`NEXT_PUBLIC_` values are compiled into the page, so **redeploy** after setting
them.

## 5. Check

Open Home → Find Matches → **Map**. Pins show, **Use my location** asks for
permission, and typing a postcode moves the map. If the map shows "Couldn't
load Google Maps", open the browser console. Google names the problem there
(`RefererNotAllowedMapError`, `ApiNotActivatedMapError`, `BillingNotEnabledMapError`).

## Where positions come from

- A pitch with `pitches.lat` / `lng` uses them (the seeded pitches have them).
- A pitch without them (anything registered through `/pitches/register` or the
  venue portal) is geocoded from its address in the browser when a map shows
  it. The result is cached for that browser session only and never written to
  the database, because Google's terms don't allow storing geocoding results
  permanently. Wrong pins come from vague addresses: fix the address.
- A match post is pinned at its first pitch option. An event is pinned at its
  pitch, or at its typed `venue_address`.
