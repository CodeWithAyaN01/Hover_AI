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

controlBar.addEventListener("mouseenter", () => {

    window.electronAPI.setOverlayMouseEvents(false);

});

document.addEventListener("mousemove", (event) => {

    const rect = controlBar.getBoundingClientRect();

    const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;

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
            goalInput.disabled = true;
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

        // Save the current goal so Cancel can restore it.
        previousGoal = goalInput.value;

        setOverlayState(OverlayState.EDITING_GOAL);

        // Change the secondary button into Cancel.
        changeGoalButton.textContent = "Cancel";

        return;
    }

    if (currentState === OverlayState.EDITING_GOAL) {

        // Cancel editing.
        goalInput.value = previousGoal;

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

        try {

            setOverlayState(OverlayState.ANALYZING);

            await window.electronAPI.nextGuidance();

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

            await window.electronAPI.nextGuidance();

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