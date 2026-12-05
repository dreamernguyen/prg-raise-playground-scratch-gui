import { setDreamerLockMode } from '../reducers/mode';
import { setProjectTitle } from '../reducers/project-title';

export const DREAMER_LIVE_CHANNEL = 'DREAMER_LIVE_SCRATCH_V1';

export const LOCK_MODES = Object.freeze({
    LECTURE: 'lecture',
    EXPLORE: 'explore',
    SPOTLIGHT_VIEWER: 'spotlight_viewer',
    EDITOR: 'editor'
});

const ALLOWED_STATIC_ORIGINS = new Set([
    'https://dreamern-class.pages.dev',
    'https://dreamern-hub.web.app',
    'https://dreamern-scratch.pages.dev'
]);

const LOCAL_DEV_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i;

const BLOCKED_READONLY_KEYS = new Set([
    'delete',
    'backspace'
]);

const BLOCKED_MODIFIER_KEYS = new Set([
    'z',
    'y',
    'v',
    'x'
]);

const BLOCKLY_NON_EDIT_EVENT_TYPES = new Set([
    'ui',
    'drag'
]);

const MUTATING_CONTEXT_MENU_PATTERNS = [
    /duplicate/i,
    /delete/i,
    /comment/i,
    /clean up/i,
    /undo/i,
    /redo/i,
    /paste/i,
    /nhân bản/i,
    /xóa/i,
    /bình luận/i
];

function isAllowedOrigin (origin) {
    if (typeof origin !== 'string') return false;
    const normalized = origin.trim();
    if (!normalized || normalized === 'null') return false;
    if (ALLOWED_STATIC_ORIGINS.has(normalized)) return true;
    if (LOCAL_DEV_ORIGIN_RE.test(normalized)) return true;
    if (typeof window !== 'undefined' && window.location && normalized === window.location.origin) {
        return true;
    }
    return false;
}

function getSafeOriginFromUrl (urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return '';
    try {
        const parsed = new URL(urlStr);
        return isAllowedOrigin(parsed.origin) ? parsed.origin : '';
    } catch {
        return '';
    }
}

function uint8ArrayToBase64 (bytes) {
    if (!bytes || !bytes.length) return '';
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const slice = bytes.subarray(i, i + CHUNK);
        binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
}

