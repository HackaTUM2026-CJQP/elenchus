"""FfmpegMediaSource: ffmpeg command construction, showinfo parsing, frame
selection, error handling and temp-file cleanup (with a fake ``subprocess.run``),
plus a real ffmpeg run on a generated local video when ffmpeg is installed."""

import re
import shutil
import subprocess
from itertools import pairwise
from pathlib import Path

import pytest

from app.services import media
from app.services.media import (
    CandidateFrame,
    FfmpegMediaSource,
    build_audio_command,
    build_scene_command,
    build_uniform_command,
    describe_ffmpeg_failure,
    minimum_scene_frames,
    parse_showinfo,
    pick_scene_frames,
    redact,
    select_frames,
    shrink_image,
    uniform_interval,
)
from app.services.media_base import MediaError

SIGNED_URL = "https://live.rbg.tum.de/hls/stream/playlist.m3u8?jwt=secret-token-123"
JPEG = b"\xff\xd8\xff\xe0fake-jpeg"


def _value_after(command: list[str], flag: str) -> str:
    return command[command.index(flag) + 1]


# Commands


def test_audio_command_seeks_before_input_and_writes_16k_mono_mp3(tmp_path: Path):
    output = tmp_path / "out.mp3"
    command = build_audio_command("ffmpeg", SIGNED_URL, 1535, 3035, output)

    assert command[0] == "ffmpeg"
    assert "-nostdin" in command and "-y" in command
    input_at = command.index("-i")
    assert command[input_at + 1] == SIGNED_URL
    assert command.index("-ss") < input_at and command.index("-to") < input_at
    assert _value_after(command, "-ss") == "1535.000"
    assert _value_after(command, "-to") == "3035.000"
    assert command.index("-vn") > input_at
    assert _value_after(command, "-ac") == "1"
    assert _value_after(command, "-ar") == "16000"
    assert _value_after(command, "-b:a") == "48k"
    assert command[-1] == str(output)
    # A stalled connection fails fast instead of waiting for the overall timeout.
    assert command.index("-rw_timeout") < input_at


def test_scene_command_uses_scene_filter_showinfo_and_jpeg_quality(tmp_path: Path):
    command = build_scene_command("ffmpeg", SIGNED_URL, 100.5, 1600.5, tmp_path)
    input_at = command.index("-i")

    assert command.index("-ss") < input_at and command.index("-to") < input_at
    assert _value_after(command, "-ss") == "100.500"
    # Only key frames are decoded (fast); still exact frame times.
    assert _value_after(command, "-skip_frame") == "nokey"
    assert command.index("-skip_frame") < input_at
    video_filter = _value_after(command, "-vf")
    assert video_filter.startswith(
        "select='eq(n,0)+gt(scene,0.06)*gte(t-prev_selected_t,3)'"
    )
    assert ",showinfo," in video_filter
    assert video_filter.endswith("scale='min(1280,iw)':-2")
    assert _value_after(command, "-q:v") == "5"
    assert _value_after(command, "-fps_mode") == "vfr"
    # At most one candidate per 3 s can pass the filter: 1500 s -> 501 frames.
    assert _value_after(command, "-frames:v") == "501"
    assert "-an" in command
    assert command[-1] == str(tmp_path / "frame-%04d.jpg")
    assert _value_after(command, "-loglevel") == "info"  # showinfo logs at info


def test_uniform_command_selects_by_time(tmp_path: Path):
    command = build_uniform_command("ffmpeg", SIGNED_URL, 0, 300, tmp_path, 20)
    video_filter = _value_after(command, "-vf")
    assert video_filter.startswith(
        "select='isnan(prev_selected_t)+gte(t-prev_selected_t,20)'"
    )
    assert _value_after(command, "-frames:v") == "16"


# Parsing and selection


def test_parse_showinfo_reads_pts_time_in_order():
    stderr = (
        "Input #0, hls, from 'https://example/playlist.m3u8':\n"
        "[Parsed_showinfo_1 @ 0x6000] config in time_base: 1/90000\n"
        "[Parsed_showinfo_1 @ 0x6000] n:   0 pts:  180000 pts_time:2       "
        "duration:3000 fmt:yuv420p\n"
        "[Parsed_showinfo_1 @ 0x6000] n:   1 pts: 3150035 pts_time:35.0004 "
        "duration:3000\n"
        "[Parsed_showinfo_1 @ 0x6000] n:   2 pts: 6930077 pts_time:77.0009\n"
    )
    assert parse_showinfo(stderr) == [2.0, 35.0004, 77.0009]


