// ----- INPUTS -----
//@ui {"label":"Core Modules", "widget":"group_start"}
//@input Asset.CameraModule cameraModule {"label":"Camera Module"}
//@input Asset.RemoteServiceModule rsm {"label":"Remote Service Module"}
//@input Asset.InternetModule internetModule {"label":"Internet Module"}
//@input Component.ScriptComponent iht {"label":"Instant Hit Test"}
//@ui {"widget":"group_end"}

//@ui {"label":"Visuals", "widget":"group_start"}
//@input Component.Image previewImage {"label":"Preview Image"}
//@input Component.Text statusText {"label":"Status Text"}
//@input Asset.ObjectPrefab placeholderPrefab {"label":"Placeholder Prefab"}
//@ui {"widget":"group_end"}

// Uses global.openAIKey

// ----- GLOBAL VARS -----
const apiKey = global.openAIKey;
let cameraRequest = null;
let alreadyRequested = false;
let cameraRetryCount = 0;
const maxCameraRetries = 2;

// ----- EVENTS -----

// Create image request on start
script.createEvent('OnStartEvent').bind(function () {
    if (global.deviceInfoSystem && global.deviceInfoSystem.isSpectacles && global.deviceInfoSystem.isSpectacles()) {
        cameraRequest = CameraModule.createImageRequest();
        print("📸 Camera request initialized.");
    } else {
        print("⚠️ Still image capture is Spectacles-only. Running in fallback mode.");
    }
});

// Capture image and send to OpenAI on custom 'start' trigger
global.behaviorSystem.addCustomTriggerResponse('start', function () {
    if (!alreadyRequested) {
        print("🚀 Trigger received: Starting capture and analysis...");
        processFrame();
        alreadyRequested = true;
    }
});

// Hide preview image when 3D model is ready
global.behaviorSystem.addCustomTriggerResponse('model-ready', function () {
    script.previewImage.getSceneObject().enabled = false;
    print("✅ Model Ready: Hiding preview image.");
});

