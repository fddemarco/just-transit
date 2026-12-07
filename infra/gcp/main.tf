# Just Transit on Google Cloud: the web app on Cloud Run, and the routing server (OTP) on a free e2-micro VM that
# accepts no traffic from the internet.
#
#   browser ──HTTPS + Google sign-in (IAP)──▶ Cloud Run "just-transit" (SvelteKit) ──Direct VPC egress──▶ VM :8080 (OTP)
#
# Only the Google accounts in var.web_allowed_emails get past IAP; everyone else is turned away by Google before the
# app runs.
# Only addresses in the private subnet (the VM and the web app's VPC egress) may reach OTP. The VM reaches the internet
# (apt, Docker Hub, GitHub releases) through Cloud NAT, outbound only.

data "google_project" "this" {}

locals {
  web_members = [for e in split(",", var.web_allowed_emails) : "user:${trimspace(e)}" if trimspace(e) != ""]
  services = [
    "compute.googleapis.com",
    "run.googleapis.com",
    "iam.googleapis.com",
    "artifactregistry.googleapis.com",
    "iap.googleapis.com",
    "oslogin.googleapis.com",
    "billingbudgets.googleapis.com",
  ]
  otp_port = 8080
  # Google's IAP TCP-forwarding range: SSH only through `gcloud compute ssh --tunnel-through-iap`.
  iap_range = "35.235.240.0/20"
}

resource "google_project_service" "this" {
  for_each           = toset(local.services)
  service            = each.value
  disable_on_destroy = false
}

# ── Network ─────────────────────────────────────────────────────────────────────────────────────────────────────────

resource "google_compute_network" "main" {
  name                    = "just-transit"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.this]
}

resource "google_compute_subnetwork" "main" {
  # checkov:skip=CKV_GCP_26:Flow logs add Cloud Logging cost for a one-user demo; all ingress is already denied.
  name          = "just-transit-${var.region}"
  network       = google_compute_network.main.id
  region        = var.region
  ip_cidr_range = "10.10.0.0/24" # the VM and the web app's Direct VPC egress addresses

  private_ip_google_access = true
}

# Outbound internet for the VM without giving it a public IP.
resource "google_compute_router" "main" {
  name    = "just-transit"
  network = google_compute_network.main.id
  region  = var.region
}

resource "google_compute_router_nat" "main" {
  name                               = "just-transit"
  router                             = google_compute_router.main.name
  region                             = var.region
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "ALL_SUBNETWORKS_ALL_IP_RANGES"

  log_config {
    enable = true
    filter = "ERRORS_ONLY"
  }
}

# VPC firewalls deny all ingress by default; these are the only two openings, both internal.
resource "google_compute_firewall" "otp_from_web" {
  name          = "just-transit-otp-from-web"
  network       = google_compute_network.main.id
  direction     = "INGRESS"
  source_ranges = [google_compute_subnetwork.main.ip_cidr_range]
  target_tags   = ["otp"]

  allow {
    protocol = "tcp"
    ports    = [tostring(local.otp_port)]
  }
}

