// Text-to-speech with two voices:
//   1. "gemini"  - natural Gemini TTS voice, streamed from the main process
//   2. "system"  - the built-in browser/OS voice, used as the fallback
//
// To keep the delay short the Gemini audio is STREAMED: playback starts as soon
// as the first piece arrives, and later pieces are queued back to back.
// If Gemini hasn't produced any audio after FIRST_CHUNK_TIMEOUT_MS, or fails,
// that line is spoken with the system voice instead, so guidance is never late
// or silent.

const FIRST_CHUNK_TIMEOUT_MS = 3000;
const FAILURES_BEFORE_SYSTEM_ONLY = 3;
const CACHE_LIMIT = 20;

let currentUtterance = null;

class SpeechService {

    constructor() {
        this.enabled = true;
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;

        this.engine = "gemini";

        this.lastId = 0;
        this.active = null;        // the line being spoken: { id, text, sources, ... }
        this.failures = 0;         // consecutive Gemini voice failures

        this.audioContext = null;
        this.cache = new Map();    // text -> decoded AudioBuffers of the whole line

        // Get everything ready before the first line, so it doesn't pay for it:
        // the audio device, and the Gemini client + TTS model lookup.
        try {

            this.getContext();

            window.electronAPI.onSpeechChunk((chunk) => this.handleChunk(chunk));

            window.electronAPI.warmUpSpeech().catch(() => {});

        } catch (error) {
            console.warn("Speech warm-up skipped:", error);
        }
    }

    async speak(text) {

        if (!this.enabled || !text) {
            return;
        }

        // Stop whatever is playing and drop anything still arriving
        this.stop();

        if (this.engine !== "gemini") {
            this.speakWithSystemVoice(text);
            return;
        }

        const active = {
            id: ++this.lastId,
            text,
            sources: [],
            buffers: [],
            nextTime: 0,
            carry: null,       // odd byte left over between two pieces
            started: false,
            cancelled: false,
            timer: null
        };

        this.active = active;

        // Heard it before: replay straight from memory, no request at all
        const cached = this.cache.get(text);

        if (cached) {
            cached.forEach((buffer) => this.schedule(active, buffer));
            return;
        }

        // Too slow? Don't leave the user waiting: use the system voice instead.
        active.timer = setTimeout(
            () => this.giveUp(active),
            FIRST_CHUNK_TIMEOUT_MS
        );

        try {

            // resolves when Gemini has sent the whole line; the audio itself
            // arrives piece by piece in handleChunk()
            await window.electronAPI.streamSpeech(active.id, text);

            if (this.active !== active || active.cancelled) {
                return;
            }

            this.failures = 0;

            this.remember(text, active.buffers);

        } catch (error) {

            console.warn("Gemini voice failed:", error);

            if (this.active !== active || active.cancelled) {
                return;
            }

            clearTimeout(active.timer);

            this.failures++;

            if (this.failures >= FAILURES_BEFORE_SYSTEM_ONLY) {
                console.warn("Gemini voice keeps failing, switching to system voice.");
                this.engine = "system";
            }

            // part of the line may already have played: only fill in if nothing did
            if (!active.started) {
                this.active = null;
                this.speakWithSystemVoice(text);
            }
        }
    }

    // ---- Gemini voice ------------------------------------------------

    getContext() {

        if (!this.audioContext) {
            this.audioContext = new AudioContext();
        }

        return this.audioContext;
    }

    // one piece of audio arrived from the main process
    handleChunk({ id, data, mimeType }) {

        const active = this.active;

        if (!active || active.cancelled || active.id !== id) {
            return; // a stale piece of a line that was already replaced
        }

        clearTimeout(active.timer);

        const buffer = this.decodePcm(active, data, mimeType);

        if (buffer) {
            this.schedule(active, buffer);
        }
    }

    // Gemini returns raw 16-bit little-endian mono PCM (usually 24 kHz)
    decodePcm(active, base64, mimeType) {

        const rateMatch = /rate=(\d+)/.exec(mimeType || "");
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;

        let bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

        // a piece may end in the middle of a 16-bit sample
        if (active.carry !== null) {

            const joined = new Uint8Array(bytes.length + 1);

            joined[0] = active.carry;
            joined.set(bytes, 1);

            bytes = joined;
            active.carry = null;
        }

        if (bytes.length % 2 === 1) {
            active.carry = bytes[bytes.length - 1];
            bytes = bytes.subarray(0, bytes.length - 1);
        }

        if (bytes.length === 0) {
            return null;
        }

        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const sampleCount = bytes.length / 2;

        const buffer = this.getContext().createBuffer(1, sampleCount, sampleRate);
        const channel = buffer.getChannelData(0);

        for (let i = 0; i < sampleCount; i++) {
            channel[i] = view.getInt16(i * 2, true) / 32768;
        }

        return buffer;
    }

    // queue a piece right after the previous one: gapless, starts at once
    schedule(active, buffer) {

        const context = this.getContext();

        if (context.state === "suspended") {
            context.resume();
        }

        const source = context.createBufferSource();
        const gain = context.createGain();

        source.buffer = buffer;
        source.playbackRate.value = this.rate;

        gain.gain.value = this.volume;

        source.connect(gain);
        gain.connect(context.destination);

        const startAt = Math.max(context.currentTime + 0.03, active.nextTime);

        source.start(startAt);

        active.nextTime = startAt + buffer.duration / this.rate;

        active.sources.push(source);
        active.buffers.push(buffer);
        active.started = true;
    }

    // no audio in time: speak this line with the system voice
    giveUp(active) {

        if (this.active !== active || active.started) {
            return;
        }

        console.warn("Gemini voice was too slow, using system voice for this line.");

        active.cancelled = true;
        this.active = null;

        this.failures++;

        if (this.failures >= FAILURES_BEFORE_SYSTEM_ONLY) {
            this.engine = "system";
        }

        this.speakWithSystemVoice(active.text);
    }

    remember(text, buffers) {

        if (buffers.length === 0) {
            return;
        }

        this.cache.set(text, buffers.slice());

        if (this.cache.size > CACHE_LIMIT) {
            this.cache.delete(this.cache.keys().next().value);
        }
    }

    // ---- System voice (fallback) --------------------------------------

    speakWithSystemVoice(text) {

        window.speechSynthesis.cancel();

        currentUtterance = new SpeechSynthesisUtterance(text);

        currentUtterance.rate = this.rate;
        currentUtterance.pitch = this.pitch;
        currentUtterance.volume = this.volume;

        window.speechSynthesis.speak(currentUtterance);
    }

    // ---- Controls -----------------------------------------------------

    stop() {

        window.speechSynthesis.cancel();

        const active = this.active;

        if (active) {

            active.cancelled = true;

            clearTimeout(active.timer);

            active.sources.forEach((source) => {

                try {
                    source.stop();
                } catch (error) {
                    // already finished
                }
            });
        }

        this.active = null;
    }

    // "gemini" (natural) or "system" (built-in)
    setEngine(engine) {

        this.engine = engine === "system" ? "system" : "gemini";

        this.failures = 0;
    }

    getEngine() {
        return this.engine;
    }

    setEnabled(enabled) {
        this.enabled = enabled;

        if (!enabled) {
            this.stop();
        }
    }

    setRate(rate) {
        this.rate = rate;
    }

    setVolume(volume) {
        this.volume = volume;
    }

    setPitch(pitch) {
        this.pitch = pitch;
    }

    toggleMute() {
        this.enabled = !this.enabled;
        if (!this.enabled) {
            this.stop();
        }
        return this.enabled;
    }

    isEnabled() {
        return this.enabled;
    }
}

export default new SpeechService();
