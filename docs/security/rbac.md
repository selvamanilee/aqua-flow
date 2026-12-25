# Roles and permissions

Access depends on *permissions* such as `orders.fulfil`. A *role* is a named set of them. The complete table is generated from the code: [role and permission matrix](rbac-matrix.md).

## Roles

| Group | Roles | Works for |
| --- | --- | --- |
| Platform (7) | Super Admin, Operations Admin, Finance Admin, Compliance Admin, Support Admin, Service Manager, Distribution Manager | AquaFlow, across all businesses |
| Business (9) | Manufacturer, Water Company, Distributor, Wholesaler, Retailer, Small Seller, RO Service Provider, Branch Manager, Warehouse Manager | One business |
| Operational (4) | RO Technician, Delivery Partner, Driver, Fleet Manager | One business |
| Customer (2) | Individual Customer, Corporate Customer | Themselves |

## How it works

- A business role is valid only together with a business. The same person can be a warehouse manager in one and a driver in another.
- The owner of a business receives the role of its type when registering. It includes everything the business can do.
- **Nobody can give more than they have.** Owners invite staff with roles whose permissions are part of their own. Platform permissions can never be given to a business.
- A business that is not active yet can only complete its registration, prepare products and ask for help.
- Technicians and riders hold a single work permission. They see their own jobs, not the business.
- Super admins can change the permissions of a role. The next request uses the change. The role of the super admin itself always keeps everything.

## Separation of duties

| Step | Rule |
| --- | --- |
| Payout | The person who created the statement cannot approve it. Sending it needs a separate permission |
| Registration | Documents, bank account and business are approved by the platform, never by the applicant |
| Batch release | Measured values decide. A person cannot release a batch that fails a mandatory test |
| Technician bank account | Verified by the platform before the first payout |

## In the apps

The apps hide what a person may not do. That is convenience only: the API decides on every request, and the tests call it directly without an app.

## Adding a permission

1. Add it to `packages/types/src/permissions.ts` with a description and to the roles that need it.
2. Declare it on the route: `@Route({ can: ['new.permission'] })`.
3. Run `pnpm docs:generate`. The next release adds it to the database; roles changed by an administrator keep their settings, so tell them about it.
