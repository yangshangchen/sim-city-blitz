# -*- coding: utf-8 -*-
"""Synthesizes all sound effects from scratch (no samples, no network)."""
from __future__ import annotations

import math
import random
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "audio"
OUT.mkdir(parents=True, exist_ok=True)
SR = 44100


def t(duration):
    return np.arange(int(duration * SR), dtype=np.float32) / SR


def noise(n, seed):
    return np.random.default_rng(seed).uniform(-1, 1, n).astype(np.float32)


def lowpass(x, cutoff):
    spec = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1.0 / SR)
    spec *= 1.0 / (1.0 + (freqs / cutoff) ** 2)
    return np.fft.irfft(spec, len(x)).astype(np.float32)


def highpass(x, cutoff):
    spec = np.fft.rfft(x)
    freqs = np.fft.rfftfreq(len(x), 1.0 / SR)
    spec *= (freqs / cutoff) ** 2 / (1.0 + (freqs / cutoff) ** 2)
    return np.fft.irfft(spec, len(x)).astype(np.float32)


def bandpass(x, low, high):
    return lowpass(highpass(x, low), high)


def env_exp(n, decay, attack=0.002):
    x = np.arange(n, dtype=np.float32) / SR
    e = np.exp(-x * decay)
    a = int(attack * SR)
    if a > 0:
        e[:a] *= np.linspace(0, 1, a, dtype=np.float32)
    return e


def sweep(duration, f0, f1, decay=None, shape=1.0):
    x = t(duration)
    n = len(x)
    freq = f0 + (f1 - f0) * (x / max(duration, 1e-6)) ** shape
    phase = 2 * np.pi * np.cumsum(freq) / SR
    out = np.sin(phase).astype(np.float32)
    if decay:
        out *= env_exp(n, decay)
    return out


def add_at(dst, src, at_sec, gain=1.0):
    i = int(at_sec * SR)
    if i >= len(dst):
        return
    n = min(len(src), len(dst) - i)
    dst[i:i + n] += src[:n] * gain


def normalize(x, peak=0.92):
    m = float(np.max(np.abs(x))) if len(x) else 0.0
    if m < 1e-8:
        return x
    return x / m * peak


def soft_clip(x, drive=1.0):
    return np.tanh(x * drive) / np.tanh(drive)


