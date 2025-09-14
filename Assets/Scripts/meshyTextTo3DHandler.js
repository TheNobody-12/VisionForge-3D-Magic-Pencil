//@ui {"widget":"group_start", "label":"Network & Media"}
    //@input Asset.InternetModule internetModule
    //@input Asset.RemoteServiceModule remoteService
    //@input Asset.RemoteMediaModule remoteMedia
//@ui {"widget":"group_end"}

//@ui {"widget":"group_start", "label":"Visual & Scene Configuration"}
    //@input Asset.Material fallbackMaterial
//@input vec3 offset
//@ui {"widget":"group_end"}

//@ui {"widget":"group_start", "label":"Screen Display (Optional)"}
    //@input bool stickToScreen = false {"label":"Stick Model To Screen"}
    //@input SceneObject screenAnchor {"label":"Screen Anchor (child of Camera)", "showIf":"stickToScreen"}
    //@input vec3 screenLocalPosition = {"x":0.0, "y":0.0, "z":30.0} {"label":"Local Position", "showIf":"stickToScreen"}
    //@input float screenUniformScale = 1.0 {"label":"Uniform Scale", "showIf":"stickToScreen"}
//@ui {"widget":"group_end"}


//@ui {"widget":"group_start", "label":"Debug / Status"}
    //@input Component.Text statusText
    //@input bool debugMode = false {"label":"Enable Debug Logs"}
//@ui {"widget":"group_end"}

// Runtime flags
var jobId = null
var isPolling = false
var pollingEvent = null
var isAssetLoaded = false
var isModelSpawned = false
script.apiKey = global.meshyApiKey
var lastModelUrl = null

function logDebug(msg) {
    if (script.debugMode) print("🟨 DEBUG | " + msg)
}

/**
 * Typewriter effect for status text
 */
function typeText(text, speed) {
   script.statusText.text = text
}

/**
 * Submit a Meshy 3D generation request using global.prompt
 */
function submitTextTo3DRequest() {
    logDebug("Submitting new 3D generation request 📝")
 script.statusText.text = "Calling The Minions"
        var url = "https://api.meshy.ai/openapi/v2/text-to-3d";
    var payload = {
        mode: "preview",
        prompt: global.prompt,
        art_style: "realistic",
        should_remesh: true
    };

    var request = new Request(url, {
        method: "POST",
        body: JSON.stringify(payload),
        headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + script.apiKey
        }
    });
    script.statusText.text = "Turning Pixels Into Pixy Dusts"
    getInternetFetcher()(request).then(function (response) {
        if (response.status !== 202) {
            return handleMeshyError(response, "Job submission failed");
        }
        return response.json();
    }).then(function (json) {
        if (!json || !json.result) { return; }

        jobId = json.result
        typeText("🌱 Hold tight cutie...\nYour idea is blooming!")
        logDebug("Job submitted | Task ID: " + jobId)

        beginPollingStatus()
    }).catch(function (err) {
        print("❌ Error during job submission: " + err)
    })
}

/**
 * Begins polling the Meshy API for job progress
 */
function beginPollingStatus() {
    if (isPolling || isAssetLoaded || !jobId) return

    logDebug("Started polling Meshy job status 🔄")
    isPolling = true

    pollingEvent = script.createEvent("DelayedCallbackEvent")
    pollingEvent.bind(function () {
        checkJobStatus()
        if (!isAssetLoaded) pollingEvent.reset(2) // every 2 seconds
    })
    pollingEvent.reset(0)
}

/**
 * Fetches the current status of the Meshy 3D generation task
 */
