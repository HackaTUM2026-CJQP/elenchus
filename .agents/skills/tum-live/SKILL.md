---
name: tum-live
description: Read lecture data from TUM Live (live.rbg.tum.de) or control its video player. Use when the extension or backend needs stream metadata, HLS playlist URLs, silence spans or the player element, or when choosing where to pause a lecture.
---

# TUM Live

TUM Live has no public API documentation. It runs on [TUM-Dev/gocast](https://github.com/TUM-Dev/gocast), which is open source: when a field or endpoint isn't covered here, read gocast's code rather than guessing. Record new findings in [issue #2](https://github.com/HackaTUM2026-CJQP/reply-challenge/issues/2) and in this skill.

## Watch endpoint

`GET https://live.rbg.tum.de/api/v2/streams/{lectureId}/{streamId}/watch` returns everything needed to find and play a recording, and the extension can call it. Recording pages have URLs like `https://live.rbg.tum.de/w/<course>/<streamId>`.

The fields we use:

- `stream`: `id`, `displayName`, `start` and `end` (ISO timestamps), `duration` (seconds), `recording`, `liveNow`, `ended`.
- `course`: `id`, `name` (for example "Introduction to Deep Learning (IN2346)"), `slug`, `year`, `term` (`"W"` for winter).
- `views[]`: one HLS playlist (`playlistUrl`, an `.m3u8`) per `kind`: `WATCH_VIEW_KIND_COMBINED`, `WATCH_VIEW_KIND_PRESENTATION` (slides) and `WATCH_VIEW_KIND_CAMERA`. `defaultLayout` names the one the page shows first.
- `silences[]`: `{start, end}` spans in seconds with no speech. In the example in issue #2, the first and last spans (about 25 and 33 minutes) are the time before and after the lecture. Use them to skip dead air when downloading or transcribing, and as candidate pause points, since pausing in a silence doesn't cut off a sentence.
- `viewer.signedIn`: whether the request carried the student's TUM Live session.

Treat every field as optional: `subtitleLanguages`, `downloads` and `attachments` are often empty, and the response format can change without notice.

## Video player

The page uses Video.js. The `<video>` element is `document.querySelector("video.vjs-tech")`; use its standard `pause()`, `play()`, `currentTime` and `timeupdate` event to stop at a quiz point and continue afterwards. The element may not exist yet when the extension's script starts, so wait for it instead of querying once.

## Privacy

Never send the student's TUM Live cookies or session to our backend. The backend should only need public identifiers (course, stream ID, playlist URL) and the student's quiz answers.
