# Security overview

## Controls

| Risk (OWASP Top 10) | Control |
| --- | --- |
| Broken access control | Every route declares its access or is refused. Roles are read fresh for each request. The data layer limits every query to the tenant or customer ([Tenant isolation](multi-tenancy.md)) |
| Cryptographic failures | Passwords: scrypt with a random salt. Bank account numbers: AES-256-GCM; screens show the last four digits. Refresh tokens and codes: stored as hashes. TLS everywhere, HSTS on the web apps |
| Injection | Prisma and parameterised SQL. Every input passes a Zod schema. CSV exports neutralise spreadsheet formulas |
| Insecure design | Status machines, two-person payouts, append-only ledgers, checks in the database |
| Misconfiguration | The API refuses to start in production with development secrets, visible codes, sandbox providers or local files. Content Security Policy, no framing, no sniffing |
| Vulnerable components | Lockfile, audit in CI, image scan, dependency updates by pull request |
| Authentication failures | Rate limits, lock after repeated wrong passwords, same answer for unknown accounts, rotating refresh tokens with replay detection |
| Integrity failures | Signed webhooks over the raw body, images tagged by commit, approval before production |
| Logging failures | Audit log with before and after, request id in every log line, secrets removed from logs |
| Request forgery (server side) | The API only calls addresses from its own configuration |

**Cross-site scripting.** React escapes output; there is one place with raw HTML, structured data for search engines, and it is escaped. Uploaded files are recognised by content and served with a sandbox policy.

**Cross-site request forgery.** Access tokens travel in a header, not in a cookie. The refresh cookie is `SameSite`, limited to the auth path and needs a custom header.

**Payments.** Card data never reaches AquaFlow; the customer enters it at the provider. The signature proves where a message comes from, and the provider's own API then confirms amount and state.

## Secrets

- They live in the secret store of the host and of GitHub environments. `pnpm check:policies` searches the repository for credentials in CI.
- `NEXT_PUBLIC_*` and `EXPO_PUBLIC_*` are readable by everyone. No secret belongs there.
- **Rotation.** Changing `JWT_SECRET` ends access tokens within 15 minutes at the latest and is invisible to people. Changing `JWT_REFRESH_SECRET` also changes handover codes and open one-time codes: do it at a quiet hour. `FIELD_ENCRYPTION_KEY` protects stored account numbers. A lost key makes them unreadable, and people would have to enter them again. Keep a copy in a separate vault. To change it, decrypt and encrypt the stored values in a maintenance step first; the format `v1.` marks the version.

## Personal data

- Names, phones and addresses are needed for delivery. Riders and technicians see only their own open work.
- Position history is deleted after 30 days, positions are recorded only during a delivery.
- Data on devices belongs to one signed-in person and goes with sign-out ([Client cache](../cache/client-cache.md)).
- Under the Digital Personal Data Protection Act, name a contact for requests, publish a privacy notice and agree on deletion periods. This needs a legal adviser. Customers can edit their data; closing an account is done by support, because invoices must be kept.

## Known limits

| Limit | Effect | Suggestion |
| --- | --- | --- |
| No second factor for staff | A stolen password is enough within the rate limits | Add TOTP or single sign-on before a large platform team works with it |
| Rate limits per API instance | The effective limit grows with the number of instances | Add a limit at the load balancer or web application firewall |
| Photos waiting on a phone are not encrypted by the app | They lie in the private folder of the app, protected by the phone's own encryption | Accept, or require managed devices |
| Uploads are not scanned for malware | Reviewers open documents from strangers | Connect a scanner to the bucket |
| Two audit findings in a drawing library | Accepted: the affected function is never called | Remove the exception when the library updates |
| No outside penetration test yet | Automated tests only | Commission one before going live |

## Reporting

Report a vulnerability in private to the operator, for example through GitHub security advisories of this repository. Do not open a public issue.