// ----- PROCESS FUNCTION -----
async function processFrame() {
    try {
        // Guard: Spectacles-only API
        if (!(global.deviceInfoSystem && global.deviceInfoSystem.isSpectacles && global.deviceInfoSystem.isSpectacles())) {
            script.statusText.text = "Spectacles required to capture image.";
            print("⚠️ Image request not supported on this device (needs Spectacles).");
            return;
        }

        // Guard: Camera Module assigned
        if (!(script.cameraModule && script.cameraModule.requestImage)) {
            script.statusText.text = "Assign a Camera Module in Inspector.";
            print("⚠️ Camera Module not assigned or invalid.");
            return;
        }

        script.statusText.text = "✨ Summoning your view...";
        // Single still image attempt with settle delay; prepare base64 holder
        let imageFrame = null;
        let base64Image = null;
        try {
            imageFrame = await requestStillImageOnce();
        } catch (capErr) {
            let msg = ''+capErr;
            print("⚠️ requestImage failed: " + msg);
            if (msg.toLowerCase().indexOf('not supported') !== -1) {
                script.statusText.text = "Image capture unsupported on this device.";
                alreadyRequested = false;
            } else if (msg.indexOf('unfinished task') !== -1 || msg.indexOf('255') !== -1 || msg.toLowerCase().indexOf('serverhello') !== -1 || msg.toLowerCase().indexOf('deadpeer') !== -1) {
                // Try live camera texture fallback
                try {
                    print('ℹ️ Falling back to live camera texture');
                    let liveTex = await requestLiveCameraTexture();
                    if (!liveTex) { throw new Error('Live texture unavailable'); }
                    try { await waitTextureLoaded(liveTex, 40, 0.05); } catch (_){ }
                    try {
                        script.previewImage.mainMaterial.mainPass.baseTex = liveTex;
                        script.previewImage.getSceneObject().enabled = true;
                    } catch (_) {}
                    print("🖼️ Using live camera texture. Performing hit test...");
                    runHitTest();
                    // Live camera textures may not support encoding reliably; schedule a paced still capture retry
                    script.statusText.text = "Camera settling...";
                    scheduleCameraRetry('busy');
                    return;
                } catch (fallbackErr) {
                    print('❌ Live camera fallback failed: ' + fallbackErr);
                    if (msg.toLowerCase().indexOf('serverhello') !== -1 || msg.toLowerCase().indexOf('deadpeer') !== -1) { scheduleCameraRetry('ipc'); }
                    else { scheduleCameraRetry('busy'); }
                    return;
                }
            } else {
                script.statusText.text = "Camera capture failed. Try again.";
                alreadyRequested = false;
            }
            return;
        }
        if (!imageFrame || !imageFrame.texture) {
            print("⚠️ ImageFrame or texture missing after requestImage");
            script.statusText.text = "Camera capture failed. Try again.";
            alreadyRequested = false;
            return;
        }

        // Wait briefly for texture to fully load
        try {
            await waitTextureLoaded(imageFrame.texture, 20, 0.05); // up to ~1s
        } catch (wlErr) {
            print("⚠️ Texture did not reach Loaded state in time: " + wlErr);
        }

        // Show captured image (best-effort)
        try {
            script.previewImage.mainMaterial.mainPass.baseTex = imageFrame.texture;
            script.previewImage.getSceneObject().enabled = true;
        } catch (pe) {
            print("⚠️ Preview assignment failed: " + pe);
        }

        print("🖼️ Image captured. Performing hit test...");
        runHitTest();

        // Convert image to Base64 if not already done via fallback
        script.statusText.text = "🔮 Reading the magical pixels...";
        // Encode with retry and PNG fallback to avoid transient media errors (e.g., state 255)
        if (!base64Image) {
            base64Image = await encodeTextureToBase64WithRetry(imageFrame.texture, 2);
        }
   script.statusText.text = "🪄 Casting Spell...";
     
        // Prepare GPT request
        const requestPayload = {
            model: "gpt-4o-mini",
            messages: [
                {
                    role: "system",
                   content: "You are a visual interpreter for Snapchat AR glasses. Identify the most prominent object or subject from the view. If a drawing is present, treat it as the main object—ignore surfaces (paper, iPad, etc.) and tools (pen, pencil, etc.). Ignore background, lighting, or camera context. Don’t mention the image, medium, or that it’s drawn. Respond with a specific, descriptive 3D asset prompt about the identified main object for Meshy API under 200 characters, no filler.",
  },
                {
                    role: "user",
                    content: [
                        { type: "text", text: "" },
                        {
                            type: "image_url",
                            image_url: {
                                url: `data:image/jpeg;base64,${base64Image}`,
                            },
                        },
                    ],
                },
            ],
        };
      //  script.statusText.text = "🪄 Calling Wizard...";

        const request = new Request("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(requestPayload),
        });
script.statusText.text = "🧙‍ Calling The Wizard...";
        // Use InternetModule.fetch (required in newer Lens Studio)
        const internetFetcher = (script.internetModule && script.internetModule.fetch)
            ? function(req) { return script.internetModule.fetch(req); }
            : null;

        if (!internetFetcher) {
            script.statusText.text = "Missing Internet Module: assign in Inspector.";
            throw new Error("InternetModule required. Add an Internet Module asset and assign it to this script.");
        }

        // Fetch with retries for rate limit/server errors
        let response = await fetchWithRetry(internetFetcher, request, 3);
        if (response && response.status === 200) {
            let responseData = await safeParseJson(response);
            script.statusText.text = "🪄 Reading the Eyes Chico...";

            // Robustly extract text content from OpenAI response
            let content = null;
            try {
                let choice = responseData && responseData.choices && responseData.choices[0];
                if (choice && choice.message) {
                    if (typeof choice.message.content === 'string') {
                        content = choice.message.content;
                    } else if (Array.isArray(choice.message.content)) {
                        for (var i = 0; i < choice.message.content.length; i++) {
                            var part = choice.message.content[i];
                            if (part && typeof part.text === 'string') { content = part.text; break; }
                            if (typeof part === 'string') { content = part; break; }
                        }
                    }
                }
            } catch (ee) {
                print("⚠️ Could not parse content from response: " + ee);
            }

            if (!content || typeof content !== 'string') {
                print("⚠️ OpenAI response missing content. Using fallback text.");
                content = "Detailed 3D asset of the main visible object, realistic, high detail, Meshy-ready.";
            }
            print("💬 OpenAI Response:" + content);
      
            script.statusText.text = addLineBreaks(content, 5);

            // Store prompt globally
            global.prompt = 'Magical Hat'
            global.prompt = content;
            let delayed = script.createEvent('DelayedCallbackEvent')
            delayed.bind(function(){ global.behaviorSystem.sendCustomTrigger('start-magic');})
            delayed.reset(1)            
            // Trigger next step
           
        } else if (response) {
            print("❌ OpenAI API failed:" + response.status);
            script.statusText.text = "🚫 The magic fizzled. Try again.";
        }

    } catch (e) {
        print("⚠️ Error during processing:" + e);
        // Friendly message for common camera errors
        var emsg = (''+e).toLowerCase();
        if (emsg.indexOf('255') !== -1 || emsg.indexOf('media state changed') !== -1) {
            script.statusText.text = "Camera busy. Please try again.";
        } else if (emsg.indexOf('not supported') !== -1) {
            script.statusText.text = "Image capture unsupported on this device.";
        } else {
            script.statusText.text = "😵‍💫 Oops! Spell misfired.";
        }
        // Allow retrigger after failure
        alreadyRequested = false;
    }
}

