# Deployment and recovery

## Local containers

Run `docker compose up --build` with Docker Compose v2.24 or later and visit [Studio on loopback](http://127.0.0.1:4173). The app and worker share a named volume. The application also runs directly with `npm run dev`. Set the same media tools, encryption configuration and provider policy paths in both processes.

## Hosted candidate

The GCP Terraform configuration provisions one owner workspace per Compute Engine deployment. SQLite uses a zonal Persistent Disk for both processes on the same host. The disk is mounted as a local filesystem. The design avoids running SQLite WAL on a cross-host network filesystem. Use separate DNS names, data disks, service accounts, encryption keys and credentials for dev, staging and production.

1. Use the approved GCP project, region and zone. Enable Compute Engine and the APIs needed for the selected configuration. Review `terraform plan` and actual costs in the authorized account before applying. The repository includes template validation; an account-specific plan and deployment require credentials and budget authorization.
2. Prepare the attached disk under `/srv/kathaverse` and verify the storage mount before putting files there. Create `/srv/kathaverse/data` with the container user's UID 1000, and verify ownership and backup space. Use OS Login and IAP for SSH access.
3. Install Docker, assign the public address to the approved DNS name, and place the canonical HTTPS URL in `KV_PUBLIC_ORIGIN`. Set `KV_STUDIO_DOMAIN` to its hostname. Store owner and provider credentials in Secret Manager or a permission-restricted runtime environment. For API use, grant the attached service account only the required Vertex project and named secret access. Leave the paid and publishing settings disabled during the initial rollout.
4. Run `docker compose -f docker-compose.yml -f infrastructure/docker/compose.hosted.yml up -d --build` after configuration. Verify Caddy TLS, owner login, the internal media health check, disk mounts, and app/worker service logs.
5. Use a staging project first. Rehearse one local render, a worker restart and a backup restore. Verify channel OAuth and provider permissions separately before enabling writes or generation. Record independent approval for any real platform action.

The template does not include a shared multi-tenant control plane or managed database migration. Cloud Run would require a separately designed database and object-store migration. See [zonal Persistent Disk](https://cloud.google.com/compute/docs/disks/add-persistent-disk) and [IAP TCP forwarding](https://cloud.google.com/iap/docs/using-tcp-forwarding).

## Recovery and monitoring

- Run `KV_DATA_DIR=/path/to/studio npm run backup -- create /secure/new-backup-dir`. The command snapshots SQLite and checksums the committed source media and render artifacts. It removes session credentials from the backup and quarantines unconfirmed external jobs.
- Run `npm run backup -- verify /secure/backup-dir`. Then copy the verified backup into a fresh data directory, reconnect account credentials, and confirm the expected project, selected media and approved outputs before switching traffic.
- To roll back a database migration, stop both processes and restore a verified pre-migration copy under the previous version. Keep the upgraded copy and all approved media until the incident is resolved.
- Alert on API health, disk utilization, render queue latency, worker process restarts and jobs marked for financial or platform reconciliation. Use the Studio event trail to inspect workflow outcomes. Treat unexpected payment or publishing messages as a reason to disable external execution and reconcile records with the provider.
