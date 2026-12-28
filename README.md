# KathaVerse AI Studio

KathaVerse is a local, single-owner film production workspace. The first vertical slice follows the original **Kal Se Aaya Phone** pilot from brief and three connected hooks through a shot plan, approval gates, a playable storyboard render, and an export bundle.

## Run locally

Install Node.js 24.14 or later, FFmpeg with libx264 and drawtext, FFprobe, `tar`, and a TrueType font. The renderer detects Arial on macOS and DejaVu Sans on Linux. The editing workspace also runs when the media tools are unavailable.

```sh
npm ci
npm run dev
```

Open [KathaVerse Studio](http://127.0.0.1:4173). The development command starts the web service and the worker. For a built client, run `npm run build`, then run `npm start` and `npm run worker` in separate terminals. Both processes must share `KV_DATA_DIR`. Use the environment variables in [.env.example](.env.example) with your shell or workspace `.env` file. The server binds to loopback. Set `KV_OWNER_PASSWORD` to require an owner password for local access.

## Produce the pilot preview

1. Open **Writers’ Room** and approve the production direction.
2. Compare alternatives in **Three-Hook Lab** and approve the script.
3. Review the two fictional profiles in **Virtual Actor Studio** and approve the cast.
4. Open **Storyboard Studio**, review the shot order and timing, and approve the storyboard and budget.
5. In **Film Editor**, choose **Render preview**. Open playback and English captions, then download the MP4 or full export bundle.

The bundle contains the demo MP4, SRT and VTT captions, audio stems, screenplay, storyboard, shot plan and take inputs, three storyboard thumbnail options, a publishing draft, and a manifest with checksums, FFprobe evidence, provenance, and provider cost. Every preview is labeled **DEMO — storyboard/placeholder render**. The stems contain ambience and audible timing cues. Cast voices, actor footage, and lip sync require live production.

The owner can save research sources, edit brand assets, and review the 21 provisional legacy worksheet entries. The worksheet records owner decisions against exact video IDs. Paid providers and YouTube writes are disabled in the default configuration.

## Checks

```sh
npm run check
npm run build
npm test
npm run test:media
npm run test:browser
```

The browser test requires a Chrome or Chromium installation and the built client. Set `KV_CHROME_EXECUTABLE` if the test does not find the installed browser. Media and browser tests use isolated fixture workspaces and local rendering. For a retained test preview, use `KV_MEDIA_TEST_DIR=.kathaverse/verification npm run test:media`. The OpenAPI description is available at `GET /api/openapi.json` after local sign-in.

See [architecture and deployment boundaries](docs/architecture.md), the [35-role implementation matrix](docs/agents.md), the [pilot and policy review](docs/pilot.md), and the [implementation ledger](IMPLEMENTATION_LEDGER.md).

## Production media, paid routes, and YouTube

Use the Cast, Generation and Audio studios to import authorized media or request a reviewed provider quote. The Film Editor can assemble selected takes and real dialogue. Quality Control binds the creator's final approval to the exact production artifact. The storyboard pilot remains available independently.

In Video Generation, import a **Shot first frame** for any shot that needs a composed opening image. Select that exact asset before requesting a quote. The shot list shows both edit duration and the planned provider clip length, with longer shots marked for splitting.

[Live operations](docs/live-operations.md) describes budget approval, provider credentials, Google OAuth, exact-channel checks, private upload, separate release authorization and live acceptance. [Privacy and terms](docs/privacy-and-terms.md) explains account data and revocation. [Deployment and recovery](docs/deployment.md) describes Docker, the single-owner GCP Terraform template and verified backup commands. The original [master prompt](docs/KathaVerse_AI_Studio_V3_Final_Master_Prompt.md) is included verbatim.
