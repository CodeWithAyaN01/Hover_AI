import { analyzeScreen, isCancelled } from "../renderer/ai.js";
import { extractText } from "../renderer/ocr.js";
import { findWord, findPhrase, findAllWords } from "../renderer/ocrSearch.js";
import { captureCurrentScreen } from "../services/captureService.js";
import { screen } from "electron";

let guidanceSession = null;

export async function startGuidance(goal) {
    // console.log("====== NEW SESSION ======"); // test
    // a new goal cancels whatever the previous session still has in flight
    guidanceSession?.controller.abort();

    guidanceSession = {
        goal,
        controller: new AbortController(), // aborted by clearGuidance / a new goal
        history: [],
        followUps: []   // { question, answer } pairs asked inside this session
    };
    return await runGuidance();

}

function delay(ms) {

    return new Promise(resolve =>
        setTimeout(resolve, ms)
    );

}

// `userRequest` is optional text typed in the bar during a session, e.g.
// "where is the save button?". When present, the pointer goes to that.
export async function runGuidance(userRequest = null) {

    // keep a reference: the session may be cleared/replaced while we wait
    const session = guidanceSession;

    if (!session) {
        throw new Error("No active guidance session.");
    }

    try {

        console.log(session.goal); // testing the goal
    
        // The overlay window is excluded from screen capture (see
        // setContentProtection in main.js), so it stays visible to the user
        // but never shows up in the screenshot.
        const capture = await captureCurrentScreen();

        if (session.controller.signal.aborted) {
            return null; // cleared while capturing
        }
    
        // Context window []
        const previousGuidance = session.history
        .slice(-5)
        .map(step => JSON.stringify(step, null, 2))
        .join("\n\n");
    
        console.log("Calling Gemini...");
        const prompt = 
        `
        You are HoverAI, a precise on-screen guidance assistant. You receive a screenshot and a user request, and must locate the exact UI element needed.
    
            Return ONLY this JSON (no markdown, no code fences, no extra text):
    
            {
                "explanation": "Action verb + target + visible landmark. E.g. 'Click the gear icon at the bottom-left of the Activity Bar.'",
                "targetPercentX": 0.0,
                "targetPercentY": 0.0,
                "confidence": 0.0,
                "requiresNavigation": false,
                "nextStep": if applicable else null
            }
    
            GUIDANCE CONTEXT:
            - You are helping the user complete a multi-step task.
            - The "PREVIOUS GUIDANCE" section contains every instruction you have already given.
            - Do not repeat previous instructions.
            - Continue from the user's current screen.
            - The latest screenshot is always the source of truth.
            - If the user has already completed the previous instruction, continue with the next logical instruction.
            
            REQUEST: "${session.goal}"

            ${userRequest ? `
            LATEST USER REQUEST (typed by the user in the bar just now): "${userRequest}"
            - This takes priority over simply continuing the plan: point to exactly what the user asks for on the current screen.
            - Keep the overall REQUEST above in mind, and answer the explanation about this latest request.
            ` : ""}

            --------------------------------------------------
            
            PREVIOUS GUIDANCE
            
            ${previousGuidance || "None"}
            
            --------------------------------------------------
            
            COORDINATES:
            - Percentages, origin (0,0) top-left, (100,100) bottom-right.
            - Point to the CENTER of the target's bounding box (icon graphic, not its label; clickable area for buttons).
            - Decimals allowed (e.g. 82.3, 9.1). Never pixels.
            
            CONFIDENCE:
            - 1.0 = certain and visible. 0.5 = partial/estimated. 0.0 = not visible.
            - If confidence < 0.4, set targetPercentX/Y to null.

            NAVIGATION:
            - requiresNavigation: true if target isn't visible yet; nextStep describes what to do first.
            - requiresNavigation: false → nextStep is null.
            - Never guess coordinates for elements not in the screenshot.
    
            RULES:
            - explanation starts with a verb (Click, Open, Toggle, Select, Hover) and names a nearby landmark.
            - No markdown/code fences in output.
    
            OCR DATA:
            Each entry: Text (x, y, width, height) — top-left pixel coords.
            - Use the screenshot for layout/icon context; use OCR coordinates for anything with visible text (more accurate than visual estimation).
            - Prefer OCR position over visual estimate when they disagree on text elements.
            - Icons with no text: use screenshot only.
            - Ignore OCR entries unrelated to the request.
    
            
            OCR Data format:
    
            Text="<content>", x=<left>, y=<top>, width=<width>, height=<height>, confidence=<score>
    
            - x and y are the top-left pixel coordinates.
            - width and height define the OCR bounding box.
            - confidence indicates OCR certainty.

            IMPORTANT INFO BELOW
            OCR FALLBACK WITH GEMINI ITSELF:
            - DONT GIVE (0, 0) COORDINATES IF NOT FOUND SOMETHING GIVE THE APPROX COORDINATES TO THE CLICKING AREA
            - OCR may miss some visible text or contain recognition errors.
            - If the requested text is not present in the OCR data but is clearly visible in the screenshot, use the screenshot to locate it.
            - Treat OCR as an additional source of evidence, not the only source of truth.

            OCR Data:
        `
    
        const result = await analyzeScreen(
        capture.image,
        prompt,
        capture.words,
        session.controller.signal
    );
        const data = JSON.parse(result);
        console.log(data) // testing
        const { width, height } =
            screen.getPrimaryDisplay().bounds;
    
       if (
            data.targetPercentX != null &&
            data.targetPercentY != null
        ) {
            data.x = Math.round(
                width * (data.targetPercentX / 100)
            );
    
            data.y = Math.round(
                height * (data.targetPercentY / 100)
            );
        }
    
        // remember what was asked, so later steps and follow-ups see it
        if (userRequest) {
            data.request = userRequest;
        }

        session.history.push(data);
        console.log("========== SESSION =========="); // testing
        console.log("History After:", session.history.length); // test
    
        // console.log(guidanceSession);
        return data;
    }catch(error) {

        // cancelled on purpose (session cleared / replaced): not an error
        if (isCancelled(error)) {
            console.log("Guidance request cancelled.");
            return null;
        }

        console.error("Gemini Error:", error);
        throw error;
    }

    // console.log("History Before:", session.history.length); // test
}
console.log(guidanceSession)

