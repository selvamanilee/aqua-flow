# 005 Rotating sessions and a same-origin API

**Status:** accepted

**Decision.**

- Access tokens (JWT) live 15 minutes and stay in memory. They carry a user id and a session id, nothing else. Roles are read from the database on every request, so a revoked role or a blocked user takes effect at once.
- Refresh tokens are random, stored only as a hash, and change with every use. An old one that is used again ends the whole session.
- Browsers keep the refresh token in an `HttpOnly`, `SameSite` cookie per app (`aqf_rt_<scope>`), limited to the auth path. Refreshing also needs a custom header, which other sites cannot send. Phones receive it in the body and keep it in the keychain or keystore.
- Every web app forwards `/api/v1/*` on its own domain to the API. Cookies stay first-party, and no cross-origin request is needed.

**Consequences.** Every request costs one small session query. In return, sign-out and suspension are immediate.
