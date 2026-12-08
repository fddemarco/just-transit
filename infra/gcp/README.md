# infra/gcp: Just Transit on Google Cloud

Terraform for the web app on Cloud Run, the routing server (OTP) on a private, Always Free `e2-micro` VM that only the
web app can reach, the image registry, and a budget alert. Applied by `.github/workflows/infra.yml` (dry run on a manual
run; build, push and apply on a published release); `bootstrap.sh` is the one-time setup run in Cloud Shell.

Setup, costs and operations: [docs/DEPLOY.md](../../docs/DEPLOY.md), "Deploy on Google Cloud".

| File | What |
|---|---|
| `main.tf` | Network (no public ingress, Cloud NAT), OTP VM, image registry, web app on Cloud Run |
| `budget.tf` | Monthly budget alert on the billing account |
| `startup.sh.tftpl` | VM first-boot setup: swap, Docker, graph, `docker compose up otp`, monthly refresh timer |
| `bootstrap.sh` | One time, in Cloud Shell: state bucket, deployer service account, GitHub trust |
| `iap-oauth.sh` | One time, in Cloud Shell after the first deploy: the Google sign-in client IAP uses |
| `tests/` | Offline plan tests with a mocked provider: `terraform init -backend=false && terraform test` |

The web app image is built from `apps/web/Dockerfile`.
