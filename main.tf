# ============================================================================
# Petal Pop — Firebase provisioning for project petal-pop-3012 (asia-south1)
#
# Usage (from the repository root):
#   terraform init
#   terraform plan
#   terraform apply
#
# What this creates:
#   • Enables Firebase Management, Identity Toolkit, Firestore and Rules APIs
#   • Enables Anonymous Auth through Identity Platform (GCIP)
#   • Creates the (default) Firestore Native database in asia-south1
#   • Deploys the repository's real firestore.rules (owner-only writes,
#     public reads, no deletes) to the cloud.firestore release
#
# IMPORTANT — Identity Platform billing:
#   google_identity_platform_config upgrades the project to Identity Platform
#   (GCIP). Google requires the Blaze (pay-as-you-go) plan / an associated
#   billing account for that upgrade, and terraform destroy does NOT undo it.
#   If this project is still on Spark, enable Anonymous Auth manually in the
#   Firebase Console instead and apply only the Firestore + rules resources.
#
# Do NOT deploy open test-mode rules here. The pasted snippet with
# "allow read, write: if request.time < timestamp.date(...)" would make every
# player's document world-writable and expires on 2027-01-31. This config reads
# firestore.rules from the repo instead, so there is one source of truth.
# ============================================================================

terraform {
  required_version = ">= 1.5"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 5.0"
    }
  }
}

provider "google" {
  project = "petal-pop-3012"
}

locals {
  project_id = "petal-pop-3012"
  location   = "asia-south1"
}

# Enable required services.
resource "google_project_service" "services" {
  for_each = toset([
    "firebase.googleapis.com",
    "identitytoolkit.googleapis.com",
    "firestore.googleapis.com",
    "firebaserules.googleapis.com",
  ])

  project            = local.project_id
  service            = each.key
  disable_on_destroy = false
}

# 1. Enable Anonymous Auth (Firebase Authentication via Identity Platform).
resource "google_identity_platform_config" "default" {
  project = local.project_id

  sign_in {
    anonymous {
      enabled = true
    }
  }

  depends_on = [google_project_service.services]
}

# 2. Create the Firestore Native database.
#    If the (default) database already exists in this project, import it first:
#      terraform import google_firestore_database.default \
#        projects/petal-pop-3012/databases/(default)
resource "google_firestore_database" "default" {
  project     = local.project_id
  name        = "(default)"
  location_id = local.location
  type        = "FIRESTORE_NATIVE"

  depends_on = [google_project_service.services]
}

# 3. Apply the same firestore.rules that ships in this repository.
resource "google_firebaserules_ruleset" "firestore" {
  project = local.project_id

  source {
    files {
      name    = "firestore.rules"
      content = file("${path.module}/firestore.rules")
    }
  }

  depends_on = [google_project_service.services]
}

resource "google_firebaserules_release" "firestore" {
  project      = local.project_id
  name         = "cloud.firestore"
  ruleset_name = google_firebaserules_ruleset.firestore.name

  depends_on = [
    google_firestore_database.default,
    google_firebaserules_ruleset.firestore,
  ]
}
