# Mobile releases

Two Expo apps: `delivery-mobile` for riders and drivers, `technician-mobile` for technicians. They are built with EAS Build, because both contain native modules.

## Set up once

1. Accounts: Expo, Google Play Console, Apple Developer Program.
2. In each app folder:

   ```bash
   npx eas-cli init
   ```

   This writes the project id into the app configuration.
3. Decide the final package names (`android.package`, `ios.bundleIdentifier`) **before** the first upload; they can never change.
4. Set `EXPO_PUBLIC_API_URL` for *preview* and *production* in `eas.json`.
5. Fill in the store pages. Declare location (only during a delivery, and shared with the customer), camera, and the data on the phone. For iOS, answer the question about encryption: the apps encrypt their offline store.

## Build

| Profile | For |
| --- | --- |
| `development` | Developers, with `expo start --dev-client` |
| `preview` | Testers, direct installation |
| `production` | Stores |

```bash
npx eas-cli build --profile preview --platform android
```

```bash
npx eas-cli build --profile production --platform all && npx eas-cli submit --platform all
```

## Test on real devices

CI bundles both apps for Android and iOS, and browser tests use the web preview of the same screens. **They have not run on a physical phone yet.** Before the first release, check at least:

- [ ] Sign in, close the app, open it: still signed in
- [ ] Flight mode: finish a delivery and a job, with photos; then connect: everything arrives once
- [ ] Sign out: nothing is left on the phone
- [ ] Location permission refused, granted once, granted always
- [ ] Camera permission refused
- [ ] A cheap Android phone with 3 GB memory; an old iPhone
- [ ] Large text, TalkBack, VoiceOver
- [ ] Bright sun, wet hands, gloves

## Updates

The API stays compatible with the apps in the field, because people update late. Give a change that breaks old apps a new address, and wait until the old version is gone. Set *phased release* (iOS) and *staged rollout* (Android) to 10 % first.

Push notifications are not part of these apps yet. Riders and technicians see new work when the app is open or refreshed, and by SMS or WhatsApp once a message relay is connected.
