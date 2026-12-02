const pointer = document.getElementById("pointer");
const tooltip = document.getElementById("tooltip");
const controlBar = document.getElementById("controlBar");
const goalInput = document.getElementById("goalInput");
const actionButton = document.getElementById("actionButton");
const changeGoalButton = document.getElementById("changeGoalButton"); // change goal
const goalError = document.getElementById("goalError");
const muteButton = document.getElementById("muteButton");
const closeButton = document.getElementById("closeButton");
import SpeechService from "../services/speechService.js";

let guidanceRunning = false;

const OverlayState = {
    IDLE: "idle",
    ANALYZING: "analyzing",
    GUIDING: "guiding",
    EDITING_GOAL: "editing-goal",
    COMPLETED: "completed",
    ERROR: "error"
};
let currentState = OverlayState.IDLE;

let previousGoal = "";

// While a session is guiding, the bar's input is not for the goal any more:
// whatever is typed there moves the pointer (e.g. "where is the save button?").
// The session chat is for side questions that only need a text answer.
let currentGoal = "";
let lastRequest = null; // the request behind the latest pointer step, kept for Retry

const GOAL_PLACEHOLDER = goalInput.placeholder;
const GUIDING_PLACEHOLDER = "Press Next Step, or ask HoverAI to point at something...";

// ===========================
// Session chat (floating panel)
// ===========================

const chatPanel = document.getElementById("chatPanel");
const chatHeader = document.getElementById("chatHeader");
const chatMessages = document.getElementById("chatMessages");
const chatToggleButton = document.getElementById("chatToggleButton");
const chatBadge = document.getElementById("chatBadge");
const chatNewButton = document.getElementById("chatNewButton");
const chatNewLabel = document.getElementById("chatNewLabel");
const chatCloseButton = document.getElementById("chatCloseButton");
const chatForm = document.getElementById("chatForm");
const chatInput = document.getElementById("chatInput");
const chatSendButton = document.getElementById("chatSendButton");

let chatOpen = false;
let chatCount = 0;     // messages in the session
let unreadCount = 0;   // responses that arrived while the panel was hidden
let stepNumber = 0;    // HoverAI steps in the current goal

let sessionActive = false;   // true once a goal has been started
let sessionToken = 0;        // bumped on every new session, so late answers are dropped
let followUpPending = false; // a follow-up is waiting for its answer

function showChatEmptyState() {

    const empty = document.createElement("div");

    empty.className = "chat-empty";
    empty.textContent =
        "No active session. Press “Start session”, then set a goal in the bar. " +
        "The bar moves the pointer; use this box for any side questions.";

    chatMessages.replaceChildren(empty);
}

// builds a bubble and returns it; the text lives in its last child
function createChatBubble(role, label, text) {

    const bubble = document.createElement("div");

    bubble.className = `chat-msg ${role}`;

    const meta = document.createElement("span");

    meta.className = "chat-meta";
    meta.textContent = label;

    const body = document.createElement("span");

    body.textContent = text;

    bubble.append(meta, body);

    return bubble;
}

function appendChatBubble(bubble) {

    if (chatCount === 0) {
        chatMessages.replaceChildren();
    }

    chatMessages.appendChild(bubble);

    chatCount++;

    updateChatControls();

    chatMessages.scrollTo({
        top: chatMessages.scrollHeight,
        behavior: "smooth"
    });
}

function addChatMessage(role, label, text) {

    appendChatBubble(createChatBubble(role, label, text));
}

// keeps the session buttons and the follow-up box in step with the state
function updateChatControls() {

    chatNewLabel.textContent = sessionActive ? "New session" : "Start session";

    // can't swap sessions while a step is still being worked out
    chatNewButton.disabled = currentState === OverlayState.ANALYZING;

    chatInput.disabled = !sessionActive;

    chatInput.placeholder = sessionActive
        ? "Ask a side question..."
        : "Start a session to ask questions";

    chatSendButton.disabled =
        !sessionActive ||
        followUpPending ||
        chatInput.value.trim() === "";
}

// a new goal starts a new run of steps inside the same chat
function beginGoalInChat(goal) {

    stepNumber = 0;

    sessionActive = true;

    currentGoal = goal;
    lastRequest = null;

    addChatMessage("user", "Goal", goal);

    if (!chatOpen) {
        unreadCount++;
        updateChatBadge();
    }
}

function updateChatBadge() {

    chatBadge.hidden = unreadCount === 0;
    chatBadge.textContent = unreadCount > 9 ? "9+" : unreadCount;
}

function setChatOpen(open) {

    chatOpen = open;

    chatPanel.classList.toggle("open", open);
    chatPanel.setAttribute("aria-hidden", String(!open));
    chatToggleButton.setAttribute("aria-expanded", String(open));

    if (open) {

        unreadCount = 0;
        updateChatBadge();

        chatMessages.scrollTop = chatMessages.scrollHeight;

    } else {

        // the panel is gone, so let clicks pass through to the desktop again
        window.electronAPI.setOverlayMouseEvents(true);
    }
}

