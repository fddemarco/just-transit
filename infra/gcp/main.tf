# Routing server (OTP) on a free e2-micro VM that accepts no traffic from the internet.
#
#   Vercel function ──(Google ID token, from Vercel's OIDC identity)──▶ Cloud Run gateway (IAM: only Vercel may invoke)
#                                                                         │ Direct VPC egress
#                                                                         ▼
#                                                       VM (no public IP) :8080, reachable only from the gateway subnet
#
# The VM reaches the internet (apt, Docker Hub, GitHub releases) through Cloud NAT, outbound only.

data "google_project" "this" {}

locals {
  services = [
    "compute.googleapis.com",
    "run.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "sts.googleapis.com",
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
  ip_cidr_range = "10.10.0.0/24" # the VM and the gateway's Direct VPC egress addresses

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
resource "google_compute_firewall" "otp_from_gateway" {
  name          = "just-transit-otp-from-gateway"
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

# ── Gateway: Cloud Run, invokable only by the Vercel service account ──────────────────────────────────────────────

resource "google_service_account" "gateway" {
  account_id   = "otp-gateway"
  display_name = "Just Transit Cloud Run gateway (no roles)"
  depends_on   = [google_project_service.this]
}

resource "google_cloud_run_v2_service" "gateway" {
  name                = "otp-gateway"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL" # reachable, but every request must carry an ID token allowed by IAM
  deletion_protection = false

  template {
    service_account                  = google_service_account.gateway.email
    timeout                          = "60s" # trips with stops take OTP up to ~20 s
    max_instance_request_concurrency = 20

    scaling {
      min_instance_count = 0 # scale to zero: free when idle; the proxy starts in ~1 s
      max_instance_count = 1
    }

    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = google_compute_network.main.id
        subnetwork = google_compute_subnetwork.main.id
        tags       = ["otp-gateway"]
      }
    }

    containers {
      image   = var.gateway_image
      command = ["caddy"]
      args = [
        "reverse-proxy",
        "--from", ":8080",
        "--to", "http://${google_compute_address.otp_internal.address}:${local.otp_port}",
      ]

      ports {
        container_port = 8080
      }

      resources {
        limits = {
          cpu    = "1"
          memory = "256Mi"
        }
        cpu_idle          = true # CPU only while handling requests: request-based billing
        startup_cpu_boost = true
      }
    }
  }

  depends_on = [google_project_service.this]
}

# ── Vercel identity: Workload Identity Federation with Vercel's OIDC tokens (no keys or secrets) ────────────────────

resource "google_iam_workload_identity_pool" "vercel" {
  workload_identity_pool_id = "vercel"
  display_name              = "Vercel"
  description               = "OIDC tokens of the Just Transit Vercel project"
  depends_on                = [google_project_service.this]
}

resource "google_iam_workload_identity_pool_provider" "vercel" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.vercel.workload_identity_pool_id
  workload_identity_pool_provider_id = "vercel"
  display_name                       = "Vercel"

  attribute_mapping = {
    "google.subject" = "assertion.sub" # owner:<team>:project:<project>:environment:<env>
  }
  # Reject tokens from any other Vercel project before IAM is even consulted.
  attribute_condition = "assertion.sub.startsWith('owner:${var.vercel_team_slug}:project:${var.vercel_project_name}:environment:')"

  oidc {
    issuer_uri        = "https://oidc.vercel.com/${var.vercel_team_slug}"
    allowed_audiences = ["https://vercel.com/${var.vercel_team_slug}"]
  }
}

resource "google_service_account" "vercel" {
  account_id   = "vercel-web"
  display_name = "Just Transit web app on Vercel"
  depends_on   = [google_project_service.this]
}

# Each allowed Vercel environment may mint ID tokens for this account (and nothing else)...
resource "google_service_account_iam_member" "vercel_id_tokens" {
  for_each           = toset(var.vercel_environments)
  service_account_id = google_service_account.vercel.name
  role               = "roles/iam.serviceAccountOpenIdTokenCreator"
  member             = "principal://iam.googleapis.com/${google_iam_workload_identity_pool.vercel.name}/subject/owner:${var.vercel_team_slug}:project:${var.vercel_project_name}:environment:${each.value}"
}

# ...and that account may only invoke the gateway.
resource "google_cloud_run_v2_service_iam_member" "vercel_invoker" {
  name     = google_cloud_run_v2_service.gateway.name
  location = google_cloud_run_v2_service.gateway.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.vercel.email}"
}
