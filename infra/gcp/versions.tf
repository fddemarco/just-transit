terraform {
  # 1.9+ for variable validations that refer to other variables.
  required_version = ">= 1.9"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }

  # Remote state in a GCS bucket you create once (see docs/DEPLOY.md). The bucket name is passed at init time:
  #   terraform init -backend-config=backend.hcl
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone

  default_labels = {
    app        = "just-transit"
    managed-by = "terraform"
  }
}
