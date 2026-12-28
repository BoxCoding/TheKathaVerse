terraform {
  required_version = ">= 1.6.0"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

resource "google_compute_network" "studio" {
  name                    = "${var.name}-network"
  auto_create_subnetworks = false
}

resource "google_compute_subnetwork" "studio" {
  name          = "${var.name}-subnet"
  region        = var.region
  ip_cidr_range = "10.90.0.0/24"
  network       = google_compute_network.studio.id
}

resource "google_service_account" "studio" {
  account_id   = "${var.name}-app"
  display_name = "KathaVerse Studio workload"
}

resource "google_project_iam_member" "vertex" {
  count   = var.enable_vertex_access ? 1 : 0
  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.studio.email}"
}

resource "google_secret_manager_secret_iam_member" "studio" {
  for_each  = var.runtime_secret_ids
  project   = var.project_id
  secret_id = each.key
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.studio.email}"
}

resource "google_compute_address" "studio" {
  name   = "${var.name}-public-ip"
  region = var.region
}

resource "google_compute_firewall" "https" {
  name                    = "${var.name}-https"
  network                 = google_compute_network.studio.name
  direction               = "INGRESS"
  source_ranges           = ["0.0.0.0/0"]
  target_service_accounts = [google_service_account.studio.email]

  allow {
    protocol = "tcp"
    ports    = ["80", "443"]
  }
}

resource "google_compute_firewall" "iap" {
  name                    = "${var.name}-iap"
  network                 = google_compute_network.studio.name
  source_ranges           = ["35.235.240.0/20"]
  target_service_accounts = [google_service_account.studio.email]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

resource "google_compute_disk" "data" {
  name = "${var.name}-data"
  type = "pd-balanced"
  zone = var.zone
  size = var.data_disk_gb
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_instance" "studio" {
  name                = var.name
  zone                = var.zone
  machine_type        = var.machine_type
  deletion_protection = true

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
      size  = 20
    }
  }

  attached_disk {
    source      = google_compute_disk.data.id
    device_name = "studio-data"
  }

  network_interface {
    subnetwork = google_compute_subnetwork.studio.id
    access_config {
      nat_ip = google_compute_address.studio.address
    }
  }

  service_account {
    email  = google_service_account.studio.email
    scopes = ["https://www.googleapis.com/auth/cloud-platform"]
  }

  metadata = {
    enable-oslogin         = "TRUE"
    block-project-ssh-keys = "TRUE"
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }
}

output "studio_ip" {
  value = google_compute_address.studio.address
}

output "data_disk" {
  value = google_compute_disk.data.name
}
