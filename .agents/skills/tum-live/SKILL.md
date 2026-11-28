---
name: tum-live
description: Read lecture data from TUM Live (live.rbg.tum.de, tum.live) or control its video player. Use when the extension or backend needs stream metadata, subtitles, sections, silences, playlist URLs or the player element, or when sending lecture data to our backend.
---

# TUM Live

TUM Live runs on [TUM-Dev/gocast](https://github.com/TUM-Dev/gocast) (default branch `dev`; there is no `main`). Look things up in this order instead of guessing:

1. The API docs: [live.rbg.tum.de/api/v2/docs/](https://live.rbg.tum.de/api/v2/docs/) (Swagger UI) and the spec at `/api/v2/docs/apiv2.swagger.json`. Most fields have descriptions.
2. gocast's source on `dev`, starting with `apiv2/server/apiv2.proto`.

Record new findings in [issue #2](https://github.com/HackaTUM2026-CJQP/reply-challenge/issues/2) and in this skill.

TUM Live is served at both `live.rbg.tum.de` and `tum.live`; handle both.

## Watch endpoint

`GET https://live.rbg.tum.de/api/v2/streams/{slug}/{streamId}/watch` returns everything needed to find and play a recording. Both values come from the page URL `/w/{slug}/{streamId}`: `slug` is the course's slug, and the API answers 400 if it belongs to a different course. (Issue #2 calls the first value `{lectureId}`; it is the slug.)

The fields we use:

- `stream`: `id`, `displayName`, `start` and `end` (ISO timestamps), `recording`, `liveNow`, `ended`, and `duration` in seconds (missing until the recording has been processed).
- `course`: `id`, `name` (for example "Introduction to Programming (CIT5230000)"), `slug`, `year`, `term` (`"W"` or `"S"`).
- `views[]`: one HLS playlist (`playlistUrl`) per `kind` (`WATCH_VIEW_KIND_COMBINED`, `_PRESENTATION`, `_CAMERA`). The lecture hall's settings can leave only one view, and the list is empty when nothing can be played.
- `defaultLayout`: the layout the page opens with, a `WATCH_LAYOUT_*` value (`COMBINED`, `PRESENTATION`, `CAMERA` or `SPLIT`). It is not a view kind, so don't look up a view by it. `splitAvailable` says whether the split layout can be offered.
- `subtitleLanguages`: the languages `GET /api/v2/streams/{slug}/{streamId}/subtitles/{lang}` has subtitles for. Empty means there is no transcript.
- `silences[]`: `{start, end}` in seconds into the recording. TUM Live only reports silences of 30 seconds or more and merges ones closer together than that (`runner/pkg/actions/mksilence.go`), so a lecture has only a few. They are useful for skipping the time before and after the lecture, not for finding pause points.
- `startOffset`, `endOffset`: when set, the recording was cut and the page only plays from `startOffset` to `endOffset`, both in seconds into the recording. The player counts from the cut, while silences, sections and subtitles count from the start of the recording (gocast `frontend/src/lib/watch-wiring.ts`). So player time = recording time − `startOffset` (0 when absent).
- `viewer.signedIn`: whether the request carried the student's TUM Live session.

`GET /api/v2/streams/{slug}/{streamId}/sections` returns the lecture's sections (a `description` and a start time as `startHours`, `startMinutes`, `startSeconds`), which mark topic changes when the lecturer has added them.

## Video player

The page uses Video.js. The `<video>` element is `document.querySelector("video.vjs-tech")`; use its standard `pause()`, `play()`, `currentTime` and `timeupdate` event to stop at a quiz point and continue afterwards.

TUM Live is a single-page app (Vue Router, routes `/w/:slug/:streamID` and `/w/:slug/:streamID/:version`). The content script's `main()` runs only on a full page load, so:

- Listen for page changes with `ctx.addEventListener(window, "wxt:locationchange", ...)` and set up again for the new lecture.
- Don't keep a reference to the `<video>` element. It is created after the page loads, and switching layout remounts or replaces the player, so find it again (for example with a `MutationObserver`).
- The split layout shows presentation and camera in two synced players, so there can be two `video.vjs-tech` elements.

## Privacy

The backend needs the signed `playlistUrl`s to download a lecture's audio and slides: most courses need a login, and only the student's signed URL plays them. The extension therefore passes the `playlistUrl` of each view from the student's `/watch` response to our backend's ingest endpoint (through the background script). Each URL carries a token with the student's TUM Live user ID that expires after 7 hours (gocast `tools/stream-signing.go`), so:

- The backend uses the URLs only in memory while it processes that lecture. It never stores them in the database, never logs them, removes the `jwt` parameter from any error message, and sends them nowhere else.
- The backend accepts only `https` URLs on TUM Live hosts (`live.rbg.tum.de`, `tum.live` and their subdomains), so a crafted URL can't make it fetch anything else.
- It also accepts only playlists of the recording itself: their signed path starts with `/vod/<stream ID>/` (for example `/vod/76593/STREAM_VERSION_COMBINED/playlist.m3u8`) or, for older recordings, `/vod/<course slug>_<date><view>.mp4/`. Only courses whose lecturer approved processing are processed, so another course's playlist must not ride along.
- The watch endpoint checks the slug before access (gocast `apiv2/server/authorization.go`): a wrong slug is 400 even anonymously, so a 401/403 for an anonymous request confirms the slug belongs to the stream's course.
- If processing outlives the token, the next ingest call from a student brings a fresh URL.
- Cookies, the session and `downloads[].url` never leave the browser.
