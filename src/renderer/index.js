const apiKeyInput = document.getElementById("apiKey");
const toggleKeyButton = document.getElementById("toggleKey");
const connectButton = document.getElementById("connectBtn");
const statusElement = document.getElementById("status");
const getApiKeyButton = document.getElementById("getApiKey");
const apiSetup = document.getElementById("apiSetup");
const modelSetup = document.getElementById("modelSetup");
const modelSelect = document.getElementById("modelSelect");
const continueButton = document.getElementById("continueBtn");
const modelStatus = document.getElementById("modelStatus");
const changeKeyButton = document.getElementById("changeKeyBtn");
const cancelKeyButton = document.getElementById("cancelKeyBtn");


// Status banners: state is "info" | "success" | "error"; an empty message hides it
function setStatus(element, message, state = "info") {

    element.textContent = message;
    element.dataset.state = state;

    // restart the entrance animation on every update
    element.classList.remove("status-anim");
    void element.offsetWidth;
    element.classList.add("status-anim");
}


// Show / Hide API Key
toggleKeyButton.addEventListener("click", () => {

    const isHidden = apiKeyInput.type === "password";

    apiKeyInput.type = isHidden ? "text" : "password";

    toggleKeyButton.textContent = isHidden
        ? "Hide"
        : "Show";
});


// Connect Gemini
connectButton.addEventListener("click", async () => {

    const apiKey = apiKeyInput.value.trim();

    if (!apiKey) {
        setStatus(statusElement, "Please enter your Gemini API key.", "error");
        return;
    }

    connectButton.disabled = true;
    connectButton.textContent = "Connecting...";
    setStatus(statusElement, "Connecting to Gemini...", "info");

    // Remember the current key so a bad replacement can be rolled back
    let previousKey = null;

    try {
        previousKey = await window.electronAPI.getApiKey();
    } catch (error) {
        console.error("Failed to read current API key:", error);
    }

    try {

        await window.electronAPI.saveApiKey(apiKey);

        const models =
            await window.electronAPI.getAvailableModels();

        displayModels(models);

        apiSetup.hidden = true;
        modelSetup.hidden = false;
        cancelKeyButton.hidden = true;

        setStatus(statusElement, "Gemini connected successfully.", "success");

        setStatus(
            modelStatus,
            "API key updated. Pick a model and continue.",
            "success"
        );

    } catch (error) {

        console.error("Gemini connection error:", error);

        let message = "Unable to connect to Gemini.";

        if (previousKey && previousKey !== apiKey) {

            try {

                await window.electronAPI.saveApiKey(previousKey);

                message += " Your previous API key was kept.";

            } catch (restoreError) {

                console.error(
                    "Failed to restore previous API key:",
                    restoreError
                );
            }
        }

        setStatus(statusElement, message, "error");

    } finally {

        connectButton.disabled = false;
        connectButton.textContent = "Connect Gemini";

    }
});


// ---------------------------------------------------------------
// Model picker: popover with family tabs.
// The hidden <select id="modelSelect"> holds the chosen value so the
// Continue handler below keeps working unchanged.
// ---------------------------------------------------------------

const modelPicker = document.getElementById("modelPicker");
const modelTrigger = document.getElementById("modelTrigger");
const modelTriggerLabel = document.getElementById("modelTriggerLabel");
const modelPopover = document.getElementById("modelPopover");
const modelTabs = document.getElementById("modelTabs");
const modelList = document.getElementById("modelList");

const TAB_ORDER = ["All", "Flash", "Flash-Lite", "Pro", "Other"];

let allModels = [];
let activeTab = "All";


function categorize(model) {

    const id = model.id.toLowerCase();

    if (id.includes("lite")) return "Flash-Lite";
    if (id.includes("flash")) return "Flash";
    if (id.includes("pro")) return "Pro";

    return "Other";
}


function modelsForTab(tab) {

    return tab === "All"
        ? allModels
        : allModels.filter((model) => categorize(model) === tab);
}


