# API specification

- Base path `/api/v1`. Every operation with permission and schema: [endpoint reference](endpoints.md).
- Contract: [openapi.json](openapi.json), OpenAPI 3.
- Interactive: `/api/docs`, when `EXPOSE_API_DOCS=true`.

Schemas come from the same Zod definitions that validate requests, so the documentation cannot drift. CI fails if the files are out of date.

## Sign-in

```http
POST /api/v1/auth/login
Content-Type: application/json

{ "identifier": "person@example.com", "password": "…" }
```

The answer contains the access token, valid for 15 minutes. Send it as `Authorization: Bearer …`. Browsers receive the refresh token as an `HttpOnly` cookie. Native apps send `X-Token-Transport: body` and get it in the answer.

`POST /api/v1/auth/refresh` returns a new pair. The old refresh token is used up. Using it again ends the session, except for a few seconds that allow parallel tabs.

## Headers

| Header | Meaning |
| --- | --- |
| `Authorization` | Access token |
| `X-Aqua-Scope` | `customer`, `tenant` or `platform`: in which capacity the person acts |
| `X-Tenant-Id` | The business to act for. Membership is checked on every request |
| `Idempotency-Key` | 8–100 letters, digits, `-` or `_`, for `POST` |
| `X-Request-Id` | Optional. Returned with every answer and found in every log line |

## Access

Each operation is public, open to any signed-in person, or requires one of the listed permissions. A route that declares nothing is refused. Records of other businesses or customers answer `404`, not `403`, so their existence stays hidden.

## Data

- Money is text with two decimals: `"1249.50"`.
- Timestamps are ISO 8601 in UTC, plain dates `YYYY-MM-DD`.
- `PATCH` changes only the fields that are sent.
- Secret columns (password hash, encrypted account number, token hash) never leave the API.

## Lists

`GET /api/v1/vendor-orders?page=2&pageSize=20&sort=-createdAt&q=ORD-26&filter_status=PENDING,ACCEPTED&from=2026-04-01&to=2026-04-30`

| Parameter | Meaning |
| --- | --- |
| `page`, `pageSize` | From 1; at most 100 per page |
| `sort` | Field name, `-` for descending. Only the fields that the operation allows |
| `q` | Search text |
| `filter_<field>` | One or more values, separated by commas |
| `from`, `to` | Dates, both included |

```json
{ "data": [], "meta": { "page": 2, "pageSize": 20, "total": 57, "totalPages": 3 } }
```

## Errors

```json
{
  "statusCode": 409,
  "code": "PRICE_CHANGED",
  "message": "Prices or offers changed. Review the new total before you pay.",
  "details": { "total": "612.00" },
  "requestId": "0b9f…",
  "timestamp": "2026-04-02T07:15:03.120Z"
}
```

`message` is written for people. Programs use `code`.

| Status | Typical codes |
| --- | --- |
| 400 | `VALIDATION_FAILED` with `details: [{ path, message }]` |
| 401 | `UNAUTHENTICATED` |
| 403 | `FORBIDDEN`, `TENANT_SUSPENDED` |
| 404 | `NOT_FOUND` |
| 409 | `INVALID_STATUS`, `PRICE_CHANGED`, `ALREADY_EXISTS`, `REQUEST_IN_PROGRESS`, `BUSY` |
| 422 | `CART_ISSUES`, `IDEMPOTENCY_KEY_REUSED` |
| 429 | `RATE_LIMITED`, with `Retry-After` |
| 500 | `INTERNAL_ERROR`. Details are only in the log, under the request id |

## Idempotency

Send the same `Idempotency-Key` when you repeat a `POST`. Within 24 hours the API returns the first answer with `Idempotent-Replay: true` and does nothing again. A failed request frees its key. The same key with other data is refused.

## Audit

Operations that change money, access, status, documents or settings write to the audit log in the same transaction: who, for which business, what before and after, address and request id. Administrators read it under *Audit log* or `GET /api/v1/audit-logs`.

## Webhooks

`POST /api/v1/payments/webhooks/{provider}` accepts provider notifications for payments, refunds and payouts. The signature is checked against the raw body. Every event id is stored and handled once. The notification is only a trigger: amount and state are read again from the provider before anything changes.

## Realtime

Connect Socket.IO to the API with path `/ws` and `auth: { token }`. Events such as `order.changed`, `service.changed`, `delivery.changed` and `notification` carry ids only. Read the record again after an event.

## Files

`POST /api/v1/files` as `multipart/form-data` with `file` and `purpose`, up to 10 MB: PDF, PNG, JPEG or WebP. The type is recognised from the content. `GET /api/v1/files/{id}/url` returns a link that works for a few minutes, if the caller may read the file.

## Versions

Within `v1`, fields may be added; existing ones keep name, type and meaning. A breaking change needs `/api/v2` next to `v1` until all apps have moved. Phones update late, so keep the old version for at least three months.
