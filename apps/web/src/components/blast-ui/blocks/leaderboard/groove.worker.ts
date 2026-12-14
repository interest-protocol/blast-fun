// One 16-bar score, mixed only on opt-in. The audio clock runs the entire
// groove, including swing and echoes, without timers or per-note audio nodes.
const rate = 24000;
const step = 0.13;
const tau = Math.PI * 2;
const sin = Math.sin;
const decay = (x: number) => Math.exp(-x);
const noise = () => Math.random() * 2 - 1;

function sample(seconds: number, render: (time: number) => number) {
  const values = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < values.length; i++) {
    values[i] =
      render(i / rate) * Math.min(1, i / 48, (values.length - i) / 240);
  }
  return values;
}

function score() {
  const track = new Float32Array(16 * 16 * step * rate);
  const hits = new Map<number, Float32Array>();
  function tone(midi: number, instrument: "pan" | "bass" | "chop") {
    const key =
      midi + (instrument === "pan" ? 0 : instrument === "bass" ? 128 : 256);
    let note = hits.get(key);
    if (!note) {
      const hz = 440 * 2 ** ((midi - 69) / 12);
      note = sample(instrument === "pan" ? 0.75 : 0.36, (t) => {
        const p = tau * hz * t;
        if (instrument === "bass")
          return (
            (sin(p) + 0.32 * sin(2 * p) + 0.15 * sin(3 * p)) *
            decay(6 * t) *
            Math.min(1, t * 80)
          );
        if (instrument === "chop")
          return (
            (sin(p) +
              0.6 * sin(p * 1.006) +
              0.5 * sin(2 * p) +
              0.25 * sin(3 * p)) *
            decay(13 * t)
          );
        // Steel pan with a very short metallic attack and a round sustain.
        return (
          (sin(p + 0.55 * sin(2.01 * p) * decay(19 * t)) +
            0.35 * sin(2.006 * p) * decay(4 * t) +
            0.21 * sin(3.96 * p) * decay(23 * t)) *
          decay(6 * t)
        );
      });
      hits.set(key, note);
    }
    return note;
  }
  function mix(at: number, sound: Float32Array, gain: number) {
    // Wrap decays into bar one to keep the seam inaudible.
    const start = Math.round(at * step * rate);
    for (let i = 0; i < sound.length; i++)
      track[(start + i) % track.length] += sound[i] * gain;
  }
  const kick = sample(
    0.26,
    (t) => sin(tau * (63 * t + 1.25 * (1 - decay(42 * t)))) * decay(15 * t),
  );
  const conga = sample(
    0.24,
    (t) => sin(tau * (208 * t + 0.38 * (1 - decay(52 * t)))) * decay(19 * t),
  );
  let last = 0;
  const shake = sample(0.093, (t) => {
    const n = noise(),
      high = n - last;
    last = n;
    return high * decay(42 * t) * Math.min(1, 120 * t);
  });
  let low = 0;
  const clap = sample(0.25, (t) => {
    low += 0.44 * (noise() - low);
    return (
      low *
      (t < 0.035 ? 0.5 + 0.5 * sin(tau * 81 * t) : decay(19 * (t - 0.035)))
    );
  });
  // Bass root, then the upper voices of Fmaj7, G6, Em7 and Am7.
  const chords = [
    [41, 57, 60, 64, 67],
    [43, 55, 59, 62, 64],
    [40, 55, 59, 62, 64],
    [45, 55, 60, 64, 69],
  ];
  const melody = [
    [
      [0, 72],
      [3, 76],
      [6, 79],
      [10, 81],
      [14, 79],
    ],
    [
      [2, 76],
      [5, 74],
      [10, 71],
      [12, 74],
    ],
    [
      [0, 76],
      [3, 79],
      [6, 83],
      [11, 79],
      [14, 76],
    ],
    [
      [2, 72],
      [6, 69],
      [12, 72],
      [14, 74],
    ],
    [
      [0, 76],
      [6, 72],
      [9, 69],
      [12, 72],
    ],
    [
      [2, 71],
      [5, 74],
      [8, 79],
      [14, 74],
    ],
    [
      [0, 71],
      [6, 67],
      [10, 71],
      [13, 74],
    ],
    [
      [0, 72],
      [3, 76],
      [6, 81],
      [10, 79],
      [12, 76],
    ],
  ];
  function drums(bar: number, beat: number, breakdown: boolean) {
    for (let i = 0; i < 16; i++) {
      if (!breakdown || i % 2 === 0)
        mix(
          beat + i + (i % 2 ? 0.07 : 0),
          shake,
          [0.026, 0.016, 0.051, 0.019][i % 4],
        );
    }
    for (const i of bar % 2 ? [0, 6, 10] : [0, 7, 10])
      mix(beat + i, kick, 0.15);
    for (const i of [4, 12]) mix(beat + i + 0.035, clap, 0.112);
    for (const i of bar % 2 ? [3, 9, 14] : [3, 11, 15])
      mix(beat + i + 0.06, conga, 0.045);
  }
  function harmony(bar: number, beat: number) {
    const [root, ...voicing] = chords[bar % 4];
    for (const i of [0, 6, 10, 14])
      mix(
        beat + i,
        tone(root + (i === 10 ? 7 : i === 14 ? 12 : 0), "bass"),
        i === 14 ? 0.085 : 0.127,
      );
    for (const i of bar % 2 ? [2, 7, 10, 14] : [2, 6, 11, 14]) {
      voicing.forEach((m, k) =>
        mix(beat + i + k * 0.042, tone(m, "chop"), i === 14 ? 0.017 : 0.027),
      );
    }
  }
  function leadLine(bar: number, beat: number) {
    for (const [i, m] of melody[(bar + (bar >= 12 ? 4 : 0)) % 8]) {
      const lead = tone(m, "pan");
      mix(beat + i, lead, 0.112);
      mix(beat + i + 3, lead, 0.023);
      if (bar >= 12) mix(beat + i, tone(m - 12, "pan"), 0.04);
    }
  }
  for (let bar = 0; bar < 16; bar++) {
    const beat = bar * 16;
    const breakdown = bar >= 8 && bar < 12;
    drums(bar, beat, breakdown);
    harmony(bar, beat);
    if (!breakdown || bar % 2) leadLine(bar, beat);
  }
  return track;
}

const track = score();
self.postMessage(track, { transfer: [track.buffer] });
