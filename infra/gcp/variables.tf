variable "project_id" {
  description = "GCP project ID that hosts the routing server."
  type        = string
}

variable "billing_account" {
  description = "Billing account ID (XXXXXX-XXXXXX-XXXXXX) the project is linked to. Used only for the budget alert."
  type        = string
  sensitive   = true # kept out of plan output, which is public in a public repository's run summaries
}

variable "region" {
  description = "Region. The Always Free e2-micro is only free in us-west1, us-central1 and us-east1. us-east1 has the lowest latency to Buenos Aires of the three."
  type        = string
  default     = "us-east1"
}

variable "zone" {
  description = "Zone for the VM, inside var.region."
  type        = string
  default     = "us-east1-b"
}

variable "machine_type" {
  description = "VM machine type. e2-micro (1 GB) is Always Free; e2-small (2 GB) is faster, costs ~US$12/month and runs without swap."
  type        = string
  default     = "e2-micro"

  validation {
    # Stay inside the free tier unless the machine type is changed on purpose.
    condition     = var.machine_type != "e2-micro" || contains(["us-west1", "us-central1", "us-east1"], var.region)
    error_message = "The free e2-micro is only free in us-west1, us-central1 or us-east1."
  }
}

variable "disk_size_gb" {
  description = "Boot disk size. The free tier covers 30 GB of standard persistent disk."
  type        = number
  default     = 30
}

variable "image" {
  description = "Boot image (family). Debian is what download-graph.sh and the startup script are tested on."
  type        = string
  default     = "debian-cloud/debian-13"
}

variable "otp_heap" {
  description = "Java heap for OTP. 450m on a 1 GB VM (with swap), 512m (the compose default) or more on 2 GB+."
  type        = string
  default     = "450m"
}

variable "swap_gb" {
  description = "Swap file size in GB. Needed on a 1 GB VM so the kernel doesn't kill OTP; 0 disables it."
  type        = number
  default     = 2
}

variable "repo_url" {
  description = "Git repository the VM clones to get compose.yaml and the graph scripts. The graph is downloaded from this repo's releases."
  type        = string
  default     = "https://github.com/fddemarco/just-transit"
}

variable "git_ref" {
  description = "Branch or tag the VM checks out."
  type        = string
  default     = "main"
}

variable "web_image" {
  description = "Web app image (Artifact Registry, tagged with the commit SHA). Set by the infra workflow."
  type        = string
}

variable "web_allowed_emails" {
  description = "Comma-separated Google accounts allowed to open the web app, e.g. \"you@gmail.com,friend@gmail.com\"."
  type        = string
  sensitive   = true # kept out of plan output, which is public in a public repository's run summaries

  validation {
    condition     = length([for e in split(",", var.web_allowed_emails) : e if can(regex("^[^@,\\s]+@[^@,\\s]+$", trimspace(e)))]) > 0 && alltrue([for e in split(",", var.web_allowed_emails) : trimspace(e) == "" || can(regex("^[^@,\\s]+@[^@,\\s]+$", trimspace(e)))])
    error_message = "web_allowed_emails must hold at least one email, separated by commas (repository variable WEB_ALLOWED_EMAILS)."
  }
}

variable "web_max_instances" {
  description = "Upper bound on web app instances: caps cost if the site gets a burst of traffic."
  type        = number
  default     = 2
}

variable "budget_amount_usd" {
  description = "Monthly budget. Alerts at 50%, 90% and 100% of it, counting usage paid with free-trial credits too."
  type        = number
  default     = 10
}
