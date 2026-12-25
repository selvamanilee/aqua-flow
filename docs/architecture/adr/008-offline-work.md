# 008 Offline work through an allow-list and ids chosen on the phone

**Status:** accepted

**Context.** Technicians work in cellars. A visit consists of steps that build on each other: start, diagnosis, work order, parts, photos, completion.

**Decision.**

- Only actions on a short allow-list may wait on the device. Orders, payments, payouts, bookings and prices are not on it.
- The phone chooses the id of records it creates (visit, work order), so later steps can refer to them before the server has seen anything. The server accepts such an id only once and only for the technician who owns the job.
- Actions are sent strictly in order, each with the idempotency key from the moment it was recorded.
- Waiting work is shown as *waiting*, never as done. A handover code is checked by the server only.

**Consequences.** The server must accept steps that happened earlier and reject those that no longer fit. A rejected step stops being retried and asks the person.
