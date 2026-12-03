import { app, BrowserWindow, ipcMain, screen, shell } from "electron"
import { desktopCapturer } from "electron"
import path from "path"
import { fileURLToPath } from "url"
import "dotenv/config"
import { extractText, initializeOCR } from "./renderer/ocr.js";
import { captureCurrentScreen } from "./services/captureService.js"
import { analyzeScreen } from "./renderer/ai.js"
import { setOverlayWindow } from "./services/overlayService.js";
import {startGuidance,nextGuidance,clearGuidance,askFollowUp} from "./guidance/guidanceController.js";
import {saveApiKey,saveSelectedModel, getApiKey} from "./services/configService.js";
import {testGemini,getAvailableModels,streamSpeech,warmUpSpeech} from "./renderer/ai.js";


const __filename = fileURLToPath(import.meta.url);

const __dirname = path.dirname(__filename);


let mainWindow;
let overlayWindow;

function createMainWindow() {
    
    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;

    mainWindow = new BrowserWindow({

        width: Math.floor(width * 0.7),
        height: Math.floor(height * 0.8),

        icon: path.join(__dirname, "assets", "icon.png"),

        webPreferences: {

            preload: path.join(__dirname, "preload.js"),

            contextIsolation: true,

            nodeIntegration: false
        }
    });

    mainWindow.loadFile(
        path.join(
            __dirname,
            "renderer",
            "index.html"
        )
    );

    mainWindow.on("closed", () => {
        if (overlayWindow && !overlayWindow.isDestroyed()) {
            overlayWindow.close();
        }
    });

    // mainWindow.webContents.openDevTools();
}

function createOverlayWindow() {

    const primaryDisplay = screen.getPrimaryDisplay();

    const { width, height } = primaryDisplay.bounds;


    overlayWindow = new BrowserWindow({

        width,
        height,

        x: 0,
        y: 0,

        transparent: true,

        frame: false,

        fullscreenable: false,

        alwaysOnTop: true,

        fullscreen: true,

        resizable: false,

        focusable: true,

        skipTaskbar: true,

        hasShadow: false,

        webPreferences: {
            
            preload: path.join(__dirname, "preload.js"), // connet the preload IPC Communication

            contextIsolation: true,

            nodeIntegration: false
        }
    });

    overlayWindow.setIgnoreMouseEvents(true, {
        forward: true
    });

    // Visible to the user, but excluded from screen capture (Windows: WDA_EXCLUDEFROMCAPTURE),
    // so the pill and pointer never appear in the screenshot sent to the AI.
    overlayWindow.setContentProtection(true);

    overlayWindow.loadFile(
        path.join(
            __dirname,
            "renderer",
            "overlay.html"
        )
    );
    // overlayWindow.webContents.openDevTools(); //This is to see the coordinates
}
// ALL IPC HANDLEARS

ipcMain.handle("close-application", () => {

    app.quit();

});

ipcMain.handle("capture-screen", async () => {
    return await captureCurrentScreen();
})

// get the base64 image and the prompt and call analyzeScreen() and return gemini response
ipcMain.handle("analyze-screen",

    async (_, image, prompt, words) => {
        const result = await analyzeScreen(image, prompt, words) // calling the gemini
        return result
    }
)

ipcMain.handle("move-pointer",
    (_, x, y) => {
        overlayWindow.webContents.send("move-pointer", 
            {
                x,
                y
            }
        )
    }
)
ipcMain.handle("screen-size",

    () => {
        const { width, height } =
            screen.getPrimaryDisplay().bounds;
        return {
            width,
            height
        };
    }
);
ipcMain.handle("show-explanation",
    (_,x,y,text)=>{
        overlayWindow.webContents.send(
            "show-explanation",
            {
                x,
                y,
                text
            }
            );
        }
    );


ipcMain.handle("set-overlay-mouse-events", (_, ignore) => {

    overlayWindow.setIgnoreMouseEvents(ignore, {
        forward: true
    });

});

ipcMain.handle("overlay:start-guidance", async (_, goal) => {

    const guidance = await startGuidance(goal);

    if (!guidance) {
        return;
    }

    overlayWindow.webContents.send(
        "guidance-update",
        guidance
    );

});

ipcMain.handle("overlay:next-guidance", async (_, userRequest) => {

    const guidance = await nextGuidance(userRequest || null);

    if (!guidance) {
        return; // cancelled: the session was cleared or replaced meanwhile
    }

    overlayWindow.webContents.send(
        "guidance-update",
        guidance
    );

});

ipcMain.handle("overlay:ask-followup", async (_, question) => {

    return await askFollowUp(question);

});

// Speech streams back piece by piece ("speech-chunk") so playback can start
// after the first piece; the invoke resolves when the whole line was sent.
ipcMain.handle("stream-speech", async (event, id, text) => {

    // a spoken line is short; cap it so a long answer can't run up the bill
    await streamSpeech(String(text).slice(0, 600), (audio) => {

        if (!event.sender.isDestroyed()) {
            event.sender.send("speech-chunk", { id, ...audio });
        }
    });
});

// Called once when the overlay loads; a missing API key is not an error here.
ipcMain.handle("warm-up-speech", async () => {

    try {
        await warmUpSpeech();
    } catch (error) {
        console.warn("Speech warm-up skipped:", error.message);
    }
});

ipcMain.handle("overlay:clear-guidance", () => {

    clearGuidance();

});

ipcMain.handle("save-api-key", async (_, apiKey) => {
    await saveApiKey(apiKey);
    return true;
});

ipcMain.handle("get-api-key", async () => {
    return await getApiKey();
});

ipcMain.handle("test-gemini", async () => {
    return await testGemini();
});

ipcMain.handle("get-available-models", async () => {
    return await getAvailableModels();
});

ipcMain.handle("save-selected-model", (_, model) => {
    saveSelectedModel(model);
    return true;
});

ipcMain.handle("open-api-key-page", async () => {
    const apiKeyPage =
        "https://" + "aistudio.google.com/apikey";

    await shell.openExternal(apiKeyPage);

    return true;
});

app.whenReady().then(async () => {

    createMainWindow();

    createOverlayWindow();

    // Register the overlay window
    setOverlayWindow(overlayWindow);
    
    // creats worker for the OCR to read and process multiple Images taking less process times
    await initializeOCR();

    overlayWindow.webContents.once("did-finish-load", () => {

        const primaryDisplay = screen.getPrimaryDisplay();
        const { width, height } = primaryDisplay.bounds;

    });

});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
        app.quit();
    }
});
