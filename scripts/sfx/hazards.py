"""Fire, lava, volcanoes, tornadoes, mudslides and shaking ground."""

from __future__ import annotations

import numpy as np

from dsp import (
    TWO_PI, axis, band, causal, decay, drift, fade_ends, heavy_tail, highpass, line, lowpass, moving, noise,
    outdoors, place, profile, resonance, samples, saturate, scatter, solid_modes, struck, sweep, unit_peak, unit_rms,
)

# --- Fire --------------------------------------------------------------------


def snap_grain(rng):
    """Steam splitting a fibre: a click a millisecond long ringing the wood round it."""
    count = samples(rng.uniform(0.006, 0.03))
    click = rng.standard_normal(count) * decay(count, rng.uniform(0.0003, 0.0018), 0.0001)
    hz = rng.uniform(900, 7000)
    body = np.sin(TWO_PI * hz * axis(count)) * decay(count, rng.uniform(0.0008, 0.004), 0.0002)
    return unit_peak(unit_peak(causal(click, highpass(rng.uniform(500, 3500), 1))) + 0.5 * body)


def snaps(count, rng, per_second, ceiling=14.0):
    bank = [snap_grain(rng) for _ in range(60)]
    # Snaps come in flurries, as a log settles, not evenly.
    flurry = np.maximum(drift(count, rng, 2.5) + 0.15, 0.04) ** 2
    small = scatter(count, rng, per_second, bank, heavy_tail(rng, 1.1, ceiling), flurry)
    return small + 0.12 * scatter(count, rng, per_second * 4, bank, heavy_tail(rng, 0.6, 3), flurry)


FLAME_BED = profile({30: -5, 63: 0, 125: -1, 250: -6, 500: -11, 1000: -15, 2000: -19, 4000: -22, 8000: -26, 16000: -34})


def fire(rng, _variant):
    count = samples(12)
    flicker = 1 + 0.30 * drift(count, rng, 7) + 0.22 * drift(count, rng, 1.2)
    bed = noise(count, rng, FLAME_BED) * flicker
    hiss = noise(count, rng, highpass(3500, 1)) * (1 + 0.5 * drift(count, rng, 3)) * 0.03
    return bed + hiss + 0.30 * unit_rms(snaps(count, rng, 16))


def ignite(rng, variant):
    count = samples(1.5)
    swell = line(count, [(0, 0), (0.09 + 0.03 * variant, 1), (0.35, 0.45), (1, 0)])
    centre = line(count, [(0, 250), (0.12, 1500), (0.4, 600), (1, 220)])
    rush = moving(rng.standard_normal(count) * (1 + 0.5 * drift(count, rng, 24)),
                  lambda f, t: band(centre[min(samples(t), count - 1)] * 0.25, centre[min(samples(t), count - 1)] * 1.6, 1)(f))
    whump = sweep(line(count, [(0, 95), (0.2, 52), (1, 40)])) * decay(count, 0.12, 0.02)
    out = unit_peak(rush * swell) + 0.55 * whump + 0.35 * unit_peak(snaps(count, rng, 40)) * swell
    return fade_ends(out, end=0.4)


# --- Volcano -----------------------------------------------------------------


def blast(count, rng, seconds, boom_hz, dark_hz):
    """An explosion: one sharp front, then gas roaring darker as it spreads."""
    t = axis(count)
    front = causal(rng.standard_normal(count) * decay(count, 0.012, 0.0004), lowpass(dark_hz * 4, 1))
    roar = moving(rng.standard_normal(count),
                  lambda f, s: lowpass(max(90.0, dark_hz * np.exp(-s / (seconds * 0.45))), 1)(f) * highpass(32, 2)(f))
    roar = unit_peak(roar * decay(count, seconds, 0.006) * (1 + 0.35 * drift(count, rng, 9)))
    boom = np.sin(TWO_PI * boom_hz * (t + 0.05 * (1 - np.exp(-t / 0.05)))) * decay(count, seconds * 0.4, 0.004)
    return 0.55 * unit_peak(front) + roar + 0.6 * boom


def falling_rock(count, rng, per_second, density, low_hz=140, high_hz=900):
    bank = []
    for _ in range(24):
        size = samples(0.12)
        bank.append(unit_peak(struck(size, rng, solid_modes(rng, rng.uniform(low_hz, high_hz), 6, 0.022, 0.6), 0.8, 3500)))
    return scatter(count, rng, per_second, bank, heavy_tail(rng, 0.9, 6), density)


def eruption_blast(rng, variant):
    count = samples(6)
    out = blast(count, rng, 1.5 + 0.3 * variant, 38 + 5 * variant, 900)
    rocks = falling_rock(count, rng, 26, line(count, [(0, 0), (0.12, 0.1), (0.3, 1), (1, 0)]))
    out = outdoors(out + 0.10 * rocks, rng, 0.5, 3.5, 500, 0.15)
    return fade_ends(saturate(out, 2.2), end=1.5)


def eruption(rng, _variant):
    count = samples(12)
    pulse = np.maximum(0.55 + 0.45 * drift(count, rng, 1.6) + 0.2 * drift(count, rng, 7), 0.08)
    jet = noise(count, rng, profile({30: -4, 60: 0, 125: -1, 250: -5, 500: -10, 1000: -15, 2000: -20, 4000: -27, 8000: -36}))
    out = jet * pulse
    for _ in range(9):
        size = samples(1.6)
        place(out, rng.uniform(0.8, 2.0) * blast(size, rng, 0.35, rng.uniform(34, 60), 600) * line(size, [(0, 1), (0.6, 1), (1, 0)]),
              rng.uniform(0, 12))
    return out + 0.35 * falling_rock(count, rng, 14, pulse)


