# Live production and publishing

The checked-in [master prompt](KathaVerse_AI_Studio_V3_Final_Master_Prompt.md) is the original project brief. [Implementation Ledger](../IMPLEMENTATION_LEDGER.md) records what has been exercised and what still needs production acceptance.

## Production media

1. Lock direction and script, then approve the fictional cast and storyboard. Attach an authorized PNG/JPEG reference to each cast member and select it.
2. In **Video Generation**, import an authorized MP4 take or request a reviewed Vertex quote. The shot list shows the edit runtime and the generation seconds for one take per eligible shot, including the source trim. An imported **Shot first frame** can be selected for its own shot. A selected cast image can also be used when its framing fits. Review the exact first frame, prompt, rate and quote before approving any charge. The assembler checks orientation, trim coverage, stream types and immutable media hashes.
3. In **Audio Studio**, import authorized dialogue and optional ambience, foley and score. File duration is measured after upload. Select each dialogue asset. The cut uses the measured speech length for the English captions. For a live voice audition, choose a supported synthetic voice and approve the exact provider quote.
4. In **Publishing Studio**, save the intended title, description and creator-reviewed audience, synthetic-media and paid-promotion decisions. In **Film Editor**, assemble the selected production media and review the exported cut. Source provenance, stills, captions, audio stems, shot data and FFprobe output travel with the production manifest.
5. In **Quality Control**, record performance, identity, timing, originality, consent and rights evidence. Resolve major and blocking issues before approving the exact final cut. A changed take, cast, storyboard, mix or metadata changes the approval target. Record unrepaired lip-sync issues as defects and use owner-approved off-screen coverage or replace the relevant take.

The checked-in pilot remains a storyboard. Live acceptance requires an auditioned performance, selected shots, actual voice and lip sync, reviewed captions, rights clearance and reconciled cost. On-screen physical continuity and speech quality require human playback review.

## Paid provider policy

The API and worker share the same configuration. Set `KV_PROVIDER_POLICY_FILE` to an owner-reviewed JSON file outside version control and enable `KV_ENABLE_PAID_PROVIDERS` after verifying account access and spend authority. OpenAI uses `OPENAI_API_KEY`. Vertex uses Application Default Credentials plus `KV_VERTEX_PROJECT` and `KV_VERTEX_REGION`. Keys stay on the server. See the required field names in [provider policy example](provider-policy.example.json).

Routes use INR minor units. Convert and record the quoted provider currency, conversion rate, conversion date and source in `fxRecord`. Record the documented terms and retention assumptions. For OpenAI, the unit is the worst-case charge for the bounded request, including input and output tokens, or the exact image or audio operation. Research must include its web-search charge. Vertex video uses the verified billed-second rate. Current costs vary with model, region, features and date. Use current quotes from [OpenAI pricing](https://openai.com/api/pricing/) and [Vertex AI pricing](https://cloud.google.com/vertex-ai/generative-ai/pricing). Model IDs in the example are placeholders for owner verification.

The workspace shows and reserves the approved maximum before dispatch. Project, day, month and provider ceilings are checked atomically. The UTC ledger counts unresolved charges and only replaces them with owner-reconciled invoice amounts. A lost dispatch remains in reconciliation. Vertex retries poll the same operation rather than creating a new take. Queued work can be cancelled before dispatch. Provider results wait for human review and media selection.

- Creative review and screenplay proposals use [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs).
- Research links are derived from actual tool citations from [OpenAI Web Search](https://developers.openai.com/api/docs/guides/tools-web-search).
- Still references and narration use the [OpenAI Image API](https://developers.openai.com/api/docs/guides/image-generation) and [OpenAI Speech API](https://developers.openai.com/api/docs/guides/text-to-speech).
- Veo runs use the documented [first-frame Vertex flow](https://docs.cloud.google.com/gemini/platform/models/video/generate-videos-from-an-image?hl=en). Use an approved adult fictional reference in the target aspect ratio. Record human continuity and quality evidence in the benchmark notebook.

## YouTube setup and approval gates

1. Enable YouTube Data API and YouTube Analytics API on the authorized Google Cloud project. Register the exact Studio origin plus `/api/youtube/oauth/callback` as an OAuth redirect URI. Set `KV_YOUTUBE_CLIENT_ID`, `KV_YOUTUBE_CLIENT_SECRET`, and `KV_TOKEN_KEY`. Use a securely generated, 32-byte base64 value for the token key. Application Default Credentials for Vertex are independent of channel authorization.
2. Connect the read-reporting lane and confirm the exact channel ID. The read lane uses read-only YouTube and Analytics scopes. Owned video results are attributed to YouTube and linked to provisional worksheet rows by exact video ID. Analytics renders returned metrics and rows. The service does not cache analytics to feed a creative model or infer eligibility.
3. Only when the owner is ready, set `KV_ENABLE_YOUTUBE_WRITES=1`, connect the write lane separately, and confirm its exact channel ID. To upload, select an owner-approved production cut and explicitly authorize its private upload scope. The upload uses a resumable session, suppresses subscriber notifications at upload time and verifies the returned video belongs to the exact channel and is private.
4. After processing, preview and authorize captions, a supported thumbnail, or a distinct visibility and schedule change. Scheduling requires an explicit UTC offset. Synthetic and paid-promotion write echoes may be unavailable. Review remaining disclosure and processing details in Studio. If a platform action is marked uncertain, check its exact video ID and outcome in Studio before taking another action.
5. Disconnect from the workspace to remove local credentials and attempt Google revocation. Review the Google account's app permissions if revocation could not be confirmed.

The first private upload, a channel visibility change, and any paid pilot generation are separate actions requiring explicit authorization. The software tests use local fixtures and a deterministic transport. A workspace checkbox does not certify eligibility, commercial clearance or account permissions.

Official API behavior reviewed 28 December 2026.

- [Google OAuth web-server flow](https://developers.google.com/identity/protocols/oauth2/web-server)
- [YouTube API revision history](https://developers.google.com/youtube/v3/revision_history)
- [YouTube resumable upload protocol](https://developers.google.com/youtube/v3/guides/using_resumable_upload_protocol)
- [Video insertion and its privacy default](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert)
- [YouTube Data API developer policies](https://developers.google.com/youtube/terms/developer-policies)
- [YouTube channel analytics report definitions](https://developers.google.com/youtube/analytics/channel_reports)