def _frames(*offsets: float) -> list[CandidateFrame]:
    return [CandidateFrame(offset, Path(f"/tmp/{offset}.jpg")) for offset in offsets]


def test_pick_scene_frames_prefers_settled_slides_20_s_apart():
    # 0 = the chunk's first frame (the previous slide's tail), 4 = a new slide;
    # 100/103/106 = a slide built up step by step, settled from 106 on.
    scene = _frames(0, 4, 100, 103, 106, 200)
    chosen = pick_scene_frames(scene, duration_sec=300)
    assert [frame.offset_sec for frame in chosen] == [4, 106, 200]
    assert chosen[1] is scene[4]


def test_select_frames_fills_with_uniform_frames_20_s_away():
    slides = pick_scene_frames(_frames(0, 10, 35, 300), duration_sec=400)
    assert [frame.offset_sec for frame in slides] == [10, 35, 300]
    uniform = _frames(0, 100, 200, 290)
    chosen = select_frames(slides, uniform, duration_sec=400)
    # Uniform 0 and 290 are too close to slide frames.
    assert [frame.offset_sec for frame in chosen] == [10, 35, 100, 200, 300]


def test_select_frames_caps_at_15_spread_over_the_chunk():
    scene = pick_scene_frames(
        _frames(*(index * 25.0 for index in range(60))), duration_sec=1500
    )
    assert len(scene) == 60
    chosen = select_frames(scene, [], duration_sec=1500)
    offsets = [frame.offset_sec for frame in chosen]
    assert len(offsets) == 15
    assert offsets[0] == 0 and offsets[-1] == 59 * 25.0
    assert offsets == sorted(offsets)
    assert all(b - a >= 20 for a, b in pairwise(offsets))


def test_select_frames_ignores_frames_after_the_range():
    scene = pick_scene_frames(_frames(0, 50, 130), duration_sec=120)
    chosen = select_frames(scene, _frames(125), duration_sec=120)
    assert [frame.offset_sec for frame in chosen] == [0, 50]


def test_fallback_thresholds():
    assert minimum_scene_frames(60) == 2
    assert minimum_scene_frames(1500) == 9  # about one per 3 minutes
    assert minimum_scene_frames(100_000) == 15
    assert uniform_interval(1500) == 100
    assert uniform_interval(120) == 20  # never closer than 20 s


# Errors never leak the signed URL


def test_redact_and_describe_failure_hide_signed_urls():
    stderr = (
        f"[https @ 0x1] HTTP error 403 Forbidden\n{SIGNED_URL}: Server returned "
        "403 Forbidden (access denied)\n"
    )
    assert "secret-token" not in redact(stderr)
    reason = describe_ffmpeg_failure(stderr)
    assert "403" in reason and "secret-token" not in reason
    other = describe_ffmpeg_failure(f"{SIGNED_URL}: Something odd happened\n")
    assert "secret-token" not in other and "playlist.m3u8?<redacted>" in other


class FakeRun:
    """Stands in for ``subprocess.run``: records commands and, for frame
    commands, writes JPEGs and showinfo lines for the given offsets."""

    def __init__(
        self,
        *,
        returncode: int = 0,
        stderr: str = "",
        scene_offsets: tuple[float, ...] = (),
        uniform_offsets: tuple[float, ...] = (),
        audio_bytes: int = 50_000,
        raises: BaseException | None = None,
    ) -> None:
        self.returncode = returncode
        self.stderr = stderr
        self.scene_offsets = scene_offsets
        self.uniform_offsets = uniform_offsets
        self.audio_bytes = audio_bytes
        self.raises = raises
        self.commands: list[list[str]] = []
        self.timeouts: list[float] = []

    def __call__(self, command, **kwargs):
        self.commands.append(command)
        self.timeouts.append(kwargs["timeout"])
        assert kwargs["stdin"] is subprocess.DEVNULL
        if self.raises is not None:
            raise self.raises
        output = Path(command[-1])
        stderr = self.stderr
        if "frame-%04d.jpg" in command[-1]:
            uniform = "isnan(prev_selected_t)" in command[command.index("-vf") + 1]
            offsets = self.uniform_offsets if uniform else self.scene_offsets
            lines = []
            for index, offset in enumerate(offsets):
                (output.parent / f"frame-{index + 1:04d}.jpg").write_bytes(
                    JPEG + str(offset).encode()
                )
                lines.append(
                    f"[Parsed_showinfo_1 @ 0x1] n:{index:4d} pts:{int(offset * 90000)} "
                    f"pts_time:{offset}"
                )
            stderr += "\n".join(lines)
        elif self.returncode == 0:
            output.write_bytes(b"\x00" * self.audio_bytes)
        return subprocess.CompletedProcess(
            command, self.returncode, b"", stderr.encode()
        )