function checkJobStatus() {
    var url = "https://api.meshy.ai/openapi/v2/text-to-3d/" + jobId

    var request = new Request(url, {
        method: "GET",
        headers: {
            "Authorization": "Bearer " + script.apiKey
        }
    })

    getInternetFetcher()(request).then(function (response) {
        if (response.status !== 200) {
            return handleMeshyError(response, "Failed to fetch job status");
        }

        return response.json();
    }).then(function (data) {
        if (!data || !data.status) { return; }

        var currentStatus = data.status
        logDebug("Current task status: " + currentStatus)

        if (currentStatus === "SUCCEEDED") {
            isAssetLoaded = true
            var modelUrl = data.model_urls.glb
            lastModelUrl = modelUrl
        logDebug("Model ready ✨ | URL: " + modelUrl)

            // Prefer fetching via InternetModule.performHttpRequest, then pass DynamicResource to RemoteMedia
            try {
                if (script.internetModule && script.internetModule.performHttpRequest && RemoteServiceHttpRequest && RemoteServiceHttpRequest.create) {
                    // Debug probe: check status/content-type
                    try { debugProbeUrl(modelUrl) } catch (_) {}
                    var req = RemoteServiceHttpRequest.create()
                    req.url = modelUrl
                    req.method = RemoteServiceHttpRequest.HttpRequestMethod.Get
                    req.setHeader && req.setHeader('Accept', 'model/gltf-binary,application/octet-stream,*/*')
                    script.internetModule.performHttpRequest(req, function(response){
                        try {
                            var dyn = response.asResource()
                            script.remoteMedia.loadResourceAsGltfAsset(dyn, onModelDownloaded, onModelDownloadFailed)
                        } catch (e) {
                            print('❌ performHttpRequest->asResource failed: ' + e)
                            // Fallback to direct URL resource
                            var glbResource = script.remoteService.makeResourceFromUrl(modelUrl)
                            script.remoteMedia.loadResourceAsGltfAsset(glbResource, onModelDownloaded, onModelDownloadFailed)
                        }
                    })
                } else {
                    var glbResource = script.remoteService.makeResourceFromUrl(modelUrl)
                    script.remoteMedia.loadResourceAsGltfAsset(glbResource, onModelDownloaded, onModelDownloadFailed)
                }
            } catch (e) {
                print('❌ Error initiating model download: ' + e)
            }

        } else if (currentStatus === "FAILED") {
            isAssetLoaded = true
            var errorMsg = data.task_error ? data.task_error.message : "No error details"
            print("❌ Task failed | Reason: " + errorMsg)
            typeText("💔 Oopsie... Something broke.\nBut you’re still awesome!")
        } else {
            var progress = Math.floor(data.progress) + "%"
            var cuteLines = [
                "✨ Crafting something magical...",
                "🌈 Mixing pixels and pixie dust...",
                "🧩 Just a few more sparkles...",
                "📦 Shaping your imagination...",
                "🛠️ Your dream’s under construction..."
            ]
            var line = cuteLines[data.progress % cuteLines.length]
            typeText(line + "\nProgress: " + progress)
        }
    }).catch(function (err) {
        print("❌ Error during status poll: " + err)
    })
}

/**
 * Called when the GLTF model is successfully downloaded
 */
function onModelDownloaded(gltfAsset) {
    if (isModelSpawned) return

    global.behaviorSystem.sendCustomTrigger('model-ready')
    // Safely attempt to run a tween on the pivot if available
    try {
        if (global.tweenManager && global.pivot) {
            global.tweenManager.startTween(global.pivot, 'hide')
        }
    } catch (twErr) {
        print('⚠️ Tween start failed: ' + twErr)
    }

    // Choose parent based on display mode
    var parent = (script.stickToScreen && script.screenAnchor) ? script.screenAnchor : global.pivot

    var modelInstance = gltfAsset.tryInstantiate(parent, script.fallbackMaterial)
    if (!modelInstance) {
        print("❌ Failed to instantiate model")
        if (script.statusText) { script.statusText.text = "Process Completed" }
        return
    }

    if (script.stickToScreen && script.screenAnchor) {
        // Keep model fixed relative to camera view
        var t = modelInstance.getTransform()
        t.setLocalPosition(new vec3(script.screenLocalPosition.x, script.screenLocalPosition.y, script.screenLocalPosition.z))
        var s = (script.screenUniformScale && script.screenUniformScale > 0) ? script.screenUniformScale : 1.0
        t.setLocalScale(new vec3(s, s, s))
    } else {
        // World placement offset (original behavior)
        var pos = modelInstance.getTransform().getWorldPosition()
        modelInstance.getTransform().setWorldPosition(new vec3(pos.x+script.offset.x, pos.y + script.offset.y, pos.z+script.offset.z))
    }
    
    isModelSpawned = true
    typeText("🌟 Ta-da!!\nYour Creation has\ncome to life now 💖")
    logDebug("Model spawned in scene")

    applyFallbackMaterial(modelInstance)
}

/**
 * Called when the GLTF model fails to load
 */
function onModelDownloadFailed(err) {
    print("❌ Failed to load GLTF: " + err + (lastModelUrl ? (" | URL: " + lastModelUrl) : ""))
    if (script.statusText) { script.statusText.text = "Process Completed" }
}

/**
 * Recursively apply fallback material to all children
 */
function applyFallbackMaterial(obj) {
    var mesh = obj.getComponent("Component.RenderMeshVisual")
    if (mesh) {
        mesh.mainMaterial = script.fallbackMaterial
    }

    for (var i = 0; i < obj.getChildrenCount(); i++) {
        applyFallbackMaterial(obj.getChild(i))
    }

    logDebug("Fallback materials applied 🌈")
}

//script.createEvent('TapEvent').bind(submitTextTo3DRequest)
// Trigger setup
global.behaviorSystem.addCustomTriggerResponse('start-magic', submitTextTo3DRequest)
global.behaviorSystem.addCustomTriggerResponse('start-snap3d-trial', trySnap3DOrDisplay)

