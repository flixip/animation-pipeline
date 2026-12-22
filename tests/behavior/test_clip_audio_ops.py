"""剪辑区音频 CLIPLAB 工具 + 一键对拍 / 拍点吸附行为验收。"""
from __future__ import annotations

import pytest

from clip_scene import (
    INTRO_FILE,
    INTRO2_FILE,
    call,
    clip,
    disk_clip,
    disk_project,
    open_clip,
    wait_disk_clip,
    wait_disk_project,
)


def test_audio_cliplab_roundtrip(clip_app, writer):
    """CLIPLAB 音频：主轨 / 子轨占位、导入扩时长、属性、对拍、选中、删除都落盘。"""
    page, errors = clip_app
    assert call(page, "setBeatMap", {"bpm": 120, "beats": [{"at": 0.5}, {"at": 1.5}, {"at": 3.5}]})["ok"] is True
    wait_disk_project(writer, lambda p: len(p.get("beats", {}).get("beats", [])) == 3)

    # 主轴：加空占位（2s）+ 导入扩到源时长
    res = call(page, "addAudio", {"scope": "main", "id": "bgm", "at": 1.2})
    assert res["ok"] is True and res["id"] == "bgm" and res["scope"] == "main", res
    proj = wait_disk_project(writer, lambda p: p.get("mainAudio", [{}])[0].get("id") == "bgm")
    assert proj["mainAudio"][0] == {"id": "bgm", "src": "", "at": 1.2, "dur": 2}
    assert call(page, "importAudio", "main", "bgm", "media/audio/bgm.wav", 6.0)["ok"] is True
    proj = wait_disk_project(writer, lambda p: p.get("mainAudio", [{}])[0].get("src") == "media/audio/bgm.wav")
    assert proj["mainAudio"][0]["dur"] == 6 and proj["mainAudio"][0]["sourceDur"] == 6
    assert call(page, "setAudio", "main", "bgm", {"volume": 0.4, "muted": True})["ok"] is True
    proj = wait_disk_project(writer, lambda p: p.get("mainAudio", [{}])[0].get("volume") == 0.4)
    assert proj["mainAudio"][0]["muted"] is True

    # 一键主轨对拍：1.2 → 1.5（0.5s 内）
    aligned = call(page, "alignAudioToBeats", "main")
    assert aligned["ok"] is True and aligned["moved"] == 1, aligned
    wait_disk_project(writer, lambda p: p["mainAudio"][0]["at"] == 1.5)

    # 带路径直接加 + snapToBeat：3.3 → 3.5
    added = call(
        page,
        "addAudio",
        {"scope": "main", "id": "sfx", "at": 3.3, "src": "media/audio/sfx.wav", "sourceDur": 1.0, "snapToBeat": True},
    )
    assert added["ok"] is True, added
    proj = wait_disk_project(writer, lambda p: len(p.get("mainAudio", [])) == 2)
    assert proj["mainAudio"][1] == {
        "id": "sfx",
        "src": "media/audio/sfx.wav",
        "at": 3.5,
        "dur": 1,
        "sourceDur": 1,
    }

    # 选中 / 校验失败不写盘
    assert call(page, "selectAudio", "main", "sfx")["ok"] is True
    page.wait_for_function(
        "() => { const el = document.querySelector('[data-testid=\"audio-inspector\"]'); return el && el.getAttribute('data-scope') === 'main'; }"
    )
    assert call(page, "addAudio", {"scope": "bad"})["ok"] is False
    assert call(page, "addAudio", {"src": "media/audio/x.wav"})["ok"] is False  # 缺 sourceDur
    assert call(page, "addAudio", {"scope": "main", "id": "sfx"})["ok"] is False  # 重复 id
    assert call(page, "addAudio", {"scope": "main", "dur": 1, "nope": 1})["ok"] is False

    # 子轨：占位落 clip.audio；导入把 clip.duration 自动延长到 6.2
    assert open_clip(page, INTRO_FILE)["id"] == "intro"
    res = call(page, "addAudio", {"scope": "clip", "id": "voice", "at": 0.2})
    assert res["ok"] is True and res["scope"] == "clip", res
    assert wait_disk_clip(writer, INTRO_FILE, lambda d: d.get("audio", [{}])[0].get("id") == "voice")["audio"][0][
        "dur"
    ] == 2
    assert call(page, "importAudio", "clip", "voice", "media/audio/voice.wav", 6.0)["ok"] is True
    clip_disk = wait_disk_clip(writer, INTRO_FILE, lambda d: d.get("audio", [{}])[0].get("sourceDur") == 6)
    assert clip_disk["duration"] == 6.2
    assert clip_disk["audio"][0]["at"] == 0.2 and clip_disk["audio"][0]["dur"] == 6

    # 子轨属性 + 一键子轨对拍（clip 局部拍点 0.5 / 1.5 / 3.5）：3.3 → 3.5
    assert call(page, "setAudio", "clip", "voice", {"at": 3.3, "dur": 1.0})["ok"] is True
    wait_disk_clip(writer, INTRO_FILE, lambda d: d["audio"][0]["at"] == 3.3)
    aligned = call(page, "alignAudioToBeats", "clip")
    assert aligned["ok"] is True and aligned["moved"] == 1, aligned
    wait_disk_clip(writer, INTRO_FILE, lambda d: d["audio"][0]["at"] == 3.5)

    # 删除清掉 audio 字段
    assert call(page, "removeAudio", "clip", "voice")["ok"] is True
    wait_disk_clip(writer, INTRO_FILE, lambda d: "audio" not in d)
    assert call(page, "removeAudio", "clip", "voice")["ok"] is False
    assert errors == []


def test_audio_align_buttons_ui(clip_app, writer):
    """主轴 / 片段内轴「音频对拍」按钮走同一纯函数，UI 块出现且起点吸附拍点。"""
    page, errors = clip_app
    assert call(page, "setBeatMap", {"bpm": 120, "beats": [{"at": 0.5}, {"at": 1.5}]})["ok"] is True
    wait_disk_project(writer, lambda p: len(p.get("beats", {}).get("beats", [])) == 2)

    # 片段内轴：加子轨音频 → 时间轴出现音频块 → 点「音频对拍」0.2 → 0.5
    res = call(page, "addAudio", {"scope": "clip", "id": "voice", "at": 0.2, "dur": 1.0, "src": "media/audio/v.wav", "sourceDur": 2})
    assert res["ok"] is True
    page.wait_for_selector('[data-testid="clip-tl-audio"]')
    align_btn = page.locator('[data-testid="clip-audio-align-beat"]')
    assert align_btn.is_enabled()
    align_btn.click()
    wait_disk_clip(writer, INTRO_FILE, lambda d: d["audio"][0]["at"] == 0.5)

    # 主轴：返回主轴 → 主轨音频行出现 → 点「音频对拍」1.2 → 1.5
    assert call(page, "openClip", INTRO2_FILE)["ok"] is True
    assert call(page, "addAudio", {"scope": "main", "id": "bgm", "at": 1.2, "dur": 1.0})["ok"] is True
    page.locator(".clip-tl-back").first.click()
    page.wait_for_selector('[data-testid="clip-gtl-audio"]')
    main_btn = page.locator('[data-testid="clip-gtl-audio-align-beat"]')
    assert main_btn.is_enabled()
    main_btn.click()
    proj = wait_disk_project(writer, lambda p: p["mainAudio"][0]["at"] == 1.5)
    assert proj["mainAudio"][0]["id"] == "bgm"
    assert disk_clip(writer, INTRO2_FILE).get("audio") is None
    assert errors == []