@pytest.fixture
def temp_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Route the module's temp files into ``tmp_path`` to check cleanup."""
    monkeypatch.setattr(media.tempfile, "tempdir", str(tmp_path))
    return tmp_path


def test_extract_audio_returns_a_new_mp3(monkeypatch, temp_dir: Path):
    fake = FakeRun()
    monkeypatch.setattr(media.subprocess, "run", fake)
    source = FfmpegMediaSource(ffmpeg_path="/usr/bin/ffmpeg", timeout_sec=42)

    path = source.extract_audio(SIGNED_URL, 0, 163)

    assert path.parent == temp_dir and path.suffix == ".mp3"
    assert path.stat().st_size == 50_000
    assert fake.commands[0][0] == "/usr/bin/ffmpeg"
    assert fake.commands[0][-1] == str(path)
    assert fake.timeouts == [42]
    path.unlink()


def test_extract_audio_failure_cleans_up_and_hides_url(monkeypatch, temp_dir: Path):
    fake = FakeRun(
        returncode=1, stderr=f"{SIGNED_URL}: Server returned 404 Not Found\n"
    )
    monkeypatch.setattr(media.subprocess, "run", fake)

    with pytest.raises(MediaError) as caught:
        FfmpegMediaSource().extract_audio(SIGNED_URL, 0, 163)

    assert "404" in str(caught.value)
    assert "secret-token" not in str(caught.value)
    assert list(temp_dir.iterdir()) == []


def test_extract_audio_timeout_and_missing_ffmpeg(monkeypatch, temp_dir: Path):
    monkeypatch.setattr(
        media.subprocess,
        "run",
        FakeRun(raises=subprocess.TimeoutExpired(["ffmpeg", SIGNED_URL], 5)),
    )
    with pytest.raises(MediaError, match="longer than 5 s") as caught:
        FfmpegMediaSource(timeout_sec=5).extract_audio(SIGNED_URL, 0, 100)
    assert "secret-token" not in str(caught.value)

    monkeypatch.setattr(media.subprocess, "run", FakeRun(raises=FileNotFoundError()))
    with pytest.raises(MediaError, match="ffmpeg is not installed"):
        FfmpegMediaSource().extract_audio(SIGNED_URL, 0, 100)
    assert list(temp_dir.iterdir()) == []


def test_extract_audio_rejects_empty_output_and_ranges(monkeypatch, temp_dir: Path):
    monkeypatch.setattr(media.subprocess, "run", FakeRun(audio_bytes=10))
    with pytest.raises(MediaError, match="no usable audio"):
        FfmpegMediaSource().extract_audio(SIGNED_URL, 0, 100)
    assert list(temp_dir.iterdir()) == []
    with pytest.raises(MediaError, match="empty"):
        FfmpegMediaSource().extract_audio(SIGNED_URL, 100, 100)


def test_extract_keyframes_adds_chunk_start_to_frame_times(monkeypatch, temp_dir: Path):
    fake = FakeRun(scene_offsets=(0.0, 33.3337, 74.5, 115.37, 163.24, 196.74))
    monkeypatch.setattr(media.subprocess, "run", fake)

    frames = FfmpegMediaSource().extract_keyframes(SIGNED_URL, 1535, 1835)

    assert [frame.timestamp_sec for frame in frames] == [
        1535.0,
        1568.33,
        1609.5,
        1650.37,
        1698.24,
        1731.74,
    ]
    assert frames[1].jpeg == JPEG + b"33.3337"
    assert len(fake.commands) == 1  # enough scene changes: no fallback pass
    assert list(temp_dir.iterdir()) == []  # frame directory removed


def test_extract_keyframes_falls_back_to_uniform_sampling(monkeypatch, temp_dir: Path):
    fake = FakeRun(scene_offsets=(0.0,), uniform_offsets=(0.0, 100.0, 200.0, 300.0))
    monkeypatch.setattr(media.subprocess, "run", fake)

    frames = FfmpegMediaSource().extract_keyframes(SIGNED_URL, 0, 1500)

    assert len(fake.commands) == 2
    assert (
        "isnan(prev_selected_t)" in fake.commands[1][fake.commands[1].index("-vf") + 1]
    )
    assert [frame.timestamp_sec for frame in frames] == [0.0, 100.0, 200.0, 300.0]
    assert list(temp_dir.iterdir()) == []


