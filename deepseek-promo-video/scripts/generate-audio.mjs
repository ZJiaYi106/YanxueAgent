import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 44100;
const DURATION_SECONDS = 32.5;
const NUM_SAMPLES = Math.floor(SAMPLE_RATE * DURATION_SECONDS);

// Scene start times in seconds (matches SCENE_STARTS / 30fps)
const SCENE_TIMES = [0, 5.0, 11.0, 16.5, 22.5, 27.5];

// Cinematic chord progression (freqs in Hz): Dm9 -> Bbmaj7 -> Fmaj7 -> Csus4/C
const CHORDS = [
  { start: 0.0, end: 5.0, bass: 73.42, notes: [146.83, 220.0, 261.63, 329.63] },   // Dm9
  { start: 5.0, end: 11.0, bass: 58.27, notes: [174.61, 220.0, 293.66, 349.23] },  // Bbmaj7
  { start: 11.0, end: 16.5, bass: 87.31, notes: [174.61, 261.63, 329.63, 440.0] }, // Fmaj7
  { start: 16.5, end: 22.5, bass: 65.41, notes: [196.0, 261.63, 329.63, 392.0] },  // C
  { start: 22.5, end: 27.5, bass: 73.42, notes: [146.83, 220.0, 293.66, 349.23] }, // Dm7
  { start: 27.5, end: 32.5, bass: 87.31, notes: [174.61, 261.63, 349.23, 523.25] },// Fmaj7 resolve
];

