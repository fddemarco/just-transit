output "vercel_env" {
  description = "Environment variables for the Vercel project (Production and Preview)."
  value = {
    OTP_URL                        = google_cloud_run_v2_service.gateway.uri
    GCP_WORKLOAD_IDENTITY_PROVIDER = google_iam_workload_identity_pool_provider.vercel.name
    GCP_SERVICE_ACCOUNT_EMAIL      = google_service_account.vercel.email
  }
}

output "ssh" {
  description = "Open a shell on the VM (through IAP; the VM has no public IP)."
  value       = "gcloud compute ssh ${google_compute_instance.otp.name} --zone ${var.zone} --tunnel-through-iap --project ${var.project_id}"
}

output "startup_log" {
  description = "Follow the first-boot setup (Docker, swap, graph download, OTP start)."
  value       = "gcloud compute instances get-serial-port-output ${google_compute_instance.otp.name} --zone ${var.zone} --project ${var.project_id} | grep startup-script"
}