resource "google_compute_firewall" "ssh_from_iap" {
  name          = "just-transit-ssh-from-iap"
  network       = google_compute_network.main.id
  direction     = "INGRESS"
  source_ranges = [local.iap_range]
  target_tags   = ["otp"]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# ── VM ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

# The VM needs no Google API access: it gets an identity with no roles instead of the over-privileged default one.
resource "google_service_account" "otp_vm" {
  account_id   = "otp-vm"
  display_name = "Just Transit OTP VM (no roles)"
  depends_on   = [google_project_service.this]
}

resource "google_compute_address" "otp_internal" {
  name         = "otp-internal"
  region       = var.region
  subnetwork   = google_compute_subnetwork.main.id
  address_type = "INTERNAL"
  address      = "10.10.0.10"
}

resource "google_compute_instance" "otp" {
  # checkov:skip=CKV_GCP_38:The disk holds only public data (code and the transit graph); Google-managed encryption.
  name         = "just-transit-otp"
  machine_type = var.machine_type
  zone         = var.zone
  tags         = ["otp"]

  allow_stopping_for_update = true

  boot_disk {
    initialize_params {
      image = var.image
      size  = var.disk_size_gb
      type  = "pd-standard" # the free tier covers standard disk, not balanced/SSD
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.main.id
    network_ip = google_compute_address.otp_internal.address
    # No access_config block: no public IP.
  }

  service_account {
    email  = google_service_account.otp_vm.email
    scopes = ["cloud-platform"] # access is decided by IAM, and this account has no roles
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  metadata = {
    enable-oslogin         = "TRUE" # SSH keys come from your Google identity, not from metadata
    block-project-ssh-keys = "TRUE"
    startup-script = templatefile("${path.module}/startup.sh.tftpl", {
      repo_url = var.repo_url
      git_ref  = var.git_ref
      otp_heap = var.otp_heap
      swap_gb  = var.swap_gb
    })
  }

  lifecycle {
    # A newer image in the family must not recreate the VM; recreate it on purpose with `terraform apply -replace`.
    ignore_changes = [boot_disk[0].initialize_params[0].image]
  }

  depends_on = [google_compute_router_nat.main]
}

# ── Web app: Cloud Run, public, reaching OTP over the VPC ───────────────────────────────────────────────────────────

# Images built by .github/workflows/infra.yml on a release, tagged with the commit SHA. Tags are immutable, so a tag
# always means the same image; only the newest few are kept (the free tier covers 0.5 GB).
resource "google_artifact_registry_repository" "web" {
  # checkov:skip=CKV_GCP_84:Images hold only the public web app; Google-managed encryption.
  repository_id = "just-transit"
  location      = var.region
  format        = "DOCKER"
  description   = "Just Transit web app images"

  docker_config {
    immutable_tags = true
  }

  cleanup_policy_dry_run = false
  cleanup_policies {
    id     = "keep-newest"
    action = "KEEP"
    most_recent_versions {
      keep_count = 3
    }
  }
  cleanup_policies {
    id     = "delete-older"
    action = "DELETE"
    condition {
      older_than = "0s"
    }
  }

  depends_on = [google_project_service.this]
}

# The web app needs no Google API access: an identity with no roles instead of the default compute account.
resource "google_service_account" "web" {
  account_id   = "web-app"
  display_name = "Just Transit web app on Cloud Run (no roles)"
  depends_on   = [google_project_service.this]
}

resource "google_cloud_run_v2_service" "web" {
  name                = "just-transit"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL" # reachable, but IAP admits only signed-in, allowed Google accounts
  iap_enabled         = true
  deletion_protection = false

  template {
    service_account                  = google_service_account.web.email
    timeout                          = "60s" # trips with stops take OTP up to ~20 s
    max_instance_request_concurrency = 40

    scaling {
      min_instance_count = 0 # scale to zero: free when idle; the first page after a pause takes ~1–2 s more
      max_instance_count = var.web_max_instances
    }

    vpc_access {
      egress = "PRIVATE_RANGES_ONLY" # OTP over the VPC; everything else (geocoding, safety grid) directly
      network_interfaces {
        network    = google_compute_network.main.id
        subnetwork = google_compute_subnetwork.main.id
      }
    }

    containers {
      image = var.web_image

      ports {
        container_port = 8080
      }

      env {
        name  = "OTP_URL"
        value = "http://${google_compute_address.otp_internal.address}:${local.otp_port}"
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true # CPU only while handling requests: request-based billing
        startup_cpu_boost = true
      }

      startup_probe {
        tcp_socket {
          port = 8080
        }
      }
    }
  }

  depends_on = [google_project_service.this]
}

# IAP checks the visitor's Google account, then calls the service as its own service agent.
resource "google_cloud_run_v2_service_iam_member" "iap_invoker" {
  name     = google_cloud_run_v2_service.web.name
  location = google_cloud_run_v2_service.web.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:service-${data.google_project.this.number}@gcp-sa-iap.iam.gserviceaccount.com"
}

# Who may open the app. Authoritative: anyone not in the list loses access on the next apply.
resource "google_iap_web_cloud_run_service_iam_binding" "web_users" {
  cloud_run_service_name = google_cloud_run_v2_service.web.name
  location               = google_cloud_run_v2_service.web.location
  role                   = "roles/iap.httpsResourceAccessor"
  members                = local.web_members
}
