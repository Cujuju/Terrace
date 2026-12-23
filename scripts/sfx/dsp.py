"""Synthesis toolkit shared by every sound recipe. numpy only.

Every filter works in the frequency domain on the whole clip, so a texture built
from these parts is circular: its last sample runs into its first, and a loop
has no splice to hide. One-shots pad with silence instead.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence

import numpy as np

SAMPLE_RATE_HZ = 44100
NYQUIST_HZ = SAMPLE_RATE_HZ / 2
TWO_PI = 2 * np.pi
SILENCE = 1e-12

Curve = Callable[[np.ndarray], np.ndarray]
Rng = np.random.Generator


def samples(seconds: float) -> int:
    return int(round(seconds * SAMPLE_RATE_HZ))


def axis(count: int) -> np.ndarray:
    return np.arange(count) / SAMPLE_RATE_HZ


def unit_rms(signal: np.ndarray) -> np.ndarray:
    return signal / max(float(np.sqrt(np.mean(signal**2))), SILENCE)


def unit_peak(signal: np.ndarray) -> np.ndarray:
    return signal / max(float(np.max(np.abs(signal))), SILENCE)


def db(value: float) -> float:
    return 10 ** (value / 20)


# --- Magnitude curves --------------------------------------------------------


def lowpass(hz: float, order: int = 2) -> Curve:
    return lambda f: 1 / np.sqrt(1 + (f / hz) ** (2 * order))


def highpass(hz: float, order: int = 2) -> Curve:
    return lambda f: 1 / np.sqrt(1 + (hz / np.maximum(f, 1e-3)) ** (2 * order))


def band(low_hz: float, high_hz: float, order: int = 2) -> Curve:
    low, high = highpass(low_hz, order), lowpass(high_hz, order)
    return lambda f: low(f) * high(f)


def resonance(hz: float, bandwidth_hz: float, gain: float = 1.0) -> Curve:
    return lambda f: gain / np.sqrt(1 + ((f - hz) / (bandwidth_hz / 2)) ** 2)


def profile(points: dict[float, float]) -> Curve:
    """Spectrum drawn as {hz: dB heard per octave}, straight lines on a log axis."""
    hz = np.log2(np.array(sorted(points)))
    level = np.array([points[key] for key in sorted(points)])
    # White noise doubles its energy each octave, so a flat octave spectrum falls as 1/sqrt(f).
    return lambda f: 10 ** (np.interp(np.log2(np.maximum(f, 1.0)), hz, level) / 20) / np.sqrt(np.maximum(f, 20.0))


# --- Filtering ---------------------------------------------------------------


def shape(signal: np.ndarray, *curves: Curve) -> np.ndarray:
    """Zero-phase and circular: for noise and other material without an onset."""
    spectrum = np.fft.rfft(signal)
    f = np.fft.rfftfreq(signal.size, 1 / SAMPLE_RATE_HZ)
    for curve in curves:
        spectrum *= curve(f)
    return np.fft.irfft(spectrum, signal.size)


def causal(signal: np.ndarray, *curves: Curve) -> np.ndarray:
    """Minimum phase and padded: keeps a transient's edge, with no pre-ringing."""
    size = 2 * int(2 ** np.ceil(np.log2(signal.size + 1)))
    f = np.fft.rfftfreq(size, 1 / SAMPLE_RATE_HZ)
    magnitude = np.ones(f.size)
    for curve in curves:
        magnitude = magnitude * curve(f)
    cepstrum = np.fft.irfft(np.log(np.maximum(magnitude, 1e-6)), size)
    fold = np.zeros(size)
    fold[0] = fold[size // 2] = 1
    fold[1 : size // 2] = 2
    response = np.exp(np.fft.rfft(cepstrum * fold))
    return np.fft.irfft(np.fft.rfft(signal, size) * response, size)[: signal.size]


def moving(
    signal: np.ndarray, curve_at: Callable[[np.ndarray, float], np.ndarray], frame: int = 1024
) -> np.ndarray:
    """Circular filter whose curve changes over time: curve_at(hz, seconds)."""
    hop = frame // 4
    count = int(np.ceil(signal.size / hop))
    window = np.hanning(frame + 1)[:-1]
    f = np.fft.rfftfreq(frame, 1 / SAMPLE_RATE_HZ)
    out, weight = np.zeros(signal.size), np.zeros(signal.size)
    for index in range(count):
        at = (np.arange(frame) + index * hop - frame // 2) % signal.size
        grain = np.fft.rfft(signal[at] * window)
        grain *= curve_at(f, index * hop / SAMPLE_RATE_HZ)
        np.add.at(out, at, np.fft.irfft(grain, frame) * window)
        np.add.at(weight, at, window**2)
    return out / np.maximum(weight, 1e-6)


# --- Sources -----------------------------------------------------------------


def noise(count: int, rng: Rng, *curves: Curve) -> np.ndarray:
    return unit_rms(shape(rng.standard_normal(count), *curves))


def drift(count: int, rng: Rng, hz: float) -> np.ndarray:
    """Smooth circular wander in about -1..1, with nothing faster than hz."""
    coarse = rng.standard_normal(max(8, int(count / SAMPLE_RATE_HZ * hz * 16)))
    f = np.fft.rfftfreq(coarse.size, count / SAMPLE_RATE_HZ / coarse.size)
    coarse = np.fft.irfft(np.fft.rfft(coarse) * np.exp(-((f / hz) ** 2)) * (f > 0), coarse.size)
    at = np.arange(count) * coarse.size / count
    left = at.astype(int)
    mix = (1 - np.cos(np.pi * (at - left))) / 2
    wave = coarse[left % coarse.size] * (1 - mix) + coarse[(left + 1) % coarse.size] * mix
    return np.clip(wave / max(2 * float(np.std(wave)), SILENCE), -1, 1)


def sweep(hz: np.ndarray, phase: float = 0.0) -> np.ndarray:
    return np.sin(phase + TWO_PI * np.cumsum(hz) / SAMPLE_RATE_HZ)


def scatter(
    count: int, rng: Rng, per_second: float, bank: Sequence[np.ndarray],
    level: Callable[[int], np.ndarray], density: np.ndarray | None = None,
) -> np.ndarray:
    """Strews a bank of grains over a circular clip at random times and levels."""
    total = rng.poisson(per_second * count / SAMPLE_RATE_HZ)
    if density is None:
        starts = rng.integers(0, count, total)
    else:
        cumulative = np.cumsum(np.maximum(density, 0))
        starts = np.searchsorted(cumulative, rng.uniform(0, cumulative[-1], total))
    starts = np.minimum(starts, count - 1)
    which = rng.integers(0, len(bank), total)
    gains = level(total) * rng.choice([-1.0, 1.0], total)
    spectrum = np.zeros(count // 2 + 1, dtype=complex)
    for index, grain in enumerate(bank):
        train = np.zeros(count)
        chosen = which == index
        np.add.at(train, starts[chosen], gains[chosen])
        spectrum += np.fft.rfft(train) * np.fft.rfft(grain[:count], count)
    return np.fft.irfft(spectrum, count)


def heavy_tail(rng: Rng, sigma: float, ceiling: float = 6.0) -> Callable[[int], np.ndarray]:
    """Many quiet grains, a few loud ones; the ceiling keeps one from being a click."""
    return lambda total: np.minimum(np.exp(sigma * rng.standard_normal(total)), ceiling)


# --- Struck and voiced bodies ------------------------------------------------


def decay(count: int, seconds: float, attack: float = 0.0005) -> np.ndarray:
    t = axis(count)
    return np.minimum(t / attack, 1) * np.exp(-t / seconds)


def struck(
    count: int, rng: Rng, modes: Sequence[tuple[float, float, float]], contact: float = 0.4,
    contact_hz: float = 4000,
) -> np.ndarray:
    """A solid body hit once: (hz, level, decay seconds) modes plus contact noise."""
    out = np.zeros(count)
    for hz, level, seconds in modes:
        if hz < NYQUIST_HZ * 0.9:
            out += level * decay(count, seconds) * np.sin(TWO_PI * hz * axis(count) + rng.uniform(0, 0.6))
    knock = causal(rng.standard_normal(count) * decay(count, 0.004), lowpass(contact_hz))
    return out + contact * unit_peak(knock)


def solid_modes(
    rng: Rng, base_hz: float, count: int, seconds: float, damping: float = 0.8, spread: float = 0.12
) -> list[tuple[float, float, float]]:
    """Inharmonic modes of an irregular lump: higher ones are weaker and die sooner."""
    ratios = 1 + np.cumsum(rng.uniform(0.35, 0.95, count))
    ratios[0] = 1
    ratios *= 1 + rng.uniform(-spread, spread, count)
    return [(base_hz * r, rng.uniform(0.5, 1) / r**0.7, seconds / r**damping) for r in ratios]


def glottal(
    hz: np.ndarray, rng: Rng, tilt: float = 1.1, jitter: float = 0.01, growl: float = 0.0,
    growl_ratio: float = 0.5, breath: float = 0.05,
) -> np.ndarray:
    """Throat source: a harmonic buzz with jitter, a subharmonic growl and breath."""
    count = hz.size
    wobble = 1 + jitter * drift(count, rng, 45) + jitter * drift(count, rng, 9)
    phase = TWO_PI * np.cumsum(hz * wobble) / SAMPLE_RATE_HZ
    top = min(70, int(NYQUIST_HZ * 0.85 / max(float(np.max(hz)), 1)))
    out = np.zeros(count)
    for k in range(1, max(top, 1) + 1):
        out += np.cos(k * phase + 0.35 * k) / k**tilt
    if growl > 0:
        rough = 0.5 + 0.5 * np.cos(growl_ratio * phase + 1.5 * drift(count, rng, 25))
        out *= 1 - growl * rough
    puff = 0.35 + 0.65 * (0.5 + 0.5 * np.cos(phase)) ** 2
    return unit_rms(out) + breath * noise(count, rng, highpass(500)) * puff


def formants(
    signal: np.ndarray, tracks: Sequence[tuple[np.ndarray | float, float, float]], floor: float = 0.03
) -> np.ndarray:
    """Vocal tract: (centre hz or per-sample track, bandwidth hz, level) peaks."""

    def curve(f: np.ndarray, seconds: float) -> np.ndarray:
        total = np.full(f.size, floor)
        at = min(samples(seconds), signal.size - 1)
        for centre, width, level in tracks:
            hz = centre if np.isscalar(centre) else centre[at]
            total = total + level / (1 + ((f - hz) / (width / 2)) ** 2)
        return total

    return moving(signal, curve)


def line(count: int, points: Sequence[tuple[float, float]]) -> np.ndarray:
    """Eased curve through (fraction of the clip, value) points."""
    at = np.linspace(0, 1, count)
    x = np.array([p[0] for p in points])
    y = np.array([p[1] for p in points], dtype=float)
    segment = np.clip(np.searchsorted(x, at, side="right") - 1, 0, x.size - 2)
    mix = np.clip((at - x[segment]) / np.maximum(x[segment + 1] - x[segment], 1e-9), 0, 1)
    mix = mix * mix * (3 - 2 * mix)
    return y[segment] * (1 - mix) + y[segment + 1] * mix


# --- Space -------------------------------------------------------------------


def convolve(signal: np.ndarray, impulse: np.ndarray, circular: bool = False) -> np.ndarray:
    size = signal.size if circular else signal.size + impulse.size
    wet = np.fft.irfft(np.fft.rfft(signal, size) * np.fft.rfft(impulse[:size], size), size)
    return wet[: signal.size]


def outdoors(
    signal: np.ndarray, rng: Rng, mix: float = 0.25, rt60: float = 1.4, dark_hz: float = 2200,
    predelay: float = 0.03, circular: bool = False,
) -> np.ndarray:
    """Open-air reflections: sparse early returns thickening into a dark tail."""
    count = samples(rt60 * 1.1)
    t = axis(count)
    sparse = rng.standard_normal(count) * (rng.uniform(0, 1, count) < np.minimum(0.004 + t * 0.8, 1))
    impulse = causal(sparse * np.exp(-6.9 * t / rt60), lowpass(dark_hz, 1), highpass(90, 1))
    impulse = np.concatenate([np.zeros(samples(predelay)), impulse])
    impulse /= np.sqrt(np.sum(impulse**2))
    return signal + mix * convolve(signal, impulse, circular)


def pan(signal: np.ndarray, position: float) -> np.ndarray:
    """Equal-power stereo placement, -1 left to 1 right."""
    angle = (position + 1) * np.pi / 4
    return np.stack([np.cos(angle) * signal, np.sin(angle) * signal])


def place(out: np.ndarray, signal: np.ndarray, at_seconds: float) -> None:
    """Adds a mono or stereo clip into a circular mix at a time."""
    index = (np.arange(signal.shape[-1]) + samples(at_seconds)) % out.shape[-1]
    if out.ndim == 1:
        np.add.at(out, index, signal)
        return
    for channel in range(out.shape[0]):
        np.add.at(out[channel], index, signal if signal.ndim == 1 else signal[channel])


def fade_ends(signal: np.ndarray, start: float = 0.002, end: float = 0.08) -> np.ndarray:
    out = signal.copy()
    head, tail = samples(start), min(samples(end), signal.shape[-1])
    out[..., :head] *= np.linspace(0, 1, head)
    out[..., -tail:] *= (1 + np.cos(np.linspace(0, np.pi, tail))) / 2
    return out


def saturate(signal: np.ndarray, drive: float) -> np.ndarray:
    return np.tanh(drive * unit_peak(signal)) / np.tanh(drive)
