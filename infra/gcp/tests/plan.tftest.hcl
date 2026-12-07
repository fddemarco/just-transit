# Offline plan check, no GCP access needed: terraform init -backend=false && terraform test
mock_provider "google" {
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
}

variables {
  project_id       = "just-transit-test"
  billing_account  = "000000-000000-000000"
  vercel_team_slug = "acme"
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
    condition     = google_compute_firewall.otp_from_gateway.source_ranges == toset(["10.10.0.0/24"]) && google_compute_firewall.ssh_from_iap.source_ranges == toset(["35.235.240.0/20"])
    error_message = "Ingress must stay limited to the gateway subnet and IAP."
  }

  assert {
    condition     = google_iam_workload_identity_pool_provider.vercel.attribute_condition == "assertion.sub.startsWith('owner:acme:project:just-transit:environment:')"
    error_message = "Only the Vercel project may federate."
  }

  assert {
    condition     = google_cloud_run_v2_service.gateway.template[0].containers[0].args[4] == "http://10.10.0.10:8080"
    error_message = "The gateway must proxy to the VM's internal address."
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
