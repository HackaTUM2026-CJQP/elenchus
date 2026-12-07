"""Real media source: audio and slide keyframes from TUM Live's HLS playlists
with ffmpeg.

Both extractions seek with `-ss`/`-to` *before* `-i`, so ffmpeg only
downloads the HLS segments of the requested range. Keyframes are found with
ffmpeg's scene filter while decoding only the stream's key frames (TUM Live
encodes one every few seconds), which is 10-20x faster than decoding every
frame of a 1080p60 screen recording and still gives each frame's exact
recording time; `showinfo` reports those times.

ffmpeg proposes every scene change (at most one per few seconds); Python then
keeps frames at least 20 s apart, preferring the ones that stay on screen
longest, so a slide build-up or the tail of the previous slide at the chunk
start gives way to the settled slide. When a chunk shows too few distinct
slides (a whiteboard, one static slide, handwriting), evenly spaced frames
fill in.

The signed playlist URL never appears in errors or logs: ffmpeg's output is
redacted (`app.services.redaction`) before it is used.
"""

import logging
import math
import os
import re
import shutil
import subprocess
import tempfile
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from app.config import settings
from app.services import vad
from app.services.media_base import Keyframe, MediaError, MediaSource, SpeechSpan
from app.services.redaction import redact

logger = logging.getLogger(__name__)

# Audio for every transcriber: mono, 16 kHz, MP3 at 48 kbit/s.
AUDIO_SAMPLE_RATE = 16_000
AUDIO_BITRATE = "48k"

# Keyframes (mission 3.4.4).
SCENE_THRESHOLD = 0.06
MIN_FRAME_GAP_SEC = 20.0
# ffmpeg proposes scene changes at most this often (bounds the JPEGs written).
SCENE_CANDIDATE_GAP_SEC = 3.0
MAX_FRAMES_PER_CALL = 15
MAX_FRAME_WIDTH = 1280
JPEG_QUALITY = 5  # ffmpeg's -q:v for MJPEG: 2 (best) .. 31
# Fewer scene changes than about one per this many seconds -> add evenly
# spaced frames, so slow changes (handwriting, a whiteboard) are not missed.
SCENE_FRAME_TARGET_EVERY_SEC = 180.0
MIN_SCENE_FRAMES = 2

# A stalled HTTP read fails after this long instead of waiting for the
# overall timeout (ffmpeg's rw_timeout is in microseconds).
NETWORK_IO_TIMEOUT_SEC = 30
# The smallest plausible MP3 for a non-empty range (a few frames of audio).
MIN_AUDIO_BYTES = 1024

_SHOWINFO_RE = re.compile(r"\bn:\s*(\d+)\s+pts:\s*(-?\d+)\s+pts_time:\s*(-?[\d.]+)")
_IGNORED_STDERR = ("Parsed_showinfo", "showinfo", "frame=", "size=", "video:")


@dataclass(frozen=True, slots=True)
class CandidateFrame:
    """A JPEG ffmpeg wrote and when it shows, in seconds after the requested
    start."""

    offset_sec: float
    path: Path


