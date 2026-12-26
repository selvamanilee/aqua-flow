# Vercel: five web apps from one repository

Each web app is its own Vercel project with its own address, settings and rollback. For real business, the API, the worker and the database do **not** run on Vercel; see [Backend](backend.md). For a demo they can: [Demo on Vercel](vercel-demo.md).

| Project | Root directory | Address (example) |
| --- | --- | --- |
| `aquaflow-customer-web` | `apps/customer-web` | `www.example.com` |
| `aquaflow-admin-web` | `apps/admin-web` | `admin.example.com` |
| `aquaflow-vendor-web` | `apps/vendor-web` | `vendor.example.com` |
| `aquaflow-service-operations-web` | `apps/service-operations-web` | `service.example.com` |
| `aquaflow-distribution-web` | `apps/distribution-web` | `distribution.example.com` |

## How the monorepo is built

Each app has a `vercel.json`:

```json
{
  "framework": "nextjs",
  "installCommand": "cd ../.. && pnpm install --frozen-lockfile --filter aquaflow --filter @aquaflow/customer-web...",
  "buildCommand": "cd ../.. && pnpm exec turbo run build --filter=@aquaflow/customer-web",
  "regions": ["bom1"],
  "git": { "deploymentEnabled": false }
}
```

- Only the app and the packages it uses are installed and built.
- Functions run in Mumbai (`bom1`), close to people and to an API in the same region.
- Deployments from pushes are off. GitHub Actions deploys after the checks, and production waits for an approval ([CI/CD](ci-cd.md)). Without this, every push to the main branch would go live unchecked.

## Set up

1. **Create the projects.** Root directory as above, framework Next.js, Node.js 22. In the dashboard: *Add New → Project*. By CLI, once per app:

   ```bash
   vercel project add aquaflow-customer-web
   ```

   Then set the root directory under *Settings → Build and Deployment*. "Include files outside of the root directory" must stay on.

2. **Set the variables** of the [web apps](environment-variables.md#web-apps-vercel) for *Production* and *Preview* separately. Preview must point to a preview API, never to production.

3. **Protect previews.** Keep *Deployment Protection* on: consoles in preview are not for the public.

4. **Tell GitHub Actions** about the projects: `VERCEL_TOKEN`, `VERCEL_ORG_ID` and one project id per app, see [CI/CD](ci-cd.md#settings-in-github).

5. **First deployment.** Vercel makes the first deployment of a project a production deployment, even if a preview is requested. Let the *Release* workflow do it, after the API answers. Previews work from then on.

6. **Domains.** [Domains and DNS](domains-dns.md).

## How a request reaches the API

`next.config` forwards `/api/v1/*` of each app to `API_ORIGIN`. The browser sees one origin, so cookies are first-party. Realtime connects directly to `NEXT_PUBLIC_REALTIME_URL`, because Vercel does not forward WebSockets; the API's `CORS_ORIGINS` must list the web addresses for it.

The API sees a server of Vercel as the sender of these requests. Without more information all visitors would share one rate limit, and the audit log would show addresses of Vercel. Therefore `proxy.ts` in each app passes on the address of the visitor, and proves with `WEB_PROXY_KEY` that it is the web app. The API believes nobody else, and refuses a wrong key with `WEB_KEY_WRONG`, so a mistake shows up at the first request. Pages that Vercel renders for many people at once are not counted.

After the first release, sign in and look at your own address in the account under *Where you are signed in*.

## Check a build on your computer

```bash
vercel pull --environment=preview
```

```bash
vercel build
```

This is what the workflow does. All five apps have been built this way.

## Limits to know

- The Hobby plan is for personal, non-commercial use. A marketplace needs the Pro plan.
- Uploads pass through `proxy.ts` and the forwarding of `/api/v1`. After the first release, upload a document of 10 MB in a console once. If the host refuses it, the limit of the forwarding is the reason; phone apps talk to the API directly and are not affected.
- Product photos are scaled to 1,600 pixels and stored as WebP before the upload, so Vercel's paid image optimisation is not used.
