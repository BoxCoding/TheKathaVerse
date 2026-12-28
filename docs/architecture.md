# Architecture

## Product scope

The owner workflow handles demo and production media. Both paths use versioned creative inputs, review gates, deterministic FFmpeg processing, and immutable artifact reports. Paid AI and YouTube actions are gated operations. Live account, media quality and deployment acceptance are recorded independently.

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

Local rendering has zero provider charges. Live quotes use a reviewed model and INR rate, scope and expiry. Reservations use one SQLite transaction across project, day, month and provider limits. Before an external call the worker writes the dispatch checkpoint. If the dispatch outcome is uncertain, the worker preserves the reservation and asks the owner to reconcile it. A confirmed Vertex operation is polled by its saved identifier.

## Data and authorization

The local schema stores project snapshots, scoped approvals, jobs, events, brand assets, owner research, provisional audit entries, and separate creative observations. Owner session tokens are random and stored as digests. The HTTP service validates loopback hosts, checks same-origin mutations, requires JSON, applies schema and payload limits, and avoids logging credentials. Uploaded brand files are limited to PNG and JPEG and are never passed to the local renderer. The server uses fixed FFmpeg argument lists and clip paths. Scope is local to one owner.

The backup command takes a SQLite snapshot, includes immutable committed media, verifies hashes, strips session and Google credentials and quarantines uncertain provider operations. Restore into a fresh data directory and review external connections before enabling paid or publishing work. OAuth credentials use AES-GCM with an instance key. State and PKCE are browser-bound. Optional signed media links bind download access to an exact recorded asset for five minutes.

## Hosted boundary

The checked-in GCP candidate uses a zonal disk on one Compute Engine VM. App and worker containers share that volume. Caddy handles TLS, the app enforces its canonical host and an owner password, and the workload IAM identity is limited to enabled provider and named secret permissions. Larger or multi-owner hosting requires a separate managed database and media-store design. See [Deployment](deployment.md).
