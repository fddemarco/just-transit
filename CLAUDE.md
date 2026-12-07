# Rules for this repository

## CI/CD workflows (`.github/workflows/`)

- **Workflows never modify the repository.** No commits, pushes, branches or pull requests from a workflow. Anything a
  workflow produces (OTP graph, safety grid, data mirrors) is published as a **release asset**, and the app or the
  serving host downloads it, with a fallback when it is missing.
- **Durable actions run only on published releases** (plus `workflow_dispatch`, which is a dry run: build, never
  publish). Never on pushes or pull requests.
  The one exception is turning the deployment off: `infra.yml`'s manual `pause` and `clear-all` actions, which need the
  project ID typed as confirmation. Turning it back on is still a release. Rebuild only when the published output is missing or older than its
  refresh period (180 days unless the workflow says otherwise).
- Data releases (`otp-graph-*`, `data-mirror`, `safety-grid`) must not trigger the release workflows themselves.
