# infra/gcp: the OTP routing server on Google Cloud

Terraform for a private, Always Free `e2-micro` VM running OTP, an IAM-locked Cloud Run gateway in front of it, Workload
Identity Federation for Vercel, and a budget alert. Applied by `.github/workflows/infra.yml` (plan on a manual run,
apply on a published release); `bootstrap.sh` is the one-time setup run in Cloud Shell.

Setup, costs and operations: [docs/DEPLOY.md](../../docs/DEPLOY.md), "OTP on Google Cloud".

| File | What |
|---|---|
| `main.tf` | Network (no public ingress, Cloud NAT), VM, Cloud Run gateway, Vercel federation |
| `budget.tf` | Monthly budget alert on the billing account |
| `startup.sh.tftpl` | VM first-boot setup: swap, Docker, graph, `docker compose up otp`, monthly refresh timer |
| `bootstrap.sh` | One time, in Cloud Shell: state bucket, deployer service account, GitHub trust |
| `tests/` | Offline plan tests with a mocked provider: `terraform init -backend=false && terraform test` |
