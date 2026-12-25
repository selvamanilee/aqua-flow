# 001 One modular monolith instead of services

**Status:** accepted

**Context.** One delivery touches order, stock, jars, tax, ledger, partner fee, warranty and messages. All of it must be right together. The team that will run AquaFlow is small.

**Decision.** One NestJS application with one module file per business area. API and worker are the same build, started in two ways. Modules call each other's service methods inside one database transaction, or publish an outbox event when a step may follow later.

**Consequences.** No distributed transactions, one deployment, simple debugging. The price: all modules scale together, and discipline replaces network borders. If one area must be split off later, its outbox events and its own tables are the seam.

**Rejected.** Services per domain: they would need sagas for money and stock from the first day.
