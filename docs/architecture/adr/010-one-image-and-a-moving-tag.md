# 010 One image; production runs what the `production` tag points to

**Status:** accepted

**Decision.** `infrastructure/podman/Containerfile` builds a small runtime image without build tools and package managers, and a separate image that applies migrations. Images are tagged with the commit. A release moves the tag `production` to a commit and tells the host to pull. A rollback moves it back. Each image knows its commit, and `/health/live` returns it, so the pipeline can wait until the right version answers.

Locally, SeaweedFS stands in for object storage because it is small and speaks the S3 protocol.

**Consequences.** The host only needs to pull one tag, which every container platform and `podman auto-update` can do. Database changes must fit the previous version too, see [Rollback](../../deployment/rollback.md).
