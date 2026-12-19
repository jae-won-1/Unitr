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

## The phone app (from version 0.3.0)

The phone's map (Home → List | Map) is Google Maps on Android, through
`react-native-maps`, and needs two more keys. The Directions buttons need none.
They shipped by OTA to 0.2.0.

### Android key (the map itself)

1. **APIs & Services → Library**: enable **Maps SDK for Android**.
2. **Create credentials → API key**, then edit it:
   - **Application restrictions → Android apps → Add**: package name
     `com.uniter.app`, plus the **SHA-1** of the signing certificate. Get the
     SHA-1 with `npx eas-cli credentials` (Android → production → Keystore).
     Add the Play app signing SHA-1 as well (Play Console → Test and release →
     App integrity) once the app is on Play, since Play re-signs it.
   - **API restrictions**: Maps SDK for Android only.
3. Give it to EAS builds (run in `mobile/`):
   `npx eas-cli env:create --name GOOGLE_MAPS_ANDROID_API_KEY --value <key> --environment production --environment preview --visibility sensitive`

The key is built into the app, so a build made without it has no map. It shows
"The map isn't switched on in this version" rather than crashing, because
Google's Android SDK crashes the app on a missing key. iOS shows Apple Maps
until an iOS key (`GOOGLE_MAPS_IOS_API_KEY`, Maps SDK for iOS, restricted to
the bundle id `com.uniter.app`) is added.

### Server key (addresses → positions)

Uniter's own events have only a typed address, and Android looks addresses up
only after the person grants location. So the phone asks `/api/geocode`, which
calls Google's Geocoding API with a key that stays on the server:

1. **Create credentials → API key**, **API restrictions**: Geocoding API only.
   Leave **Application restrictions** at None: Vercel's servers have no fixed
   address to restrict to. The key never leaves the server.
2. In Vercel (Production and Preview): `GOOGLE_MAPS_SERVER_API_KEY=<key>`,
   then redeploy.

Without it the route answers 503. Pitches with stored coordinates still show,
events with only an address are counted as "not on the map", and typing a
postcode on the phone finds nothing. Answers are cached in the server's memory
for a day, never stored. The route needs a signed-in caller and allows 40
calls per person per 10 minutes.

### Location

The phone asks for **approximate** location only (`ACCESS_FINE_LOCATION` is
blocked in `app.config.js`), and only when "Use my location" is pressed. It
stays on the phone. For the Play **data-safety** form, declare *Approximate
location*: collected, not shared, optional, processed ephemerally, for app
functionality. The Google Maps SDK sees the area shown, as on the website.
