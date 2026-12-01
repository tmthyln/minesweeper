/**
 * Small seeded PRNG (mulberry32) so boards are reproducible and shareable by seed.
 * The Python original used numpy's global RNG; seeding is an addition, not a behaviour change.
 */
export type Rng = () => number

export function mulberry32(seed: number): Rng {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) >>> 0
        let t = a
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

export function randomSeed(): number {
    const buf = new Uint32Array(1)
    crypto.getRandomValues(buf)
    return buf[0]
}

/** Fisher–Yates shuffle in place. */
export function shuffle<T>(arr: T[] | Uint8Array, rng: Rng): void {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        const tmp = arr[i]
        arr[i] = arr[j]
        arr[j] = tmp
    }
}