def bubble_grain(rng, low_hz, high_hz, rise=2.5):
    hz = np.exp(rng.uniform(np.log(low_hz), np.log(high_hz)))
    tau = 9 / hz * rng.uniform(0.6, 1.4)
    count = samples(min(tau * 7, 0.5))
    t = axis(count)
    return np.sin(TWO_PI * hz * (t + rise * t**2)) * decay(count, tau, 0.3 / hz)


def lava(rng, _variant):
    count = samples(10)
    gloops = [bubble_grain(rng, 55, 260, 3.5) for _ in range(40)]
    plops = scatter(count, rng, 7, gloops, heavy_tail(rng, 0.7, 3.5))
    hiss = noise(count, rng, band(1200, 7000, 1)) * np.maximum(0.6 + 0.6 * drift(count, rng, 1.2), 0.1)
    crust = snaps(count, rng, 9, 6)
    bed = noise(count, rng, profile({30: -3, 80: 0, 200: -8, 600: -20, 2000: -32, 8000: -45}))
    return 0.6 * unit_rms(plops) + 0.11 * hiss + 0.22 * unit_rms(crust) + 0.7 * bed


# --- Moving air and moving ground --------------------------------------------


def tornado(rng, _variant):
    """The freight train: a roar that throbs as the funnel turns, with debris in it."""
    count = samples(12)
    t = axis(count)
    turns_per_second = 14 / 12
    throb = 1 + 0.22 * np.sin(TWO_PI * turns_per_second * t) + 0.25 * drift(count, rng, 0.7) + 0.16 * drift(count, rng, 9)
    howl = 1 + 0.12 * np.sin(TWO_PI * turns_per_second * t + 1) + 0.12 * drift(count, rng, 0.8)
    roar = noise(count, rng, profile({30: -6, 63: -1, 125: 0, 250: -3, 500: -7, 1000: -12, 2000: -18, 4000: -25, 8000: -34}))

    def whine(f, s):
        v = howl[min(samples(s), count - 1)]
        return resonance(330 * v, 34)(f) + 0.7 * resonance(505 * v, 46)(f) + 0.25 * resonance(960 * v, 90)(f)

    moan = unit_rms(moving(rng.standard_normal(count), whine, 2048))
    return throb * (roar + 0.30 * moan) + 0.10 * falling_rock(count, rng, 16, throb, 200, 1800)


def mudslide(rng, _variant):
    count = samples(10)
    surge = np.maximum(0.7 + 0.35 * drift(count, rng, 1.4) + 0.18 * drift(count, rng, 8), 0.1)
    ground = noise(count, rng, profile({30: -2, 60: 0, 125: -3, 250: -8, 500: -13, 1000: -18, 2000: -24, 4000: -30, 8000: -38}))
    grit = noise(count, rng, band(500, 3500, 1)) * (1 + 0.8 * drift(count, rng, 30))
    slop = scatter(count, rng, 45, [bubble_grain(rng, 90, 600) for _ in range(30)], heavy_tail(rng, 0.7, 4), surge)
    rocks = falling_rock(count, rng, 40, surge)
    return surge * (ground + 0.14 * grit) + 0.25 * unit_rms(slop) + 0.55 * unit_rms(rocks)


def quake(rng, _variant):
    """Ground giving way: a rising shudder, the slip, then stone settling."""
    count = samples(5)
    swell = line(count, [(0, 0), (0.12, 0.7), (0.25, 1), (0.6, 0.4), (1, 0)])
    shudder = 1 + 0.55 * np.sin(TWO_PI * np.cumsum(11 + 4 * drift(count, rng, 2)) / 44100)
    ground = noise(count, rng, profile({28: -3, 50: 0, 110: -2, 250: -9, 700: -17, 2000: -27, 8000: -42}))
    rocks = falling_rock(count, rng, 48, line(count, [(0, 0), (0.2, 0.4), (0.35, 1), (0.8, 0.3), (1, 0)]))
    out = ground * swell * shudder + 0.8 * unit_rms(rocks) * line(count, [(0, 0), (0.3, 1), (1, 0.3)])
    return fade_ends(saturate(outdoors(out, rng, 0.3, 2.0, 700), 1.6), end=1.2)


def earth_moving(rng, _variant):
    """Soil and gravel dragged by a great hand; loops for as long as the ground is held."""
    count = samples(6)
    heave = np.maximum(0.8 + 0.25 * drift(count, rng, 3) + 0.2 * drift(count, rng, 14), 0.15)
    mass = noise(count, rng, profile({30: -7, 60: -1, 110: 0, 250: -5, 500: -10, 1000: -14, 2000: -18, 4000: -24, 9000: -36}))
    pebbles = []
    for _ in range(40):
        size = samples(0.03)
        pebbles.append(unit_peak(struck(size, rng, solid_modes(rng, rng.uniform(500, 2800), 4, 0.004, 0.5), 1.0, 6000)))
    gravel = scatter(count, rng, 420, pebbles, heavy_tail(rng, 0.9, 5), heave)
    return heave * mass + 0.42 * unit_rms(gravel) + 0.35 * unit_rms(falling_rock(count, rng, 14, heave, 110, 420))


def earth_thud(rng, variant):
    count = samples(0.9)
    push = causal(rng.standard_normal(count) * decay(count, 0.07, 0.008), lowpass(260 + 60 * variant, 2), highpass(35, 2))
    boom = sweep(line(count, [(0, 88 - 9 * variant), (0.25, 52), (1, 44)])) * decay(count, 0.11, 0.006)
    crumbs = falling_rock(count, rng, 60, line(count, [(0, 0), (0.08, 1), (0.5, 0.25), (1, 0)]), 350, 1900)
    return fade_ends(unit_peak(push) + 0.7 * boom + 0.28 * unit_peak(crumbs), end=0.3)
