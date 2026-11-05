# Ultron's default local voice: "Executive"

Chosen by the owner on 2026-11-05 (option A of the everyday-voice round). Free, runs on the Mac, no network.

**Character:** a middle-aged American man, professional, clear and unhurried; gravel only in the low end; a faint metallic edge. No sarcasm, no jumps. This is the everyday voice. The silver voice and the volatile bursts are separate "mood" layers for chosen moments, not the default.

## Engine
- **Kokoro 82M** (Apache-2.0) through `kokoro-onnx` (ONNX Runtime), model `kokoro-v1.0.onnx` (about 310 MB) and `voices-v1.0.bin` (about 27 MB), from the kokoro-onnx project's `model-files-v1.0` release.
- Voice style: **`am_michael`**, language `en-us`, speed **0.98**.
- On an Apple M2 (CPU) a short sentence is ready in about one second, faster than it plays, so it can speak sentence by sentence.

## Effects chain (ffmpeg filter graph, 24 kHz mono)
In order, applied to the Kokoro output:

1. Pitch down to 0.93 without changing speed: `asetrate=22320,aresample=24000,atempo=1.0753`
2. `highpass=f=90`, `bass=g=2:f=130`, `equalizer=f=2500:t=q:w=1:g=2` (presence), `equalizer=f=7000:t=h:w=2000:g=-1`
3. Faint metal: ring modulation with a 233 Hz sine, mixed at 0.15 (`asplit`, `amultiply` with `sine=f=233`, `amix ... weights=1 0.15`, `volume=1.6`), then `aecho=0.7:0.5:6:0.25`
4. Gravel: pink noise multiplied by the voice (so it only exists while speaking) mixed at 0.12, then `asoftclip=type=tanh:param=1.2`, `acrusher=bits=12:mix=0.10:mode=lin`
5. `acompressor=threshold=-20dB:ratio=3:attack=6:release=150`
6. Loudness: `loudnorm=I=-18:TP=-2`

The generator script used for the listening round was `gen10.py` (voice "executive"); this file is the authoritative recipe.

## Plan for use in the app
- Voice is a **plug-in slot** (like models): default = this local voice; optional premium voice through the user's own ElevenLabs key (see `docs/ultron-voice-brief.md`).
- Speak sentence by sentence as the answer streams; allow interruption.
- Mood layers (silver, volatile bursts) are chosen per phrase by the model, never constant.