function base64ToUint8Array (base64OrDataUri) {
    if (typeof base64OrDataUri !== 'string' || !base64OrDataUri) {
        return new Uint8Array(0);
    }
    let raw = base64OrDataUri.trim();
    const commaIdx = raw.indexOf(',');
    if (raw.startsWith('data:') && commaIdx !== -1) {
        raw = raw.slice(commaIdx + 1);
    }
    const binary = atob(raw);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

function toUint8Array (raw) {
    if (!raw) return null;
    if (raw instanceof Uint8Array) return raw;
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
    if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    if (typeof raw === 'string') return base64ToUint8Array(raw);
    if (typeof raw === 'object' && Array.isArray(raw.data)) return new Uint8Array(raw.data);
    return null;
}

function inferAssetTypeAndFormat (storage, key, entry) {
    const rawFormat = (entry && entry.dataFormat) ||
        (typeof key === 'string' && key.includes('.') ? key.split('.').pop() : '');
    const dataFormat = String(rawFormat || '').toLowerCase();

    let assetId = (entry && entry.assetId) || '';
    if (!assetId && typeof key === 'string') {
        assetId = key.includes('.') ? key.split('.')[0] : key;
    }

    const rawTypeName = (entry && (entry.assetTypeName || (entry.assetType && entry.assetType.name) || entry.assetType)) || '';
    let assetType = null;
    if (rawTypeName && storage.AssetType[rawTypeName]) {
        assetType = storage.AssetType[rawTypeName];
    } else if (dataFormat === 'svg') {
        assetType = storage.AssetType.ImageVector;
    } else if (['png', 'jpg', 'jpeg', 'bmp', 'gif'].includes(dataFormat)) {
        assetType = storage.AssetType.ImageBitmap;
    } else if (['wav', 'mp3'].includes(dataFormat)) {
        assetType = storage.AssetType.Sound;
    }

    return { assetId, dataFormat, assetType };
}

function countAllBlocks (vm) {
    if (!vm || !vm.runtime || !Array.isArray(vm.runtime.targets)) return 0;
    let total = 0;
    for (const target of vm.runtime.targets) {
        if (!target || !target.isOriginal || !target.blocks || !target.blocks._blocks) continue;
        total += Object.keys(target.blocks._blocks).length;
    }
    return total;
}

function getActiveSpriteKey (vm) {
    const target = vm && vm.editingTarget;
    if (!target) {
        return { isStage: true, name: 'Stage' };
    }
    return {
        isStage: Boolean(target.isStage),
        name: typeof target.getName === 'function' ? target.getName() : (target.sprite && target.sprite.name) || 'Stage'
    };
}

function resolveTargetBySpriteKey (vm, spriteKey) {
    if (!vm || !vm.runtime || !Array.isArray(vm.runtime.targets) || !spriteKey) return null;
    const targets = vm.runtime.targets.filter(t => t && t.isOriginal);
    if (spriteKey.isStage) {
        return targets.find(t => t.isStage) || targets[0] || null;
    }
    const name = String(spriteKey.name || '');
    if (!name) return null;
    return targets.find(t => !t.isStage && (typeof t.getName === 'function' ? t.getName() : '') === name) || null;
}

class DreamerLiveBridge {
    constructor () {
        this._vm = null;
        this._storage = null;
        this._store = null;
        this._ScratchBlocks = null;
        this._workspace = null;
        this._blocksComponent = null;
        this._blocksContainer = null;

        this._parentOrigin = '';
        this._lockMode = LOCK_MODES.EDITOR;
        this._allowCameraAi = true;

        this._isReadySent = false;
        this._isApplyingRemoteState = false;
        this._remoteEchoSuppressUntil = 0;
        this._localRevisionCounter = 0;
        this._lastEmittedJsonStr = '';
        this._lastEmittedSpriteKeyStr = '';
        this._lastActiveSpriteKeyStr = '';

        this._knownTemplateAssetIds = new Set();
        this._pendingInboundQueue = [];
        this._pendingRemoteState = null;
        this._isApplyingLoopRunning = false;

        this._vmListenersAttached = true;
        this._blocklyPatched = false;
        this._videoPatched = false;
        this._origEnableVideo = null;
        this._origGetFrame = null;

        this._emitDebounceTimer = null;
        this._cleanupDomListeners = null;

        this._handleWindowMessage = this._handleWindowMessage.bind(this);
        this._handleDocumentKeyDown = this._handleDocumentKeyDown.bind(this);
        this._handleProjectChanged = this._handleProjectChanged.bind(this);
        this._handleTargetsUpdate = this._handleTargetsUpdate.bind(this);
        this._handleBlocklyWorkspaceChange = this._handleBlocklyWorkspaceChange.bind(this);

        if (typeof window !== 'undefined') {
            this._parentOrigin =
                getSafeOriginFromUrl(new URLSearchParams(window.location.search).get('parentOrigin')) ||
                getSafeOriginFromUrl(document.referrer);
            window.addEventListener('message', this._handleWindowMessage);
            window.addEventListener('keydown', this._handleDocumentKeyDown, true);
            window.loadScratchProject = (buffer, title) => this.loadSb3Buffer(buffer, title);
            window.__DREAMER_BRIDGE__ = this;
        }
    }

    isReadOnly () {
        return this._lockMode !== LOCK_MODES.EDITOR;
    }

    isWorkspaceReadOnly (workspace) {
        if (!this.isReadOnly()) return false;
        if (!workspace || !this._workspace) return this.isReadOnly();
        if (workspace === this._workspace) return true;
        if (this._workspace.getFlyout && this._workspace.getFlyout() &&
            this._workspace.getFlyout().getWorkspace() === workspace) {
            return true;
        }
        return false;
    }

    attachStore (store) {
        this._store = store;
    }

    attachVm (vm, storage) {
        if (this._vm === vm && this._storage === storage) return;
        this.detachVm();

        this._vm = vm;
        this._storage = storage;

        if (this._vm) {
            this._patchVideoDevice();
            this._vm.on('PROJECT_CHANGED', this._handleProjectChanged);
            this._vm.on('targetsUpdate', this._handleTargetsUpdate);
        }

        this._maybeAnnounceReady();
        this._flushPendingQueue();
    }

    detachVm () {
        if (this._vm) {
            this._vm.removeListener('PROJECT_CHANGED', this._handleProjectChanged);
            this._vm.removeListener('targetsUpdate', this._handleTargetsUpdate);
        }
        this._vm = null;
    }

    attachBlocksWorkspace (ScratchBlocks, workspace, blocksComponent) {
        this.detachBlocksWorkspace();

        this._ScratchBlocks = ScratchBlocks;
        this._workspace = workspace;
        this._blocksComponent = blocksComponent;
        this._blocksContainer = blocksComponent && blocksComponent.blocks ? blocksComponent.blocks : null;
        this._vmListenersAttached = true;

        if (this._ScratchBlocks) {
            this._patchScratchBlocks();
        }
        if (this._workspace) {
            this._workspace.addChangeListener(this._handleBlocklyWorkspaceChange);
        }
        if (this._blocksContainer) {
            this._attachBlockContainerGuards(this._blocksContainer);
        }

        this._applyWorkspaceLockState();
        this._maybeAnnounceReady();
    }

    detachBlocksWorkspace () {
        if (this._cleanupDomListeners) {
            this._cleanupDomListeners();
            this._cleanupDomListeners = null;
        }
        if (this._workspace) {
            try {
                this._workspace.removeChangeListener(this._handleBlocklyWorkspaceChange);
            } catch {
                // ignore if already disposed
            }
        }
        this._workspace = null;
        this._blocksComponent = null;
        this._blocksContainer = null;
    }

    _maybeAnnounceReady () {
        if (this._isReadySent) return;
        if (!this._vm || !this._store) return;

        this._isReadySent = true;
        const capabilities = ['raise_ai', 'delta_sync', 'snapshot'];
        this._postToParent({
            type: 'BRIDGE_READY',
            capabilities
        }, true);
        this._postToParent({
            type: 'SCRATCH_GUI_READY'
        }, true);
    }

    _postToParent (payload, allowWildcardBootstrap = false) {
        if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
        const targetOrigin = this._parentOrigin || (allowWildcardBootstrap ? '*' : '');
        if (!targetOrigin) return;

        const message = Object.assign({ channel: DREAMER_LIVE_CHANNEL }, payload);
        const transferables = [];
        if (message.arrayBuffer instanceof ArrayBuffer) {
            transferables.push(message.arrayBuffer);
        }
        try {
            window.parent.postMessage(message, targetOrigin, transferables);
        } catch (err) {
            // Fallback without transferable if detached
            if (transferables.length > 0) {
                window.parent.postMessage(message, targetOrigin);
            } else {
                console.error('[DreamerLiveBridge] postMessage failed:', err);
            }
        }
    }

    _handleWindowMessage (event) {
        if (!isAllowedOrigin(event.origin)) return;
        if (typeof window !== 'undefined' && window.parent && window.parent !== window && event.source !== window.parent) {
            return;
        }
        const data = event.data;
        if (!data || typeof data !== 'object' || !data.type) return;

        // Accept legacy LOAD_SB3 without channel, or Dreamer channel messages
        if (data.channel && data.channel !== DREAMER_LIVE_CHANNEL) return;
        if (!data.channel && data.type !== 'LOAD_SB3') return;

        this._parentOrigin = event.origin;

        if (!this._vm) {
            this._pendingInboundQueue.push(data);
            return;
        }

        this._dispatchInboundMessage(data);
    }

    _flushPendingQueue () {
        if (!this._vm || this._pendingInboundQueue.length === 0) return;
        const queued = this._pendingInboundQueue.splice(0, this._pendingInboundQueue.length);
        for (const msg of queued) {
            this._dispatchInboundMessage(msg);
        }
    }

    _dispatchInboundMessage (data) {
        switch (data.type) {
        case 'LOAD_SB3':
            this.loadSb3Buffer(data.arrayBuffer || data.buffer, data.title);
            break;
        case 'INIT_PROJECT':
            this._handleInitProject(data);
            break;
        case 'SET_LOCK_MODE':
            this.setLockMode(data.lockMode, data.allowCameraAi);
            break;
        case 'APPLY_REMOTE_STATE':
            this._enqueueRemoteState(data);
            break;
        case 'REQUEST_SNAPSHOT':
            this._handleRequestSnapshot(data);
            break;
        case 'EXPORT_SB3':
            this._handleExportSb3(data);
            break;
        default:
            break;
        }
    }

    async loadSb3Buffer (buffer, title) {
        if (!buffer) return false;
        if (!this._vm) {
            this._pendingInboundQueue.push({ type: 'LOAD_SB3', arrayBuffer: buffer, title });
            return false;
        }
        try {
            this._isApplyingRemoteState = true;
            await this._vm.loadProject(buffer);
            if (title && this._store) {
                const cleanTitle = String(title).replace(/\.sb[23]?$/i, '').slice(0, 100);
                this._store.dispatch(setProjectTitle(cleanTitle));
            }
            this._recordTemplateAssetsFromVm();
            this._syncEmissionBaselines();
            this._postToParent({
                type: 'SCRATCH_PROJECT_LOADED',
                title: title || ''
            });
            return true;
        } catch (err) {
            this._postToParent({
                type: 'SCRATCH_PROJECT_ERROR',
                error: (err && err.message) ? err.message : String(err)
            });
            return false;
        } finally {
            this._remoteEchoSuppressUntil = Date.now() + 250;
            this._isApplyingRemoteState = false;
        }
    }

    async _handleInitProject (data) {
        if (!this._vm) return;
        this._isApplyingRemoteState = true;
        try {
            this._knownTemplateAssetIds.clear();
            if (data.assetCache && typeof data.assetCache === 'object') {
                this._registerAssetsInStorage(data.assetCache, true);
            }
            if (data.lockMode) {
                this.setLockMode(data.lockMode, data.allowCameraAi);
            }
            if (data.templateBuffer) {
                await this._vm.loadProject(data.templateBuffer);
            } else if (data.projectJson) {
                const payload = typeof data.projectJson === 'string'
                    ? JSON.parse(data.projectJson)
                    : data.projectJson;
                await this._vm.loadProject(payload);
            }
            this._recordTemplateAssetsFromVm();
            this._syncEmissionBaselines();
            this._applyWorkspaceLockState();

            this._postToParent({
                type: 'SCRATCH_PROJECT_LOADED',
                title: data.title || ''
            });
            this._postToParent({
                type: 'INIT_PROJECT_RESULT',
                ok: true,
                blockCount: countAllBlocks(this._vm),
                activeSpriteKey: getActiveSpriteKey(this._vm)
            });
        } catch (err) {
            this._postToParent({
                type: 'SCRATCH_PROJECT_ERROR',
                error: (err && err.message) ? err.message : String(err)
            });
            this._postToParent({
                type: 'INIT_PROJECT_RESULT',
                ok: false,
                error: (err && err.message) ? err.message : String(err)
            });
        } finally {
            this._remoteEchoSuppressUntil = Date.now() + 300;
            this._isApplyingRemoteState = false;
        }
    }

    setLockMode (lockMode, allowCameraAi) {
        const validModes = new Set(Object.values(LOCK_MODES));
        const normalizedMode = validModes.has(lockMode) ? lockMode : LOCK_MODES.EDITOR;
        const effectiveCameraAi = typeof allowCameraAi === 'boolean'
            ? allowCameraAi
            : normalizedMode !== LOCK_MODES.LECTURE;

        this._lockMode = normalizedMode;
        this._allowCameraAi = effectiveCameraAi;

        if (this._store) {
            this._store.dispatch(setDreamerLockMode(normalizedMode, effectiveCameraAi));
        }

        if (!effectiveCameraAi && this._vm && this._vm.runtime &&
            this._vm.runtime.ioDevices && this._vm.runtime.ioDevices.video) {
            try {
                this._vm.runtime.ioDevices.video.disableVideo();
            } catch {
                // ignore if video not active
            }
        }

        this._applyWorkspaceLockState();
    }

    _enqueueRemoteState (data) {
        this._pendingRemoteState = data;
        if (!this._isApplyingLoopRunning) {
            this._processRemoteStateQueue();
        }
    }

    async _processRemoteStateQueue () {
        if (this._isApplyingLoopRunning) return;
        this._isApplyingLoopRunning = true;

        while (this._pendingRemoteState) {
            const payload = this._pendingRemoteState;
            this._pendingRemoteState = null;
            await this._applyRemoteStateNow(payload);
        }

        this._isApplyingLoopRunning = false;
    }

    async _applyRemoteStateNow (data) {
        if (!this._vm) return;

        this._isApplyingRemoteState = true;
        try {
            if (data.extraAssets && typeof data.extraAssets === 'object') {
                this._registerAssetsInStorage(data.extraAssets, false);
            }

            const prevViewport = this._workspace ? {
                x: this._workspace.scrollX,
                y: this._workspace.scrollY,
                scale: this._workspace.scale
            } : null;

            if (data.projectJson) {
                const projectObj = typeof data.projectJson === 'string'
                    ? JSON.parse(data.projectJson)
                    : data.projectJson;
                const incomingJsonStr = JSON.stringify(projectObj);
                const currentJsonStr = this._vm.toJSON();

                if (incomingJsonStr !== currentJsonStr) {
                    await this._vm.loadProject(projectObj);
                }
            }

            if (data.activeSpriteKey) {
                const resolved = resolveTargetBySpriteKey(this._vm, data.activeSpriteKey);
                if (resolved && (!this._vm.editingTarget || this._vm.editingTarget.id !== resolved.id)) {
                    this._vm.setEditingTarget(resolved.id);
                }
            }

            // Allow onWorkspaceUpdate tick to settle, then restore viewport & locks
            await new Promise(resolve => setTimeout(resolve, 0));

            if (this._workspace) {
                if (this._lockMode === LOCK_MODES.EXPLORE && prevViewport) {
                    this._workspace.scrollX = prevViewport.x;
                    this._workspace.scrollY = prevViewport.y;
                    this._workspace.scale = prevViewport.scale;
                    this._workspace.resize();
                } else if (data.viewport && (
                    this._lockMode === LOCK_MODES.LECTURE ||
                    this._lockMode === LOCK_MODES.SPOTLIGHT_VIEWER
                )) {
                    if (typeof data.viewport.x === 'number') this._workspace.scrollX = data.viewport.x;
                    if (typeof data.viewport.y === 'number') this._workspace.scrollY = data.viewport.y;
                    if (typeof data.viewport.scale === 'number' && data.viewport.scale > 0) {
                        this._workspace.scale = data.viewport.scale;
                    }
                    this._workspace.resize();
                }
            }

            if (this._vm.renderer && (!this._vm.runtime.threads || this._vm.runtime.threads.length === 0)) {
                this._vm.renderer.draw();
            }

            this._applyWorkspaceLockState();
            this._syncEmissionBaselines();
        } catch (err) {
            console.error('[DreamerLiveBridge] APPLY_REMOTE_STATE failed:', err);
        } finally {
            this._remoteEchoSuppressUntil = Date.now() + 300;
            this._isApplyingRemoteState = false;
        }
    }

    _registerAssetsInStorage (assetMap, markAsTemplate) {
        if (!this._storage || !this._storage.builtinHelper || !assetMap) return;
        for (const [key, entry] of Object.entries(assetMap)) {
            if (!entry) continue;
            const { assetId, dataFormat, assetType } = inferAssetTypeAndFormat(this._storage, key, entry);
            if (!assetId || !dataFormat || !assetType) continue;

            const rawData = (typeof entry === 'object' && !(entry instanceof Uint8Array) && !(entry instanceof ArrayBuffer))
                ? (entry.data || entry.base64 || entry.dataUri)
                : entry;
            const bytes = toUint8Array(rawData);
            if (!bytes || bytes.byteLength === 0) continue;

            try {
                this._storage.builtinHelper._store(assetType, dataFormat, bytes, assetId);
                if (markAsTemplate) {
                    this._knownTemplateAssetIds.add(assetId);
                    this._knownTemplateAssetIds.add(`${assetId}.${dataFormat}`);
                }
            } catch (err) {
                console.warn('[DreamerLiveBridge] Failed caching asset:', key, err);
            }
        }
    }

    _recordTemplateAssetsFromVm () {
        if (!this._vm || !Array.isArray(this._vm.assets)) return;
        for (const asset of this._vm.assets) {
            if (!asset || !asset.assetId) continue;
            this._knownTemplateAssetIds.add(asset.assetId);
            if (asset.dataFormat) {
                this._knownTemplateAssetIds.add(`${asset.assetId}.${asset.dataFormat}`);
            }
            if (this._storage && this._storage.builtinHelper && asset.data && asset.assetType) {
                try {
                    this._storage.builtinHelper._store(
                        asset.assetType,
                        asset.dataFormat,
                        asset.data,
                        asset.assetId
                    );
                } catch {
                    // ignore duplicate cache
                }
            }
        }
    }

    _extractExtraAssets () {
        if (!this._vm || !Array.isArray(this._vm.assets)) return {};
        const extra = {};
        for (const asset of this._vm.assets) {
            if (!asset || !asset.assetId || !asset.dataFormat || !asset.data) continue;
            const md5ext = `${asset.assetId}.${asset.dataFormat}`;
            if (this._knownTemplateAssetIds.has(asset.assetId) || this._knownTemplateAssetIds.has(md5ext)) {
                continue;
            }
            if (extra[md5ext]) continue;
            extra[md5ext] = {
                assetId: asset.assetId,
                md5ext,
                dataFormat: asset.dataFormat,
                assetType: asset.assetType && asset.assetType.name ? asset.assetType.name : '',
                base64: uint8ArrayToBase64(asset.data)
            };
        }
        return extra;
    }

    _syncEmissionBaselines () {
        if (!this._vm) return;
        try {
            this._lastEmittedJsonStr = this._vm.toJSON();
        } catch {
            this._lastEmittedJsonStr = '';
        }
        const key = getActiveSpriteKey(this._vm);
        this._lastEmittedSpriteKeyStr = JSON.stringify(key);
        this._lastActiveSpriteKeyStr = this._lastEmittedSpriteKeyStr;
    }

    _handleProjectChanged () {
        if (this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        this._scheduleLocalStateEmit();
    }

    _handleTargetsUpdate () {
        if (!this._vm) return;
        const keyStr = JSON.stringify(getActiveSpriteKey(this._vm));
        if (keyStr === this._lastActiveSpriteKeyStr) return;
        this._lastActiveSpriteKeyStr = keyStr;

        if (this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        this._scheduleLocalStateEmit();
    }

    _handleBlocklyWorkspaceChange (event) {
        if (!event) return;
        if (this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        if (event.isUiEvent || BLOCKLY_NON_EDIT_EVENT_TYPES.has(event.type)) return;
        if (this._workspace && typeof this._workspace.isDragging === 'function' && this._workspace.isDragging()) {
            return;
        }
        this._scheduleLocalStateEmit();
    }

    notifyViewportChanged () {
        if (this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        this._scheduleLocalStateEmit();
    }

    _scheduleLocalStateEmit () {
        if (this._emitDebounceTimer) {
            clearTimeout(this._emitDebounceTimer);
        }
        this._emitDebounceTimer = setTimeout(() => {
            this._emitDebounceTimer = null;
            this._emitLocalStateNow();
        }, 450);
    }

    _emitLocalStateNow () {
        if (!this._vm || this.isReadOnly()) return;
        if (this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this._workspace && typeof this._workspace.isDragging === 'function' && this._workspace.isDragging()) {
            this._scheduleLocalStateEmit();
            return;
        }

        let jsonStr = '';
        let projectJson = null;
        try {
            jsonStr = this._vm.toJSON();
            projectJson = JSON.parse(jsonStr);
        } catch (err) {
            console.error('[DreamerLiveBridge] Failed serializing local project:', err);
            return;
        }

        const activeSpriteKey = getActiveSpriteKey(this._vm);
        const viewport = this._workspace ? {
            x: this._workspace.scrollX,
            y: this._workspace.scrollY,
            scale: this._workspace.scale
        } : null;

        this._localRevisionCounter += 1;
        this._lastEmittedJsonStr = jsonStr;
        this._lastEmittedSpriteKeyStr = JSON.stringify(activeSpriteKey);

        this._postToParent({
            type: 'LOCAL_STATE_CHANGED',
            revisionHint: this._localRevisionCounter,
            activeSpriteKey,
            blockCount: countAllBlocks(this._vm),
            projectJson,
            extraAssets: this._extractExtraAssets(),
            viewport
        });
    }

    _handleRequestSnapshot (data) {
        if (!this._vm || !this._vm.runtime || !this._vm.runtime.renderer ||
            typeof this._vm.runtime.renderer.requestSnapshot !== 'function') {
            this._postToParent({
                type: 'SNAPSHOT_RESULT',
                dataUrl: '',
                activeSpriteName: this._vm && this._vm.editingTarget ? this._vm.editingTarget.getName() : 'Stage',
                blockCount: countAllBlocks(this._vm),
                error: 'Renderer snapshot unavailable'
            });
            return;
        }

        const maxWidth = Number(data.maxWidth) > 0 ? Number(data.maxWidth) : 480;
        const quality = Number(data.quality) > 0 && Number(data.quality) <= 1 ? Number(data.quality) : 0.55;

        this._vm.runtime.renderer.requestSnapshot(rawDataUrl => {
            const finish = finalUrl => {
                this._postToParent({
                    type: 'SNAPSHOT_RESULT',
                    dataUrl: finalUrl,
                    activeSpriteName: this._vm && this._vm.editingTarget ? this._vm.editingTarget.getName() : 'Stage',
                    blockCount: countAllBlocks(this._vm)
                });
            };

            if (!rawDataUrl || typeof Image === 'undefined') {
                finish(rawDataUrl || '');
                return;
            }

            const img = new Image();
            img.onload = () => {
                try {
                    const targetWidth = Math.min(img.width || maxWidth, maxWidth);
                    const ratio = img.width > 0 ? targetWidth / img.width : 1;
                    const targetHeight = Math.max(1, Math.round((img.height || 360) * ratio));
                    const canvas = document.createElement('canvas');
                    canvas.width = targetWidth;
                    canvas.height = targetHeight;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) {
                        finish(rawDataUrl);
                        return;
                    }
                    ctx.fillStyle = '#ffffff';
                    ctx.fillRect(0, 0, targetWidth, targetHeight);
                    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
                    finish(canvas.toDataURL('image/jpeg', quality));
                } catch {
                    finish(rawDataUrl);
                }
            };
            img.onerror = () => finish(rawDataUrl);
            img.src = rawDataUrl;
        });
    }

    async _handleExportSb3 (data) {
        const requestId = data && data.requestId ? data.requestId : null;
        if (!this._vm) {
            this._postToParent({
                type: 'EXPORT_SB3_RESULT',
                requestId,
                error: 'VM unavailable'
            });
            return;
        }

        try {
            const blob = await this._vm.saveProjectSb3();
            const arrayBuffer = await blob.arrayBuffer();
            const state = this._store ? this._store.getState() : null;
            const rawTitle = (state && state.scratchGui && state.scratchGui.projectTitle) || 'Scratch_Project';
            const cleanTitle = String(rawTitle).replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Scratch_Project';
            const fileName = cleanTitle.toLowerCase().endsWith('.sb3') ? cleanTitle : `${cleanTitle}.sb3`;

            this._postToParent({
                type: 'EXPORT_SB3_RESULT',
                requestId,
                arrayBuffer,
                fileName
            });
        } catch (err) {
            this._postToParent({
                type: 'EXPORT_SB3_RESULT',
                requestId,
                error: (err && err.message) ? err.message : String(err)
            });
        }
    }

    _patchVideoDevice () {
        if (this._videoPatched || !this._vm || !this._vm.runtime ||
            !this._vm.runtime.ioDevices || !this._vm.runtime.ioDevices.video) {
            return;
        }
        const video = this._vm.runtime.ioDevices.video;
        this._origEnableVideo = video.enableVideo.bind(video);
        this._origGetFrame = video.getFrame.bind(video);

        const bridge = this;
        video.enableVideo = function (...args) {
            if (!bridge._allowCameraAi) {
                try {
                    video.disableVideo();
                } catch {
                    // ignore
                }
                return Promise.resolve(null);
            }
            return bridge._origEnableVideo(...args);
        };
        video.getFrame = function (...args) {
            if (!bridge._allowCameraAi) {
                return null;
            }
            return bridge._origGetFrame(...args);
        };

        this._videoPatched = true;
    }

    _patchScratchBlocks () {
        if (this._blocklyPatched || !this._ScratchBlocks) return;
        const SB = this._ScratchBlocks;
        const bridge = this;

        if (SB.BlockSvg && SB.BlockSvg.prototype) {
            const origIsMovable = SB.BlockSvg.prototype.isMovable;
            SB.BlockSvg.prototype.isMovable = function (...args) {
                if (bridge.isWorkspaceReadOnly(this.workspace)) return false;
                return origIsMovable ? origIsMovable.apply(this, args) : true;
            };

            const origIsDeletable = SB.BlockSvg.prototype.isDeletable;
            SB.BlockSvg.prototype.isDeletable = function (...args) {
                if (bridge.isWorkspaceReadOnly(this.workspace)) return false;
                return origIsDeletable ? origIsDeletable.apply(this, args) : true;
            };

            const origIsEditable = SB.BlockSvg.prototype.isEditable;
            SB.BlockSvg.prototype.isEditable = function (...args) {
                if (bridge.isWorkspaceReadOnly(this.workspace)) return false;
                return origIsEditable ? origIsEditable.apply(this, args) : true;
            };

            const origBlockContextMenu = SB.BlockSvg.prototype.showContextMenu_;
            if (typeof origBlockContextMenu === 'function') {
                SB.BlockSvg.prototype.showContextMenu_ = function (...args) {
                    if (bridge.isWorkspaceReadOnly(this.workspace)) return;
                    return origBlockContextMenu.apply(this, args);
                };
            }
        }

        if (SB.Field && SB.Field.prototype) {
            const origShowEditor = SB.Field.prototype.showEditor_;
            if (typeof origShowEditor === 'function') {
                SB.Field.prototype.showEditor_ = function (...args) {
                    if (bridge.isWorkspaceReadOnly(this.sourceBlock_ && this.sourceBlock_.workspace)) return;
                    return origShowEditor.apply(this, args);
                };
            }
        }

        if (SB.WorkspaceSvg && SB.WorkspaceSvg.prototype) {
            const origWsContextMenu = SB.WorkspaceSvg.prototype.showContextMenu_;
            if (typeof origWsContextMenu === 'function') {
                SB.WorkspaceSvg.prototype.showContextMenu_ = function (...args) {
                    if (bridge.isWorkspaceReadOnly(this)) return;
                    return origWsContextMenu.apply(this, args);
                };
            }

            ['paste', 'undo', 'deleteSelected'].forEach(methodName => {
                const origMethod = SB.WorkspaceSvg.prototype[methodName];
                if (typeof origMethod === 'function') {
                    SB.WorkspaceSvg.prototype[methodName] = function (...args) {
                        if (bridge.isWorkspaceReadOnly(this)) return;
                        return origMethod.apply(this, args);
                    };
                }
            });
        }

        if (SB.Flyout && SB.Flyout.prototype) {
            const origCreateBlock = SB.Flyout.prototype.createBlock;
            if (typeof origCreateBlock === 'function') {
                SB.Flyout.prototype.createBlock = function (...args) {
                    if (bridge.isReadOnly()) return null;
                    return origCreateBlock.apply(this, args);
                };
            }
            const origIsCreatable = SB.Flyout.prototype.isBlockCreatable_;
            if (typeof origIsCreatable === 'function') {
                SB.Flyout.prototype.isBlockCreatable_ = function (...args) {
                    if (bridge.isReadOnly()) return false;
                    return origIsCreatable.apply(this, args);
                };
            }
        }

        if (SB.ContextMenu && typeof SB.ContextMenu.show === 'function') {
            const origContextShow = SB.ContextMenu.show;
            SB.ContextMenu.show = function (e, options, rtl) {
                if (bridge.isReadOnly() && Array.isArray(options)) {
                    const filtered = options.filter(opt => {
                        const text = opt && opt.text ? String(opt.text) : '';
                        return !MUTATING_CONTEXT_MENU_PATTERNS.some(re => re.test(text));
                    });
                    if (filtered.length === 0) return;
                    return origContextShow.call(this, e, filtered, rtl);
                }
                return origContextShow.call(this, e, options, rtl);
            };
        }

        this._blocklyPatched = true;
    }

    _applyWorkspaceLockState () {
        if (!this._workspace || !this._vm) return;

        const readOnly = this.isReadOnly();
        const flyout = this._workspace.getFlyout ? this._workspace.getFlyout() : null;
        const flyoutWorkspace = flyout && flyout.getWorkspace ? flyout.getWorkspace() : null;

        if (readOnly && this._vmListenersAttached) {
            this._workspace.removeChangeListener(this._vm.blockListener);
            if (flyoutWorkspace) {
                flyoutWorkspace.removeChangeListener(this._vm.flyoutBlockListener);
            }
            this._vmListenersAttached = false;
        } else if (!readOnly && !this._vmListenersAttached) {
            this._workspace.addChangeListener(this._vm.blockListener);
            if (flyoutWorkspace) {
                flyoutWorkspace.addChangeListener(this._vm.flyoutBlockListener);
            }
            this._vmListenersAttached = true;
        }

        if (this._ScratchBlocks && readOnly && typeof this._ScratchBlocks.hideChaff === 'function') {
            this._ScratchBlocks.hideChaff();
        }
    }

    _attachBlockContainerGuards (container) {
        const blockFlyoutDragGuard = event => {
            if (!this.isReadOnly()) return;
            const target = event.target;
            if (!target || typeof target.closest !== 'function') return;

            // Block dragging blocks or clicking Make a Variable/Block buttons inside flyout,
            // while allowing flyout scrollbar & category clicks.
            const inFlyout = target.closest('.blocklyFlyout');
            if (inFlyout) {
                const interactiveFlyoutItem = target.closest(
                    '.blocklyDraggable, .blocklyFlyoutButton, .blocklyFlyoutCheckbox'
                );
                if (interactiveFlyoutItem) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
            }

            // Block context menu on blocks/workspace in read-only mode
            if (event.type === 'contextmenu') {
                const inBlockly = target.closest('.blocklySvg, .blocklyFlyout');
                if (inBlockly) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            }
        };

        const events = ['mousedown', 'pointerdown', 'touchstart', 'contextmenu'];
        events.forEach(evtName => {
            container.addEventListener(evtName, blockFlyoutDragGuard, true);
        });

        this._cleanupDomListeners = () => {
            events.forEach(evtName => {
                container.removeEventListener(evtName, blockFlyoutDragGuard, true);
            });
        };
    }

    _handleDocumentKeyDown (event) {
        if (!this.isReadOnly()) return;
        const key = String(event.key || '').toLowerCase();
        const isModifier = Boolean(event.ctrlKey || event.metaKey);

        if (BLOCKED_READONLY_KEYS.has(key) || (isModifier && BLOCKED_MODIFIER_KEYS.has(key))) {
            event.preventDefault();
            event.stopPropagation();
            if (typeof event.stopImmediatePropagation === 'function') {
                event.stopImmediatePropagation();
            }
        }
    }
}

const dreamerLiveBridge = new DreamerLiveBridge();
export default dreamerLiveBridge;