function deterministicNoise(i) {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function softClip(x) {
  return Math.tanh(x);
}

console.log('Synthesizing cinematic DeepSeek soundtrack...');
const left = new Float32Array(NUM_SAMPLES);
const right = new Float32Array(NUM_SAMPLES);

// 1. Warm evolving pad + sub-bass + melodic arpeggio
for (let i = 0; i < NUM_SAMPLES; i++) {
  const t = i / SAMPLE_RATE;

  // Overall fade in / fade out
  const masterEnv =
    Math.min(1, t / 0.8) * Math.min(1, Math.max(0, (DURATION_SECONDS - t) / 1.5));

  // Find current chord
  let chord = CHORDS[CHORDS.length - 1];
  for (const c of CHORDS) {
    if (t >= c.start && t < c.end) {
      chord = c;
      break;
    }
  }

  const chordProgress = (t - chord.start) / (chord.end - chord.start);
  const chordEnv =
    Math.min(1, (t - chord.start) / 0.35) *
    Math.min(1, Math.max(0.15, (chord.end - t) / 0.35));

  // Sub bass with subtle pulse
  const bassPulse = 0.65 + 0.35 * Math.sin(2 * Math.PI * 2.0 * t);
  const subBass =
    (Math.sin(2 * Math.PI * chord.bass * t) * 0.75 +
      Math.sin(2 * Math.PI * chord.bass * 2 * t) * 0.25) *
    0.22 *
    bassPulse;

  // Stereo detuned pad voices
  let padL = 0;
  let padR = 0;
  for (let n = 0; n < chord.notes.length; n++) {
    const f = chord.notes[n];
    const detune = 0.003 * (n % 2 === 0 ? 1 : -1);
    const v1 = Math.sin(2 * Math.PI * f * (1 + detune) * t);
    const v2 = Math.sin(2 * Math.PI * f * (1 - detune) * t + 0.5);
    const harmonic = Math.sin(2 * Math.PI * f * 2 * t) * 0.18;
    const pan = n / (chord.notes.length - 1); // 0..1
    padL += (v1 + harmonic) * (1 - pan * 0.45);
    padR += (v2 + harmonic) * (0.55 + pan * 0.45);
  }
  padL *= 0.055 * chordEnv;
  padR *= 0.055 * chordEnv;

  // Rhythmic synth arpeggio (16th-note pulse at 120 BPM = 8 steps/sec)
  const stepDuration = 0.25; // 8th notes at 120 BPM
  const stepIndex = Math.floor(t / stepDuration);
  const stepLocal = (t % stepDuration) / stepDuration;
  const arpEnv = Math.exp(-stepLocal * 7.5) * (t >= 2.0 ? 1 : t / 2.0);
  const noteFreq = chord.notes[stepIndex % chord.notes.length] * 2;
  const arpOsc =
    Math.sin(2 * Math.PI * noteFreq * t) * 0.65 +
    Math.sin(2 * Math.PI * noteFreq * 2 * t) * 0.2;
  const arpPan = 0.5 + 0.35 * Math.sin(stepIndex * 0.9);
  const arpGain = chordProgress > 0.85 ? 0.05 : 0.085;
  const arpL = arpOsc * arpEnv * arpGain * (1 - arpPan * 0.5);
  const arpR = arpOsc * arpEnv * arpGain * (0.5 + arpPan * 0.5);

  // Soft kick / heartbeat pulse on beats (every 0.5s) starting at 5.0s
  let kick = 0;
  if (t >= 4.9 && t < 29.0) {
    const beatT = (t - 5.0) % 0.5;
    if (beatT >= 0 && beatT < 0.22) {
      const kickFreq = 48 + 90 * Math.exp(-beatT * 32);
      const kickEnv = Math.exp(-beatT * 18);
      kick = Math.sin(2 * Math.PI * kickFreq * beatT) * kickEnv * 0.18;
    }
  }

  left[i] = (subBass + padL + arpL + kick) * masterEnv;
  right[i] = (subBass + padR + arpR + kick) * masterEnv;
}

// 2. Add scene transition chimes & soft air whooshes
for (let s = 0; s < SCENE_TIMES.length; s++) {
  const hitTime = SCENE_TIMES[s];
  const startSample = Math.max(0, Math.floor((hitTime - 0.18) * SAMPLE_RATE));
  const lengthSamples = Math.floor(1.4 * SAMPLE_RATE);

  const chimeFreq = s === 0 ? 587.33 : s === SCENE_TIMES.length - 1 ? 880.0 : 659.25 + s * 40;

  for (let j = 0; j < lengthSamples; j++) {
    const idx = startSample + j;
    if (idx >= NUM_SAMPLES) break;

    const localT = j / SAMPLE_RATE; // 0..1.4s, peak around 0.18s
    const relT = localT - 0.18;

    // Airy swoosh peaking at transition point
    const swooshEnv =
      localT < 0.18
        ? Math.pow(localT / 0.18, 2.2)
        : Math.exp(-(localT - 0.18) * 5.0);
    const noise = deterministicNoise(idx) * swooshEnv * 0.055;

    // Crystalline chime right at hitTime
    let chime = 0;
    if (relT >= 0) {
      const chimeEnv = Math.exp(-relT * 3.8) * Math.min(1, relT / 0.01);
      chime =
        (Math.sin(2 * Math.PI * chimeFreq * relT) * 0.7 +
          Math.sin(2 * Math.PI * chimeFreq * 1.5 * relT) * 0.3) *
        chimeEnv *
        0.1;
    }

    left[idx] += noise * 0.8 + chime * 0.85;
    right[idx] += noise * 1.0 + chime * 1.0;
  }
}

// 3. Encode 16-bit PCM Stereo WAV
const numChannels = 2;
const bitsPerSample = 16;
const byteRate = (SAMPLE_RATE * numChannels * bitsPerSample) / 8;
const blockAlign = (numChannels * bitsPerSample) / 8;
const dataSize = NUM_SAMPLES * numChannels * 2;
const buffer = Buffer.alloc(44 + dataSize);

buffer.write('RIFF', 0);
buffer.writeUInt32LE(36 + dataSize, 4);
buffer.write('WAVE', 8);
buffer.write('fmt ', 12);
buffer.writeUInt32LE(16, 16); // PCM
buffer.writeUInt16LE(1, 20);  // Linear PCM
buffer.writeUInt16LE(numChannels, 22);
buffer.writeUInt32LE(SAMPLE_RATE, 24);
buffer.writeUInt32LE(byteRate, 28);
buffer.writeUInt16LE(blockAlign, 32);
buffer.writeUInt16LE(bitsPerSample, 34);
buffer.write('data', 36);
buffer.writeUInt32LE(dataSize, 40);

let offset = 44;
for (let i = 0; i < NUM_SAMPLES; i++) {
  const l = Math.max(-1, Math.min(1, softClip(left[i] * 0.92)));
  const r = Math.max(-1, Math.min(1, softClip(right[i] * 0.92)));
  buffer.writeInt16LE(Math.round(l * 32767), offset);
  buffer.writeInt16LE(Math.round(r * 32767), offset + 2);
  offset += 4;
}

const outPath = path.resolve(process.cwd(), 'public', 'soundtrack.wav');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, buffer);
console.log(`Generated ${outPath} (${(buffer.length / (1024 * 1024)).toFixed(2)} MB)`);