chatToggleButton.addEventListener("click", () => setChatOpen(!chatOpen));

chatCloseButton.addEventListener("click", () => setChatOpen(false));

// Start session / New session: drop the current session (chat, guidance
// history, pointer) and get the bar ready for a fresh goal.
chatNewButton.addEventListener("click", async () => {

    sessionToken++;

    try {
        await window.electronAPI.clearGuidance();
    } catch (error) {
        console.log(error);
    }

    chatCount = 0;
    unreadCount = 0;
    stepNumber = 0;

    sessionActive = false;
    followUpPending = false;

    currentGoal = "";
    lastRequest = null;

    chatInput.value = "";

    updateChatBadge();
    showChatEmptyState();

    goalInput.value = "";
    goalError.textContent = "";
    changeGoalButton.textContent = "Change Goal";

    setOverlayState(OverlayState.IDLE);

    goalInput.focus();
});

// Follow-up questions: only inside an active session
chatInput.addEventListener("input", updateChatControls);

chatForm.addEventListener("submit", async (event) => {

    event.preventDefault();

    const question = chatInput.value.trim();

    if (!question || !sessionActive || followUpPending) {
        return;
    }

    const token = sessionToken;

    chatInput.value = "";

    followUpPending = true;

    addChatMessage("user", "You", question);

    // "thinking" bubble that becomes the answer
    const reply = createChatBubble("assistant pending", "HoverAI", "");

    reply.lastElementChild.className = "typing";
    reply.lastElementChild.innerHTML = "<i></i><i></i><i></i>";

    appendChatBubble(reply);

    const fill = (text, failed) => {

        reply.classList.remove("pending");
        reply.classList.toggle("error", failed);

        reply.lastElementChild.className = "";
        reply.lastElementChild.textContent = text;
    };

    try {

        const answer = await window.electronAPI.askFollowUp(question);

        if (token !== sessionToken) return; // session was replaced meanwhile

        fill(answer, false);

        SpeechService.speak(answer);

    } catch (error) {

        console.log(error);

        if (token !== sessionToken) return;

        fill("Sorry, I couldn't answer that. Please try again.", true);

    } finally {

        if (token === sessionToken) {

            followUpPending = false;

            updateChatControls();

            chatInput.focus();
        }
    }
});

showChatEmptyState();
updateChatControls();

// is the mouse over the pill, or over the chat panel while it is open?
function isOverInteractiveArea(x, y) {

    const areas = [controlBar];

    if (chatOpen) {
        areas.push(chatPanel);
    }

    return areas.some((element) => {

        const rect = element.getBoundingClientRect();

        return (
            x >= rect.left &&
            x <= rect.right &&
            y >= rect.top &&
            y <= rect.bottom
        );
    });
}

controlBar.addEventListener("mouseenter", () => {

    window.electronAPI.setOverlayMouseEvents(false);

});

document.addEventListener("mousemove", (event) => {

    const inside = isOverInteractiveArea(event.clientX, event.clientY);

    if (inside) {
        window.electronAPI.setOverlayMouseEvents(false);
    } else {
        window.electronAPI.setOverlayMouseEvents(true);
    }

});

// pointer movement
console.log("Overlay.js Loaded")
function movePointer(x, y) {

    pointer.style.left = `${x}px`;

    pointer.style.top = `${y}px`;
}

// listning the movements from the main.js insted of the this function

let pointerShown = false;
let tooltipTimer = null;

// First guidance of a goal: the pointer pops out of the pill logo and glides to the target.
function revealPointer(x, y, text) {

    const logo = document.getElementById("statusDot").getBoundingClientRect();

    const startX = logo.left + logo.width / 2;
    const startY = logo.top + logo.height / 2;

    // place it under the pill (no animation), then let it fly out
    pointer.style.transition = "none";
    tooltip.style.transition = "none";

    pointer.style.left = `${startX}px`;
    pointer.style.top = `${startY}px`;
    tooltip.style.left = `${x + 30}px`;
    tooltip.style.top = `${y - 20}px`;

    void pointer.offsetWidth; // flush styles

    pointer.style.transition = "";
    tooltip.style.transition = "";

    pointer.classList.add("visible");
    pointerShown = true;

    movePointer(x, y);

    // show the explanation once the pointer has arrived
    clearTimeout(tooltipTimer);
    tooltipTimer = setTimeout(() => {
        tooltip.innerText = text;
    }, 900);
}

function hidePointer() {

    clearTimeout(tooltipTimer);

    pointer.classList.remove("visible");
    tooltip.innerText = "";

    pointerShown = false;
}

