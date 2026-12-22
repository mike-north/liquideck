# Changesets

Every user-visible change to a published package needs a changeset. Run `pnpm changeset`
and pick `patch` or `minor`. Never pick `major`: every package stays in 0.x until the project owner
deliberately cuts 1.0, and the `no-1.0` workflow fails any pull request whose changesets
would bump a package to 1.0.0 or above.
