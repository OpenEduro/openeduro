# 0024 — Video and file storage

- **Status:** Accepted
- **Date:** 2026-12-04

## Context

PLAN 2.2 brings lesson video, lesson audio, files to download and the platform's logo (mockups `LessonEditor`, `SettingsVideo`, `NewCourse`, the onboarding brand step). ADR 0007 chose a provider adapter with Bunny Stream first and left one question open: one Bunny library per platform or one shared library. ADR 0003 chose any S3-compatible storage for files, and ADR 0014 left the logo for file storage.

Facts from the vendors' documentation (checked 2026-12-04):

- Bunny's statistics (watch time) exist per library only; they cannot be filtered by collection. Deleting a collection deletes its videos.
- Bunny signs its webhooks with HMAC-SHA256 of the raw body under the library's read-only API key. The embedded player is signed with the library's token key, which only the dashboard shows. A library's API key cannot change its webhook address.
- TUS uploads are authorised by `sha256(library id + API key + expiry + video id)`, so the browser uploads straight to Bunny without the key.
- MinIO's community edition is no longer published (archived, AGPL-3.0). SeaweedFS (Apache-2.0) supports signed URLs, multipart uploads and bucket CORS.
- Hetzner Object Storage documents signed URLs and CORS but not POST policies.

## Decision

**File storage** (`@openeduro/files`):

- Files live in one S3-compatible bucket at `tenants/<tenant>/<purpose>/<id>`; the name a creator gave a file is never part of its key. `S3_*` settings; `pnpm storage:setup` creates the bucket and sets CORS for the app's address.
- Purposes and limits (mockups): files to download (PDF, DOCX, XLSX, PPTX, ZIP, MP3, 100 MB), lesson audio (MP3, 500 MB), the logo (PNG or SVG, 2 MB, at least 256×256 px) and videos played from storage (MP4 or WebM, 20 GB). The type comes from the extension, never from the browser.
- The browser uploads straight to storage with a signed `PUT` whose size and type are signed, so storage refuses anything else. A single upload lands on its own key and is copied to the file's key once checked, so its link (15 minutes) can never change a checked file.
- Large files go in parts of a size fixed by the total (`multipartPartSize`), each signed for its exact size; the parts are joined from storage's own list only when they add up to the announced size, so an upload can never store more than was announced and counted. Picking the same file again resumes from the parts storage has.
- After the upload the module checks the stored size and, for a logo, that it is a PNG or an SVG without scripts (also namespaced), event handlers, foreign content, animations, entities or character references, or outside references. A refused file is deleted.
- Downloads are signed links that live 15 minutes (6 hours for playback) and always download as an attachment, so nothing renders on the storage's address.
- A file is `pending`, `ready` or `discarded`. Discarding happens in the caller's transaction and emits `files.file-discarded`; a job deletes the object once the transaction commits. Uploads count against the `file` usage limit with their size (ADR 0018).
- A platform's deletion deletes its files by their prefix before its rows (a step of the deletion job, ADR 0015). The files module does not listen to the organization's events itself: the organization module depends on files for the logo.

**Video** (`@openeduro/video`):

- Every video goes through a provider adapter (create, upload ticket, completion, state, playback, removal). Two providers:
  - `storage`: the installation's own storage, without adaptive bitrate (ADR 0007's free fallback). It is the default, and the e2e tests run on it.
  - `bunny`: **one Bunny library per platform** (developer's decision). In the open-source app it is the creator's own library; a hosted edition can create one library per platform with its account key and hand in the same values. Statistics, keys and deletion then belong to one platform.
- The Bunny settings take five values: library id, CDN host, API key, read-only API key (webhooks) and token key (signed player) (developer's decision; the mockup showed three). The keys are sealed with AES-256-GCM, each bound to its platform and field, under a separate `ENCRYPTION_KEY` (developer's decision): rotating the auth secret does not lose them, and changing `ENCRYPTION_KEY` means entering them again. The library is checked with its API key before it is saved; keys left empty keep the saved ones; the screen never shows them.
- A webhook arrives at `/api/webhooks/video/bunny/<tenant>`: the platform's read-only key checks its signature, and the video's state is then read from Bunny's API rather than taken from the message; a late message never moves a video back. A platform without a library answers like a wrong signature (401). The webhook address is shown in the settings to paste into Bunny; without it, a video's state is refreshed while its editor is open.
- Keys that no longer open (after `ENCRYPTION_KEY` changed) count as missing: the creator enters them again.
- Switching provider sends new videos to the new one; earlier videos stay at their provider with its keys and keep playing (developer's decision). Moving them is a later item. For the same reason another Bunny library is refused while videos of the saved one are in lessons.
- Watch hours come from the Bunny library's statistics (`watchHours`); videos played from storage are counted by the student player (PLAN 2.3).
- A platform's deletion deletes its stored videos with its files. Videos in the creator's own Bunny library stay in that library: only the keys to it are deleted (developer's decision).
- Cloudflare Stream, the hosted edition's "OpenEduro" option with its spending cap, captions and moving videos between providers are not part of this item.

**Lessons and the logo:**

- A lesson references its video and audio by id and lists its files to download (`course_lesson_file`, at most 20). Replacing or removing media, deleting a lesson or a module with its lessons discards the media no lesson uses any more. A course copy shares its media, so a platform's media changes take a PostgreSQL advisory lock for their transaction: counting a video's lessons and attaching it to another lesson never interleave.
- A new course can start from the "Kurs wideo" template: three modules of video lessons titled in the course's language (its quiz comes with quizzes).
- The organization's profile references its logo; replacing or removing it discards the old one.

## Alternatives considered

- **One shared Bunny library with a collection per platform:** no statistics per platform (watch hours would need our own counting), one key for every platform's videos, and deleting a collection deletes its videos.
- **Bunny only, no storage provider:** a self-hosted installation without a Bunny account would have no video, and CI could not test video end to end.
- **Deriving the encryption key from `BETTER_AUTH_SECRET`:** no new setting, but rotating the auth secret would lose every provider key.
- **POST policy uploads with a size range:** not documented by Hetzner; a signed `Content-Length` works on any S3-compatible service.
- **MinIO for development:** no longer published, and AGPL-3.0.
- **Deleting media at once in the request:** a failure after the deletion would leave lessons pointing at nothing; the background job runs only after the change commits.

## Consequences

- New settings: `ENCRYPTION_KEY` and `S3_*` (production refuses the placeholder key). Docker compose runs SeaweedFS; CI starts it through `scripts/ci/local.sh`, and e2e uses its own bucket.
- `deleteLesson` and `deleteModule` take the event bus, as they may release media.
- Bunny's live API is covered by an in-memory fake (module tests, and an e2e stub server through `BUNNY_STREAM_API_URL`); a real library, and Bunny's TUS upload, are checked by hand (test cases 2.2).
- In the browser, Bunny uploads go through Uppy's TUS client; stored videos go through a small part uploader of the app, as `@uppy/aws-s3` 6 sends the multipart requests to storage itself, which the bucket's CORS and the module's server-side upload ids do not allow.
- Next.js bundles route handlers apart from pages, each with its own copy of the modules' entities: the app keeps one database connection per copy.
- **Accepted for now:**
  - an upload that is started and never finished leaves a pending file (and its parts) until a clean-up job exists;
  - after a tab is closed, the creator picks the same file again to resume (browsers do not keep the file);
  - a stored video's playback link lives 6 hours; a much longer viewing session needs a reload;
  - the unit of Bunny's watch-time chart is not documented; it is read as seconds and checked against a real library;
  - videos played from Bunny do not count against the `file` storage limit; a hosted edition limits them through its own account.