window.electronAPI.onGuidanceUpdate((data) => {

    if (!pointerShown) {

        revealPointer(data.x, data.y, data.explanation);

    } else {

        movePointer(
            data.x,
            data.y
        );

        updateTooltip(
            data.x,
            data.y,
            data.explanation
        );
    }

    SpeechService.speak(data.explanation)

    // keep the response in the session chat
    stepNumber++;

    addChatMessage("assistant", `Step ${stepNumber}`, data.explanation);

    if (!chatOpen) {
        unreadCount++;
        updateChatBadge();
    }

});

function updateTooltip(x,y,text){
    tooltip.innerText = text;
    tooltip.style.left = `${x + 30}px`;
    tooltip.style.top = `${y - 20}px`;
}

function setOverlayState(state) {

    currentState = state;

    const buttonLabel =
        actionButton.querySelector(".btn-label");

    updateChatControls();

    goalInput.placeholder =
        state === OverlayState.GUIDING ? GUIDING_PLACEHOLDER : GOAL_PLACEHOLDER;

    switch (state) {

        case OverlayState.IDLE:
            goalInput.disabled = false;
            actionButton.disabled = false;
             changeGoalButton.hidden = true;
            buttonLabel.textContent = "Start";
            goalError.textContent = "";
            hidePointer();
            break;

        case OverlayState.ANALYZING:
            goalInput.disabled = true;
            actionButton.disabled = true;
            changeGoalButton.hidden = true;
            buttonLabel.textContent = "Analyzing...";

            break;

        case OverlayState.GUIDING:
            // empty = "Next Step"; typed text = a request for the pointer
            goalInput.disabled = false;
            goalInput.value = "";
            actionButton.disabled = false;
            changeGoalButton.hidden = false;
            buttonLabel.textContent = "Next Step";
            break;

        case OverlayState.EDITING_GOAL:
            goalInput.disabled = false;
            actionButton.disabled = false;
            changeGoalButton.hidden = false;
            buttonLabel.textContent = "Confirm Goal";
            goalError.textContent = "";
            goalInput.focus();
            break;
            
        case OverlayState.COMPLETED:
            goalInput.disabled = false;
            actionButton.disabled = false;
            buttonLabel.textContent = "New Goal";
            break;

        case OverlayState.ERROR:
            goalInput.disabled = false;
            actionButton.disabled = false;
            buttonLabel.textContent = "Retry";
            break;
    }
}

// mute button 
muteButton.addEventListener("click", () => {

    const enabled = SpeechService.toggleMute();

    muteButton.textContent = enabled ? "🔊" : "🔇";

});

closeButton.addEventListener("click", () => {

    window.electronAPI.closeApplication();

});


// ===========================
// Change goal Button
// ===========================

changeGoalButton.addEventListener("click", () => {

    if (currentState === OverlayState.GUIDING) {

        // Show the goal for editing (the input held a pointer request).
        previousGoal = currentGoal;

        goalInput.value = currentGoal;

        setOverlayState(OverlayState.EDITING_GOAL);

        // Change the secondary button into Cancel.
        changeGoalButton.textContent = "Cancel";

        return;
    }

    if (currentState === OverlayState.EDITING_GOAL) {

        // Cancel editing: back to guiding with an empty request box.
        goalError.textContent = "";

        setOverlayState(OverlayState.GUIDING);

        // Change the secondary button back.
        changeGoalButton.textContent = "Change Goal";
    }

});

// ===========================
// Draggable Control Bar
// ===========================

let isDragging = false;

let offsetX = 0;
let offsetY = 0;

controlBar.addEventListener("mousedown", (event) => {

    // Ignore clicks on input and button
    if (
        event.target.id === "goalInput" ||
        event.target.id === "actionButton"
    ) {
        return;
    }

    isDragging = true;

    const rect = controlBar.getBoundingClientRect();

    offsetX = event.clientX - rect.left;
    offsetY = event.clientY - rect.top;

});

document.addEventListener("mousemove", (event) => {

    if (!isDragging) return;

    controlBar.style.left = `${event.clientX - offsetX}px`;
    controlBar.style.top = `${event.clientY - offsetY}px`;

    controlBar.style.transform = "none";

});

document.addEventListener("mouseup", () => {

    isDragging = false;
    isChatDragging = false;

});

// ===========================
// Draggable chat panel (grab the header)
// ===========================

let isChatDragging = false;

let chatOffsetX = 0;
let chatOffsetY = 0;

chatHeader.addEventListener("mousedown", (event) => {

    // buttons keep their own click behaviour
    if (event.target.closest("button")) {
        return;
    }

    isChatDragging = true;

    const rect = chatPanel.getBoundingClientRect();

    chatOffsetX = event.clientX - rect.left;
    chatOffsetY = event.clientY - rect.top;

    event.preventDefault();
});

