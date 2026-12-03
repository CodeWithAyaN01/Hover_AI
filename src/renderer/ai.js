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


// Screen Image → Gemini Vision Analysis
export async function analyzeScreen(imageBase64, prompt, words) {

    const ai = await getGeminiClient();

    const model = getSelectedModel();

    console.log("Gemini Model Used:", model);

    const ocrContext = words.map(word =>
        `Text="${word.text}", x=${word.x}, y=${word.y}, width=${word.width}, height=${word.height}`
    ).join("\n");

    const response = await ai.models.generateContent({

        model,

        contents: [
            {
                role: "user",

                parts: [

                    {
                        text: `${prompt} OCR Data:${ocrContext}`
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
            temperature: 0.3
        }

    });

    return response.text;
}

// ---------------------------------------------------------------
// Natural voice: Gemini text-to-speech (uses the same API key)
// ---------------------------------------------------------------

const FALLBACK_TTS_MODEL = "gemini-2.5-flash-preview-tts";
const TTS_VOICE = "Kore"; // clear, friendly; other options: Puck, Aoede, Charon...

let ttsModelId = null;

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

    // prefer the fast "flash" one, a speech line should not take long
    ttsModelId =
        candidates.find((id) => id.includes("flash")) ||
        candidates[0] ||
        FALLBACK_TTS_MODEL;

    console.log("Gemini TTS model:", ttsModelId);

    return ttsModelId;
}

function buildSpeechRequest(model, text) {

    return {

        model,

        contents: [
            {
                parts: [
                    { text: `Say in a warm, clear, friendly tone: ${text}` }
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
export async function streamSpeech(text, onChunk) {

    const ai = await getGeminiClient();

    const model = await findTtsModel(ai);

    let sentAny = false;

    try {

        const stream = await ai.models.generateContentStream(
            buildSpeechRequest(model, text)
        );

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

    } catch (error) {

        // part of the line already played: nothing clean to retry
        if (sentAny) {
            throw error;
        }

        console.warn("TTS streaming failed, trying one request:", error.message);

        const response = await ai.models.generateContent(
            buildSpeechRequest(model, text)
        );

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

    const response = await ai.models.generateContent({

        model,

        contents: "Say Hello"

    });

    return response.text;
}