class FfmpegMediaSource(MediaSource):
    """Extracts audio and keyframes with the `ffmpeg` binary on `PATH`.

    Stateless apart from its settings, so one instance can serve all ingestion
    workers concurrently.
    """

    def __init__(
        self,
        *,
        ffmpeg_path: str | None = None,
        timeout_sec: float | None = None,
    ) -> None:
        self._ffmpeg = ffmpeg_path or shutil.which("ffmpeg") or "ffmpeg"
        self._timeout_sec = timeout_sec or settings.ffmpeg_timeout_sec

    # Audio

    def extract_audio(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> Path:
        if end_sec <= start_sec:
            raise MediaError("The requested audio range is empty.")
        handle, name = tempfile.mkstemp(prefix="tumlive-audio-", suffix=".mp3")
        os.close(handle)  # ffmpeg rewrites the file; only the name is needed
        output = Path(name)
        try:
            self._run(
                build_audio_command(
                    self._ffmpeg, playlist_url, start_sec, end_sec, output
                ),
                what="the audio",
            )
            if output.stat().st_size < MIN_AUDIO_BYTES:
                raise MediaError(
                    "The recording has no usable audio in this part "
                    f"({_span(start_sec, end_sec)})."
                )
        except BaseException:
            output.unlink(missing_ok=True)
            raise
        return output

    def find_speech(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[SpeechSpan]:
        """The range's audio, checked with Silero VAD (`app.services.vad`)."""
        audio = self.extract_audio(playlist_url, start_sec, end_sec)
        try:
            return vad.find_speech(audio, start_sec=start_sec)
        finally:
            audio.unlink(missing_ok=True)

    # Keyframes

    def extract_keyframes(
        self, playlist_url: str, start_sec: float, end_sec: float
    ) -> list[Keyframe]:
        if end_sec <= start_sec:
            return []
        duration = end_sec - start_sec
        with tempfile.TemporaryDirectory(prefix="tumlive-frames-") as directory:
            scene_dir = Path(directory) / "scene"
            scene_dir.mkdir()
            scene = self._extract(
                build_scene_command(
                    self._ffmpeg, playlist_url, start_sec, end_sec, scene_dir
                ),
                scene_dir,
            )
            slides = pick_scene_frames(scene, duration_sec=duration)
            uniform: list[CandidateFrame] = []
            if len(slides) < minimum_scene_frames(duration):
                uniform_dir = Path(directory) / "uniform"
                uniform_dir.mkdir()
                interval = uniform_interval(duration)
                logger.info(
                    "Only %d distinct slide(s) in %s; adding frames every %.0f s",
                    len(slides),
                    _span(start_sec, end_sec),
                    interval,
                )
                uniform = self._extract(
                    build_uniform_command(
                        self._ffmpeg,
                        playlist_url,
                        start_sec,
                        end_sec,
                        uniform_dir,
                        interval,
                    ),
                    uniform_dir,
                )
            chosen = select_frames(slides, uniform, duration_sec=duration)
            return [
                Keyframe(
                    timestamp_sec=round(
                        min(max(start_sec + frame.offset_sec, start_sec), end_sec), 2
                    ),
                    jpeg=frame.path.read_bytes(),
                )
                for frame in chosen
            ]

    def _extract(self, command: list[str], directory: Path) -> list[CandidateFrame]:
        """Run a frame-extracting command and pair the written JPEGs with the
        times `showinfo` reported for them, in order."""
        stderr = self._run(command, what="slide frames")
        offsets = parse_showinfo(stderr)
        files = sorted(directory.glob("frame-*.jpg"))
        if len(offsets) != len(files):
            logger.warning(
                "ffmpeg reported %d frame times for %d frames; pairing in order",
                len(offsets),
                len(files),
            )
        return [
            CandidateFrame(offset, path)
            for offset, path in zip(offsets, files, strict=False)
        ]

    # Running ffmpeg

    def _run(self, command: list[str], *, what: str) -> str:
        """Run ffmpeg and return its stderr; raise `MediaError` with a
        redacted, user-facing reason when it fails."""
        try:
            completed = subprocess.run(
                command,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                timeout=self._timeout_sec,
                check=False,
            )
        except FileNotFoundError as error:
            raise MediaError(
                "ffmpeg is not installed on the server, so the recording can't be "
                "processed."
            ) from error
        except subprocess.TimeoutExpired as error:
            raise MediaError(
                f"Extracting {what} from TUM Live took longer than "
                f"{self._timeout_sec:.0f} s and was stopped."
            ) from error
        stderr = completed.stderr.decode("utf-8", errors="replace")
        if completed.returncode != 0:
            reason = describe_ffmpeg_failure(stderr)
            logger.warning(
                "ffmpeg failed with exit code %d while extracting %s: %s",
                completed.returncode,
                what,
                redact(_tail(stderr, 12)),
            )
            raise MediaError(f"Could not extract {what} from TUM Live: {reason}")
        return stderr


# Commands (pure functions, so tests can check them without running ffmpeg)


def _input_args(playlist_url: str, start_sec: float, end_sec: float) -> list[str]:
    """Seek before `-i` so ffmpeg fetches only the segments of the range."""
    return [
        "-rw_timeout",
        str(NETWORK_IO_TIMEOUT_SEC * 1_000_000),
        "-ss",
        _seconds(start_sec),
        "-to",
        _seconds(end_sec),
        "-i",
        playlist_url,
    ]


def build_audio_command(
    ffmpeg: str, playlist_url: str, start_sec: float, end_sec: float, output: Path
) -> list[str]:
    """`ffmpeg -nostdin -y -ss <start> -to <end> -i <url> -vn -ac 1 -ar 16000
    -b:a 48k <output.mp3>` (plus quiet logging and a network timeout)."""
    return [
        ffmpeg,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        *_input_args(playlist_url, start_sec, end_sec),
        "-vn",
        "-sn",
        "-dn",
        "-ac",
        "1",
        "-ar",
        str(AUDIO_SAMPLE_RATE),
        "-b:a",
        AUDIO_BITRATE,
        "-f",
        "mp3",
        str(output),
    ]


def scene_filter(
    threshold: float = SCENE_THRESHOLD, min_gap_sec: float = SCENE_CANDIDATE_GAP_SEC
) -> str:
    """The first frame plus every scene change at least `min_gap_sec` after
    the previously selected frame (`select_frames` spaces them further)."""
    return (
        f"select='eq(n,0)+gt(scene,{threshold:g})"
        f"*gte(t-prev_selected_t,{min_gap_sec:g})'"
    )


def uniform_filter(interval_sec: float) -> str:
    """One frame every `interval_sec` (the first one included)."""
    return f"select='isnan(prev_selected_t)+gte(t-prev_selected_t,{interval_sec:g})'"


def _frame_output_args(select: str, max_frames: int, directory: Path) -> list[str]:
    return [
        "-an",
        "-sn",
        "-dn",
        "-vf",
        f"{select},showinfo,scale='min({MAX_FRAME_WIDTH},iw)':-2",
        "-fps_mode",
        "vfr",
        "-frames:v",
        str(max_frames),
        "-q:v",
        str(JPEG_QUALITY),
        str(directory / "frame-%04d.jpg"),
    ]


def _frame_command(
    ffmpeg: str,
    playlist_url: str,
    start_sec: float,
    end_sec: float,
    select: str,
    max_frames: int,
    directory: Path,
) -> list[str]:
    return [
        ffmpeg,
        "-nostdin",
        "-hide_banner",
        "-nostats",
        "-loglevel",
        "info",  # showinfo logs at info level
        "-y",
        # Decode key frames only; slides change far less often than they occur.
        "-skip_frame",
        "nokey",
        *_input_args(playlist_url, start_sec, end_sec),
        *_frame_output_args(select, max_frames, directory),
    ]


def build_scene_command(
    ffmpeg: str, playlist_url: str, start_sec: float, end_sec: float, directory: Path
) -> list[str]:
    max_frames = math.ceil((end_sec - start_sec) / SCENE_CANDIDATE_GAP_SEC) + 1
    return _frame_command(
        ffmpeg,
        playlist_url,
        start_sec,
        end_sec,
        scene_filter(),
        max_frames,
        directory,
    )


def build_uniform_command(
    ffmpeg: str,
    playlist_url: str,
    start_sec: float,
    end_sec: float,
    directory: Path,
    interval_sec: float,
) -> list[str]:
    max_frames = math.ceil((end_sec - start_sec) / interval_sec) + 1
    return _frame_command(
        ffmpeg,
        playlist_url,
        start_sec,
        end_sec,
        uniform_filter(interval_sec),
        max_frames,
        directory,
    )


# Frame selection


def minimum_scene_frames(duration_sec: float) -> int:
    """Below this many scene changes, evenly spaced frames are added."""
    expected = math.ceil(duration_sec / SCENE_FRAME_TARGET_EVERY_SEC)
    return min(MAX_FRAMES_PER_CALL, max(MIN_SCENE_FRAMES, expected))


def uniform_interval(duration_sec: float) -> float:
    """Spacing of the fallback frames: as many as allowed, >= 20 s apart."""
    return max(MIN_FRAME_GAP_SEC, duration_sec / MAX_FRAMES_PER_CALL)


def _far_from(
    frame: CandidateFrame, kept: Sequence[CandidateFrame], min_gap_sec: float
) -> bool:
    return all(
        abs(frame.offset_sec - other.offset_sec) >= min_gap_sec for other in kept
    )


def pick_scene_frames(
    scene: Sequence[CandidateFrame],
    *,
    duration_sec: float,
    min_gap_sec: float = MIN_FRAME_GAP_SEC,
) -> list[CandidateFrame]:
    """One frame per distinct slide, at least `min_gap_sec` apart: frames
    that stay on screen longest (until the next change) win, so a settled
    slide beats the build-up steps or the chunk's first frame next to it."""
    ordered = sorted(
        (frame for frame in scene if frame.offset_sec <= duration_sec),
        key=lambda item: item.offset_sec,
    )
    stable_for = [
        (ordered[index + 1].offset_sec if index + 1 < len(ordered) else duration_sec)
        - frame.offset_sec
        for index, frame in enumerate(ordered)
    ]
    by_stability = sorted(
        range(len(ordered)), key=lambda index: (-stable_for[index], index)
    )
    kept: list[CandidateFrame] = []
    for index in by_stability:
        if _far_from(ordered[index], kept, min_gap_sec):
            kept.append(ordered[index])
    return sorted(kept, key=lambda item: item.offset_sec)


def select_frames(
    slides: Sequence[CandidateFrame],
    uniform: Sequence[CandidateFrame],
    *,
    duration_sec: float,
    max_frames: int = MAX_FRAMES_PER_CALL,
    min_gap_sec: float = MIN_FRAME_GAP_SEC,
) -> list[CandidateFrame]:
    """The slide frames, plus fallback frames at least `min_gap_sec` from
    every kept frame; at most `max_frames`, spread evenly over the range, in
    time order."""
    kept = [frame for frame in slides if frame.offset_sec <= duration_sec]
    for frame in sorted(uniform, key=lambda item: item.offset_sec):
        if frame.offset_sec <= duration_sec and _far_from(frame, kept, min_gap_sec):
            kept.append(frame)
    kept.sort(key=lambda item: item.offset_sec)
    if len(kept) <= max_frames:
        return kept
    if max_frames == 1:
        return kept[:1]
    step = (len(kept) - 1) / (max_frames - 1)
    return [kept[round(index * step)] for index in range(max_frames)]


def parse_showinfo(stderr: str) -> list[float]:
    """Frame times (seconds after the requested start) from `showinfo`
    lines, in output order."""
    offsets = []
    for line in stderr.splitlines():
        match = _SHOWINFO_RE.search(line)
        if match is not None and math.isfinite(offset := float(match.group(3))):
            offsets.append(max(0.0, offset))
    return offsets


# Still images


def shrink_image(
    data: bytes,
    *,
    max_width: int = MAX_FRAME_WIDTH,
    ffmpeg_path: str | None = None,
    timeout_sec: float = 30.0,
) -> bytes:
    """`data` (JPEG or PNG) re-encoded as a JPEG at most `max_width` wide,
    for images too large to send to a model. Raises `MediaError`."""
    command = [
        ffmpeg_path or shutil.which("ffmpeg") or "ffmpeg",
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        "pipe:0",
        "-frames:v",
        "1",
        "-vf",
        f"scale='min({max_width},iw)':-2",
        "-q:v",
        str(JPEG_QUALITY),
        "-f",
        "image2pipe",
        "-c:v",
        "mjpeg",
        "pipe:1",
    ]
    try:
        completed = subprocess.run(
            command, input=data, capture_output=True, timeout=timeout_sec, check=False
        )
    except (FileNotFoundError, subprocess.TimeoutExpired) as error:
        raise MediaError("The image could not be resized.") from error
    if completed.returncode != 0 or not completed.stdout.startswith(b"\xff\xd8"):
        raise MediaError("The image could not be resized.")
    return completed.stdout


# Errors


def describe_ffmpeg_failure(stderr: str) -> str:
    """A short, user-facing reason for an ffmpeg failure, free of tokens."""
    lowered = stderr.lower()
    if "403" in lowered and "forbidden" in lowered:
        return "TUM Live refused access to the video stream (HTTP 403)."
    if "404" in lowered and "not found" in lowered:
        return "TUM Live no longer serves this video stream (HTTP 404)."
    if "timed out" in lowered or "timeout" in lowered:
        return "the connection to TUM Live timed out."
    if "matches no streams" in lowered or "does not contain any stream" in lowered:
        return "the recording has no matching audio or video track."
    if "invalid data found" in lowered:
        return "the stream contains no readable media data."
    line = _tail(stderr, 1)
    return redact(line)[:300] if line else "ffmpeg failed without an error message."


def _tail(stderr: str, lines: int) -> str:
    relevant = [
        line.strip()
        for line in stderr.splitlines()
        if line.strip() and not any(marker in line for marker in _IGNORED_STDERR)
    ]
    return "\n".join(relevant[-lines:])


def _seconds(value: float) -> str:
    return f"{max(0.0, float(value)):.3f}"


def _span(start_sec: float, end_sec: float) -> str:
    def clock(value: float) -> str:
        total = int(max(0.0, value))
        return f"{total // 3600}:{total % 3600 // 60:02d}:{total % 60:02d}"

    return f"{clock(start_sec)}-{clock(end_sec)}"
