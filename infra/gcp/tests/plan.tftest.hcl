# Offline plan check, no GCP access needed: terraform init -backend=false && terraform test
mock_provider "google" {
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
}

# The runtime accounts are made by bootstrap.sh; Terraform only reads them.
override_data {
  target = data.google_service_account.otp_vm
  values = {
    email = "otp-vm@just-transit-test.iam.gserviceaccount.com"
  }
}

override_data {
  target = data.google_service_account.web
  values = {
    email = "web-app@just-transit-test.iam.gserviceaccount.com"
  }
}

variables {
  project_id         = "just-transit-test"
  web_image          = "us-east1-docker.pkg.dev/just-transit-test/just-transit/web:abc123"
  web_allowed_emails = "me@example.com, friend@example.com"
}

run "vm_is_private_and_free_tier" {
  command = plan

  assert {
    condition     = length(google_compute_instance.otp.network_interface[0].access_config) == 0
    error_message = "The VM must not have a public IP."
  }

  assert {
    condition     = google_compute_instance.otp.machine_type == "e2-micro" && google_compute_instance.otp.boot_disk[0].initialize_params[0].type == "pd-standard"
    error_message = "Defaults must stay inside the Always Free tier."
  }

  assert {
    condition     = strcontains(google_compute_instance.otp.metadata["startup-script"], "OTP_HEAP='450m'") && strcontains(google_compute_instance.otp.metadata["startup-script"], "fallocate -l \"$${SWAP_GB}G\"")
    error_message = "The startup script must render the heap and keep shell variables intact."
  }

  assert {
    condition     = google_compute_firewall.otp_from_web.source_ranges == toset(["10.10.0.0/24"]) && google_compute_firewall.ssh_from_iap.source_ranges == toset(["35.235.240.0/20"])
    error_message = "Ingress must stay limited to the private subnet and IAP."
  }

  assert {
    condition     = one([for e in google_cloud_run_v2_service.web.template[0].containers[0].env : e.value if e.name == "OTP_URL"]) == "http://10.10.0.10:8080"
    error_message = "The web app must reach OTP at the VM's internal address."
  }

  assert {
    condition     = google_cloud_run_v2_service.web.template[0].vpc_access[0].egress == "PRIVATE_RANGES_ONLY"
    error_message = "The web app must reach the private subnet through Direct VPC egress."
  }

  assert {
    condition     = google_cloud_run_v2_service.web.iap_enabled && google_cloud_run_v2_service.web.invoker_iam_disabled != true
    error_message = "The web app must sit behind IAP, never open to everyone."
  }

  assert {
    condition     = nonsensitive(google_iap_web_cloud_run_service_iam_binding.web_users.members) == toset(["user:me@example.com", "user:friend@example.com"])
    error_message = "Exactly the allowed emails may open the app."
  }

  assert {
    condition     = google_cloud_run_v2_service_iam_member.iap_invoker.member == "serviceAccount:service-123456789012@gcp-sa-iap.iam.gserviceaccount.com"
    error_message = "Only the IAP service agent may invoke the web app."
  }

  assert {
    condition     = google_compute_instance.otp.service_account[0].email == "otp-vm@just-transit-test.iam.gserviceaccount.com" && google_cloud_run_v2_service.web.template[0].service_account == "web-app@just-transit-test.iam.gserviceaccount.com"
    error_message = "Each workload must run as its own runtime account from bootstrap.sh, never the default compute account."
  }

  assert {
    condition     = google_artifact_registry_repository.web.docker_config[0].immutable_tags
    error_message = "Image tags must be immutable."
  }
}

run "rejects_e2_micro_outside_free_regions" {
  command = plan

  variables {
    region = "southamerica-east1"
    zone   = "southamerica-east1-a"
  }

  expect_failures = [var.machine_type]
}

run "requires_an_allowed_email" {
  command = plan

  variables {
    web_allowed_emails = " , "
  }

  expect_failures = [var.web_allowed_emails]
}
