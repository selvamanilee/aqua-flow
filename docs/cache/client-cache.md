# Client cache (level 2)

Personal data is cached only on the device of the person it belongs to. Code: `packages/cache/src/user-cache.ts`, `packages/ui/src/data.ts`, `packages/mobile/src/data.ts`.

## Where things are

| Data | Browser | Phone |
| --- | --- | --- |
| Profile, orders, bookings, contracts, subscriptions, addresses, wishlist, jobs | IndexedDB | SQLite, encrypted with SQLCipher |
| Products looked at (names only) | IndexedDB | – |
| Drafts of forms | IndexedDB, 7 days | – |
| Waiting actions | IndexedDB | The same encrypted database |
| Theme, PIN code of the area, chosen business (id only) | localStorage | AsyncStorage |
| Basket of a visitor who is not signed in: products and quantities | localStorage; moves to the account at sign-in | – |
| Refresh token | `HttpOnly` cookie, not readable by scripts | Keychain or keystore |
| Access token | Memory | Memory |
| App shell, styles, images | Cache Storage through the service worker | In the app |

Passwords, one-time codes, card and bank details are never stored. Forms that contain them have no draft.

## Separation

- Every key starts with `u:<user>:t:<business>:`. Another person or another business has different keys, so switching accounts cannot show foreign data.
- **Sign-out** deletes everything of that person on this device, in all businesses, waiting work included. The person is warned if work is waiting.
- An *expired* session keeps waiting work on a phone, because a rider may be without a signal for hours. It is sent only after the same person has signed in again.
- The shape of stored data has a version. After an update, old entries are ignored.

## Freshness

1. A page shows the stored answer at once, if there is one, and asks the server.
2. The server's answer replaces it. Each entry knows when it was stored.
3. Without a connection the stored answer stays, with a note that it was saved on this device and when.
4. After a change, the affected lists are asked again. Realtime hints do the same for changes by others.
5. An answer that was requested before a change is thrown away when it arrives after it.

**The cache decides nothing.** Permissions, price, stock, order and payment state are checked by the server with every action.

## Service worker

`apps/customer-web/public/sw.js` stores the app shell and public files only. It never touches `/api`, so no personal answer ends up in Cache Storage. Consoles have no service worker.

## Phones

The key of the database is random, created on the device and kept in the keychain or keystore, excluded from backups. Without the key the file is useless and is created anew. If a build lacks SQLCipher, the app keeps nothing on disk instead of storing data in plain text.