// Helper: return a function that calls InternetModule.fetch, with guard
function getInternetFetcher() {
    if (script.internetModule && script.internetModule.fetch) {
        return function(req) { return script.internetModule.fetch(req); };
    }
    // Do not fall back to RemoteServiceModule.fetch on newer Lens Studio builds
    print('⚠️ Internet Module not assigned. Please add and assign an Internet Module to this script.');
    throw new Error('InternetModule required for network requests');
}

// Try Snap3D via Remote Service Gateway; on any error, just display the prompt
function trySnap3DOrDisplay() {
    // Only attempt Snap3D on Spectacles with Component Scripting available
    if (!(global.deviceInfoSystem && global.deviceInfoSystem.isSpectacles && global.deviceInfoSystem.isSpectacles())) {
        if (script.statusText && typeof global.prompt === 'string') {
            script.statusText.text = global.prompt;
        }
        print('ℹ️ Snap3D skipped: not running on Spectacles.');
        return;
    }
    if (typeof BaseScriptComponent === 'undefined') {
        if (script.statusText && typeof global.prompt === 'string') {
            script.statusText.text = global.prompt;
        }
        print('ℹ️ Snap3D skipped: BaseScriptComponent not available (update Lens Studio).');
        return;
    }
    var Snap3D = null;
    try {
        Snap3D = require('Remote Service Gateway.lspkg/HostedSnap/Snap3D').Snap3D;
    } catch (e) {
        print('⚠️ Snap3D module not available: ' + e);
    }

    if (!Snap3D) {
        if (script.statusText && typeof global.prompt === 'string') {
            script.statusText.text = global.prompt;
        }
        return;
    }

    if (typeof global.prompt !== 'string' || !global.prompt.length) {
        print('⚠️ Missing prompt for Snap3D trial');
        return;
    }

    script.statusText.text = '🎨 Trying Snap3D...';
    try {
        Snap3D.submitAndGetStatus({
            prompt: global.prompt,
            format: 'glb',
            refine: true,
            use_vertex_color: false,
            use_case: 'trial'
        })
        .then(function (result) {
            if (!result || !result.event || !result.event.add) {
                throw new Error('Unexpected Snap3D result');
            }
            result.event.add(function (tuple) {
                try {
                    var value = tuple[0];
                    var assetOrError = tuple[1];
                    if (value === 'image') {
                        script.statusText.text = '🖼️ Snap3D image generated';
                    } else if (value === 'base_mesh' || value === 'refined_mesh') {
                        script.statusText.text = '⬇️ Applying Snap3D model...';
                        var gltfAsset = assetOrError && assetOrError.gltf ? assetOrError.gltf : assetOrError;
                        if (gltfAsset && gltfAsset.tryInstantiate) {
                            var modelInstance = gltfAsset.tryInstantiate(global.pivot, script.fallbackMaterial);
                            if (modelInstance) {
                                isModelSpawned = true;
                                global.behaviorSystem.sendCustomTrigger('model-ready');
                                typeText('🌟 Snap3D model ready!');
                                applyFallbackMaterial(modelInstance);
                            }
                        }
                    } else if (value === 'failed') {
                        var errMsg = assetOrError && assetOrError.errorMsg ? assetOrError.errorMsg : 'Unknown error';
                        print('❌ Snap3D failed: ' + errMsg);
                        if (script.statusText) { script.statusText.text = '⚠️ Snap3D failed'; }
                    }
                } catch (ie) {
                    print('⚠️ Snap3D event handler error: ' + ie);
                }
            });
        })
        .catch(function (err) {
            print('❌ Snap3D error: ' + err);
            if (script.statusText && typeof global.prompt === 'string') {
                script.statusText.text = global.prompt;
            }
        });
    } catch (ex) {
        print('❌ Snap3D invocation error: ' + ex);
        if (script.statusText && typeof global.prompt === 'string') {
            script.statusText.text = global.prompt;
        }
    }
}

// Helper: Read and surface Meshy error details
function handleMeshyError(response, context) {
    var status = response ? response.status : 'unknown';
    return (response && typeof response.text === 'function' ? response.text() : Promise.resolve(''))
        .then(function (body) {
            var msg = body;
            try { var parsed = JSON.parse(body); msg = parsed && (parsed.message || parsed.error || body); } catch (_) {}
            print("❌ " + context + " | Status: " + status + " | Body: " + msg);
            if (status === 402) {
                script.statusText.text = "💳 Meshy credits or billing needed";
            } else if (status === 401) {
                script.statusText.text = "🔑 Meshy API key invalid";
            } else if (status === 429) {
                script.statusText.text = "⏳ Meshy rate limit hit";
            } else {
                script.statusText.text = "⚠️ Meshy error: " + status;
            }
            return null;
        })
        .catch(function (err) {
            print("❌ " + context + " | Status: " + status + " | (no body) err: " + err);
            script.statusText.text = "⚠️ Meshy error: " + status;
            return null;
        });
}
