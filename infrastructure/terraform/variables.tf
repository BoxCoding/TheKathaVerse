variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "us-central1"
}

variable "zone" {
  type    = string
  default = "us-central1-a"
}

variable "name" {
  type    = string
  default = "kathaverse-studio"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,20}$", var.name))
    error_message = "Provide a distinct DNS-compatible deployment name."
  }
}

variable "machine_type" {
  type    = string
  default = "e2-standard-4"
}

variable "data_disk_gb" {
  type    = number
  default = 60
}

variable "runtime_secret_ids" {
  type        = set(string)
  description = "IDs of existing secrets accessible to this deployment identity."
  default     = []
}

variable "enable_vertex_access" {
  type    = bool
  default = false
}