def write(name, x, stereo=False, peak=0.92):
    x = normalize(np.asarray(x, dtype=np.float32), peak)
    if stereo:
        data = np.stack([x, np.roll(x, 23) * 0.97], axis=1)
        data = np.clip(data * 32767, -32768, 32767).astype(np.int16)
        ch = 2
    else:
        data = np.clip(x * 32767, -32768, 32767).astype(np.int16)
        ch = 1
    path = OUT / name
    with wave.open(str(path), "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data.tobytes())
    print(f"  {name:24s} {len(x) / SR:5.2f}s  {path.stat().st_size / 1024:.0f} KB")


def make_fire():
    dur = 0.72
    n = int(dur * SR)
    x = np.zeros(n, dtype=np.float32)
    thump = sweep(dur, 150, 44, decay=11, shape=0.5) * 0.95
    body = lowpass(noise(n, 1), 1300) * env_exp(n, 18) * 1.5
    crack = bandpass(noise(n, 2), 1400, 6000) * env_exp(n, 38) * 0.55
    x += thump + body + crack
    # pressure slap echo
    add_at(x, body[::2] * 0.4, 0.06, 1.0)
    write("fire_launcher.wav", soft_clip(x, 1.1), peak=0.9)


def make_explosion(name, dur=2.0, seed=10, bright=0.0, sub=1.0, peak=0.96):
    n = int(dur * SR)
    x = np.zeros(n, dtype=np.float32)
    white = noise(n, seed)
    brown = lowpass(white, 240 + bright * 300)
    rumble = highpass(brown, 28) * env_exp(n, 3.2) * 3.0
    crack = bandpass(noise(n, seed + 1), 700 + bright * 700, 4200 + bright * 2600) * env_exp(n, 12 - bright * 4) * (0.85 + bright * 0.6)
    mid = bandpass(noise(n, seed + 2), 160, 900) * env_exp(n, 7.0) * 1.4
    boom = sweep(dur, 68 + bright * 18, 27, decay=2.8, shape=0.6) * sub
    x += rumble + crack + mid + boom
    # debris tail
    tail = lowpass(noise(n, seed + 4), 520) * env_exp(n, 2.0) * 0.3
    add_at(x, tail, 0.18, 1.0)
    # short room echo
    add_at(x, lowpass(x, 900) * 0.24, 0.13, 1.0)
    write(name, soft_clip(x, 1.35), stereo=True, peak=peak)


def make_collapse():
    dur = 2.4
    n = int(dur * SR)
    x = lowpass(noise(n, 31), 320) * env_exp(n, 2.2) * 3.2
    x += bandpass(noise(n, 32), 300, 2600) * env_exp(n, 4.0) * 0.5
    rng = random.Random(33)
    for i in range(30):
        at = rng.uniform(0.02, 1.8)
        ln = rng.uniform(0.03, 0.12)
        nz = bandpass(noise(int(ln * SR), 400 + i), rng.uniform(300, 900), rng.uniform(1800, 5200))
        add_at(x, nz * env_exp(len(nz), 30) * rng.uniform(0.2, 0.65), at, 1.0)
    write("collapse.wav", soft_clip(x, 1.2), stereo=True, peak=0.9)


def click(seed=1, dur=0.045, freq=1700.0, gain=1.0):
    n = int(dur * SR)
    x = bandpass(noise(n, seed), freq * 0.55, freq * 1.9) * env_exp(n, 90)
    x += np.sin(2 * np.pi * freq * t(dur)) * env_exp(n, 120) * 0.5
    return x * gain


def make_reload():
    dur = 2.05
    n = int(dur * SR)
    x = np.zeros(n, dtype=np.float32)
    # slide out
    add_at(x, click(41, 0.05, 1200, 0.6), 0.10)
    sl = bandpass(noise(int(0.22 * SR), 42), 400, 2200) * np.hanning(int(0.22 * SR)).astype(np.float32)
    add_at(x, sl * 0.35, 0.18)
    # drum clunk
    th = sweep(0.18, 170, 65, decay=22) * 0.9
    add_at(x, th, 0.66)
    add_at(x, click(43, 0.06, 900, 0.75), 0.67)
    # ratchet clicks
    for i in range(6):
        add_at(x, click(50 + i, 0.03, 2100 + i * 80, 0.28), 0.86 + i * 0.055)
    # insert drum
    sl2 = bandpass(noise(int(0.3 * SR), 61), 300, 1800) * np.hanning(int(0.3 * SR)).astype(np.float32)
    add_at(x, sl2 * 0.4, 1.17)
    add_at(x, sweep(0.22, 130, 46, decay=19) * 0.95, 1.44)
    add_at(x, click(62, 0.07, 1000, 0.8), 1.45)
    add_at(x, click(63, 0.04, 2500, 0.5), 1.72)
    write("reload.wav", soft_clip(x, 1.0), peak=0.85)


def make_ui():
    dur = 0.16
    n = int(dur * SR)
    x = click(71, 0.035, 1900, 0.8)
    y = np.zeros(n, dtype=np.float32)
    add_at(y, x, 0.0)
    add_at(y, click(72, 0.035, 2500, 0.55), 0.055)
    write("mode_switch.wav", y, peak=0.75)
    write("ui_click.wav", click(73, 0.06, 1400, 1.0), peak=0.72)
    # hitmarker
    d = 0.11
    tt = t(d)
    ping = (np.sin(2 * np.pi * 1750 * tt) + 0.5 * np.sin(2 * np.pi * 2630 * tt)) * env_exp(len(tt), 38)
    write("hitmarker.wav", ping, peak=0.55)
    # barrel fuse warning
    d = 0.32
    tt = t(d)
    beep = np.sin(2 * np.pi * (780 + 900 * tt) * tt) * np.exp(-tt * 7) * 0.9
    hiss = highpass(noise(len(tt), 74), 3000) * np.exp(-tt * 6) * 0.3
    write("barrel_fuse.wav", beep + hiss, peak=0.7)


def make_water():
    dur = 1.6
    n = int(dur * SR)
    x = bandpass(noise(n, 81), 650, 6500)
    mod = 0.65 + 0.35 * np.sin(2 * np.pi * 5.5 * t(dur))
    x *= mod * env_exp(n, 1.2) * 0.8
    for i in range(12):
        add_at(x, click(90 + i, 0.03, 3000 + i * 120, 0.25), 0.05 + i * 0.11)
    write("water_burst.wav", x, peak=0.72)


def make_upgrade():
    # Rising four-note arpeggio + shimmer — weapon level-up cue
    dur = 0.95
    n = int(dur * SR)
    x = np.zeros(n, dtype=np.float32)
    notes = [523.25, 659.25, 783.99, 1046.50]
    for i, f in enumerate(notes):
        d = 0.42 if i == len(notes) - 1 else 0.22
        tt = t(d)
        env = np.minimum(1.0, tt / 0.008) * np.exp(-tt * (4.8 if i == len(notes) - 1 else 9.0))
        tone = (np.sin(2 * np.pi * f * tt) * 0.62 + np.sin(2 * np.pi * f * 2 * tt) * 0.18 + np.sin(2 * np.pi * f * 3 * tt) * 0.08) * env
        add_at(x, tone.astype(np.float32), 0.075 + i * 0.105)
        if i == len(notes) - 1:
            shimmer = bandpass(noise(len(tt), 211), 2800, 7800) * env * 0.16
            add_at(x, shimmer.astype(np.float32), 0.075 + i * 0.105)
    write("weapon_upgrade.wav", soft_clip(x, 1.05), peak=0.74)


def make_match_start():
    # Two-beacon sports start cue with a low punch
    dur = 0.95
    n = int(dur * SR)
    x = np.zeros(n, dtype=np.float32)
    for at, f in ((0.0, 392.0), (0.16, 523.25), (0.36, 783.99)):
        d = 0.34
        tt = t(d)
        env = np.minimum(1.0, tt / 0.006) * np.exp(-tt * 7.5)
        tone = (np.sin(2 * np.pi * f * tt) + 0.4 * np.sin(2 * np.pi * f * 2 * tt)) * env * 0.55
        add_at(x, tone.astype(np.float32), at)
    add_at(x, sweep(0.6, 120, 48, decay=7) * 0.65, 0.36)
    write("match_start.wav", soft_clip(x, 1.05), peak=0.78)


def make_ambient():
    dur = 12.0
    n = int(dur * SR)
    tt = t(dur)
    wind = bandpass(noise(n, 101), 90, 850)
    wind *= 0.20 + 0.10 * np.sin(2 * np.pi * 0.11 * tt) + 0.08 * np.sin(2 * np.pi * 0.23 * tt + 1.0)
    # leave chirps
    birds = np.zeros(n, dtype=np.float32)
    rng = random.Random(102)
    for i in range(18):
        at = rng.uniform(0.4, dur - 0.6)
        f0 = rng.uniform(2300, 4200)
        f1 = f0 * rng.uniform(0.7, 1.35)
        d = rng.uniform(0.08, 0.22)
        s = sweep(d, f0, f1, shape=0.8) * np.sin(np.linspace(0, np.pi, int(d * SR))) ** 2 * rng.uniform(0.03, 0.08)
        add_at(birds, s, at)
    x = wind * 0.55 + birds
    # seamless loop crossfade
    fade = int(0.6 * SR)
    x[:fade] = x[:fade] * np.linspace(0, 1, fade) + x[-fade:] * np.linspace(1, 0, fade)
    x = x[:-fade]
    write("ambient_city.wav", x, stereo=True, peak=0.38)


def make_steps():
    dur = 0.14
    n = int(dur * SR)
    x = lowpass(noise(n, 111), 420) * env_exp(n, 30) * 1.3
    x += bandpass(noise(n, 112), 900, 3200) * env_exp(n, 55) * 0.3
    write("footstep.wav", x, peak=0.5)


def main():
    print("Synthesizing audio ->", OUT)
    make_fire()
    make_explosion("explosion.wav", dur=2.1, seed=10, bright=0.0, sub=1.0)
    make_explosion("explosion_chain.wav", dur=1.6, seed=19, bright=0.75, sub=0.7)
    make_collapse()
    make_reload()
    make_ui()
    make_water()
    make_upgrade()
    make_match_start()
    make_ambient()
    make_steps()
    print("Done:", len(list(OUT.glob("*.wav"))), "WAV files")


if __name__ == "__main__":
    main()
