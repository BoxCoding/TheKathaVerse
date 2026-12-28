# Implementation ledger

| Task | Status | Files and validation |
|---|---|---|
| KV-001 Workspace and architecture | Complete locally | README, architecture ADR, API schema, 35-role matrix |
| KV-002 Creative pilot | Complete for deterministic demo | Original slate, pilot snapshot, three hook windows, screenplay and alternatives. Validated by contract, timeline, and scope tests. |
| KV-003 Persistence and approvals | Complete for single-owner demo | SQLite revisions, scope hashes, protected routes, immutable snapshots, and local audit events. Tested stale versions, role gates, sessions, and rejection of unavailable external mutations. |
| KV-004 Asynchronous media | Complete for storyboard demo | Local worker, leases, cancellation, bounded retries, FFmpeg export and FFprobe verification. Media test verifies 1080×1920, 60 seconds, AAC, captions, and artifact hashes. |
| KV-005 Studio UI | Functional local slice | 17 workspace modules and a provisional legacy worksheet. Browser test exercises project creation, version persistence, all preview gates, render, byte-range playback access, export, and mobile navigation. |
| KV-006 Live film production | Pending | Requires approved provider capabilities, licensed references, spending authorization, and human evaluation of actual media. |
| KV-007 YouTube and reporting | Manual handoff available | OAuth, account read, restricted analytics, resumable private upload and release authorization are pending. |
| KV-008 Production operations | Local checks and CI definition | Managed database migration, object storage, encrypted credentials, deployment, and monitoring are pending. |

No paid provider calls occurred. Local preview cost accounts only for provider spend. Reproduce fixture outputs with `KV_MEDIA_TEST_DIR=.kathaverse/verification npm run test:media`.
