output "web_url" {
  description = "The web app."
  value       = google_cloud_run_v2_service.web.uri
}

output "image_repository" {
  description = "Where the infra workflow pushes web app images."
  value       = "${google_artifact_registry_repository.web.location}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.web.repository_id}"
}

output "ssh" {
  description = "Open a shell on the VM (through IAP; the VM has no public IP)."
  value       = "gcloud compute ssh ${google_compute_instance.otp.name} --zone ${var.zone} --tunnel-through-iap --project ${var.project_id}"
}
