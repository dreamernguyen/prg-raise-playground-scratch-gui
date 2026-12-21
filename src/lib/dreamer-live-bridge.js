import { setDreamerLockMode } from '../reducers/mode';
import { setProjectTitle } from '../reducers/project-title';
import { activateTab } from '../reducers/editor-tab';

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

function resolveTargetKey (target) {
    if (!target) {
        return { isStage: true, name: 'Stage' };
    }
    return {
        isStage: Boolean(target.isStage),
        name: typeof target.getName === 'function' ? target.getName() : (target.sprite && target.sprite.name) || 'Stage'
    };
}

function getActiveSpriteKey (vm) {
    return resolveTargetKey(vm && vm.editingTarget);
}

function computeEditingTargetPropsFingerprint (vm) {
    const t = vm && vm.editingTarget;
    if (!t) return '';
    return [
        t.isStage ? '1' : '0',
        typeof t.getName === 'function' ? t.getName() : '',
        Math.round((Number(t.x) || 0) * 100),
        Math.round((Number(t.y) || 0) * 100),
        Math.round((Number(t.direction) || 0) * 100),
        Math.round((Number(t.size) || 100) * 100),
        t.visible ? '1' : '0',
        Number(t.currentCostume) || 0
    ].join('|');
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
        this._streamPointer = false;
        this._lastPointerEmitAt = 0;
        this._lastPointerX = -1;
        this._lastPointerY = -1;
        this._isPointerDown = false;
        this._unsubStore = null;
        this._lastKnownTabIndex = 0;
        this._lastEmittedTabIndex = 0;

        this._isReadySent = false;
        this._isApplyingRemoteState = false;
        this._isReplayingRunCommand = false;
        this._hasExternalProject = false;
        this._isDefaultProjectLoading = false;
        this._defaultLoadPromise = null;
        this._inGreenFlagCall = false;
        this._inDisposeCall = false;
        this._isProjectRunning = false;
        this._remoteEchoSuppressUntil = 0;
        this._localRevisionCounter = 0;
        this._lastEmittedJsonStr = '';
        this._lastLoadedProjectJsonStr = '';
        this._hasLocalRuntimeDrift = false;
        this._lastEmittedSpriteKeyStr = '';
        this._lastActiveSpriteKeyStr = '';
        this._lastEditingTargetPropsFingerprint = '';
        this._lastStageFingerprint = '';

        this._knownTemplateAssetIds = new Set();
        this._knownSyncedBlockIds = new Set();
        this._extraAssetBase64Cache = new Map();
        this._lastCategoryId = '';
        this._lastFlyoutOffset = 0;
        this._wasDraggingBlock = false;
        this._dragGhostEl = null;
        this._dragGhostKey = '';
        this._dragGhostClearTimer = null;
        this._dimmedBlockSvg = null;
        this._origToolboxSetSelectedItem = null;
        this._origToolboxSetSelectedById = null;
        this._cleanupFlyoutScroll = null;
        this._lastFlyoutEmitAt = 0;
        this._cursorEl = null;
        this._cursorStyleInjected = false;
        this._cursorRole = '';
        this._cursorLabelText = '';
        this._cursorPressed = false;
        this._cursorRippleEl = null;
        this._cursorArrowPath = null;
        this._cursorBadgeEl = null;
        this._remoteKeyReleaseTimers = new Map();
        this._pendingInboundQueue = [];
        this._pendingRemoteState = null;
        this._pendingRunCommands = [];
        this._isApplyingLoopRunning = false;

        this._vmListenersAttached = true;
        this._blocklyPatched = false;
        this._videoPatched = false;
        this._runtimePatched = false;
        this._origEnableVideo = null;
        this._origGetFrame = null;
        this._origGreenFlag = null;
        this._origStopAll = null;
        this._origToggleScript = null;
        this._origDispose = null;

        this._emitDebounceTimer = null;
        this._runtimeSyncInterval = null;
        this._cleanupDomListeners = null;

        this._handleWindowMessage = this._handleWindowMessage.bind(this);
        this._handleWindowBlur = this._handleWindowBlur.bind(this);
        this._handleWindowFocus = this._handleWindowFocus.bind(this);
        this._handlePointerMove = this._handlePointerMove.bind(this);
        this._handlePointerDown = this._handlePointerDown.bind(this);
        this._handlePointerUp = this._handlePointerUp.bind(this);
        this._handlePointerLeave = this._handlePointerLeave.bind(this);
        this._handleDocumentKeyDown = this._handleDocumentKeyDown.bind(this);
        this._handleDocumentKeyUp = this._handleDocumentKeyUp.bind(this);
        this._handleProjectChanged = this._handleProjectChanged.bind(this);
        this._handleTargetsUpdate = this._handleTargetsUpdate.bind(this);
        this._handleProjectRunStart = this._handleProjectRunStart.bind(this);
        this._handleProjectRunStop = this._handleProjectRunStop.bind(this);
        this._handleBlocklyWorkspaceChange = this._handleBlocklyWorkspaceChange.bind(this);

        if (typeof window !== 'undefined') {
            this._parentOrigin =
                getSafeOriginFromUrl(new URLSearchParams(window.location.search).get('parentOrigin')) ||
                getSafeOriginFromUrl(document.referrer);
            window.addEventListener('message', this._handleWindowMessage);
            window.addEventListener('blur', this._handleWindowBlur);
            window.addEventListener('focus', this._handleWindowFocus);
            window.addEventListener('pointermove', this._handlePointerMove, { capture: true, passive: true });
            window.addEventListener('pointerdown', this._handlePointerDown, { capture: true, passive: true });
            window.addEventListener('pointerup', this._handlePointerUp, { capture: true, passive: true });
            window.addEventListener('pointerleave', this._handlePointerLeave, { passive: true });
            window.addEventListener('keydown', this._handleDocumentKeyDown, true);
            window.addEventListener('keyup', this._handleDocumentKeyUp, true);
            window.loadScratchProject = (buffer, title) => this.loadSb3Buffer(buffer, title);
            window.__DREAMER_BRIDGE__ = this;
        }
    }

    _getActiveTabIndex () {
        if (!this._store || typeof this._store.getState !== 'function') return 0;
        const st = this._store.getState();
        const raw = st && st.scratchGui && st.scratchGui.editorTab
            ? st.scratchGui.editorTab.activeTabIndex
            : 0;
        const num = Number(raw);
        if (!Number.isFinite(num)) return 0;
        const rounded = Math.round(num);
        return rounded >= 0 && rounded <= 2 ? rounded : 0;
    }

    _setActiveTabIndex (tabIndex) {
        if (!this._store || typeof this._store.dispatch !== 'function') return;
        const num = Number(tabIndex);
        const normalized = Number.isFinite(num) && num >= 0 && num <= 2 ? Math.round(num) : 0;
        if (this._getActiveTabIndex() !== normalized) {
            this._lastKnownTabIndex = normalized;
            this._store.dispatch(activateTab(normalized));
        }
    }

    _normalizePointerCoords (event) {
        const vw = Math.max(1, (typeof window !== 'undefined' && window.innerWidth) || 1);
        const vh = Math.max(1, (typeof window !== 'undefined' && window.innerHeight) || 1);
        const x = Math.max(0, Math.min(1, Number(event && event.clientX) / vw));
        const y = Math.max(0, Math.min(1, Number(event && event.clientY) / vh));
        return {
            x: Math.round(x * 10000) / 10000,
            y: Math.round(y * 10000) / 10000
        };
    }

    _readToolboxState () {
        const tb = this._workspace && this._workspace.toolbox_;
        if (!tb) {
            return { categoryId: '', flyoutOffset: 0 };
        }
        let categoryId = '';
        let flyoutOffset = 0;
        try {
            if (typeof tb.getSelectedCategoryId === 'function') {
                categoryId = String(tb.getSelectedCategoryId() || '').trim().slice(0, 64);
            }
            if (typeof tb.getCategoryScrollOffset === 'function') {
                const rawOff = Number(tb.getCategoryScrollOffset());
                if (Number.isFinite(rawOff) && rawOff > 0) {
                    flyoutOffset = Math.min(50000, Math.round(rawOff));
                }
            }
        } catch {
            // ignore toolbox read errors
        }
        return { categoryId, flyoutOffset };
    }

    _refreshKnownSyncedBlockIds () {
        this._knownSyncedBlockIds.clear();
        if (!this._vm || !this._vm.runtime || !Array.isArray(this._vm.runtime.targets)) return;
        for (const target of this._vm.runtime.targets) {
            if (!target || !target.isOriginal || !target.blocks || !target.blocks._blocks) continue;
            for (const blkId of Object.keys(target.blocks._blocks)) {
                this._knownSyncedBlockIds.add(blkId);
            }
        }
    }

    _captureActiveDragInfo (event) {
        if (!this._workspace || typeof this._workspace.isDragging !== 'function' || !this._workspace.isDragging()) {
            return null;
        }
        try {
            const gesture = this._workspace.currentGesture_;
            const dragBlock =
                (gesture && gesture.blockDragger_ && gesture.blockDragger_.draggingBlock_) ||
                (this._ScratchBlocks && this._ScratchBlocks.selected) ||
                null;
            if (!dragBlock) return null;

            const blockId = String(dragBlock.id || '').slice(0, 128);
            const blockType = String(dragBlock.type || '').slice(0, 128);
            const isFromFlyout = Boolean(gesture && gesture.flyout_) || !this._knownSyncedBlockIds.has(blockId);
            const source = isFromFlyout ? 'flyout' : 'workspace';

            let stackCount = 1;
            if (typeof dragBlock.getDescendants === 'function') {
                stackCount = Math.max(1, Math.min(200, dragBlock.getDescendants(false).length || 1));
            }
            const label = String(
                typeof dragBlock.toString === 'function' ? dragBlock.toString(80) : (blockType || '')
            ).slice(0, 120);
            const colour = String(
                typeof dragBlock.getColour === 'function' ? dragBlock.getColour() : '#4C97FF'
            ).slice(0, 32);
            const colourTertiary = String(
                typeof dragBlock.getColourTertiary === 'function' ? dragBlock.getColourTertiary() : '#3373CC'
            ).slice(0, 32);

            let grabX = 28;
            let grabY = 16;
            const scale = Number(this._workspace.scale) || 1;
            const svgRoot = typeof dragBlock.getSvgRoot === 'function' ? dragBlock.getSvgRoot() : null;
            if (svgRoot && typeof svgRoot.getBoundingClientRect === 'function' && event) {
                const rect = svgRoot.getBoundingClientRect();
                if (Number.isFinite(rect.left) && Number.isFinite(event.clientX)) {
                    grabX = Math.round(Math.max(-2000, Math.min(2000, (event.clientX - rect.left) / scale)));
                }
                if (Number.isFinite(rect.top) && Number.isFinite(event.clientY)) {
                    grabY = Math.round(Math.max(-2000, Math.min(2000, (event.clientY - rect.top) / scale)));
                }
            }

            return {
                active: true,
                source,
                blockId,
                blockType,
                label,
                colour,
                colourTertiary,
                stackCount,
                grabX,
                grabY
            };
        } catch {
            return null;
        }
    }

    _attachToolboxHooks () {
        this._detachToolboxHooks();
        const tb = this._workspace && this._workspace.toolbox_;
        if (!tb) return;

        const bridge = this;
        const emitIfToolboxChanged = (force = true) => {
            if (!bridge._streamPointer || bridge.isReadOnly() || bridge._isApplyingRemoteState || !bridge._parentOrigin) {
                return;
            }
            const { categoryId, flyoutOffset } = bridge._readToolboxState();
            if (!force && categoryId === bridge._lastCategoryId && Math.abs(flyoutOffset - bridge._lastFlyoutOffset) < 10) {
                return;
            }
            bridge._lastCategoryId = categoryId;
            bridge._lastFlyoutOffset = flyoutOffset;
            bridge._emitPointerState({
                x: bridge._lastPointerX >= 0 ? bridge._lastPointerX : 0.12,
                y: bridge._lastPointerY >= 0 ? bridge._lastPointerY : 0.35,
                visible: true,
                pressed: bridge._isPointerDown,
                categoryId,
                flyoutOffset
            });
        };

        if (typeof tb.setSelectedItem === 'function') {
            this._origToolboxSetSelectedItem = tb.setSelectedItem.bind(tb);
            tb.setSelectedItem = function (...args) {
                const res = bridge._origToolboxSetSelectedItem(...args);
                setTimeout(() => emitIfToolboxChanged(false), 0);
                return res;
            };
        }
        if (typeof tb.setSelectedCategoryById === 'function') {
            this._origToolboxSetSelectedById = tb.setSelectedCategoryById.bind(tb);
            tb.setSelectedCategoryById = function (...args) {
                const res = bridge._origToolboxSetSelectedById(...args);
                setTimeout(() => emitIfToolboxChanged(false), 0);
                return res;
            };
        }

        const flyoutHandler = () => {
            if (!bridge._streamPointer || bridge.isReadOnly() || bridge._isApplyingRemoteState || !bridge._parentOrigin) {
                return;
            }
            const now = Date.now();
            if (now - bridge._lastFlyoutEmitAt < 140) return;
            bridge._lastFlyoutEmitAt = now;
            setTimeout(() => emitIfToolboxChanged(false), 30);
        };

        if (this._blocksContainer) {
            const onFlyoutEvent = (ev) => {
                const target = ev && ev.target;
                if (!target || typeof target.closest !== 'function') return;
                if (target.closest('.blocklyFlyout, .blocklyFlyoutScrollbar')) {
                    flyoutHandler();
                }
            };
            this._blocksContainer.addEventListener('wheel', onFlyoutEvent, { capture: true, passive: true });
            this._blocksContainer.addEventListener('scroll', onFlyoutEvent, { capture: true, passive: true });
            this._cleanupFlyoutScroll = () => {
                if (this._blocksContainer) {
                    this._blocksContainer.removeEventListener('wheel', onFlyoutEvent, true);
                    this._blocksContainer.removeEventListener('scroll', onFlyoutEvent, true);
                }
            };
        }
    }

    _detachToolboxHooks () {
        if (this._cleanupFlyoutScroll) {
            this._cleanupFlyoutScroll();
            this._cleanupFlyoutScroll = null;
        }
        const tb = this._workspace && this._workspace.toolbox_;
        if (tb) {
            if (this._origToolboxSetSelectedItem) {
                tb.setSelectedItem = this._origToolboxSetSelectedItem;
            }
            if (this._origToolboxSetSelectedById) {
                tb.setSelectedCategoryById = this._origToolboxSetSelectedById;
            }
        }
        this._origToolboxSetSelectedItem = null;
        this._origToolboxSetSelectedById = null;
    }

    _clearRemoteDragGhost () {
        if (this._dragGhostClearTimer) {
            clearTimeout(this._dragGhostClearTimer);
            this._dragGhostClearTimer = null;
        }
        if (this._dimmedBlockSvg) {
            try {
                this._dimmedBlockSvg.style.opacity = '';
            } catch {
                // ignore detached svg
            }
            this._dimmedBlockSvg = null;
        }
        if (this._dragGhostEl && this._dragGhostEl.parentNode) {
            this._dragGhostEl.parentNode.removeChild(this._dragGhostEl);
        }
        this._dragGhostEl = null;
        this._dragGhostKey = '';
    }

    _ensureCursorStyle () {
        if (this._cursorStyleInjected || typeof document === 'undefined' || !document.head) return;
        const style = document.createElement('style');
        style.id = 'dreamer-remote-cursor-style';
        style.textContent = '@keyframes dreamerCursorPing { 0% { transform: translate(-50%, -50%) scale(0.5); opacity: 0.9; } 100% { transform: translate(-50%, -50%) scale(1.9); opacity: 0; } }';
        document.head.appendChild(style);
        this._cursorStyleInjected = true;
    }

    _capturePointerPosition (event) {
        const { x, y } = this._normalizePointerCoords(event);
        const clientX = Number(event && event.clientX);
        const clientY = Number(event && event.clientY);
        let zone = '';
        let wsX = 0;
        let wsY = 0;

        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) {
            return { x, y, zone, wsX, wsY };
        }

        try {
            const target = event && event.target;
            const inFlyout = Boolean(target && typeof target.closest === 'function' && target.closest('.blocklyFlyout'));
            const inCategoryMenu = Boolean(target && typeof target.closest === 'function' && target.closest('.scratchCategoryMenu'));

            if (this._getActiveTabIndex() === 0 && this._workspace && !inCategoryMenu) {
                if (inFlyout && typeof this._workspace.getFlyout === 'function') {
                    const flyout = this._workspace.getFlyout();
                    const flyWs = flyout && typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
                    const flyCanvas = flyWs && typeof flyWs.getCanvas === 'function' ? flyWs.getCanvas() : null;
                    const ctm = flyCanvas && typeof flyCanvas.getScreenCTM === 'function' ? flyCanvas.getScreenCTM() : null;
                    if (ctm && Math.abs(ctm.a) > 0.05 && Math.abs(ctm.d) > 0.05) {
                        zone = 'flyout';
                        wsX = Math.round(((clientX - ctm.e) / ctm.a) * 10) / 10;
                        wsY = Math.round(((clientY - ctm.f) / ctm.d) * 10) / 10;
                    }
                } else if (typeof this._workspace.getParentSvg === 'function' && typeof this._workspace.getCanvas === 'function') {
                    const parentSvg = this._workspace.getParentSvg();
                    const rect = parentSvg && typeof parentSvg.getBoundingClientRect === 'function'
                        ? parentSvg.getBoundingClientRect()
                        : null;
                    const insideMainSvg = rect &&
                        clientX >= rect.left && clientX <= rect.right &&
                        clientY >= rect.top && clientY <= rect.bottom;
                    if (insideMainSvg && !inFlyout) {
                        const canvas = this._workspace.getCanvas();
                        const ctm = canvas && typeof canvas.getScreenCTM === 'function' ? canvas.getScreenCTM() : null;
                        if (ctm && Math.abs(ctm.a) > 0.05 && Math.abs(ctm.d) > 0.05) {
                            zone = 'ws';
                            wsX = Math.round(((clientX - ctm.e) / ctm.a) * 10) / 10;
                            wsY = Math.round(((clientY - ctm.f) / ctm.d) * 10) / 10;
                        }
                    }
                }
            }

            if (!zone && this._vm && this._vm.runtime && this._vm.runtime.renderer && this._vm.runtime.renderer.canvas) {
                const stageCanvas = this._vm.runtime.renderer.canvas;
                if (typeof stageCanvas.getBoundingClientRect === 'function') {
                    const sRect = stageCanvas.getBoundingClientRect();
                    if (
                        sRect.width > 0 && sRect.height > 0 &&
                        clientX >= sRect.left && clientX <= sRect.right &&
                        clientY >= sRect.top && clientY <= sRect.bottom
                    ) {
                        zone = 'stage';
                        wsX = Math.round((((clientX - sRect.left) / sRect.width) * 1000) * 10) / 10;
                        wsY = Math.round((((clientY - sRect.top) / sRect.height) * 1000) * 10) / 10;
                    }
                }
            }
        } catch {
            // fallback to viewport-normalized x,y
        }

        return { x, y, zone, wsX, wsY };
    }

    _resolveRemotePointerPixels (cursor) {
        const vw = Math.max(1, (typeof window !== 'undefined' && window.innerWidth) || 1);
        const vh = Math.max(1, (typeof window !== 'undefined' && window.innerHeight) || 1);
        let rx = Math.max(0, Math.min(1, Number(cursor && cursor.x) || 0)) * vw;
        let ry = Math.max(0, Math.min(1, Number(cursor && cursor.y) || 0)) * vh;

        const zone = String((cursor && cursor.zone) || '').trim();
        const wsX = Number(cursor && cursor.wsX);
        const wsY = Number(cursor && cursor.wsY);
        const hasWsCoords = Number.isFinite(wsX) && Number.isFinite(wsY);

        try {
            if (zone === 'ws' && hasWsCoords && this._getActiveTabIndex() === 0 &&
                this._workspace && typeof this._workspace.getCanvas === 'function') {
                const canvas = this._workspace.getCanvas();
                const ctm = canvas && typeof canvas.getScreenCTM === 'function' ? canvas.getScreenCTM() : null;
                if (ctm && Math.abs(ctm.a) > 0.05 && Math.abs(ctm.d) > 0.05) {
                    rx = ctm.e + wsX * ctm.a;
                    ry = ctm.f + wsY * ctm.d;
                }
            } else if (zone === 'flyout' && hasWsCoords && this._getActiveTabIndex() === 0 &&
                this._workspace && typeof this._workspace.getFlyout === 'function') {
                const flyout = this._workspace.getFlyout();
                const flyWs = flyout && typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
                const flyCanvas = flyWs && typeof flyWs.getCanvas === 'function' ? flyWs.getCanvas() : null;
                const ctm = flyCanvas && typeof flyCanvas.getScreenCTM === 'function' ? flyCanvas.getScreenCTM() : null;
                if (ctm && Math.abs(ctm.a) > 0.05 && Math.abs(ctm.d) > 0.05) {
                    rx = ctm.e + wsX * ctm.a;
                    ry = ctm.f + wsY * ctm.d;
                }
            } else if (zone === 'stage' && hasWsCoords &&
                this._vm && this._vm.runtime && this._vm.runtime.renderer && this._vm.runtime.renderer.canvas) {
                const stageCanvas = this._vm.runtime.renderer.canvas;
                const sRect = typeof stageCanvas.getBoundingClientRect === 'function'
                    ? stageCanvas.getBoundingClientRect()
                    : null;
                if (sRect && sRect.width > 0 && sRect.height > 0) {
                    rx = sRect.left + (wsX / 1000) * sRect.width;
                    ry = sRect.top + (wsY / 1000) * sRect.height;
                }
            }
        } catch {
            // keep viewport-normalized fallback
        }

        rx = Math.max(-24, Math.min(vw + 24, rx));
        ry = Math.max(-24, Math.min(vh + 24, ry));
        return { rx, ry };
    }

    _clearRemoteCursorOverlay () {
        if (this._cursorEl && this._cursorEl.parentNode) {
            this._cursorEl.parentNode.removeChild(this._cursorEl);
        }
        this._cursorEl = null;
        this._cursorRole = '';
        this._cursorLabelText = '';
        this._cursorPressed = false;
        this._cursorRippleEl = null;
        this._cursorArrowPath = null;
        this._cursorBadgeEl = null;
    }

    _renderRemoteCursorOverlay (cursor, rx, ry) {
        if (typeof document === 'undefined' || !document.body || !cursor || !cursor.visible) {
            this._clearRemoteCursorOverlay();
            return;
        }
        this._ensureCursorStyle();

        const role = cursor.authorRole === 'student' ? 'student' : 'teacher';
        const color = role === 'student' ? '#10b981' : '#f97316';
        const badgeBg = role === 'student' ? '#059669' : '#f97316';
        const labelText = String(cursor.label || (role === 'student' ? 'Học viên' : 'Thầy')).slice(0, 60);
        const pressed = Boolean(cursor.pressed);

        if (!this._cursorEl) {
            const el = document.createElement('div');
            el.id = 'dreamer-remote-cursor';
            el.setAttribute('aria-hidden', 'true');
            el.style.position = 'fixed';
            el.style.left = '0';
            el.style.top = '0';
            el.style.zIndex = '10000';
            el.style.pointerEvents = 'none';
            el.style.willChange = 'transform';
            el.style.transition = 'transform 85ms linear';

            const ripple = document.createElement('span');
            ripple.style.position = 'absolute';
            ripple.style.left = '0';
            ripple.style.top = '0';
            ripple.style.width = '24px';
            ripple.style.height = '24px';
            ripple.style.borderRadius = '9999px';
            ripple.style.border = `2px solid ${color}`;
            ripple.style.background = role === 'student' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(249, 115, 22, 0.35)';
            ripple.style.display = 'none';
            ripple.style.animation = 'dreamerCursorPing 0.7s ease-out infinite';
            el.appendChild(ripple);

            const svgNs = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(svgNs, 'svg');
            svg.setAttribute('width', '20');
            svg.setAttribute('height', '20');
            svg.setAttribute('viewBox', '0 0 24 24');
            svg.setAttribute('fill', 'none');
            svg.style.display = 'block';
            svg.style.transform = 'translate(-2px, -2px)';
            svg.style.filter = 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.45))';
            const path = document.createElementNS(svgNs, 'path');
            path.setAttribute('d', 'M4 3L19.5 11.5L12.2 13.2L9.2 20L4 3Z');
            path.setAttribute('fill', color);
            path.setAttribute('stroke', '#ffffff');
            path.setAttribute('stroke-width', '2');
            path.setAttribute('stroke-linejoin', 'round');
            svg.appendChild(path);
            el.appendChild(svg);

            const badge = document.createElement('span');
            badge.style.position = 'absolute';
            badge.style.left = '15px';
            badge.style.top = '14px';
            badge.style.padding = '2px 8px';
            badge.style.borderRadius = '9999px';
            badge.style.fontFamily = '"Helvetica Neue", Helvetica, Arial, sans-serif';
            badge.style.fontSize = '10px';
            badge.style.fontWeight = '900';
            badge.style.color = '#ffffff';
            badge.style.background = badgeBg;
            badge.style.whiteSpace = 'nowrap';
            badge.style.border = '1px solid rgba(255,255,255,0.75)';
            badge.style.boxShadow = '0 2px 6px rgba(15, 23, 42, 0.35)';
            badge.textContent = labelText;
            el.appendChild(badge);

            document.body.appendChild(el);
            this._cursorEl = el;
            this._cursorRippleEl = ripple;
            this._cursorArrowPath = path;
            this._cursorBadgeEl = badge;
            this._cursorRole = role;
            this._cursorLabelText = labelText;
            this._cursorPressed = pressed;
        } else {
            if (this._cursorRole !== role) {
                if (this._cursorArrowPath) this._cursorArrowPath.setAttribute('fill', color);
                if (this._cursorBadgeEl) this._cursorBadgeEl.style.background = badgeBg;
                if (this._cursorRippleEl) {
                    this._cursorRippleEl.style.border = `2px solid ${color}`;
                    this._cursorRippleEl.style.background = role === 'student' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(249, 115, 22, 0.35)';
                }
                this._cursorRole = role;
            }
            if (this._cursorLabelText !== labelText && this._cursorBadgeEl) {
                this._cursorBadgeEl.textContent = labelText;
                this._cursorLabelText = labelText;
            }
            if (this._cursorPressed !== pressed && this._cursorRippleEl) {
                this._cursorPressed = pressed;
            }
        }

        if (this._cursorRippleEl) {
            this._cursorRippleEl.style.display = pressed ? 'block' : 'none';
        }
        this._cursorEl.style.transform = `translate3d(${Math.round(rx)}px, ${Math.round(ry)}px, 0)`;
    }

    _renderRemoteDragGhost (cursor, rxOverride, ryOverride) {
        if (typeof document === 'undefined' || !cursor || !cursor.drag || !cursor.drag.active) {
            return;
        }
        if (this._dragGhostClearTimer) {
            clearTimeout(this._dragGhostClearTimer);
            this._dragGhostClearTimer = null;
        }

        const drag = cursor.drag;
        const scale = Number(this._workspace && this._workspace.scale) || 0.675;
        const key = `${drag.source || ''}|${drag.blockId || ''}|${drag.blockType || ''}|${drag.label || ''}|${drag.stackCount || 1}`;

        if (!this._dragGhostEl || this._dragGhostKey !== key) {
            if (this._dimmedBlockSvg) {
                try {
                    this._dimmedBlockSvg.style.opacity = '';
                } catch {
                    // ignore
                }
                this._dimmedBlockSvg = null;
            }

            const wrapper = this._dragGhostEl || document.createElement('div');
            wrapper.id = 'dreamer-remote-drag-ghost';
            wrapper.style.position = 'fixed';
            wrapper.style.left = '0';
            wrapper.style.top = '0';
            wrapper.style.zIndex = '9999';
            wrapper.style.pointerEvents = 'none';
            wrapper.style.willChange = 'transform';
            wrapper.style.transition = 'transform 85ms linear, opacity 180ms ease';
            wrapper.style.opacity = '0.96';
            wrapper.style.filter = 'drop-shadow(0 10px 18px rgba(15, 23, 42, 0.32))';
            while (wrapper.firstChild) {
                wrapper.removeChild(wrapper.firstChild);
            }

            let sourceBlock = null;
            if (this._workspace) {
                if (drag.source === 'workspace' && drag.blockId && typeof this._workspace.getBlockById === 'function') {
                    sourceBlock = this._workspace.getBlockById(drag.blockId) || null;
                    if (sourceBlock && typeof sourceBlock.getSvgRoot === 'function') {
                        const rootEl = sourceBlock.getSvgRoot();
                        if (rootEl && rootEl.style) {
                            rootEl.style.opacity = '0.35';
                            this._dimmedBlockSvg = rootEl;
                        }
                    }
                }
                if (!sourceBlock && drag.blockType && typeof this._workspace.getFlyout === 'function') {
                    const flyout = this._workspace.getFlyout();
                    const flyWs = flyout && typeof flyout.getWorkspace === 'function' ? flyout.getWorkspace() : null;
                    if (flyWs && typeof flyWs.getTopBlocks === 'function') {
                        const tops = flyWs.getTopBlocks(false) || [];
                        sourceBlock = tops.find(b => b && b.type === drag.blockType) || null;
                    }
                }
            }

            let renderedSvg = false;
            if (sourceBlock && typeof sourceBlock.getSvgRoot === 'function') {
                try {
                    const svgRoot = sourceBlock.getSvgRoot();
                    const bbox = svgRoot && typeof svgRoot.getBBox === 'function' ? svgRoot.getBBox() : null;
                    if (svgRoot && bbox && bbox.width > 0 && bbox.height > 0) {
                        const svgNs = 'http://www.w3.org/2000/svg';
                        const svg = document.createElementNS(svgNs, 'svg');
                        svg.setAttribute('class', 'blocklySvg');
                        svg.setAttribute('viewBox', `${bbox.x - 4} ${bbox.y - 4} ${bbox.width + 8} ${bbox.height + 8}`);
                        svg.setAttribute('width', String(Math.round((bbox.width + 8) * scale)));
                        svg.setAttribute('height', String(Math.round((bbox.height + 8) * scale)));
                        svg.style.overflow = 'visible';
                        svg.style.background = 'transparent';
                        svg.style.display = 'block';

                        const clone = svgRoot.cloneNode(true);
                        clone.removeAttribute('transform');
                        clone.removeAttribute('id');
                        if (clone.style) {
                            clone.style.opacity = '1';
                        }
                        const idNodes = clone.querySelectorAll ? clone.querySelectorAll('[id]') : [];
                        for (let i = 0; i < idNodes.length; i++) {
                            idNodes[i].removeAttribute('id');
                        }
                        svg.appendChild(clone);
                        wrapper.appendChild(svg);
                        renderedSvg = true;
                    }
                } catch {
                    renderedSvg = false;
                }
            }

            if (!renderedSvg) {
                const pill = document.createElement('div');
                pill.style.display = 'inline-flex';
                pill.style.alignItems = 'center';
                pill.style.gap = '6px';
                pill.style.padding = '7px 12px';
                pill.style.borderRadius = '8px';
                pill.style.background = drag.colour || '#4C97FF';
                pill.style.border = `2px solid ${drag.colourTertiary || '#3373CC'}`;
                pill.style.color = '#ffffff';
                pill.style.fontFamily = '"Helvetica Neue", Helvetica, Arial, sans-serif';
                pill.style.fontSize = '12px';
                pill.style.fontWeight = '700';
                pill.style.whiteSpace = 'nowrap';
                pill.textContent = drag.label || drag.blockType || 'Block';

                if (Number(drag.stackCount) > 1) {
                    const badge = document.createElement('span');
                    badge.style.padding = '1px 6px';
                    badge.style.borderRadius = '999px';
                    badge.style.background = 'rgba(0,0,0,0.22)';
                    badge.style.fontSize = '11px';
                    badge.textContent = `+${Number(drag.stackCount) - 1}`;
                    pill.appendChild(badge);
                }
                wrapper.appendChild(pill);
            }

            if (!wrapper.parentNode && document.body) {
                document.body.appendChild(wrapper);
            }
            this._dragGhostEl = wrapper;
            this._dragGhostKey = key;
        } else {
            this._dragGhostEl.style.opacity = '0.96';
        }

        const resolved = (typeof rxOverride === 'number' && typeof ryOverride === 'number')
            ? { rx: rxOverride, ry: ryOverride }
            : this._resolveRemotePointerPixels(cursor);
        const grabX = Number.isFinite(Number(drag.grabX)) ? Number(drag.grabX) : 28;
        const grabY = Number.isFinite(Number(drag.grabY)) ? Number(drag.grabY) : 16;
        const left = Math.round(resolved.rx - grabX * scale - 4 * scale);
        const top = Math.round(resolved.ry - grabY * scale - 4 * scale);
        this._dragGhostEl.style.transform = `translate3d(${left}px, ${top}px, 0) scale(1.02)`;
    }

    _applyRemoteCursor (cursor) {
        if (!this.isReadOnly()) {
            this._clearRemoteCursorOverlay();
            this._clearRemoteDragGhost();
            return;
        }
        if (!cursor) {
            this._clearRemoteCursorOverlay();
            this._clearRemoteDragGhost();
            return;
        }

        // 0. Sync active editor tab (Code/Costumes/Sounds) in presentation/inspect view
        if (
            (this._lockMode === LOCK_MODES.LECTURE || this._lockMode === LOCK_MODES.SPOTLIGHT_VIEWER) &&
            typeof cursor.activeTabIndex === 'number' &&
            Number.isFinite(cursor.activeTabIndex)
        ) {
            this._setActiveTabIndex(cursor.activeTabIndex);
        }

        // 1. Sync toolbox category & relative flyout scroll (even if cursor temporarily faded)
        const tb = this._workspace && this._workspace.toolbox_;
        const targetCategoryId = String(cursor.categoryId || '').trim();
        if (tb && targetCategoryId) {
            try {
                const currentCat = typeof tb.getSelectedCategoryId === 'function'
                    ? String(tb.getSelectedCategoryId() || '').trim()
                    : '';
                if (currentCat !== targetCategoryId && typeof tb.setSelectedCategoryById === 'function') {
                    tb.setSelectedCategoryById(targetCategoryId);
                }
                if (
                    typeof cursor.flyoutOffset === 'number' &&
                    Number.isFinite(cursor.flyoutOffset) &&
                    typeof tb.getCategoryPositionById === 'function' &&
                    typeof tb.setFlyoutScrollPos === 'function'
                ) {
                    const catPos = Number(tb.getCategoryPositionById(targetCategoryId));
                    if (Number.isFinite(catPos)) {
                        const targetScroll = Math.max(0, catPos + Math.max(0, cursor.flyoutOffset));
                        const currentScroll = typeof tb.getCategoryScrollOffset === 'function'
                            ? catPos + (Number(tb.getCategoryScrollOffset()) || 0)
                            : targetScroll;
                        if (Math.abs(targetScroll - currentScroll) > 8) {
                            tb.setFlyoutScrollPos(targetScroll);
                        }
                    }
                }
            } catch {
                // ignore toolbox sync errors
            }
        }

        if (!cursor.visible) {
            this._clearRemoteCursorOverlay();
            this._clearRemoteDragGhost();
            return;
        }

        // 2. Render exact CTM-mapped Figma cursor overlay inside iframe
        const { rx, ry } = this._resolveRemotePointerPixels(cursor);
        this._renderRemoteCursorOverlay(cursor, rx, ry);

        // 3. Render or fade live dragged-block SVG ghost anchored to the exact same (rx, ry)
        if (cursor.drag && cursor.drag.active) {
            this._renderRemoteDragGhost(cursor, rx, ry);
            return;
        }

        // Teacher/student just released the dragged block: fade softly up to 450ms until APPLY_REMOTE_STATE clears it
        if (this._dragGhostEl && !this._dragGhostClearTimer) {
            this._dragGhostEl.style.opacity = '0.7';
            this._dragGhostClearTimer = setTimeout(() => {
                this._dragGhostClearTimer = null;
                this._clearRemoteDragGhost();
            }, 450);
        }
    }

    _emitPointerState ({ x, y, visible, pressed, categoryId, flyoutOffset, drag, zone, wsX, wsY, activeTabIndex }) {
        if (!this._parentOrigin) return;
        const tbState = this._readToolboxState();
        const finalCat = typeof categoryId === 'string' ? categoryId : tbState.categoryId;
        const finalOff = typeof flyoutOffset === 'number' ? flyoutOffset : tbState.flyoutOffset;
        const finalTab = typeof activeTabIndex === 'number' ? activeTabIndex : this._getActiveTabIndex();
        const finalZone = typeof zone === 'string' ? zone : '';
        this._lastCategoryId = finalCat;
        this._lastFlyoutOffset = finalOff;
        const payload = {
            type: 'POINTER_STATE',
            x,
            y,
            visible: Boolean(visible),
            pressed: Boolean(pressed),
            categoryId: finalCat,
            flyoutOffset: finalOff,
            zone: finalZone,
            activeTabIndex: finalTab,
            ts: Date.now()
        };
        if (finalZone && Number.isFinite(Number(wsX)) && Number.isFinite(Number(wsY))) {
            payload.wsX = Number(wsX);
            payload.wsY = Number(wsY);
        }
        if (drag && drag.active) {
            payload.drag = drag;
        }
        this._postToParent(payload);
    }

    _handlePointerMove (event) {
        if (!this._streamPointer || this.isReadOnly() || !this._parentOrigin) return;
        const drag = this._isPointerDown ? this._captureActiveDragInfo(event) : null;
        const throttleMs = drag ? 80 : 110;
        const now = Date.now();
        if (now - this._lastPointerEmitAt < throttleMs) return;
        const pos = this._capturePointerPosition(event);
        const dragChanged = Boolean(drag) !== this._wasDraggingBlock;
        if (!dragChanged && Math.abs(pos.x - this._lastPointerX) < 0.004 && Math.abs(pos.y - this._lastPointerY) < 0.004) {
            return;
        }
        this._wasDraggingBlock = Boolean(drag);
        this._lastPointerEmitAt = now;
        this._lastPointerX = pos.x;
        this._lastPointerY = pos.y;
        this._emitPointerState({
            x: pos.x,
            y: pos.y,
            zone: pos.zone,
            wsX: pos.wsX,
            wsY: pos.wsY,
            visible: true,
            pressed: this._isPointerDown,
            drag
        });
    }

    _handlePointerDown (event) {
        if (!this._streamPointer || this.isReadOnly() || !this._parentOrigin) return;
        this._isPointerDown = true;
        const drag = this._captureActiveDragInfo(event);
        this._wasDraggingBlock = Boolean(drag);
        const pos = this._capturePointerPosition(event);
        this._lastPointerEmitAt = Date.now();
        this._lastPointerX = pos.x;
        this._lastPointerY = pos.y;
        this._emitPointerState({
            x: pos.x,
            y: pos.y,
            zone: pos.zone,
            wsX: pos.wsX,
            wsY: pos.wsY,
            visible: true,
            pressed: true,
            drag
        });
    }

    _handlePointerUp (event) {
        if (!this._streamPointer || this.isReadOnly() || !this._parentOrigin) return;
        const wasDragging = this._wasDraggingBlock;
        this._isPointerDown = false;
        this._wasDraggingBlock = false;
        const pos = this._capturePointerPosition(event);
        this._lastPointerEmitAt = Date.now();
        this._lastPointerX = pos.x;
        this._lastPointerY = pos.y;
        this._emitPointerState({
            x: pos.x,
            y: pos.y,
            zone: pos.zone,
            wsX: pos.wsX,
            wsY: pos.wsY,
            visible: true,
            pressed: false,
            drag: null
        });
        if (wasDragging && this._emitDebounceTimer) {
            this._scheduleLocalStateEmit(180);
        }
    }

    _handlePointerLeave () {
        this._isPointerDown = false;
        this._wasDraggingBlock = false;
        if (!this._streamPointer || !this._parentOrigin) return;
        this._emitPointerState({
            x: this._lastPointerX >= 0 ? this._lastPointerX : 0.5,
            y: this._lastPointerY >= 0 ? this._lastPointerY : 0.5,
            visible: false,
            pressed: false,
            drag: null
        });
    }

    _applyWorkspaceViewport (vp) {
        if (!this._workspace || !vp || typeof vp !== 'object') return;
        try {
            const currentScale = Number(this._workspace.scale) || 1;
            const hasScale = typeof vp.scale === 'number' && Number.isFinite(vp.scale) && vp.scale > 0;
            const scaleChanged = hasScale && Math.abs(vp.scale - currentScale) > 0.001;

            const currentX = Number(this._workspace.scrollX) || 0;
            const currentY = Number(this._workspace.scrollY) || 0;
            const nextX = typeof vp.x === 'number' && Number.isFinite(vp.x) ? vp.x : currentX;
            const nextY = typeof vp.y === 'number' && Number.isFinite(vp.y) ? vp.y : currentY;
            const posChanged = Math.abs(nextX - currentX) > 1 || Math.abs(nextY - currentY) > 1;

            if (!scaleChanged && !posChanged) {
                return;
            }

            if (scaleChanged) {
                if (typeof this._workspace.setScale === 'function') {
                    this._workspace.setScale(vp.scale);
                } else {
                    this._workspace.scale = vp.scale;
                }
            }
            this._workspace.scrollX = nextX;
            this._workspace.scrollY = nextY;
            if (typeof this._workspace.translate === 'function') {
                this._workspace.translate(nextX, nextY);
            }
            if (scaleChanged) {
                if (this._workspace.scrollbar && typeof this._workspace.scrollbar.resize === 'function') {
                    this._workspace.scrollbar.resize();
                }
                if (typeof this._workspace.resize === 'function') {
                    this._workspace.resize();
                }
            }
        } catch {
            // ignore viewport apply error
        }
    }

    _clearRemoteKeyReleaseTimers () {
        if (!this._remoteKeyReleaseTimers || this._remoteKeyReleaseTimers.size === 0) return;
        for (const timer of this._remoteKeyReleaseTimers.values()) {
            clearTimeout(timer);
        }
        this._remoteKeyReleaseTimers.clear();
    }

    _handleWindowBlur () {
        this._isPointerDown = false;
        if (!this._parentOrigin) return;
        if (this._streamPointer) {
            this._emitPointerState({
                x: this._lastPointerX >= 0 ? this._lastPointerX : 0.5,
                y: this._lastPointerY >= 0 ? this._lastPointerY : 0.5,
                visible: false,
                pressed: false
            });
        }
        this._postToParent({ type: 'IFRAME_WINDOW_BLUR' });
    }

    _handleWindowFocus () {
        if (!this._parentOrigin) return;
        this._postToParent({ type: 'IFRAME_WINDOW_FOCUS' });
    }

    _scheduleViewportRefresh () {
        if (typeof requestAnimationFrame !== 'function') return;
        requestAnimationFrame(() => {
            try {
                if (this._workspace && typeof this._workspace.resize === 'function') {
                    this._workspace.resize();
                }
                if (this._vm && this._vm.renderer && typeof this._vm.renderer.draw === 'function') {
                    this._vm.renderer.draw();
                }
            } catch {
                // ignore resize/draw errors during teardown
            }
        });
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

    shouldSkipDefaultProjectLoad () {
        if (this._hasExternalProject) return true;
        return this._pendingInboundQueue.some(msg => msg && (
            msg.type === 'INIT_PROJECT' ||
            msg.type === 'LOAD_SB3' ||
            msg.type === 'APPLY_REMOTE_STATE'
        ));
    }

    setDefaultProjectLoading (promiseOrNull) {
        if (!promiseOrNull) {
            this._isDefaultProjectLoading = false;
            this._defaultLoadPromise = null;
            return null;
        }
        this._isDefaultProjectLoading = true;
        const wrapped = Promise.resolve(promiseOrNull).finally(() => {
            if (this._defaultLoadPromise === wrapped) {
                this._isDefaultProjectLoading = false;
                this._defaultLoadPromise = null;
            }
        });
        this._defaultLoadPromise = wrapped;
        return wrapped;
    }

    attachStore (store) {
        if (this._unsubStore) {
            try {
                this._unsubStore();
            } catch {
                // ignore unsubscribe error
            }
            this._unsubStore = null;
        }
        this._store = store;
        this._lastKnownTabIndex = this._getActiveTabIndex();
        this._lastEmittedTabIndex = this._lastKnownTabIndex;
        if (store && typeof store.subscribe === 'function') {
            this._unsubStore = store.subscribe(() => {
                const nextTab = this._getActiveTabIndex();
                if (nextTab === this._lastKnownTabIndex) return;
                this._lastKnownTabIndex = nextTab;
                if (
                    this._isDefaultProjectLoading ||
                    this._isApplyingRemoteState ||
                    Date.now() < this._remoteEchoSuppressUntil ||
                    this.isReadOnly()
                ) {
                    return;
                }
                if (this._streamPointer && !this.isReadOnly()) {
                    this._emitPointerState({
                        x: this._lastPointerX >= 0 ? this._lastPointerX : 0.08,
                        y: this._lastPointerY >= 0 ? this._lastPointerY : 0.06,
                        visible: true,
                        pressed: false,
                        activeTabIndex: nextTab
                    });
                }
                this._scheduleLocalStateEmit(180);
            });
        }
    }

    attachVm (vm, storage) {
        if (this._vm === vm && this._storage === storage) return;
        this.detachVm();

        this._vm = vm;
        this._storage = storage;

        if (this._vm) {
            this._patchVideoDevice();
            this._patchRuntimeExecution();
            this._vm.on('PROJECT_CHANGED', this._handleProjectChanged);
            this._vm.on('targetsUpdate', this._handleTargetsUpdate);
            this._vm.on('PROJECT_RUN_START', this._handleProjectRunStart);
            this._vm.on('PROJECT_RUN_STOP', this._handleProjectRunStop);
        }

        this._maybeAnnounceReady();
        this._flushPendingQueue();
    }

    detachVm () {
        this._clearRemoteKeyReleaseTimers();
        if (this._runtimeSyncInterval) {
            clearInterval(this._runtimeSyncInterval);
            this._runtimeSyncInterval = null;
        }
        this._isProjectRunning = false;
        if (this._vm) {
            this._vm.removeListener('PROJECT_CHANGED', this._handleProjectChanged);
            this._vm.removeListener('targetsUpdate', this._handleTargetsUpdate);
            this._vm.removeListener('PROJECT_RUN_START', this._handleProjectRunStart);
            this._vm.removeListener('PROJECT_RUN_STOP', this._handleProjectRunStop);
            if (this._runtimePatched && this._vm.runtime) {
                const rt = this._vm.runtime;
                if (this._origGreenFlag) rt.greenFlag = this._origGreenFlag;
                if (this._origStopAll) rt.stopAll = this._origStopAll;
                if (this._origToggleScript) rt.toggleScript = this._origToggleScript;
                if (this._origDispose) rt.dispose = this._origDispose;
            }
        }
        this._runtimePatched = false;
        this._origGreenFlag = null;
        this._origStopAll = null;
        this._origToggleScript = null;
        this._origDispose = null;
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
        this._attachToolboxHooks();

        this._applyWorkspaceLockState();
        this._maybeAnnounceReady();
    }

    detachBlocksWorkspace () {
        this._clearRemoteCursorOverlay();
        this._clearRemoteDragGhost();
        this._detachToolboxHooks();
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
        const capabilities = ['raise_ai', 'delta_sync', 'snapshot', 'run_sync'];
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

        if (data.type === 'INIT_PROJECT' || data.type === 'LOAD_SB3' || data.type === 'APPLY_REMOTE_STATE') {
            this._hasExternalProject = true;
        }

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
            this.setLockMode(data.lockMode, data.allowCameraAi, data.streamPointer);
            break;
        case 'APPLY_REMOTE_STATE':
            this._enqueueRemoteState(data);
            break;
        case 'APPLY_REMOTE_CURSOR':
            this._applyRemoteCursor(data.cursor);
            break;
        case 'APPLY_RUN_COMMAND':
            this._enqueueRunCommand(data);
            break;
        case 'STOP_ALL':
            this._clearRemoteKeyReleaseTimers();
            if (this._vm && typeof this._vm.stopAll === 'function') {
                this._isReplayingRunCommand = true;
                try {
                    this._vm.stopAll();
                } finally {
                    this._isReplayingRunCommand = false;
                }
            }
            break;
        case 'FLUSH_LOCAL_STATE':
            this._handleFlushLocalState(data);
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
        this._hasExternalProject = true;
        if (!this._vm) {
            this._pendingInboundQueue.push({ type: 'LOAD_SB3', arrayBuffer: buffer, title });
            return false;
        }
        try {
            this._clearRemoteKeyReleaseTimers();
            this._isApplyingRemoteState = true;
            if (this._defaultLoadPromise) {
                await this._defaultLoadPromise.catch(() => {});
            }
            await this._vm.loadProject(buffer);
            this._extraAssetBase64Cache.clear();
            try {
                this._lastLoadedProjectJsonStr = this._vm.toJSON();
            } catch {
                this._lastLoadedProjectJsonStr = '';
            }
            this._hasLocalRuntimeDrift = false;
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
            this._remoteEchoSuppressUntil = Date.now() + 600;
            this._isApplyingRemoteState = false;
        }
    }

    async _handleInitProject (data) {
        if (!this._vm) return;
        this._hasExternalProject = true;
        this._isApplyingRemoteState = true;
        try {
            this._clearRemoteKeyReleaseTimers();
            if (this._defaultLoadPromise) {
                await this._defaultLoadPromise.catch(() => {});
            }
            this._knownTemplateAssetIds.clear();
            this._extraAssetBase64Cache.clear();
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
            try {
                this._lastLoadedProjectJsonStr = this._vm.toJSON();
            } catch {
                this._lastLoadedProjectJsonStr = '';
            }
            this._hasLocalRuntimeDrift = false;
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
            this._remoteEchoSuppressUntil = Date.now() + 600;
            this._isApplyingRemoteState = false;
        }
    }

    setLockMode (lockMode, allowCameraAi, streamPointer) {
        const validModes = new Set(Object.values(LOCK_MODES));
        const normalizedMode = validModes.has(lockMode) ? lockMode : LOCK_MODES.EDITOR;
        const effectiveCameraAi = typeof allowCameraAi === 'boolean'
            ? allowCameraAi
            : normalizedMode !== LOCK_MODES.LECTURE;

        if (typeof streamPointer === 'boolean') {
            const wasStreaming = this._streamPointer;
            this._streamPointer = streamPointer;
            if (wasStreaming && !streamPointer) {
                this._isPointerDown = false;
                this._emitPointerState({
                    x: this._lastPointerX >= 0 ? this._lastPointerX : 0.5,
                    y: this._lastPointerY >= 0 ? this._lastPointerY : 0.5,
                    visible: false,
                    pressed: false
                });
            }
        }

        const prevReadOnly = this.isReadOnly();
        const modeChanged = this._lockMode !== normalizedMode;
        const camChanged = this._allowCameraAi !== effectiveCameraAi;
        if (!modeChanged && !camChanged) {
            return;
        }

        this._lockMode = normalizedMode;
        this._allowCameraAi = effectiveCameraAi;
        if (!this.isReadOnly()) {
            this._clearRemoteCursorOverlay();
            this._clearRemoteDragGhost();
        }
        const nextReadOnly = this.isReadOnly();
        const readOnlyChanged = prevReadOnly !== nextReadOnly;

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

        if (readOnlyChanged || this._vmListenersAttached === nextReadOnly) {
            this._applyWorkspaceLockState();
        }
        if (readOnlyChanged) {
            this._scheduleViewportRefresh();
        }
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

        if (this._pendingRunCommands.length > 0) {
            const queuedRuns = this._pendingRunCommands.splice(0, this._pendingRunCommands.length);
            for (const runCmd of queuedRuns) {
                this._applyRunCommandNow(runCmd);
            }
        }
    }

    async _applyRemoteStateNow (data) {
        if (!this._vm) return;

        this._hasExternalProject = true;
        this._isApplyingRemoteState = true;
        try {
            if (this._defaultLoadPromise) {
                await this._defaultLoadPromise.catch(() => {});
            }
            if (data.extraAssets && typeof data.extraAssets === 'object') {
                this._registerAssetsInStorage(data.extraAssets, false);
            }

            // Mode 2 (EXPLORE - Phương án A): cập nhật ngầm code mới nhưng GIỮ NGUYÊN Sprite, Tab & góc Zoom học viên đang xem
            if (this._lockMode === LOCK_MODES.EXPLORE) {
                if (!data.projectJson) return;
                const projectObj = typeof data.projectJson === 'string'
                    ? JSON.parse(data.projectJson)
                    : data.projectJson;
                const incomingJsonStr = JSON.stringify(projectObj);
                const currentJsonStr = this._vm.toJSON();
                const sameAsLoaded = Boolean(this._lastLoadedProjectJsonStr) && incomingJsonStr === this._lastLoadedProjectJsonStr;
                const sameAsCurrent = incomingJsonStr === currentJsonStr;
                if (sameAsLoaded || sameAsCurrent) {
                    return;
                }

                const studentSpriteKey = getActiveSpriteKey(this._vm);
                const studentTabIndex = this._getActiveTabIndex();
                const studentViewport = this._workspace ? {
                    x: this._workspace.scrollX,
                    y: this._workspace.scrollY,
                    scale: this._workspace.scale
                } : null;

                await this._vm.loadProject(projectObj);
                this._lastLoadedProjectJsonStr = incomingJsonStr;
                this._hasLocalRuntimeDrift = false;

                const restoredTarget = resolveTargetBySpriteKey(this._vm, studentSpriteKey) ||
                    (data.activeSpriteKey ? resolveTargetBySpriteKey(this._vm, data.activeSpriteKey) : null);
                if (restoredTarget && (!this._vm.editingTarget || this._vm.editingTarget.id !== restoredTarget.id)) {
                    this._vm.setEditingTarget(restoredTarget.id);
                }
                this._setActiveTabIndex(studentTabIndex);

                await new Promise(resolve => setTimeout(resolve, 0));
                if (studentViewport) {
                    this._applyWorkspaceViewport(studentViewport);
                }
                if (this._vm.renderer && (!this._vm.runtime.threads || this._vm.runtime.threads.length === 0)) {
                    this._vm.renderer.draw();
                }
                this._applyWorkspaceLockState();
                this._syncEmissionBaselines();
                this._scheduleViewportRefresh();
                return;
            }

            let didLoadProject = false;
            if (data.projectJson) {
                const projectObj = typeof data.projectJson === 'string'
                    ? JSON.parse(data.projectJson)
                    : data.projectJson;
                const incomingJsonStr = JSON.stringify(projectObj);
                const currentJsonStr = this._vm.toJSON();
                const sameAsLoaded = Boolean(this._lastLoadedProjectJsonStr) && incomingJsonStr === this._lastLoadedProjectJsonStr;
                const sameAsCurrent = incomingJsonStr === currentJsonStr;

                if (!sameAsLoaded && !sameAsCurrent) {
                    await this._vm.loadProject(projectObj);
                    this._lastLoadedProjectJsonStr = incomingJsonStr;
                    this._hasLocalRuntimeDrift = false;
                    didLoadProject = true;
                } else if (sameAsLoaded && this._hasLocalRuntimeDrift) {
                    this._clearRemoteKeyReleaseTimers();
                    if (typeof this._vm.stopAll === 'function') {
                        this._isReplayingRunCommand = true;
                        try {
                            this._vm.stopAll();
                        } finally {
                            this._isReplayingRunCommand = false;
                        }
                    }
                    this._syncStageTargetsFromProjectJson(projectObj);
                    this._hasLocalRuntimeDrift = false;
                }
            }

            let spriteChanged = false;
            if (data.activeSpriteKey) {
                const resolved = resolveTargetBySpriteKey(this._vm, data.activeSpriteKey);
                if (resolved && (!this._vm.editingTarget || this._vm.editingTarget.id !== resolved.id)) {
                    this._vm.setEditingTarget(resolved.id);
                    spriteChanged = true;
                }
            }

            if (this._lockMode === LOCK_MODES.LECTURE || this._lockMode === LOCK_MODES.SPOTLIGHT_VIEWER) {
                const targetTab = typeof data.activeTabIndex === 'number' ? data.activeTabIndex : 0;
                this._setActiveTabIndex(targetTab);
            }

            // Only yield a tick when loadProject or editingTarget change actually triggered a workspace update
            if (didLoadProject || spriteChanged) {
                await new Promise(resolve => setTimeout(resolve, 0));
            }

            if (this._workspace && data.viewport && (
                this._lockMode === LOCK_MODES.LECTURE ||
                this._lockMode === LOCK_MODES.SPOTLIGHT_VIEWER
            )) {
                this._applyWorkspaceViewport(data.viewport);
            }

            if (didLoadProject && this._vm.renderer && (!this._vm.runtime.threads || this._vm.runtime.threads.length === 0)) {
                this._vm.renderer.draw();
            }

            const readOnly = this.isReadOnly();
            if (didLoadProject || this._vmListenersAttached === readOnly) {
                this._applyWorkspaceLockState();
            }
            this._syncEmissionBaselines();
            this._clearRemoteDragGhost();
            if (didLoadProject) {
                this._scheduleViewportRefresh();
            }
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
        if (!this._vm || !Array.isArray(this._vm.assets)) {
            return { extra: {}, oversizedAssets: [] };
        }
        const MAX_EXTRA_ASSET_BYTES = 1080000;
        const extra = {};
        const oversizedAssets = [];
        for (const asset of this._vm.assets) {
            if (!asset || !asset.assetId || !asset.dataFormat || !asset.data) continue;
            const md5ext = `${asset.assetId}.${asset.dataFormat}`;
            if (this._knownTemplateAssetIds.has(asset.assetId) || this._knownTemplateAssetIds.has(md5ext)) {
                continue;
            }
            if (extra[md5ext] || oversizedAssets.includes(md5ext)) continue;
            const byteLen = asset.data.byteLength || asset.data.length || 0;
            if (byteLen > MAX_EXTRA_ASSET_BYTES) {
                oversizedAssets.push(md5ext);
                continue;
            }
            let base64 = this._extraAssetBase64Cache.get(md5ext);
            if (!base64) {
                base64 = uint8ArrayToBase64(asset.data);
                this._extraAssetBase64Cache.set(md5ext, base64);
            }
            extra[md5ext] = {
                assetId: asset.assetId,
                md5ext,
                dataFormat: asset.dataFormat,
                assetType: asset.assetType && asset.assetType.name ? asset.assetType.name : '',
                base64
            };
        }
        return { extra, oversizedAssets };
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
        this._lastEmittedTabIndex = this._getActiveTabIndex();
        this._lastKnownTabIndex = this._lastEmittedTabIndex;
        this._lastEditingTargetPropsFingerprint = computeEditingTargetPropsFingerprint(this._vm);
        this._refreshKnownSyncedBlockIds();
    }

    _handleProjectChanged () {
        if (this._isDefaultProjectLoading || this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        this._lastLoadedProjectJsonStr = '';
        this._scheduleLocalStateEmit(450);
    }

    _handleTargetsUpdate () {
        if (!this._vm) return;
        const keyStr = JSON.stringify(getActiveSpriteKey(this._vm));
        const propsFp = computeEditingTargetPropsFingerprint(this._vm);
        const keyChanged = keyStr !== this._lastActiveSpriteKeyStr;
        const propsChanged = !this._isProjectRunning && propsFp !== this._lastEditingTargetPropsFingerprint;

        this._lastActiveSpriteKeyStr = keyStr;
        if (!this._isProjectRunning) {
            this._lastEditingTargetPropsFingerprint = propsFp;
        }
        if (!keyChanged && !propsChanged) return;

        if (this._isDefaultProjectLoading || this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        this._scheduleLocalStateEmit(keyChanged ? 180 : 450);
    }

    _flushLocalStateBeforeRun () {
        if (!this._vm || this.isReadOnly()) return;
        if (this._emitDebounceTimer) {
            clearTimeout(this._emitDebounceTimer);
            this._emitDebounceTimer = null;
            this._emitLocalStateNow();
            return;
        }
        try {
            const curJson = this._vm.toJSON();
            if (curJson && curJson !== this._lastEmittedJsonStr) {
                this._emitLocalStateNow();
            }
        } catch {
            // ignore serialization failure before run
        }
    }

    _emitRunCommand (cmd) {
        if (!cmd || !cmd.action) return;
        this._postToParent(Object.assign({
            type: 'RUN_COMMAND',
            stateRevisionHint: this._localRevisionCounter,
            ts: Date.now()
        }, cmd));
    }

    _projectUsesExternalOrCameraExtension () {
        if (!this._vm || !this._vm.runtime) return false;
        const extRegex = /(videoSensing|posenet|handpose|facemesh|teachablemachine|tm2scratch|text2speech|pose|hand|face|vision|camera)/i;
        try {
            const loaded = this._vm.extensionManager && this._vm.extensionManager._loadedExtensions;
            if (loaded && typeof loaded.keys === 'function') {
                for (const key of loaded.keys()) {
                    if (extRegex.test(String(key))) return true;
                }
            }
        } catch {
            // ignore
        }
        try {
            const targets = Array.isArray(this._vm.runtime.targets) ? this._vm.runtime.targets : [];
            for (const target of targets) {
                if (!target || !target.blocks || !target.blocks._blocks) continue;
                for (const blk of Object.values(target.blocks._blocks)) {
                    if (blk && blk.opcode && extRegex.test(String(blk.opcode))) {
                        return true;
                    }
                }
            }
        } catch {
            // ignore
        }
        return false;
    }

    _captureStageRuntimeState () {
        if (!this._vm || !this._vm.runtime || !Array.isArray(this._vm.runtime.targets)) {
            return null;
        }
        const targets = [];
        for (const target of this._vm.runtime.targets) {
            if (!target || !target.isOriginal) continue;
            const vars = {};
            if (target.variables && typeof target.variables === 'object') {
                let varCount = 0;
                for (const [varId, varObj] of Object.entries(target.variables)) {
                    if (!varObj || varObj.type !== '' || varCount >= 32) continue;
                    const val = varObj.value;
                    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
                        vars[varId] = val;
                        varCount += 1;
                    }
                }
            }
            const effects = {};
            if (target.effects && typeof target.effects === 'object') {
                for (const [effKey, effVal] of Object.entries(target.effects)) {
                    const num = Number(effVal) || 0;
                    if (num !== 0) effects[effKey] = Math.round(num * 100) / 100;
                }
            }
            targets.push({
                isStage: Boolean(target.isStage),
                name: typeof target.getName === 'function' ? target.getName() : 'Stage',
                x: Math.round((Number(target.x) || 0) * 100) / 100,
                y: Math.round((Number(target.y) || 0) * 100) / 100,
                direction: Math.round((Number(target.direction) || 90) * 100) / 100,
                size: Math.round((Number(target.size) || 100) * 100) / 100,
                visible: Boolean(target.visible),
                currentCostume: Number(target.currentCostume) || 0,
                effects,
                vars
            });
        }
        return { targets };
    }

    _applyStageRuntimeState (stageState, forceStageSync = false) {
        if (!this._vm || !this._vm.runtime || !stageState || !Array.isArray(stageState.targets)) {
            return;
        }
        const hasActiveThreads = Boolean(this._vm.runtime.threads && this._vm.runtime.threads.length > 0);
        if (!forceStageSync && hasActiveThreads && !this._projectUsesExternalOrCameraExtension()) {
            return;
        }

        for (const item of stageState.targets) {
            if (!item || typeof item !== 'object') continue;
            const target = resolveTargetBySpriteKey(this._vm, {
                isStage: Boolean(item.isStage),
                name: item.name
            });
            if (!target) continue;

            if (!target.isStage) {
                if (typeof item.x === 'number' && typeof item.y === 'number' && typeof target.setXY === 'function') {
                    target.setXY(item.x, item.y, true);
                }
                if (typeof item.direction === 'number' && typeof target.setDirection === 'function') {
                    target.setDirection(item.direction);
                }
                if (typeof item.size === 'number' && typeof target.setSize === 'function') {
                    target.setSize(item.size);
                }
                if (typeof item.visible === 'boolean' && typeof target.setVisible === 'function') {
                    target.setVisible(item.visible);
                }
            }
            if (typeof item.currentCostume === 'number' && typeof target.setCostume === 'function') {
                target.setCostume(item.currentCostume);
            }
            if (typeof target.clearEffects === 'function') {
                target.clearEffects();
                if (item.effects && typeof item.effects === 'object' && typeof target.setEffect === 'function') {
                    for (const [effKey, effVal] of Object.entries(item.effects)) {
                        const num = Number(effVal);
                        if (Number.isFinite(num) && num !== 0) {
                            target.setEffect(effKey, num);
                        }
                    }
                }
            }
            if (item.vars && typeof item.vars === 'object' && target.variables) {
                for (const [varId, val] of Object.entries(item.vars)) {
                    if (target.variables[varId] && target.variables[varId].type === '') {
                        target.variables[varId].value = val;
                    }
                }
            }
        }

        if (this._vm.renderer && typeof this._vm.renderer.draw === 'function') {
            this._vm.renderer.draw();
        }
        if (typeof this._vm.emitTargetsUpdate === 'function') {
            this._vm.emitTargetsUpdate(false);
        }
    }

    _patchRuntimeExecution () {
        if (this._runtimePatched || !this._vm || !this._vm.runtime) return;
        const runtime = this._vm.runtime;
        const bridge = this;

        this._origGreenFlag = runtime.greenFlag ? runtime.greenFlag.bind(runtime) : null;
        this._origStopAll = runtime.stopAll ? runtime.stopAll.bind(runtime) : null;
        this._origToggleScript = runtime.toggleScript ? runtime.toggleScript.bind(runtime) : null;
        this._origDispose = runtime.dispose ? runtime.dispose.bind(runtime) : null;

        if (this._origDispose) {
            runtime.dispose = function (...args) {
                bridge._inDisposeCall = true;
                try {
                    return bridge._origDispose(...args);
                } finally {
                    bridge._inDisposeCall = false;
                }
            };
        }

        if (this._origGreenFlag) {
            runtime.greenFlag = function (...args) {
                const shouldEmit = !bridge.isReadOnly() &&
                    !bridge._isApplyingRemoteState &&
                    !bridge._isReplayingRunCommand;
                if (shouldEmit) {
                    bridge._flushLocalStateBeforeRun();
                    bridge._emitRunCommand({ action: 'green_flag' });
                }
                bridge._inGreenFlagCall = true;
                try {
                    return bridge._origGreenFlag(...args);
                } finally {
                    bridge._inGreenFlagCall = false;
                }
            };
        }

        if (this._origStopAll) {
            runtime.stopAll = function (...args) {
                const shouldEmit = !bridge.isReadOnly() &&
                    !bridge._isApplyingRemoteState &&
                    !bridge._isReplayingRunCommand &&
                    !bridge._inGreenFlagCall &&
                    !bridge._inDisposeCall;
                const result = bridge._origStopAll(...args);
                if (shouldEmit) {
                    const stageState = bridge._captureStageRuntimeState();
                    bridge._lastStageFingerprint = stageState ? JSON.stringify(stageState) : '';
                    bridge._emitRunCommand({
                        action: 'stop_all',
                        stageState,
                        forceStageSync: true
                    });
                }
                return result;
            };
        }

        if (this._origToggleScript) {
            runtime.toggleScript = function (topBlockId, opts, ...rest) {
                const shouldEmit = Boolean(opts && opts.stackClick && topBlockId) &&
                    !bridge.isReadOnly() &&
                    !bridge._isApplyingRemoteState &&
                    !bridge._isReplayingRunCommand;
                if (shouldEmit) {
                    bridge._flushLocalStateBeforeRun();
                    const targetObj = (opts && opts.target) || (bridge._vm && bridge._vm.editingTarget);
                    bridge._emitRunCommand({
                        action: 'toggle_script',
                        topBlockId: String(topBlockId),
                        spriteKey: resolveTargetKey(targetObj)
                    });
                }
                return bridge._origToggleScript(topBlockId, opts, ...rest);
            };
        }

        this._runtimePatched = true;
    }

    _syncStageTargetsFromProjectJson (projectObj) {
        if (!this._vm || !this._vm.runtime || !projectObj || !Array.isArray(projectObj.targets)) {
            return;
        }
        try {
            for (const item of projectObj.targets) {
                if (!item || typeof item !== 'object') continue;
                const target = resolveTargetBySpriteKey(this._vm, {
                    isStage: Boolean(item.isStage),
                    name: item.name
                });
                if (!target) continue;

                if (!target.isStage) {
                    if (typeof item.x === 'number' && typeof item.y === 'number' && typeof target.setXY === 'function') {
                        target.setXY(item.x, item.y, true);
                    }
                    if (typeof item.direction === 'number' && typeof target.setDirection === 'function') {
                        target.setDirection(item.direction);
                    }
                    if (typeof item.size === 'number' && typeof target.setSize === 'function') {
                        target.setSize(item.size);
                    }
                    if (typeof item.visible === 'boolean' && typeof target.setVisible === 'function') {
                        target.setVisible(item.visible);
                    }
                }
                if (typeof item.currentCostume === 'number' && typeof target.setCostume === 'function') {
                    target.setCostume(item.currentCostume);
                }
                if (typeof target.clearEffects === 'function') {
                    target.clearEffects();
                }
                if (item.variables && typeof item.variables === 'object' && target.variables) {
                    for (const [varId, varTuple] of Object.entries(item.variables)) {
                        if (!Array.isArray(varTuple) || varTuple.length < 2) continue;
                        const val = varTuple[1];
                        if (
                            target.variables[varId] &&
                            target.variables[varId].type === '' &&
                            (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')
                        ) {
                            target.variables[varId].value = val;
                        }
                    }
                }
            }
            if (this._vm.renderer && typeof this._vm.renderer.draw === 'function') {
                this._vm.renderer.draw();
            }
            if (typeof this._vm.emitTargetsUpdate === 'function') {
                this._vm.emitTargetsUpdate(false);
            }
        } catch {
            // ignore in-place stage restore errors
        }
    }

    _handleProjectRunStart () {
        this._isProjectRunning = true;
        if (this._lockMode === LOCK_MODES.EXPLORE) {
            this._hasLocalRuntimeDrift = true;
        }
        if (this._runtimeSyncInterval) {
            clearInterval(this._runtimeSyncInterval);
            this._runtimeSyncInterval = null;
        }
        this._runtimeSyncInterval = setInterval(() => {
            if (!this._vm || !this._isProjectRunning || this.isReadOnly() || this._isApplyingRemoteState) {
                return;
            }
            if (!this._projectUsesExternalOrCameraExtension()) return;
            const stageState = this._captureStageRuntimeState();
            if (!stageState) return;
            const fp = JSON.stringify(stageState);
            if (fp !== this._lastStageFingerprint) {
                this._lastStageFingerprint = fp;
                this._emitRunCommand({
                    action: 'stage_sync',
                    stageState,
                    forceStageSync: true
                });
            }
        }, 350);
    }

    _handleProjectRunStop () {
        this._isProjectRunning = false;
        if (this._runtimeSyncInterval) {
            clearInterval(this._runtimeSyncInterval);
            this._runtimeSyncInterval = null;
        }
        if (
            this._vm &&
            !this.isReadOnly() &&
            !this._isApplyingRemoteState &&
            !this._isReplayingRunCommand &&
            !this._inGreenFlagCall &&
            !this._inDisposeCall
        ) {
            const stageState = this._captureStageRuntimeState();
            const fp = stageState ? JSON.stringify(stageState) : '';
            if (stageState && fp !== this._lastStageFingerprint) {
                this._lastStageFingerprint = fp;
                this._emitRunCommand({
                    action: 'stage_sync',
                    stageState,
                    forceStageSync: true
                });
            }
        }
    }

    _enqueueRunCommand (data) {
        if (!data || !data.action) return;
        if (this._isApplyingLoopRunning || this._pendingRemoteState) {
            this._pendingRunCommands.push(data);
            if (this._pendingRunCommands.length > 12) {
                this._pendingRunCommands.splice(0, this._pendingRunCommands.length - 12);
            }
            return;
        }
        this._applyRunCommandNow(data);
    }

    _applyRunCommandNow (data) {
        if (!this._vm || !this._vm.runtime || !data || !data.action) return;
        this._isReplayingRunCommand = true;
        try {
            if (typeof this._vm.start === 'function') {
                this._vm.start();
            }
            switch (data.action) {
            case 'green_flag':
                if (typeof this._vm.greenFlag === 'function') {
                    this._vm.greenFlag();
                }
                break;
            case 'stop_all':
                this._clearRemoteKeyReleaseTimers();
                if (typeof this._vm.stopAll === 'function') {
                    this._vm.stopAll();
                }
                if (data.stageState) {
                    this._applyStageRuntimeState(data.stageState, true);
                }
                break;
            case 'toggle_script': {
                const target = data.spriteKey
                    ? resolveTargetBySpriteKey(this._vm, data.spriteKey)
                    : this._vm.editingTarget;
                if (
                    target &&
                    data.topBlockId &&
                    target.blocks &&
                    typeof target.blocks.getBlock === 'function' &&
                    target.blocks.getBlock(data.topBlockId) &&
                    typeof this._vm.runtime.toggleScript === 'function'
                ) {
                    this._vm.runtime.toggleScript(data.topBlockId, {
                        target,
                        stackClick: true
                    });
                }
                break;
            }
            case 'io_key':
                if (data.key && typeof this._vm.postIOData === 'function') {
                    const keyStr = String(data.key);
                    const isDown = Boolean(data.isDown);
                    const existingTimer = this._remoteKeyReleaseTimers.get(keyStr);
                    if (existingTimer) {
                        clearTimeout(existingTimer);
                        this._remoteKeyReleaseTimers.delete(keyStr);
                    }
                    this._vm.postIOData('keyboard', {
                        key: keyStr,
                        isDown
                    });
                    if (isDown) {
                        const releaseTimer = setTimeout(() => {
                            this._remoteKeyReleaseTimers.delete(keyStr);
                            if (this._vm && typeof this._vm.postIOData === 'function') {
                                this._vm.postIOData('keyboard', {
                                    key: keyStr,
                                    isDown: false
                                });
                            }
                        }, 1500);
                        this._remoteKeyReleaseTimers.set(keyStr, releaseTimer);
                    }
                }
                break;
            case 'stage_sync':
                this._applyStageRuntimeState(data.stageState, Boolean(data.forceStageSync));
                break;
            default:
                break;
            }
        } catch (err) {
            console.warn('[DreamerLiveBridge] APPLY_RUN_COMMAND failed:', err);
        } finally {
            this._isReplayingRunCommand = false;
        }
    }

    _handleBlocklyWorkspaceChange (event) {
        if (!event) return;
        if (this._isDefaultProjectLoading || this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        if (event.isUiEvent || BLOCKLY_NON_EDIT_EVENT_TYPES.has(event.type)) return;
        if (this._workspace && typeof this._workspace.isDragging === 'function' && this._workspace.isDragging()) {
            return;
        }
        this._lastLoadedProjectJsonStr = '';
        this._scheduleLocalStateEmit();
    }

    notifyViewportChanged () {
        if (this._isDefaultProjectLoading || this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil) return;
        if (this.isReadOnly()) return;
        this._scheduleLocalStateEmit(220);
    }

    _scheduleLocalStateEmit (delayMs = 450) {
        if (this._emitDebounceTimer) {
            clearTimeout(this._emitDebounceTimer);
        }
        const safeDelay = Math.max(80, Number(delayMs) || 450);
        this._emitDebounceTimer = setTimeout(() => {
            this._emitDebounceTimer = null;
            this._emitLocalStateNow();
        }, safeDelay);
    }

    _handleFlushLocalState (data) {
        const requestId = data && data.requestId ? data.requestId : null;
        const hadPendingTimer = Boolean(this._emitDebounceTimer);
        if (this._emitDebounceTimer) {
            clearTimeout(this._emitDebounceTimer);
            this._emitDebounceTimer = null;
        }
        let emitted = false;
        if (this._vm && !this.isReadOnly()) {
            let needsEmit = hadPendingTimer;
            if (!needsEmit) {
                try {
                    const curJson = this._vm.toJSON();
                    const curSpriteKeyStr = JSON.stringify(getActiveSpriteKey(this._vm));
                    const curTab = this._getActiveTabIndex();
                    if (
                        curJson !== this._lastEmittedJsonStr ||
                        curSpriteKeyStr !== this._lastEmittedSpriteKeyStr ||
                        curTab !== this._lastEmittedTabIndex
                    ) {
                        needsEmit = true;
                    }
                } catch {
                    // ignore comparison error
                }
            }
            if (needsEmit) {
                emitted = this._emitLocalStateNow(true);
            }
        }
        this._postToParent({
            type: 'FLUSH_LOCAL_STATE_RESULT',
            requestId,
            emitted
        });
    }

    _emitLocalStateNow (force = false) {
        if (!this._vm || this.isReadOnly()) return false;
        if (!force && (this._isDefaultProjectLoading || this._isApplyingRemoteState || Date.now() < this._remoteEchoSuppressUntil)) return false;
        if (!force && this._workspace && typeof this._workspace.isDragging === 'function' && this._workspace.isDragging()) {
            this._scheduleLocalStateEmit();
            return false;
        }

        let jsonStr = '';
        let projectJson = null;
        try {
            jsonStr = this._vm.toJSON();
            projectJson = JSON.parse(jsonStr);
        } catch (err) {
            console.error('[DreamerLiveBridge] Failed serializing local project:', err);
            return false;
        }

        const activeSpriteKey = getActiveSpriteKey(this._vm);
        const activeTabIndex = this._getActiveTabIndex();
        const viewport = this._workspace ? {
            x: this._workspace.scrollX,
            y: this._workspace.scrollY,
            scale: this._workspace.scale
        } : null;

        const { extra: extraAssets, oversizedAssets } = this._extractExtraAssets();

        this._localRevisionCounter += 1;
        this._lastEmittedJsonStr = jsonStr;
        this._lastEmittedSpriteKeyStr = JSON.stringify(activeSpriteKey);
        this._lastEmittedTabIndex = activeTabIndex;
        this._refreshKnownSyncedBlockIds();

        const message = {
            type: 'LOCAL_STATE_CHANGED',
            revisionHint: this._localRevisionCounter,
            activeSpriteKey,
            activeTabIndex,
            blockCount: countAllBlocks(this._vm),
            projectJson,
            extraAssets,
            viewport
        };
        if (oversizedAssets.length > 0) {
            message.oversizedAssets = oversizedAssets;
        }
        this._postToParent(message);
        return true;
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

        if (!this._isProjectRunning && typeof this._vm.runtime.renderer.draw === 'function') {
            try {
                this._vm.runtime.renderer.draw();
            } catch {
                // ignore idle draw error
            }
        }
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
        if (this.isReadOnly()) {
            const key = String(event.key || '').toLowerCase();
            const isModifier = Boolean(event.ctrlKey || event.metaKey);

            if (BLOCKED_READONLY_KEYS.has(key) || (isModifier && BLOCKED_MODIFIER_KEYS.has(key))) {
                event.preventDefault();
                event.stopPropagation();
                if (typeof event.stopImmediatePropagation === 'function') {
                    event.stopImmediatePropagation();
                }
            }
            return;
        }

        if (
            this._isProjectRunning &&
            !this._isApplyingRemoteState &&
            !event.repeat &&
            (event.target === document || event.target === document.body)
        ) {
            const key = (!event.key || event.key === 'Dead') ? String(event.keyCode) : String(event.key);
            this._emitRunCommand({
                action: 'io_key',
                key: key.slice(0, 32),
                isDown: true
            });
        }
    }

    _handleDocumentKeyUp (event) {
        if (this.isReadOnly()) return;
        if (
            this._isProjectRunning &&
            !this._isApplyingRemoteState &&
            (event.target === document || event.target === document.body)
        ) {
            const key = (!event.key || event.key === 'Dead') ? String(event.keyCode) : String(event.key);
            this._emitRunCommand({
                action: 'io_key',
                key: key.slice(0, 32),
                isDown: false
            });
        }
    }
}

const dreamerLiveBridge = new DreamerLiveBridge();
export default dreamerLiveBridge;
