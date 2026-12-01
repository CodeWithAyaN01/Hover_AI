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
        statusElement.textContent =
            "Please enter your Gemini API key.";
        return;
    }

    connectButton.disabled = true;
    connectButton.textContent = "Connecting...";
    statusElement.textContent = "Connecting to Gemini...";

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

        statusElement.textContent =
            "Gemini connected successfully.";

        modelStatus.textContent =
            "API key updated. Pick a model and continue.";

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

        statusElement.textContent = message;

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

    TAB_ORDER.forEach((tab) => {

        const count = modelsForTab(tab).length;

        if (count === 0) {
            return;
        }

        const button = document.createElement("button");

        button.type = "button";
        button.className = "model-tab";
        button.setAttribute("role", "tab");
        button.setAttribute("aria-selected", String(tab === activeTab));
        button.textContent = tab;

        const badge = document.createElement("span");

        badge.className = "tab-count";
        badge.textContent = count;

        button.appendChild(badge);

        button.addEventListener("click", () => {
            activeTab = tab;
            renderTabs();
            renderList();
        });

        modelTabs.appendChild(button);
    });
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

    models.forEach((model) => {

        const option = document.createElement("button");

        option.type = "button";
        option.className = "model-option";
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

    modelStatus.textContent = `Selected: ${model.name}`;
}


function openModelPopover() {

    const selected = allModels.find(
        (model) => model.id === modelSelect.value
    );

    // open on the tab that contains the current choice
    activeTab = selected ? categorize(selected) : "All";

    renderTabs();
    renderList();

    modelPopover.hidden = false;

    modelTrigger.setAttribute("aria-expanded", "true");

    const current = modelList.querySelector('[aria-selected="true"]');

    if (current) {
        current.scrollIntoView({ block: "nearest" });
    }
}


function closeModelPopover() {

    modelPopover.hidden = true;

    modelTrigger.setAttribute("aria-expanded", "false");
}


modelTrigger.addEventListener("click", () => {

    if (modelPopover.hidden) {
        openModelPopover();
    } else {
        closeModelPopover();
    }
});

document.addEventListener("click", (event) => {

    // composedPath() is captured when the click is dispatched, so it still
    // works after a handler re-rendered (and detached) the clicked element.
    if (!modelPopover.hidden && !event.composedPath().includes(modelPicker)) {
        closeModelPopover();
    }
});

document.addEventListener("keydown", (event) => {

    if (event.key === "Escape" && !modelPopover.hidden) {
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

        modelStatus.textContent =
            "No compatible Gemini models were found.";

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

        modelStatus.textContent =
            "All set! Use the HoverAI bar at the top of your screen to start.";

        console.log("Selected model:", selectedModel);

    } catch (error) {

        console.error("Failed to save model:", error);

        modelStatus.textContent =
            "Failed to save selected model.";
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

    statusElement.textContent =
        "Enter a new Gemini API key.";

    apiKeyInput.focus();
});

// Cancel: keep the current key and return to model selection
cancelKeyButton.addEventListener("click", () => {

    apiSetup.hidden = true;
    modelSetup.hidden = false;
    cancelKeyButton.hidden = true;

    statusElement.textContent = "";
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

            statusElement.textContent =
                "Saved API key loaded.";

        }

    } catch (error) {

        console.error(
            "Failed to load saved API key:",
            error
        );

    }
}

loadSavedApiKey();