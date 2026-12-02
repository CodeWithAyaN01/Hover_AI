// Text-to-speech with two voices:
//   1. "gemini"  - natural Gemini TTS voice (via the main process, same API key)
//   2. "system"  - the built-in browser/OS voice, used as the fallback
//
// speak() tries Gemini first; if that fails (offline, quota, model missing) the
// line is spoken with the system voice instead, so guidance is never silent.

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

        this.requestId = 0;        // bumped on every speak/stop so late audio is dropped
        this.failures = 0;         // consecutive Gemini TTS failures

        this.audioContext = null;
        this.currentSource = null;

        this.cache = new Map();    // text -> decoded AudioBuffer
    }

    async speak(text) {

        if (!this.enabled || !text) {
            return;
        }

        // Stop whatever is playing and invalidate anything still being fetched
        this.stop();

        const id = this.requestId;

        if (this.engine !== "gemini") {
            this.speakWithSystemVoice(text);
            return;
        }

        try {

            const buffer = await this.getGeminiAudio(text);

            // a newer line, a stop or a mute arrived while we were waiting
            if (id !== this.requestId || !this.enabled) {
                return;
            }

            this.failures = 0;

            await this.play(buffer, id);

        } catch (error) {

            console.warn("Gemini voice failed, using system voice:", error);

            this.failures++;

            if (this.failures >= FAILURES_BEFORE_SYSTEM_ONLY) {
                console.warn("Gemini voice keeps failing, switching to system voice.");
                this.engine = "system";
            }

            if (id === this.requestId && this.enabled) {
                this.speakWithSystemVoice(text);
            }
        }
    }

    // ---- Gemini voice ------------------------------------------------

    async getGeminiAudio(text) {

        const cached = this.cache.get(text);

        if (cached) {
            return cached;
        }

        const { data, mimeType } = await window.electronAPI.synthesizeSpeech(text);

        const buffer = this.decodePcm(data, mimeType);

        // small cache: "Next Step" style repeats don't need a second request
        this.cache.set(text, buffer);

        if (this.cache.size > CACHE_LIMIT) {
            this.cache.delete(this.cache.keys().next().value);
        }

        return buffer;
    }

    getContext() {

        if (!this.audioContext) {
            this.audioContext = new AudioContext();
        }

        return this.audioContext;
    }

    // Gemini returns raw 16-bit little-endian mono PCM (usually 24 kHz)
    decodePcm(base64, mimeType) {

        const rateMatch = /rate=(\d+)/.exec(mimeType || "");
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;

        const binary = atob(base64);
        const sampleCount = Math.floor(binary.length / 2);

        const buffer = this.getContext().createBuffer(1, sampleCount, sampleRate);
        const channel = buffer.getChannelData(0);

        for (let i = 0; i < sampleCount; i++) {

            let sample = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);

            if (sample >= 0x8000) {
                sample -= 0x10000;
            }

            channel[i] = sample / 32768;
        }

        return buffer;
    }

    async play(buffer, id) {

        const context = this.getContext();

        if (context.state === "suspended") {
            await context.resume();
        }

        // check again: resume() is async
        if (id !== this.requestId || !this.enabled) {
            return;
        }

        const source = context.createBufferSource();
        const gain = context.createGain();

        source.buffer = buffer;
        source.playbackRate.value = this.rate;

        gain.gain.value = this.volume;

        source.connect(gain);
        gain.connect(context.destination);

        source.onended = () => {
            if (this.currentSource === source) {
                this.currentSource = null;
            }
        };

        this.currentSource = source;

        source.start();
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

        this.requestId++;

        window.speechSynthesis.cancel();

        if (this.currentSource) {

            try {
                this.currentSource.stop();
            } catch (error) {
                // already finished
            }

            this.currentSource = null;
        }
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