// ----- UTILITIES -----

// Delay utility using DelayedCallbackEvent (works in Lens Studio)
function delaySeconds(seconds) {
    return new Promise((resolve) => {
        let ev = script.createEvent('DelayedCallbackEvent');
        ev.bind(resolve);
        ev.reset(seconds);
    });
}

// Fetch with retry/backoff for 429 and 5xx
async function fetchWithRetry(fetcher, request, maxRetries) {
    let attempt = 0;
    while (true) {
        try {
            if (typeof fetcher !== 'function') {
                throw new Error('Fetcher is not a function');
            }
            let resp = await fetcher(request);
            if (resp.status === 429 || (resp.status >= 500 && resp.status < 600)) {
                if (attempt >= maxRetries) {
                    return resp;
                }
                let retryAfter = resp.headers ? resp.headers.get && resp.headers.get('retry-after') : null;
                let waitSec = 0;
                if (retryAfter) {
                    let parsed = parseFloat(retryAfter);
                    waitSec = isNaN(parsed) ? 2 : Math.min(30, Math.max(1, parsed));
                } else {
                    waitSec = Math.min(20, Math.pow(2, attempt + 1)); // 2,4,8
                }
                script.statusText.text = (resp.status === 429)
                    ? `⏳ Rate limited. Retrying in ${waitSec}s...`
                    : `🌩️ Server busy (${resp.status}). Retrying in ${waitSec}s...`;
                print(`Retrying request (attempt ${attempt + 1}) in ${waitSec}s due to status ${resp.status}`);
                await delaySeconds(waitSec);
                attempt++;
                continue;
            }
            return resp;
        } catch (err) {
            if (attempt >= maxRetries) {
                throw err;
            }
            let waitSec = Math.min(20, Math.pow(2, attempt + 1));
            script.statusText.text = `🌐 Network hiccup. Retrying in ${waitSec}s...`;
            print(`Fetch error, retrying in ${waitSec}s: ${err}`);
            await delaySeconds(waitSec);
            attempt++;
        }
    }
}

// Safely parse JSON from Response, falling back to text
async function safeParseJson(response) {
    try {
        if (response && typeof response.json === 'function') {
            return await response.json();
        }
        if (response && typeof response.text === 'function') {
            let t = await response.text();
            try { return JSON.parse(t); } catch (_) { return { raw: t }; }
        }
    } catch (e) {
        print('⚠️ Failed to parse JSON: ' + e);
    }
    return {};
}

function encodeTextureToBase64(texture) {
    return new Promise((resolve, reject) => {
        Base64.encodeTextureAsync(
            texture,
            resolve,
            reject,
            CompressionQuality.IntermediateQuality,
            EncodingType.Jpg
        );
    });
}