function renderTabs() {

    modelTabs.replaceChildren();

    // sliding pill behind the active tab
    const indicator = document.createElement("span");

    indicator.className = "model-tab-indicator";
    indicator.setAttribute("aria-hidden", "true");

    modelTabs.appendChild(indicator);

    TAB_ORDER.forEach((tab) => {

        const count = modelsForTab(tab).length;

        if (count === 0) {
            return;
        }

        const button = document.createElement("button");

        button.type = "button";
        button.className = "model-tab";
        button.dataset.tab = tab;
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(tab === activeTab));
        button.textContent = tab;

        const badge = document.createElement("span");

        badge.className = "tab-count";
        badge.textContent = count;

        button.appendChild(badge);

        button.addEventListener("click", () => {

            if (tab === activeTab) {
                return;
            }

            activeTab = tab;

            // keep the buttons so the indicator can slide between them
            modelTabs.querySelectorAll(".model-tab").forEach((item) => {
                item.setAttribute(
                    "aria-selected",
                    String(item.dataset.tab === activeTab)
                );
            });

            moveTabIndicator(true);
            renderList();
        });

        modelTabs.appendChild(button);
    });
}


function moveTabIndicator(animate) {

    const indicator = modelTabs.querySelector(".model-tab-indicator");
    const active = modelTabs.querySelector('.model-tab[aria-selected="true"]');

    if (!indicator || !active || modelPopover.hidden) {
        return;
    }

    if (!animate) {
        indicator.style.transition = "none";
    }

    indicator.style.width = `${active.offsetWidth}px`;
    indicator.style.height = `${active.offsetHeight}px`;
    indicator.style.transform =
        `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;

    if (!animate) {
        // flush so the next change transitions normally
        indicator.getBoundingClientRect();
        indicator.style.transition = "";
    }

    indicator.classList.add("ready");
}


function renderList() {

    modelList.replaceChildren();

    const models = modelsForTab(activeTab);

    if (models.length === 0) {

        const empty = document.createElement("div");

        empty.className = "model-empty";
        empty.textContent = "No models in this tab.";

        modelList.appendChild(empty);

        return;
    }

    models.forEach((model, index) => {

        const option = document.createElement("button");

        option.type = "button";
        option.className = "model-option";

        // staggered entrance (capped so long lists don't feel slow)
        option.style.setProperty("--i", Math.min(index, 8));
        option.setAttribute("role", "option");
        option.setAttribute(
            "aria-selected",
            String(model.id === modelSelect.value)
        );

        const text = document.createElement("span");

        const name = document.createElement("span");
        name.className = "model-option-name";
        name.textContent = model.name;

        const id = document.createElement("span");
        id.className = "model-option-id";
        id.textContent = model.id;

        text.append(name, id);

        const check = document.createElement("span");
        check.className = "model-option-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";

        option.append(text, check);

        option.addEventListener("click", () => {
            selectModel(model.id);
            closeModelPopover();
        });

        modelList.appendChild(option);
    });
}


function selectModel(id) {

    const model = allModels.find((item) => item.id === id);

    if (!model) {
        return;
    }

    modelSelect.value = id;

    modelTriggerLabel.textContent = model.name;

    setStatus(modelStatus, `Selected: ${model.name}`, "info");
}


function openModelPopover() {

    const selected = allModels.find(
        (model) => model.id === modelSelect.value
    );

    // open on the tab that contains the current choice
    activeTab = selected ? categorize(selected) : "All";

    renderTabs();
    renderList();

    modelPopover.classList.remove("closing");
    modelPopover.hidden = false;

    modelTrigger.setAttribute("aria-expanded", "true");

    moveTabIndicator(false);

    const current = modelList.querySelector('[aria-selected="true"]');

    if (current) {
        current.scrollIntoView({ block: "nearest" });
    }
}


function isModelPopoverOpen() {

    return !modelPopover.hidden && !modelPopover.classList.contains("closing");
}


function closeModelPopover() {

    if (!isModelPopoverOpen()) {
        return;
    }

    modelTrigger.setAttribute("aria-expanded", "false");

    modelPopover.classList.add("closing");

    const finish = () => {
        if (modelPopover.classList.contains("closing")) {
            modelPopover.classList.remove("closing");
            modelPopover.hidden = true;
        }
    };

    modelPopover.addEventListener("animationend", finish, { once: true });

    // safety net in case animationend never fires
    setTimeout(finish, 250);
}


modelTrigger.addEventListener("click", () => {

    if (isModelPopoverOpen()) {
        closeModelPopover();
    } else {
        openModelPopover();
    }
});

document.addEventListener("click", (event) => {

    // composedPath() is captured when the click is dispatched, so it still
    // works after a handler re-rendered (and detached) the clicked element.
    if (isModelPopoverOpen() && !event.composedPath().includes(modelPicker)) {
        closeModelPopover();
    }
});

document.addEventListener("keydown", (event) => {

    if (event.key === "Escape" && isModelPopoverOpen()) {
        closeModelPopover();
        modelTrigger.focus();
    }
});


// Display Models
function displayModels(models) {

    closeModelPopover();

    modelSelect.innerHTML = "";

    allModels = Array.isArray(models) ? models : [];

    if (allModels.length === 0) {

        modelSelect.innerHTML = `
            <option value="">
                No compatible models found
            </option>
        `;

        modelTriggerLabel.textContent = "No compatible models found";
        modelTrigger.disabled = true;

        continueButton.disabled = true;

        setStatus(
            modelStatus,
            "No compatible Gemini models were found.",
            "error"
        );

        return;
    }

    allModels.forEach((model) => {

        const option = document.createElement("option");

        option.value = model.id;
        option.textContent = model.name;

        modelSelect.appendChild(option);

    });

    modelTrigger.disabled = false;
    continueButton.disabled = false;

    selectModel(allModels[0].id);
}


// Continue
continueButton.addEventListener("click", async () => {

    const selectedModel = modelSelect.value;

    if (!selectedModel) {
        return;
    }

    try {

        await window.electronAPI.saveSelectedModel(selectedModel);

        setStatus(
            modelStatus,
            "All set! Use the HoverAI bar at the top of your screen to start.",
            "success"
        );

        console.log("Selected model:", selectedModel);

    } catch (error) {

        console.error("Failed to save model:", error);

        setStatus(modelStatus, "Failed to save selected model.", "error");
    }
});

// Change API key: go back to the key form with an empty field
changeKeyButton.addEventListener("click", () => {

    modelSetup.hidden = true;
    apiSetup.hidden = false;
    cancelKeyButton.hidden = false;

    apiKeyInput.value = "";
    apiKeyInput.type = "password";
    toggleKeyButton.textContent = "Show";

    setStatus(statusElement, "Enter a new Gemini API key.", "info");

    apiKeyInput.focus();
});

// Cancel: keep the current key and return to model selection
cancelKeyButton.addEventListener("click", () => {

    apiSetup.hidden = true;
    modelSetup.hidden = false;
    cancelKeyButton.hidden = true;

    setStatus(statusElement, "");
});

getApiKeyButton.addEventListener("click", async (event) => {

    event.preventDefault();

    try {

        await window.electronAPI.openApiKeyPage();

    } catch (error) {

        console.error("Failed to open API key page:", error);

    }

});

// Load saved API key when the Welcome Screen starts
async function loadSavedApiKey() {

    try {

        const savedApiKey =
            await window.electronAPI.getApiKey();

        if (savedApiKey) {

            apiKeyInput.value = savedApiKey;

            setStatus(statusElement, "Saved API key loaded.", "info");

        }

    } catch (error) {

        console.error(
            "Failed to load saved API key:",
            error
        );

    }
}

loadSavedApiKey();