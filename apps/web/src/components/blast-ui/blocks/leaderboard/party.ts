const rate = 24000;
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

function buffer(a: AudioContext, data: Float32Array) {
  const b = a.createBuffer(1, data.length, rate);
  b.getChannelData(0).set(data);
  return b;
}

function bloom() {
  let lo = 0;
  const pop = sample(0.92, (t) => {
    lo += 0.28 * (noise() - lo);
    const puff = sin(tau * (195 * t + 4.4 * (1 - decay(49 * t))));
    return (
      0.2 * puff * decay(32 * t) +
      lo * 0.72 * decay(8 * t) +
      noise() * 0.16 * decay(38 * t)
    );
  });
  // A scatter of tiny, irregular crackles follows the initial confetti pop.
  for (let j = 0; j < 68; j++) {
    const at = 0.046 + Math.random() ** 1.5 * 0.79;
    const freq = 1100 + Math.random() * 4400;
    const volume = (0.068 + Math.random() * 0.17) * decay(1.95 * at);
    for (let i = 0; i < rate * 0.03; i++) {
      const t = i / rate;
      pop[Math.floor(at * rate) + i] +=
        volume * (noise() + 0.18 * sin(tau * freq * t)) * decay(225 * t);
    }
  }
  return pop;
}

export function party(a: AudioContext) {
  // Mix the score in a short-lived worker, outside the UI thread.
  const worker = new Worker(new URL("./groove.worker.ts", import.meta.url), {
    type: "module",
  });
  const dispose = () => worker.terminate();
  worker.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    dispose();
    if (a.state === "closed") return;
    const music = a.createBufferSource();
    music.buffer = buffer(a, data);
    music.loop = true;
    music.connect(a.destination);
    music.start();
  };
  worker.onerror = dispose;
  const pops = Array.from({ length: 3 }, () => buffer(a, bloom()));
  const whistle = buffer(
    a,
    sample(0.35, (t) => {
      const pitch = tau * (480 * t + 1020 * t * t) + 0.37 * sin(115 * t);
      return (
        (sin(pitch) + 0.26 * sin(2 * pitch) + 0.5 * noise()) *
        sin((Math.PI * t) / 0.35) ** 2
      );
    }),
  );
  function play(sound: AudioBuffer, x: number, volume: number, pitch: number) {
    if (a.state !== "running" || document.hidden) return;
    const source = a.createBufferSource(),
      pan = a.createStereoPanner(),
      gain = a.createGain();
    source.buffer = sound;
    source.playbackRate.value = pitch;
    gain.gain.value = volume;
    pan.pan.value = (x - 0.5) * 1.3;
    source.connect(gain).connect(pan).connect(a.destination);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      pan.disconnect();
    };
    source.start();
  }
  return {
    context: a,
    close() {
      dispose();
      void a.close();
    },
    rise(x: number) {
      play(whistle, x, 0.023, 1 + 0.16 * x);
    },
    burst(x: number, size: number) {
      play(
        pops[Math.floor(Math.random() * pops.length)],
        x,
        0.35 * Math.min(1, size),
        1.46 - size * 0.41,
      );
    },
  };
}