async function encodeTextureToBase64WithRetry(texture, retries) {
    for (var i = 0; i <= retries; i++) {
        try {
            return await encodeTextureToBase64(texture);
        } catch (e) {
            print("⚠️ encodeTextureToBase64 failed (attempt " + (i+1) + "): " + e);
            // Common transient: "Media state changed to error 255"; back off briefly and retry
            if (i < retries) {
                await delaySeconds(0.1);
                continue;
            }
            // Final fallback: try PNG
            try {
                return await encodeTextureToBase64As(texture, EncodingType.Png);
            } catch (e2) {
                print("❌ PNG fallback also failed: " + e2);
                throw e2;
            }
        }
    }
}

async function requestStillImageOnce() {
    // Ensure request handle exists
    if (typeof CameraModule !== 'undefined' && CameraModule.createImageRequest) {
        cameraRequest = CameraModule.createImageRequest();
    }
    // Give camera pipeline a short settle
    await delaySeconds(1.0);
    return await script.cameraModule.requestImage(cameraRequest);
}

async function requestLiveCameraTexture() {
    if (typeof CameraModule !== 'undefined' && CameraModule.createCameraRequest) {
        try {
            var camReq = CameraModule.createCameraRequest();
            var tex = script.cameraModule.requestCamera(camReq);
            return tex;
        } catch (e) {
            print('⚠️ requestCamera failed: ' + e);
            return null;
        }
    }
    return null;
}

function scheduleCameraRetry(reason) {
    if (cameraRetryCount >= maxCameraRetries) {
        cameraRetryCount = 0;
        script.statusText.text = "Camera busy. Please try again.";
        alreadyRequested = false;
        return;
    }
    cameraRetryCount++;
    var waitSec = (reason === 'ipc') ? 2.0 : 1.2;
    script.statusText.text = (reason === 'ipc') ? "Camera reconnecting..." : "Camera busy, retrying...";
    // Reset request handle to avoid stale state
    cameraRequest = null;
    let ev = script.createEvent('DelayedCallbackEvent');
    ev.bind(function(){ processFrame(); });
    ev.reset(waitSec);
}

function encodeTextureToBase64As(texture, encodingType) {
    return new Promise((resolve, reject) => {
        Base64.encodeTextureAsync(
            texture,
            resolve,
            reject,
            CompressionQuality.IntermediateQuality,
            encodingType
        );
    });
}

function waitTextureLoaded(texture, maxTries, intervalSec) {
    return new Promise((resolve, reject) => {
        var tries = 0;
        function check() {
            try {
                var control = texture && texture.control;
                var status = control && control.getLoadStatus ? control.getLoadStatus() : null;
                if (status === LoadStatus.Loaded) { resolve(); return; }
            } catch (e) { /* ignore */ }
            tries++;
            if (tries > maxTries) { reject('timeout'); return; }
            let ev = script.createEvent('DelayedCallbackEvent');
            ev.bind(check);
            ev.reset(intervalSec);
        }
        check();
    });
}

function addLineBreaks(text, wordsPerLine) {
    if (typeof text !== 'string') { return ''; }
    let words = text.split(' ');
    let result = '';
    for (let i = 0; i < words.length; i++) {
        result += words[i] + ' ';
        if ((i + 1) % wordsPerLine === 0) result += '\n';
    }
    return result.trim();
}

function runHitTest() {
    try {
        let centerScreen = new vec2(0.5, 0.5);

        if (!script.placeholderPrefab || !script.placeholderPrefab.instantiate) {
            print("⚠️ Placeholder Prefab not assigned; skipping placement.");
            return;
        }

        let instance = script.placeholderPrefab.instantiate(script.getSceneObject());
        let prefabLogic = instance ? instance.getComponent('Component.ScriptComponent') : null;

        if (!(script.iht && typeof script.iht.hitTest === 'function')) {
            print("⚠️ Instant Hit Test script not assigned or missing hitTest(); skipping hit test.");
            return;
        }

        let hitResult = script.iht.hitTest(centerScreen, function(){});
        if (prefabLogic && hitResult) {
            if (typeof prefabLogic.setInstance === 'function') {
                prefabLogic.setInstance(hitResult);
            }
            print("🎯 Hit test succeeded and instance placed.");
        } else {
            print("⚠️ Hit test failed or prefab missing logic.");
        }
    } catch (err) {
        print("⚠️ Hit test error: " + err);
    }
}