def test_extract_keyframes_failure_hides_url(monkeypatch, temp_dir: Path):
    monkeypatch.setattr(
        media.subprocess,
        "run",
        FakeRun(returncode=1, stderr=f"{SIGNED_URL}: Connection timed out\n"),
    )
    with pytest.raises(MediaError, match="timed out") as caught:
        FfmpegMediaSource().extract_keyframes(SIGNED_URL, 0, 300)
    assert "secret-token" not in str(caught.value)
    assert list(temp_dir.iterdir()) == []


def test_empty_keyframe_range_runs_nothing(monkeypatch):
    fake = FakeRun()
    monkeypatch.setattr(media.subprocess, "run", fake)
    assert FfmpegMediaSource().extract_keyframes(SIGNED_URL, 10, 10) == []
    assert fake.commands == []


# Real ffmpeg on a generated local video (no network)

requires_ffmpeg = pytest.mark.skipif(
    shutil.which("ffmpeg") is None, reason="ffmpeg is not installed"
)


@pytest.fixture(scope="module")
def slides_video(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """90 s: red, blue, green "slides" of 30 s each, with a 440 Hz tone."""
    path = tmp_path_factory.mktemp("media") / "slides.ts"
    colors = ("red", "blue", "green")
    command = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y"]
    for color in colors:
        command += ["-f", "lavfi", "-i", f"color=c={color}:s=160x120:r=5:d=30"]
    command += ["-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:d=90"]
    command += [
        "-filter_complex",
        "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]",
        "-map",
        "[v]",
        "-map",
        "3:a",
        "-c:v",
        "mpeg4",
        "-g",
        "10",
        "-c:a",
        "aac",
        str(path),
    ]
    subprocess.run(command, check=True, timeout=60)
    return path


@requires_ffmpeg
def test_real_ffmpeg_keyframes_match_slide_changes(slides_video: Path):
    source = FfmpegMediaSource(timeout_sec=60)

    frames = source.extract_keyframes(str(slides_video), 0, 90)
    assert [round(frame.timestamp_sec) for frame in frames] == [0, 30, 60]
    assert all(frame.jpeg.startswith(b"\xff\xd8") for frame in frames)

    # A chunk starting at 25 s: the old slide's tail (25-30 s) gives way to the
    # new slide 5 s later; times are in recording time.
    later = source.extract_keyframes(str(slides_video), 25, 90)
    assert [round(frame.timestamp_sec) for frame in later] == [30, 60]


@requires_ffmpeg
def test_real_ffmpeg_uniform_fallback_on_a_static_slide(tmp_path: Path):
    video = tmp_path / "static.ts"
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=white:s=160x120:r=5:d=90",
            "-c:v",
            "mpeg4",
            "-g",
            "10",
            str(video),
        ],
        check=True,
        timeout=60,
    )
    frames = FfmpegMediaSource(timeout_sec=60).extract_keyframes(str(video), 0, 90)
    assert [round(frame.timestamp_sec) for frame in frames] == [0, 20, 40, 60, 80]


@requires_ffmpeg
def test_real_ffmpeg_audio_is_16k_mono_mp3(slides_video: Path):
    path = FfmpegMediaSource(timeout_sec=60).extract_audio(str(slides_video), 10, 40)
    try:
        probe = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "stream=codec_name,sample_rate,channels:format=duration",
                "-of",
                "default=noprint_wrappers=1",
                str(path),
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        ).stdout
    finally:
        path.unlink(missing_ok=True)
    assert "codec_name=mp3" in probe
    assert "sample_rate=16000" in probe
    assert "channels=1" in probe
    duration = float(re.search(r"duration=([\d.]+)", probe).group(1))
    assert 29 <= duration <= 31


@requires_ffmpeg
def test_real_ffmpeg_shrinks_a_large_png(tmp_path: Path):
    png = tmp_path / "frame.png"
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=s=2560x1440:d=1",
            "-frames:v",
            "1",
            str(png),
        ],
        check=True,
        timeout=60,
    )
    jpeg = shrink_image(png.read_bytes())
    assert jpeg.startswith(b"\xff\xd8")
    shrunk = tmp_path / "frame.jpg"
    shrunk.write_bytes(jpeg)
    size = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=p=0",
            str(shrunk),
        ],
        check=True,
        capture_output=True,
        text=True,
        timeout=30,
    ).stdout.strip()
    assert size == "1280,720"
    with pytest.raises(MediaError):
        shrink_image(b"not an image")
