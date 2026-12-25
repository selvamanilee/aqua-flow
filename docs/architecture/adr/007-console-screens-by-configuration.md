# 007 Console screens described by configuration

**Status:** accepted

**Context.** Four consoles hold more than a hundred lists, detail pages and forms. Written by hand, each would solve loading, empty, error, filter, export and permission states slightly differently.

**Decision.** `packages/ui/src/screens` describes each resource: columns, filters, facts, actions, form fields. One set of components renders them. A catch-all route in each app looks up the screen by its path. Actions carry the permission and the statuses in which they are offered. Forms validate with the same Zod schema as the API. Unusual screens (a plan board, a receipt, a dashboard) are ordinary components in the same registry.

**Consequences.** A screen can move between apps without code changes, and an improvement reaches all of them. The type checker does not see a wrong path in a configuration, so a crawl opens the pages for every role.
