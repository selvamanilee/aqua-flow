# Domains and DNS

Example names; replace `example.com` everywhere.

| Name | Points to | Record |
| --- | --- | --- |
| `example.com` | Vercel, redirects to `www` | `A` or `ALIAS`, as Vercel shows |
| `www.example.com` | Vercel, customer-web | `CNAME`, as Vercel shows |
| `admin.example.com` | Vercel, admin-web | `CNAME` |
| `vendor.example.com` | Vercel, vendor-web | `CNAME` |
| `service.example.com` | Vercel, service-operations-web | `CNAME` |
| `distribution.example.com` | Vercel, distribution-web | `CNAME` |
| `api.example.com` | Container host or load balancer | `CNAME` or `A` |

## Steps

1. Vercel: open each project, *Settings → Domains*, add the name, create the record it shows. Vercel issues the certificate.
2. API: add the name at the host, or let Caddy fetch the certificate on [your own server](backend.md#on-your-own-server).
3. Set the variables that contain addresses: `CORS_ORIGINS`, `PUBLIC_API_URL`, `WEB_CUSTOMER_URL` for the API; `API_ORIGIN` and `NEXT_PUBLIC_*` for the web apps; `EXPO_PUBLIC_API_URL` in `eas.json`. Rebuild web and mobile apps, because these values are built in.
4. Set the webhook address at the payment provider.
5. Add `CAA` records for the certificate authorities you use, and SPF, DKIM and DMARC for the domain that sends email.

## Check

```bash
curl -I https://www.example.com
```

```bash
curl https://api.example.com/health/ready
```

- Every name answers with HTTPS, and HTTP redirects.
- `https://www.example.com/api/v1/categories` returns categories: the forwarding works.
- After signing in, the browser shows a WebSocket to `api.example.com/ws` with status 101.

**HSTS.** The web apps tell browsers to use HTTPS for a year, for all names below them. Make sure that every subdomain has a certificate before going live.

**Cookies.** Each app has its own cookie on its own name. Leave `COOKIE_DOMAIN` empty: a cookie for the whole domain would let one app read the session of another.