document.addEventListener("mousemove", (event) => {

    if (!isChatDragging) return;

    const maxLeft = window.innerWidth - chatPanel.offsetWidth;
    const maxTop = window.innerHeight - chatPanel.offsetHeight;

    const left = Math.min(Math.max(0, event.clientX - chatOffsetX), maxLeft);
    const top = Math.min(Math.max(0, event.clientY - chatOffsetY), maxTop);

    chatPanel.style.left = `${left}px`;
    chatPanel.style.top = `${top}px`;
    chatPanel.style.right = "auto";

});

//  click event of the goal imput
actionButton.addEventListener("click", handleStart);


async function handleStart() {

    const goal = goalInput.value.trim();

    if (currentState === OverlayState.IDLE) {

        if (!goal) {
            goalError.textContent = "Please enter a goal.";
            goalInput.focus();
            return;
        }

        goalError.textContent = "";

        try {

            hidePointer();

            beginGoalInChat(goal);

            setOverlayState(OverlayState.ANALYZING);

            await window.electronAPI.startGuidance(goal);

            setOverlayState(OverlayState.GUIDING);

        } catch (error) {

            console.log(error);

            goalError.textContent = error.message;

            setOverlayState(OverlayState.ERROR);
        }

        return;
    }

    if (currentState === OverlayState.GUIDING) {

        // typed text = a request for the pointer; empty = just the next step
        const request = goal || null;

        lastRequest = request;

        try {

            if (request) {
                addChatMessage("user", "Request", request);

                if (!chatOpen) {
                    unreadCount++;
                    updateChatBadge();
                }
            }

            setOverlayState(OverlayState.ANALYZING);

            await window.electronAPI.nextGuidance(request);

            setOverlayState(OverlayState.GUIDING);

        } catch (error) {

            console.log(error);

            goalError.textContent = error.message;

            setOverlayState(OverlayState.ERROR);
        }

        return;
    }

    if (currentState === OverlayState.EDITING_GOAL) {

        if (!goal) {

            goalError.textContent = "Please enter a goal.";

            goalInput.focus();

            return;
        }

        goalError.textContent = "";

        try {

            hidePointer();

            beginGoalInChat(goal);

            setOverlayState(OverlayState.ANALYZING);

            // Confirm the new goal.
            // This creates a fresh guidance session.
            await window.electronAPI.startGuidance(goal);

            setOverlayState(OverlayState.GUIDING);

        } catch (error) {

            console.log(error);

            goalError.textContent = error.message;

            setOverlayState(OverlayState.ERROR);
        }

        return;
    }

    if (currentState === OverlayState.COMPLETED) {

        goalInput.value = "";

        setOverlayState(OverlayState.IDLE);

        return;
    }

    if (currentState === OverlayState.ERROR) {

        try {

            setOverlayState(OverlayState.ANALYZING);

            // retry the same request that failed (if there was one)
            await window.electronAPI.nextGuidance(lastRequest);

            setOverlayState(OverlayState.GUIDING);

        } catch (error) {

            console.log(error);

            goalError.textContent = error.message;

            setOverlayState(OverlayState.ERROR);
        }
    }
}

goalInput.addEventListener("input", () => {

    if (currentState === OverlayState.EDITING_GOAL) {
        goalError.textContent = "";
    }

    // the button says what it will do: point at the request, or go on
    if (currentState === OverlayState.GUIDING) {

        actionButton.querySelector(".btn-label").textContent =
            goalInput.value.trim() ? "Show Me" : "Next Step";
    }

});

// Enter does what the main button does
goalInput.addEventListener("keydown", (event) => {

    if (event.key !== "Enter" || event.isComposing) {
        return;
    }

    event.preventDefault();

    if (!goalInput.disabled && !actionButton.disabled) {
        handleStart();
    }
});

// ===========================
// Cursor-tracking spotlight (visual only)
// ===========================
// Feeds cursor position into --mx / --my CSS custom properties, which
// overlay.css uses to position a radial-gradient spotlight and the
// bottom seam glow on each control bar button. Wrapped in its own IIFE
// and only touches style.setProperty, so it can't interfere with the
// state machine, drag handling, or Electron calls above.

(function () {

    const prefersReducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
    ).matches;

    if (prefersReducedMotion) return;

    const glowButtons = document.querySelectorAll("#controlBar button");

    glowButtons.forEach((button) => {

        button.addEventListener("mousemove", (event) => {

            const rect = button.getBoundingClientRect();

            const x = ((event.clientX - rect.left) / rect.width) * 100;
            const y = ((event.clientY - rect.top) / rect.height) * 100;

            button.style.setProperty("--mx", `${x}%`);
            button.style.setProperty("--my", `${y}%`);

        });

        button.addEventListener("mouseleave", () => {

            button.style.setProperty("--mx", "50%");
            button.style.setProperty("--my", "50%");

        });

    });

})();