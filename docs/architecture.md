# Architecture

## Product scope

The local workspace supports one owner taking an original film through direction, script, cast, storyboard, and preview. The initial target is a labeled, exportable storyboard pilot. Live cinematography, cloud deployment, OAuth, publishing, and authorized analytics are separate acceptance milestones.

## ADR 001 — Local TypeScript control plane

Use React with Vite, a typed Node HTTP API, SQLite WAL storage, and a separate FFmpeg worker. The master brief permits equivalent tooling. One language and an embedded database keep the local P0 workflow reproducible. Production deployment requires managed storage and identity, tenant-scoped objects, TLS, backups and restore drills, and audited secret handling. The local password flow is for loopback access.

```mermaid
flowchart LR
  UI[Studio UI] --> API[Typed HTTP API]
  API --> DB[(SQLite WAL)]
  DB --> Worker[Leased media worker]
  Worker --> FFmpeg[FFmpeg and FFprobe]
  FFmpeg --> Files[Versioned demo files]
  Files --> API
  DB --> SSE[Job state stream]
  SSE --> UI
```

## Versioning and queue

Each edit writes an immutable revision and a workflow event in the same transaction. Direction, script, cast, storyboard, and final review scopes have distinct hashes. A changed scope revokes its prior approval. Cast details stay reusable when a story decision changes. The render request requires the four current preview approvals and deduplicates against an input checksum. The checksum includes the exact metadata exported with the render bundle.

Render attempts use atomic SQLite claims and expiring leases. Their outputs are written in separate attempt directories. Only the currently leased attempt can publish a result to the database. Cancel and retry are persisted. A restart recovers an expired lease within the three-attempt limit. Media links resolve only checked, accepted outputs and support byte ranges for playback.

Demo costs are integer zero minor units. A configured INR ceiling scopes storyboard approval. Commercial quotes, reserves, settlement, and cross-project spending are unavailable. They require a provider registry with verified costs, transactional reservations, and provider-side reconcilers.

## Data and authorization

The local schema stores project snapshots, scoped approvals, jobs, events, brand assets, owner research, provisional audit entries, and separate creative observations. Owner session tokens are random and stored as digests. The HTTP service validates loopback hosts, checks same-origin mutations, requires JSON, applies schema and payload limits, and avoids logging credentials. Uploaded brand files are limited to PNG and JPEG and are never passed to the local renderer. The server uses fixed FFmpeg argument lists and clip paths. Scope is local to one owner.

To make a local offline backup, stop the API and worker and copy the entire `KV_DATA_DIR` directory to owner-controlled storage. Restore into an empty directory and start both processes on that directory. Confirm project revisions, approvals, and file checksums before use. The app does not provide a managed backup service.

## Remaining deployment work

- Harden session and asset storage, isolate tenants, and implement TLS, quotas, per-owner rate limiting, validated webhooks, signed object storage, and cloud recovery.
- Move production schema changes to versioned migrations. Add monitoring, observability, and infrastructure plans after selecting the deployment target.
- Implement provider credentials, verification, and rights in a private environment. Run live smoke tests on approved assets and budgets.
- Add read-only YouTube OAuth and authorized reporting. Validate private resumable upload separately before implementing any public release.