// Answers a follow-up question inside the current session.
// It sees the goal, the steps already given, earlier follow-ups and a fresh
// screenshot, and replies in plain text (no pointer movement).
export async function askFollowUp(question) {

    if (!guidanceSession) {
        throw new Error("No active guidance session.");
    }

    // keep a reference: the session may be cleared while we wait for Gemini
    const session = guidanceSession;

    const capture = await captureCurrentScreen();

    if (session.controller.signal.aborted) {
        throw new Error("Request cancelled");
    }

    const steps = session.history
        .slice(-8)
        .map((step, index) => `${index + 1}. ${step.explanation}`)
        .join("\n");

    const earlier = session.followUps
        .slice(-6)
        .map(item => `User: ${item.question}\nHoverAI: ${item.answer}`)
        .join("\n\n");

    const prompt = `
        You are HoverAI, a friendly on-screen assistant. The user is in the middle of a guided session and has a follow-up question.

        Answer the question directly and briefly (1-4 sentences) in plain text.
        - No markdown, no code fences, no JSON.
        - Use the latest screenshot as the source of truth for what is on screen.
        - Stay consistent with the steps already given, and mention a visible landmark if you refer to something on screen.
        - If the question can't be answered from the screen and the session context, say what is missing.

        SESSION GOAL: "${session.goal}"

        STEPS GIVEN SO FAR:
        ${steps || "None yet"}

        EARLIER FOLLOW-UPS:
        ${earlier || "None"}

        FOLLOW-UP QUESTION: "${question}"

        OCR DATA (text visible on screen, top-left pixel coordinates):
    `;

    const answer = (
        await analyzeScreen(capture.image, prompt, capture.words, session.controller.signal)
    ).trim();

    session.followUps.push({ question, answer });

    return answer;
}

// Ends the current session so the next goal starts with an empty history.
export function clearGuidance() {

    // cancel any Gemini call still running for this session
    guidanceSession?.controller.abort();

    guidanceSession = null;

}

export async function nextGuidance(userRequest = null) {

    if (!guidanceSession) {
        throw new Error("No active guidance session.");
    }
    return await runGuidance(userRequest);

}


