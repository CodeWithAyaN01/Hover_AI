import { GoogleGenAI } from "@google/genai";
import {
    getApiKey,
    getSelectedModel
} from "../services/configService.js";


// Create Gemini client using the saved API key
async function getGeminiClient() {

    const apiKey = await getApiKey();

    if (!apiKey) {
        throw new Error("Gemini API key is not configured.");
    }

    return new GoogleGenAI({
        apiKey
    });
}


// ---------------------------------------------------------------
// Timeout, cancellation and retry for every Gemini call
// ---------------------------------------------------------------

export class CancelledError extends Error {
    constructor() {
        super("Request cancelled");
        this.name = "CancelledError";
    }
}

const VISION_TIMEOUT_MS = 45000;   // screenshot + OCR prompt: slow but bounded
const TTS_TIMEOUT_MS = 20000;      // a short spoken line should be quick
const SHORT_TIMEOUT_MS = 15000;    // connection test
const MAX_RETRIES = 2;             // 1 try + 2 retries
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

export function isCancelled(error) {
    return error instanceof CancelledError;
}

function isNetworkError(error) {
    return (
        error?.status === undefined &&
        (error?.name === "TypeError" ||
            /fetch failed|network|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i.test(
                error?.message || ""
            ))
    );
}

function sleep(ms, signal) {

    return new Promise((resolve, reject) => {

        const onAbort = () => {
            clearTimeout(timer);
            reject(new CancelledError());
        };

        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, ms);

        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

// Runs attempt(signal). The signal given to attempt aborts on timeout OR when
// the caller's `signal` aborts (cancel). Timeouts, 429/5xx and network errors
// are retried with exponential backoff; cancelling stops everything at once.
async function withRetry(attempt, {
    signal,
    timeoutMs = VISION_TIMEOUT_MS,
    retries = MAX_RETRIES,
    shouldRetry = () => true,
    label = "Gemini"
} = {}) {

    for (let tryNumber = 0; ; tryNumber++) {

        if (signal?.aborted) {
            throw new CancelledError();
        }

        const timeout = AbortSignal.timeout(timeoutMs);
        const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

        try {
            return await attempt(combined);

        } catch (error) {

            if (signal?.aborted) {
                throw new CancelledError();
            }

            const timedOut = timeout.aborted;

            const retryable =
                timedOut ||
                RETRYABLE_STATUS.has(error?.status) ||
                isNetworkError(error);

            if (!retryable || tryNumber >= retries || !shouldRetry(error)) {

                throw timedOut
                    ? new Error(`${label} request timed out after ${timeoutMs / 1000}s`)
                    : error;
            }

            const wait = 1000 * 2 ** tryNumber + Math.random() * 300;

            console.warn(
                `${label} call failed (${timedOut ? "timeout" : error.status || error.message}), ` +
                `retry ${tryNumber + 1}/${retries} in ${Math.round(wait)}ms`
            );

            await sleep(wait, signal);
        }
    }
}

// ---------------------------------------------------------------
// Thinking off: pointing at a button doesn't need reasoning, and thinking
// tokens are billed as output and add seconds to every step.
// ---------------------------------------------------------------

// models that rejected the setting below; they're called without it
const noThinkingConfig = new Set();

function thinkingConfigFor(model) {

    if (noThinkingConfig.has(model)) {
        return null;
    }

    const isGemini2 = /^gemini-2\./.test(model);

    // "pro" models can't switch thinking off: use the lowest they allow
    if (model.includes("pro")) {
        return isGemini2 ? { thinkingBudget: 128 } : { thinkingLevel: "LOW" };
    }

    // 2.x flash: budget 0 = off. 3.x flash: MINIMAL = (almost) off
    return isGemini2 ? { thinkingBudget: 0 } : { thinkingLevel: "MINIMAL" };
}

function isThinkingConfigRejected(error) {
    return error?.status === 400 && /thinking/i.test(error?.message || "");
}

// Screen Image → Gemini Vision Analysis
export async function analyzeScreen(imageBase64, prompt, words, signal) {

    const ai = await getGeminiClient();

    const model = getSelectedModel();

    console.log("Gemini Model Used:", model);

    // one compact line per phrase: "Save As @12.3,4.5" (center, screen %)
    const ocrContext = (words || [])
        .map((entry) => `${entry.text} @${entry.x},${entry.y}`)
        .join("\n");

    const request = (abortSignal) => ({

        model,

        contents: [
            {
                role: "user",

                parts: [

                    {
                        text: `${prompt}\n\nOCR DATA (text @x,y):\n${ocrContext || "None"}`
                    },

                    {
                        inlineData: {
                            mimeType: "image/jpeg",
                            data: imageBase64
                        }
                    }

                ]
            }
        ],

        config: {
            temperature: 0.3,
            ...(thinkingConfigFor(model) && { thinkingConfig: thinkingConfigFor(model) }),
            abortSignal
        }
    });

    const call = () => withRetry(
        (abortSignal) => ai.models.generateContent(request(abortSignal)),
        { signal, label: "Gemini vision" }
    );

    let response;

    try {
        response = await call();

    } catch (error) {

        if (!isThinkingConfigRejected(error) || noThinkingConfig.has(model)) {
            throw error;
        }

        // an older/unknown model that doesn't take the setting: send without it
        console.warn(`${model} rejected the thinking setting, sending without it.`);

        noThinkingConfig.add(model);

        response = await call();
    }

    const usage = response.usageMetadata || {};

    console.log(
        `Gemini tokens: prompt ${usage.promptTokenCount ?? "?"}, ` +
        `thinking ${usage.thoughtsTokenCount ?? 0}, output ${usage.candidatesTokenCount ?? "?"}`
    );

    return response.text;
}

// ---------------------------------------------------------------
// Natural voice: Gemini text-to-speech (uses the same API key)
// ---------------------------------------------------------------

const FALLBACK_TTS_MODEL = "gemini-3.8-flash-tts";

// Female voices that sound good: "Aoede" (breezy, natural), "Sulafat" (warm),
// "Leda" (youthful), "Kore" (firm), "Zephyr" (bright), "Vindemiatrix" (gentle).
const TTS_VOICE = "Aoede";

let ttsModelId = null;

// Newest "flash" model wins (3.x streams the first audio in ~0.6s, the old
// 2.5 preview needs ~3.5s and doesn't really stream). "pro" is slow, "lite"
// is only picked when it is the only one of its version.
function pickFastestTtsModel(ids) {

    const score = (id) => {

        const version = Number(/gemini-(d+(?:.d+)?)/.exec(id)?.[1] || 0);

        let points = version * 10;

        if (id.includes("flash")) points += 5;
        if (id.includes("lite")) points -= 1;
        if (id.includes("pro")) points -= 100;
        if (id.includes("preview")) points -= 0.5;

        return points;
    };

    return [...ids].sort((a, b) => score(b) - score(a))[0] || null;
}

// Finds a Gemini TTS model that the user's key can actually use.
async function findTtsModel(ai) {

    if (ttsModelId) {
        return ttsModelId;
    }

    const candidates = [];

    try {

        const models = await ai.models.list();

        for await (const model of models) {

            const id = model.name.replace("models/", "");

            const supportsGenerateContent =
                Array.isArray(model.supportedActions) &&
                model.supportedActions.includes("generateContent");

            if (id.includes("tts") && supportsGenerateContent) {
                candidates.push(id);
            }
        }

    } catch (error) {
        console.error("Could not list TTS models:", error);
    }

    ttsModelId = pickFastestTtsModel(candidates) || FALLBACK_TTS_MODEL;

    console.log("Gemini TTS model:", ttsModelId);

    return ttsModelId;
}

function buildSpeechRequest(model, text) {

    return {

        model,

        contents: [
            {
                parts: [
                    // only the line itself: the 3.x TTS models read any style
                    // instruction aloud ("Say in a warm tone: ..."), the voice
                    // (TTS_VOICE) already sets the tone
                    { text }
                ]
            }
        ],

        config: {
            responseModalities: ["AUDIO"],

            speechConfig: {
                voiceConfig: {
                    prebuiltVoiceConfig: {
                        voiceName: TTS_VOICE
                    }
                }
            }
        }
    };
}

function audioFromResponse(response) {

    const audio =
        response.candidates?.[0]?.content?.parts?.find(
            (part) => part.inlineData
        )?.inlineData;

    if (!audio?.data) {
        return null;
    }

    return {
        data: audio.data,
        mimeType: audio.mimeType || "audio/L16;codec=pcm;rate=24000"
    };
}

// Gets the client and the TTS model ready (and the connection warm) before the
// first line is spoken, so that line doesn't pay for the lookup.
export async function warmUpSpeech() {

    const ai = await getGeminiClient();

    await findTtsModel(ai);
}

// Text → spoken audio, delivered in pieces as Gemini produces them, so the
// voice can start after the FIRST piece instead of after the whole line.
// onChunk({ data: base64 PCM, mimeType }) is called for every piece.
export async function streamSpeech(text, onChunk, signal) {

    const ai = await getGeminiClient();

    const model = await findTtsModel(ai);

    const request = buildSpeechRequest(model, text);

    let sentAny = false;

    try {

        // retried only while nothing was sent: replaying would repeat audio
        await withRetry(async (abortSignal) => {

            const stream = await ai.models.generateContentStream({
                ...request,
                config: { ...request.config, abortSignal }
            });

            for await (const chunk of stream) {

                const audio = audioFromResponse(chunk);

                if (audio) {
                    sentAny = true;
                    onChunk(audio);
                }
            }

            if (!sentAny) {
                throw new Error("Gemini returned no audio.");
            }

        }, {
            signal,
            timeoutMs: TTS_TIMEOUT_MS,
            retries: 1,
            shouldRetry: () => !sentAny,
            label: "Gemini TTS stream"
        });

    } catch (error) {

        // cancelled, or part of the line already played: nothing clean to retry
        if (isCancelled(error) || sentAny) {
            throw error;
        }

        console.warn("TTS streaming failed, trying one request:", error.message);

        const response = await withRetry((abortSignal) =>
            ai.models.generateContent({
                ...request,
                config: { ...request.config, abortSignal }
            }), {
            signal,
            timeoutMs: TTS_TIMEOUT_MS,
            retries: 0,
            label: "Gemini TTS"
        });

        const audio = audioFromResponse(response);

        if (!audio) {
            throw new Error("Gemini returned no audio.");
        }

        onChunk(audio);
    }
}

export async function getAvailableModels() {

    const ai = await getGeminiClient();

    const models = await ai.models.list();

    const availableModels = [];

    for await (const model of models) {

        const modelId = model.name.replace("models/", "");
        const modelName = model.displayName || modelId;

        const supportsGenerateContent =
            Array.isArray(model.supportedActions) &&
            model.supportedActions.includes("generateContent");

        const isGeminiModel =
            modelId.startsWith("gemini-");

        const isNotSpecializedModel =
            !modelId.includes("embedding") &&
            !modelId.includes("tts") &&
            !modelId.includes("image") &&
            !modelId.includes("audio") &&
            !modelId.includes("robotics");

        if (
            supportsGenerateContent &&
            isGeminiModel &&
            isNotSpecializedModel
        ) {

            availableModels.push({
                id: modelId,
                name: modelName
            });
        }
    }

    return availableModels;
}

// // Test Gemini connection
export async function testGemini() {

    const ai = await getGeminiClient();

    const model = getSelectedModel();

    const response = await withRetry((abortSignal) => ai.models.generateContent({

        model,

        contents: "Say Hello",

        config: { abortSignal }

    }), { timeoutMs: SHORT_TIMEOUT_MS, retries: 0, label: "Gemini test" });

    return response.text;
}