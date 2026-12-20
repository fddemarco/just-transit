# infra/gcp: Just Transit on Google Cloud

Terraform for the web app on Cloud Run, the routing server (OTP) on a private, Always Free `e2-micro` VM that only the
web app can reach, and the image registry. It never manages identities, IAM outside its own resources, billing or
secrets: `bootstrap.sh` does (docs/DEPLOY.md, "The deployer's permissions"). Applied by `.github/workflows/infra.yml` (dry run on a manual
run; build, push and apply on a published release); `bootstrap.sh` is the one-time setup run in Cloud Shell.

Setup, costs and operations: [docs/DEPLOY.md](../../docs/DEPLOY.md), "Deploy on Google Cloud".

| File | What |
|---|---|
| `main.tf` | Network (no public ingress, Cloud NAT), OTP VM, image registry, web app on Cloud Run |
| `handover.tf` | Takes the service accounts and budget that older versions created out of the state, without deleting them |
| `startup.sh.tftpl` | VM first-boot setup: swap, Docker, graph, `docker compose up otp`, monthly refresh timer |
| `bootstrap.sh` | In Cloud Shell, by you: state bucket, service accounts and every IAM grant, budget alert, GitHub trust, audit logs. Re-run to reconcile |
| `iap-oauth.sh` | One time, in Cloud Shell after the first deploy: the Google sign-in client IAP uses |
| `tests/` | Offline plan tests with a mocked provider: `terraform init -backend=false && terraform test` |

The web app image is built from `apps/web/Dockerfile`.
