import { createWorker } from "tesseract.js";
let worker = null // Global Worker

export async function initializeOCR() {

    console.log("Initializing OCR...");

    worker = await createWorker("eng");

    console.log("OCR Ready");

}
export async function extractText(imageBuffer) {
    console.log("OCR working")

    const result = await worker.recognize(
        imageBuffer,
        {},
        {
            tsv: true,
            // hocr: true,
            // blocks: true
        }
    );

    console.log("OCR Completed")
    // console.log(result.data.text);

    // console.log("TSV:", result.data.tsv);

    // console.log("HOCR:", result.data.hocr);

    // console.log("Blocks:", result.data.blocks);

    return parseTSV(result.data.tsv)
}

function parseTSV(tsv) {

    const rows = tsv.split("\n");

    const words = [];
    const validWord = /^[A-Za-z0-9._-]+$/;

    for (const row of rows) {

        const columns = row.split("\t");

        const text = columns[11];
        const confidence = Number(columns[10]);


        if (columns[0] !== "5") continue;
        if (!text) continue;
        if (confidence < 55) continue;
        if (text.length < 2) continue;
        if (!validWord.test(text)) continue;

       words.push({
            text,
            x: Number(columns[6]),
            y: Number(columns[7]),
            width: Number(columns[8]),
            height: Number(columns[9]),
            confidence,
            block: Number(columns[2]),
            paragraph: Number(columns[3]),
            line: Number(columns[4])
        });
    }
    return (words)
}

// ---------------------------------------------------------------
// Compact OCR for the prompt
// ---------------------------------------------------------------
// Sending every word with its pixel box costs ~20 tokens a word, thousands per
// screen. Instead: neighbouring words become one phrase ("Save As", "Activity
// Bar"), each sent once as its CENTER in screen percentages, the same unit the
// model answers in. Example entry: { text: "Save As", x: 12.3, y: 4.5 }

const MAX_OCR_ENTRIES = 150;   // a screen rarely has more useful labels
const MAX_TEXT_LENGTH = 50;    // long body text is shortened, not dropped
const PHRASE_GAP = 0.9;        // gap > 0.9 x text height = a new phrase
                               // (menu items are spaced wider than words)

function groupIntoPhrases(words) {

    const lines = new Map();

    for (const word of words) {

        const key = `${word.block}.${word.paragraph}.${word.line}`;

        if (!lines.has(key)) {
            lines.set(key, []);
        }

        lines.get(key).push(word);
    }

    const phrases = [];

    for (const lineWords of lines.values()) {

        lineWords.sort((a, b) => a.x - b.x);

        let phrase = null;

        for (const word of lineWords) {

            const gap = phrase ? word.x - phrase.right : Infinity;
            const height = Math.max(word.height, phrase ? phrase.bottom - phrase.top : 0);

            if (phrase && gap <= height * PHRASE_GAP) {

                phrase.words.push(word);
                phrase.right = Math.max(phrase.right, word.x + word.width);
                phrase.top = Math.min(phrase.top, word.y);
                phrase.bottom = Math.max(phrase.bottom, word.y + word.height);

            } else {

                phrase = {
                    words: [word],
                    left: word.x,
                    right: word.x + word.width,
                    top: word.y,
                    bottom: word.y + word.height
                };

                phrases.push(phrase);
            }
        }
    }

    return phrases;
}

const round1 = (value) => Math.round(value * 10) / 10;

// words: from extractText(); imageWidth/Height: size of the image OCR read
export function compactOcr(words, imageWidth, imageHeight) {

    const seen = new Set();
    const entries = [];

    for (const phrase of groupIntoPhrases(words)) {

        let text = phrase.words.map((word) => word.text).join(" ");

        if (text.length > MAX_TEXT_LENGTH) {
            text = text.slice(0, MAX_TEXT_LENGTH - 1) + "…";
        }

        const x = round1(((phrase.left + phrase.right) / 2 / imageWidth) * 100);
        const y = round1(((phrase.top + phrase.bottom) / 2 / imageHeight) * 100);

        // the same text at (almost) the same spot only once
        const key = `${text.toLowerCase()}|${Math.round(x)}|${Math.round(y)}`;

        if (seen.has(key)) {
            continue;
        }

        seen.add(key);

        const confidence =
            phrase.words.reduce((sum, word) => sum + word.confidence, 0) /
            phrase.words.length;

        // short, confident labels are what people click; long body text least
        const score =
            confidence / 100 -
            (phrase.words.length > 6 ? 0.3 : 0);

        entries.push({ text, x, y, score });
    }

    const kept = entries.length > MAX_OCR_ENTRIES
        ? [...entries].sort((a, b) => b.score - a.score).slice(0, MAX_OCR_ENTRIES)
        : entries;

    // back into reading order: top to bottom, then left to right
    return kept
        .sort((a, b) => Math.round(a.y) - Math.round(b.y) || a.x - b.x)
        .map(({ text, x, y }) => ({ text, x, y }));
}
