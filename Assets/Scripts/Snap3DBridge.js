//@ui {"label":"Snap3D Bridge", "widget":"group_start"}
//@input Component.ScriptComponent snap3DFactory {"label":"Snap3D Factory (TS Component)"}
//@input Component.Text statusText {"label":"Status Text", "showIf":"true"}
//@input SceneObject targetPosition {"label":"Target Position (optional)"}
//@ui {"widget":"group_end"}

// Bridges global.prompt to the TS Snap3DInteractableFactory

function envAllowsSnap3D() {
    return (global.deviceInfoSystem && global.deviceInfoSystem.isSpectacles && global.deviceInfoSystem.isSpectacles() && typeof BaseScriptComponent !== 'undefined');
}

function useFallbackDisplay() {
    if (script.statusText && typeof global.prompt === 'string') {
        script.statusText.text = global.prompt;
    }
}

function startSnap3D() {
    if (!envAllowsSnap3D()) {
        print('ℹ️ Snap3D bridge: unsupported environment, showing prompt text');
        useFallbackDisplay();
        return;
    }
    if (!(script.snap3DFactory && typeof script.snap3DFactory.createInteractable3DObject === 'function')) {
        print('⚠️ Snap3D bridge: snap3DFactory not assigned or missing createInteractable3DObject');
        useFallbackDisplay();
        return;
    }
    if (typeof global.prompt !== 'string' || !global.prompt.length) {
        print('⚠️ Snap3D bridge: missing global.prompt');
        return;
    }
    var pos = null;
    if (script.targetPosition) {
        pos = script.targetPosition.getTransform().getWorldPosition();
    }
    try {
        script.snap3DFactory.createInteractable3DObject(global.prompt, pos);
    } catch (e) {
        print('❌ Snap3D bridge error: ' + e);
        useFallbackDisplay();
    }
}

// Listen to both triggers for convenience
global.behaviorSystem.addCustomTriggerResponse('start-snap3d', startSnap3D);
global.behaviorSystem.addCustomTriggerResponse('start-snap3d-trial', startSnap3D);

