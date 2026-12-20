# Resources that older versions of this configuration created and that bootstrap.sh now owns. `removed` takes them out
# of the Terraform state without destroying them, so an existing deployment keeps them as they are; bootstrap.sh then
# manages them (it finds them by name). On a fresh project these blocks do nothing.
#
# Why: the deployer that runs this Terraform must not administer identities or touch the billing account. Creating
# service accounts needs project-wide Service Account Admin, and the budget needs a billing-account role.

removed {
  from = google_service_account.otp_vm
  lifecycle {
    destroy = false
  }
}

removed {
  from = google_service_account.web
  lifecycle {
    destroy = false
  }
}

removed {
  from = google_billing_budget.monthly
  lifecycle {
    destroy = false
  }
}
