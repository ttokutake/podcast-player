import { mkdirSync, writeFileSync } from "node:fs";

const output = new URL("../public/audio/", import.meta.url);
mkdirSync(output, { recursive: true });
const sampleRate = 16000;

for (const [name, seconds, notes] of [
  ["morning", 24, [261.63, 329.63, 392, 523.25]],
  ["evening", 32, [220, 261.63, 329.63, 440]],
]) {
  const count = seconds * sampleRate;
  const wave = Buffer.alloc(44 + count * 2);
  wave.write("RIFF", 0);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.write("WAVEfmt ", 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(sampleRate, 24);
  wave.writeUInt32LE(sampleRate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write("data", 36);
  wave.writeUInt32LE(count * 2, 40);

  for (let index = 0; index < count; index += 1) {
    const time = index / sampleRate;
    const age = time % 0.75;
    const envelope = Math.min(age * 60, 1) * Math.exp(-5 * age);
    const frequency = notes[Math.floor(time / 0.75) % notes.length];
    wave.writeInt16LE(
      Math.round(3600 * envelope * Math.sin(2 * Math.PI * frequency * time)),
      44 + index * 2,
    );
  }
  writeFileSync(new URL(`${name}.wav`, output), wave);
}
