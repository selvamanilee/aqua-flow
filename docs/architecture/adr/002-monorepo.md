# 002 One repository with small packages

**Status:** accepted

**Context.** Seven apps show the same prices, statuses and forms.

**Decision.** pnpm workspaces with Turborepo. Rules that must be identical everywhere live in packages without framework code (`types`, `validation`, `shared`, `cache`). `ui` serves the web apps. A package beyond the requested layout, `mobile`, serves the two phone apps: `ui` renders to the browser, so shared native code needs its own home. Without it, encryption and offline work would exist twice.

**Consequences.** A change to a rule reaches all apps in one commit, and the type checker shows what breaks. Native tools need extra configuration to find packages in the workspace root.
