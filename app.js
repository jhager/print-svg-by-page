// SVG Map Printer Application
// Allows selecting regions of a map and generating PDFs

class MapPrinter {
    // Configuration constants
    static VERTEX_HIT_RADIUS = 10;
    static HANDLE_RADIUS = 7;
    static TICK_SIZE = 15;
    static ZOOM_LEVEL = 3;
    static PDF_DPI = 150;
    static COLORS = {
        selection: '#e94560',
        calibration: '#00ff00',
        handle: '#ffea00',
        handleActive: '#ff6b6b'
    };

    constructor() {
        this.mapImg = document.getElementById('mapSvg');
        this.selectionCanvas = document.getElementById('selectionCanvas');
        this.interactionCanvas = document.getElementById('interactionCanvas');
        this.selCtx = this.selectionCanvas.getContext('2d');
        this.intCtx = this.interactionCanvas.getContext('2d');
        
        this.selections = [];
        this.currentSelection = null;
        this.selectionMode = 'rectangle'; // 'rectangle', 'polygon', or 'calibrate'
        
        // Rectangle drawing state
        this.isDrawing = false;
        this.startX = 0;
        this.startY = 0;
        
        // Polygon drawing state
        this.polygonPoints = [];
        
        // Vertex dragging state
        this.editingVertexIndex = null;
        this.draggedVertex = false;
        
        // Rectangle edit state
        this.resizingCorner = null; // 0:tl 1:tr 2:br 3:bl
        this.movingRect = false;
        this.dragOffset = { x: 0, y: 0 };
        
        // Calibration state
        this.calibrationLine = null; // {start: {x, y}, end: {x, y}}
        this.pixelsPerInch = null; // Will be set after calibration
        
        // File loading state (for race condition prevention)
        this._currentLoadId = 0;
        
        this.init();
    }

    /**
     * Reset all application state to initial values.
     * @param {boolean} keepCalibration - If true, preserve calibration data
     */
    resetState(keepCalibration = false) {
        // Selection state
        this.selections = [];
        this.currentSelection = null;
        this.editingSelectionIndex = null;
        
        // Drawing state
        this.isDrawing = false;
        this.startX = 0;
        this.startY = 0;
        this.polygonPoints = [];
        this.editingVertexIndex = null;
        this.draggedVertex = false;
        this.resizingCorner = null;
        this.movingRect = false;
        this.dragOffset = { x: 0, y: 0 };
        this.selectionMode = 'rectangle';
        
        // Calibration (optionally preserved)
        if (!keepCalibration) {
            this.calibrationLine = null;
            this.pixelsPerInch = null;
        }
    }

    /**
     * Reset all UI elements to their default state.
     */
    resetUI() {
        // Hide calibration UI
        document.getElementById('calibrationInfo').style.display = 'none';
        document.getElementById('endpointAdjust').style.display = 'none';
        
        // Reset selection buttons
        const addBtn = document.getElementById('addSelectionBtn');
        const updateBtn = document.getElementById('updateSelectionBtn');
        if (addBtn) addBtn.style.display = 'block';
        if (updateBtn) updateBtn.style.display = 'none';
        
        // Reset tabs to rectangle mode
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        const rectTab = document.querySelector('.tab[data-tab="rectangle"]');
        if (rectTab) rectTab.classList.add('active');
        const rectContent = document.getElementById('rectangleTab');
        if (rectContent) rectContent.classList.add('active');
    }

    /**
     * Sync UI elements to reflect current calibration state.
     */
    syncUIToCalibration() {
        if (!this.calibrationLine) {
            document.getElementById('calibrationInfo').style.display = 'none';
            document.getElementById('endpointAdjust').style.display = 'none';
            return;
        }
        
        const lengthPx = this.distance(this.calibrationLine.start, this.calibrationLine.end);
        document.getElementById('calibrationPixels').value = lengthPx.toFixed(1);
        
        if (this.pixelsPerInch) {
            const inches = lengthPx / this.pixelsPerInch;
            document.getElementById('calibrationInches').value = inches.toFixed(2);
        }
        
        this.redrawCalibrationLine();
        this.createCalibrationZoom();
        document.getElementById('calibrationInfo').style.display = 'block';
        document.getElementById('endpointAdjust').style.display = 'block';
    }

    /**
     * Sync UI elements to reflect current editing state.
     */
    syncUIToEditState() {
        if (this.editingSelectionIndex !== null && this.currentSelection) {
            document.getElementById('addSelectionBtn').style.display = 'none';
            document.getElementById('updateSelectionBtn').style.display = 'block';
            
            if (this.currentSelection.type === 'rectangle') {
                this.selectionMode = 'rectangle';
                document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
                document.querySelector('.tab[data-tab="rectangle"]').classList.add('active');
            } else if (this.currentSelection.type === 'polygon') {
                this.selectionMode = 'edit-polygon';
            }
        } else {
            document.getElementById('addSelectionBtn').style.display = 'block';
            document.getElementById('updateSelectionBtn').style.display = 'none';
        }
    }
    
    init() {
        // Wait for image to load (initial page load only)
        if (this.mapImg.complete && this.mapImg.src) {
            this.setupCanvases();
        } else {
            // Use addEventListener to avoid overwriting handlers
            this.mapImg.addEventListener('load', () => this.setupCanvases(), { once: true });
        }
        
        this.setupEventListeners();
        this.setupAccordion();
        this.updateScaleInfo();
    }
    
    setupAccordion() {
        // Add click handlers to accordion headers
        document.querySelectorAll('.control-group h3').forEach(header => {
            header.addEventListener('click', (e) => {
                const controlGroup = e.target.closest('.control-group');
                const wasCollapsed = controlGroup.classList.contains('collapsed');
                
                // Collapse all sections
                document.querySelectorAll('.control-group').forEach(group => {
                    group.classList.add('collapsed');
                });
                
                // Expand clicked section if it was collapsed
                if (wasCollapsed) {
                    controlGroup.classList.remove('collapsed');
                }
            });
        });
    }
    
    handleFileSelect(e) {
        const file = e.target.files[0];
        if (!file) return;
        
        // Increment load ID to invalidate any in-progress loads
        const loadId = ++this._currentLoadId;
        
        const reader = new FileReader();
        reader.onload = async (event) => {
            // Check if this load has been superseded by a newer one
            if (loadId !== this._currentLoadId) {
                return; // Abort - a newer file load is in progress
            }
            
            const dataUrl = event.target.result;
            
            // Reset all state and UI before loading new image
            this.resetState();
            this.resetUI();
            
            // Clear canvases immediately (use displayed CSS dimensions)
            const w = this.displayWidth || this.selectionCanvas.width;
            const h = this.displayHeight || this.selectionCanvas.height;
            this.selCtx.clearRect(0, 0, w, h);
            this.intCtx.clearRect(0, 0, w, h);
            
            // Load image with promise wrapper for proper async handling
            await this.loadImage(dataUrl);
            
            // Check again after async operation
            if (loadId !== this._currentLoadId) {
                return;
            }
            
            // Update file info display
            document.getElementById('fileName').textContent = file.name;
            document.getElementById('fileInfo').style.display = 'block';
            
            this.showStatus(`Loaded: ${file.name}`, 'success');
        };
        
        reader.readAsDataURL(file);
    }

    /**
     * Load an image and wait for it to complete.
     * @param {string} src - The image source URL or data URL
     * @returns {Promise<void>}
     */
    loadImage(src) {
        return new Promise((resolve) => {
            const onLoad = () => {
                this.mapImg.removeEventListener('load', onLoad);
                this.setupCanvases();
                resolve();
            };
            
            if (this.mapImg.src === src && this.mapImg.complete) {
                // Image already loaded
                this.setupCanvases();
                resolve();
            } else {
                this.mapImg.addEventListener('load', onLoad);
                this.mapImg.src = src;
            }
        });
    }
    
    setupCanvases() {
        // Natural image pixel size (source image coordinates)
        const naturalW = this.mapImg.naturalWidth || this.mapImg.width;
        const naturalH = this.mapImg.naturalHeight || this.mapImg.height;

        // Measure the displayed size (CSS pixels) so canvases align exactly with the visible image.
        // Use requestAnimationFrame to ensure layout is stable.
        requestAnimationFrame(() => {
            // Compute available space from wrapper so we can downscale large images to fit
            const wrapper = this.mapImg.parentElement || this.mapImg;
            const availRect = wrapper.getBoundingClientRect();
            const availW = Math.max(1, availRect.width);
            const availH = Math.max(1, availRect.height);

            // If the natural image is larger than the available area, scale it to fit
            const scale = Math.min(1, availW / naturalW, availH / naturalH);
            if (scale < 1) {
                this.mapImg.style.width = Math.round(naturalW * scale) + 'px';
                this.mapImg.style.height = 'auto';
            } else {
                // Let CSS decide default sizing for smaller images
                this.mapImg.style.width = 'auto';
                this.mapImg.style.height = 'auto';
            }

            // Re-measure displayed size after any forced scaling
            const rect = this.mapImg.getBoundingClientRect();
            const displayW = Math.max(1, rect.width);
            const displayH = Math.max(1, rect.height);

            this.displayWidth = displayW;
            this.displayHeight = displayH;

            // Compute natural->display scale so we can map CSS coords to source image pixels
            this.naturalScaleX = naturalW / displayW;
            this.naturalScaleY = naturalH / displayH;

            const dpr = window.devicePixelRatio || 1;

            // Set canvas internal pixel size for crisp rendering on HiDPI, but keep CSS size equal to displayed image
            this.selectionCanvas.width = Math.round(displayW * dpr);
            this.selectionCanvas.height = Math.round(displayH * dpr);
            this.interactionCanvas.width = Math.round(displayW * dpr);
            this.interactionCanvas.height = Math.round(displayH * dpr);

            this.selectionCanvas.style.width = displayW + 'px';
            this.selectionCanvas.style.height = displayH + 'px';
            this.interactionCanvas.style.width = displayW + 'px';
            this.interactionCanvas.style.height = displayH + 'px';

            // Scale contexts so drawing commands use CSS pixels
            this.selCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            this.intCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

            // After resizing canvases, restore any saved workspace (requires display metrics)
            this.loadWorkspaceForCurrentFile();
        });
        
    }

    // Centralized UI update - call this whenever state changes to keep UI in sync
    updateAllUI() {
        this.redrawSelections();
        this.redrawCurrentSelection();
        this.updateSelectionList();
        this.updateScaleInfo();
        this.checkAllSelectionsFit();
    }

    async computeHash(dataStr) {
        try {
            const enc = new TextEncoder();
            const data = enc.encode(dataStr);
            const hashBuffer = await crypto.subtle.digest('SHA-256', data);
            const hashArray = Array.from(new Uint8Array(hashBuffer));
            const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
            return hashHex;
        } catch (err) {
            console.error('Hash error', err);
            return null;
        }
    }

    async saveWorkspace() {
        try {
            const src = this.mapImg.src || '';
            if (!src) return;
            const hash = await this.computeHash(src);
            if (!hash) return;
            
            // Normalize currentSelection before saving if it exists
            const normalizedCurrent = this.currentSelection ? this.normalizeSelection(this.currentSelection) : null;
            if (normalizedCurrent) {
                normalizedCurrent.isNormalized = true;
            }
            
            // Normalize calibration line
            let normalizedCalibration = null;
            if (this.calibrationLine) {
                normalizedCalibration = {
                    start: this.toNormalized(this.calibrationLine.start),
                    end: this.toNormalized(this.calibrationLine.end),
                    isNormalized: true
                };
            }
            
            const payload = {
                selections: this.selections,
                calibrationLine: normalizedCalibration,
                pixelsPerInch: this.pixelsPerInch,
                currentSelection: normalizedCurrent,
                editingSelectionIndex: this.editingSelectionIndex
            };
            localStorage.setItem(`mapprinter:${hash}`, JSON.stringify(payload));
            // Also store a pointer to current file so we can find it quickly
            localStorage.setItem('mapprinter:last', hash);
            this.showStatus('Workspace saved', 'success');
        } catch (err) {
            console.error('Save workspace failed', err);
        }
    }

    async loadWorkspaceForCurrentFile() {
        const src = this.mapImg.src || '';
        if (!src) return;
        
        const hash = await this.computeHash(src);
        if (!hash) return;
        
        const key = `mapprinter:${hash}`;
        const raw = localStorage.getItem(key);
        
        if (!raw) {
            // No saved workspace - update UI to reflect current (empty) state
            this.updateAllUI();
            return;
        }
        
        try {
            const payload = JSON.parse(raw);
            
            // Restore state from payload
            this.restoreStateFromPayload(payload);
            
            // Sync UI to restored state
            this.syncUIToCalibration();
            this.syncUIToEditState();
            
            // Update all UI elements to reflect loaded state
            this.updateAllUI();
            this.showStatus('Workspace restored for this file', 'success');
        } catch (err) {
            console.error('Load workspace failed', err);
        }
    }

    /**
     * Restore application state from a saved workspace payload.
     * @param {Object} payload - The saved workspace data
     */
    restoreStateFromPayload(payload) {
        // Restore selections
        this.selections = payload.selections || [];
        
        // Denormalize calibration line if normalized
        let loadedCalibration = payload.calibrationLine || null;
        if (loadedCalibration && loadedCalibration.isNormalized) {
            const denormStart = this.fromNormalized(loadedCalibration.start);
            const denormEnd = this.fromNormalized(loadedCalibration.end);
            // Diagnostic log to help debug restore issues
            console.log('Restoring calibration (normalized):', {
                payloadCalibration: loadedCalibration,
                displayWidth: this.displayWidth,
                displayHeight: this.displayHeight,
                denormStart,
                denormEnd,
                naturalW: this.mapImg.naturalWidth,
                naturalH: this.mapImg.naturalHeight,
                naturalScaleX: this.naturalScaleX,
                naturalScaleY: this.naturalScaleY
            });
            loadedCalibration = {
                start: denormStart,
                end: denormEnd
            };
        } else if (loadedCalibration) {
            // If not normalized, log the raw coordinates
            console.log('Restoring calibration (raw):', { loadedCalibration, displayWidth: this.displayWidth, displayHeight: this.displayHeight });
        }
        this.calibrationLine = loadedCalibration;
        this.pixelsPerInch = payload.pixelsPerInch || null;
        
        // Denormalize currentSelection if normalized (we work in pixel space during editing)
        let loadedCurrentSelection = payload.currentSelection || null;
        if (loadedCurrentSelection && loadedCurrentSelection.isNormalized) {
            loadedCurrentSelection = this.denormalizeSelection(loadedCurrentSelection);
        }
        this.currentSelection = loadedCurrentSelection;
        this.editingSelectionIndex = payload.editingSelectionIndex ?? null;
    }

    async clearWorkspaceForCurrentFile() {
        const src = this.mapImg.src || '';
        if (!src) return;
        const hash = await this.computeHash(src);
        if (!hash) return;
        localStorage.removeItem(`mapprinter:${hash}`);
        this.showStatus('Workspace cleared for this file', 'success');
    }
    
    setupEventListeners() {
        // File input handler
        document.getElementById('fileInput').addEventListener('change', (e) => this.handleFileSelect(e));
        
        // Tab switching
        document.querySelectorAll('.tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
                document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
                
                e.target.classList.add('active');
                const tabId = e.target.dataset.tab + 'Tab';
                document.getElementById(tabId).classList.add('active');
                
                this.selectionMode = e.target.dataset.tab;
                this.clearCurrentSelection();
            });
        });
        
        // Mouse events on interaction canvas
        this.interactionCanvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.interactionCanvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.interactionCanvas.addEventListener('mouseup', (e) => this.handleMouseUp(e));
        this.interactionCanvas.addEventListener('dblclick', (e) => this.handleDoubleClick(e));
        
        // Calibration input change
        document.getElementById('calibrationInches').addEventListener('input', () => this.updateCalibration());
        
        // Endpoint adjustment inputs
        ['startX', 'startY', 'endX', 'endY'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => this.updateEndpoints());
        });
        
        // Page settings change - recheck fit
        document.getElementById('pageSize').addEventListener('change', () => this.checkAllSelectionsFit());
        document.getElementById('orientation').addEventListener('change', () => this.checkAllSelectionsFit());
        document.getElementById('margin').addEventListener('input', () => this.checkAllSelectionsFit());
        
        // Window resize - redraw everything to adjust to new canvas dimensions
        window.addEventListener('resize', () => {
            // Canvas dimensions are tied to image natural size, which doesn't change
            // But we need to redraw to update visual rendering
            this.redrawSelections();
            this.redrawCurrentSelection();
            if (this.calibrationLine) {
                this.redrawCalibrationLine();
            }
        });
    }
    
    getMousePos(e) {
        // Map mouse to CSS pixel coordinates relative to the displayed image
        const imgRect = this.mapImg.getBoundingClientRect();
        const rect = imgRect.width > 0 ? imgRect : this.interactionCanvas.getBoundingClientRect();

        const xCss = e.clientX - rect.left;
        const yCss = e.clientY - rect.top;

        // Clamp to displayed image bounds (CSS pixels)
        const clampedX = Math.max(0, Math.min(this.displayWidth || rect.width, xCss));
        const clampedY = Math.max(0, Math.min(this.displayHeight || rect.height, yCss));

        return { x: clampedX, y: clampedY };
    }
    
    // Convert from canvas pixels to normalized coordinates (0-1)
    toNormalized(point) {
        const w = this.displayWidth || this.interactionCanvas.width;
        const h = this.displayHeight || this.interactionCanvas.height;
        return {
            x: point.x / w,
            y: point.y / h
        };
    }
    
    // Convert from normalized coordinates to canvas pixels
    fromNormalized(point) {
        const w = this.displayWidth || this.interactionCanvas.width;
        const h = this.displayHeight || this.interactionCanvas.height;
        return {
            x: point.x * w,
            y: point.y * h
        };
    }

    // Calculate Euclidean distance between two points
    distance(p1, p2) {
        return Math.hypot(p2.x - p1.x, p2.y - p1.y);
    }
    
    // Normalize a selection (convert from pixels to 0-1)
    normalizeSelection(selection) {
        if (!selection) return null;
        const normalized = { ...selection };
        const w = this.displayWidth || this.interactionCanvas.width;
        const h = this.displayHeight || this.interactionCanvas.height;
        if (selection.type === 'rectangle') {
            normalized.x = selection.x / w;
            normalized.y = selection.y / h;
            normalized.width = selection.width / w;
            normalized.height = selection.height / h;
        } else if (selection.type === 'polygon') {
            normalized.points = selection.points.map(p => this.toNormalized(p));
        }
        return normalized;
    }
    
    // Denormalize a selection (convert from 0-1 to pixels)
    denormalizeSelection(selection) {
        if (!selection) return null;
        const denormalized = { ...selection };
        const w = this.displayWidth || this.interactionCanvas.width;
        const h = this.displayHeight || this.interactionCanvas.height;
        if (selection.type === 'rectangle') {
            denormalized.x = selection.x * w;
            denormalized.y = selection.y * h;
            denormalized.width = selection.width * w;
            denormalized.height = selection.height * h;
        } else if (selection.type === 'polygon') {
            denormalized.points = selection.points.map(p => this.fromNormalized(p));
        }
        return denormalized;
    }
    
    handleMouseDown(e) {
        const pos = this.getMousePos(e);
        
        // Polygon vertex dragging
        if (this.selectionMode === 'edit-polygon' && this.currentSelection && this.currentSelection.type === 'polygon') {
            // Check if clicking near a vertex
            for (let i = 0; i < this.currentSelection.points.length; i++) {
                const pt = this.currentSelection.points[i];
                const dist = this.distance(pos, pt);
                if (dist < MapPrinter.VERTEX_HIT_RADIUS) {
                    this.editingVertexIndex = i;
                    this.isDrawing = true;
                    this.draggedVertex = true;
                    return;
                }
            }
        }

        // Rectangle edit: detect corner hit or interior drag when editing an existing rectangle
        if (this.selectionMode === 'rectangle' && this.currentSelection && this.editingSelectionIndex !== null) {
            const r = this.currentSelection;
            const corners = [
                { x: r.x, y: r.y },
                { x: r.x + r.width, y: r.y },
                { x: r.x + r.width, y: r.y + r.height },
                { x: r.x, y: r.y + r.height }
            ];
            for (let i = 0; i < corners.length; i++) {
                const c = corners[i];
                const dist = this.distance(pos, c);
                if (dist < MapPrinter.VERTEX_HIT_RADIUS) {
                    this.resizingCorner = i;
                    this.isDrawing = true;
                    return;
                }
            }
            // Check interior for move
            if (pos.x >= r.x && pos.x <= r.x + r.width && pos.y >= r.y && pos.y <= r.y + r.height) {
                this.movingRect = true;
                this.isDrawing = true;
                this.dragOffset.x = pos.x - r.x;
                this.dragOffset.y = pos.y - r.y;
                return;
            }
        }

        if (this.selectionMode === 'calibrate') {
            this.isDrawing = true;
            this.calibrationLine = { start: pos, end: pos };
        } else if (this.selectionMode === 'rectangle') {
            this.isDrawing = true;
            this.startX = pos.x;
            this.startY = pos.y;
        } else if (this.selectionMode === 'polygon') {
            this.polygonPoints.push(pos);
            this.redrawCurrentSelection();
        }
    }
    
    handleMouseMove(e) {
        const pos = this.getMousePos(e);
        
        // Update coordinates display
        document.getElementById('coordX').textContent = Math.round(pos.x);
        document.getElementById('coordY').textContent = Math.round(pos.y);
        
        if (this.selectionMode === 'edit-polygon' && this.isDrawing && this.draggedVertex && this.editingVertexIndex !== null) {
            // Update vertex position
            this.currentSelection.points[this.editingVertexIndex] = { x: pos.x, y: pos.y };
            this.redrawCurrentSelection();
        } else if (this.selectionMode === 'edit-polygon' && this.currentSelection && this.currentSelection.type === 'polygon') {
            // Check if hovering over a vertex to change cursor
            let hovering = false;
            for (let i = 0; i < this.currentSelection.points.length; i++) {
                const pt = this.currentSelection.points[i];
                const dist = this.distance(pos, pt);
                if (dist < MapPrinter.VERTEX_HIT_RADIUS) {
                    this.interactionCanvas.style.cursor = 'grab';
                    hovering = true;
                    break;
                }
            }
            if (!hovering) {
                this.interactionCanvas.style.cursor = 'crosshair';
            }
        } else if (this.selectionMode === 'calibrate' && this.isDrawing) {
            this.calibrationLine.end = pos;
            this.redrawCalibrationLine();
        } else if (this.selectionMode === 'rectangle' && this.isDrawing) {
            // If resizing an existing rectangle
            if (this.resizingCorner !== null && this.currentSelection) {
                const r = this.currentSelection;
                let x = r.x, y = r.y, w = r.width, h = r.height;
                switch (this.resizingCorner) {
                    case 0: // top-left
                        x = pos.x;
                        y = pos.y;
                        w = (r.x + r.width) - pos.x;
                        h = (r.y + r.height) - pos.y;
                        break;
                    case 1: // top-right
                        y = pos.y;
                        w = pos.x - r.x;
                        h = (r.y + r.height) - pos.y;
                        break;
                    case 2: // bottom-right
                        w = pos.x - r.x;
                        h = pos.y - r.y;
                        break;
                    case 3: // bottom-left
                        x = pos.x;
                        w = (r.x + r.width) - pos.x;
                        h = pos.y - r.y;
                        break;
                }
                // Normalize width/height and x/y
                if (w < 0) { x += w; w = Math.abs(w); this.resizingCorner = (this.resizingCorner + 1) % 4; }
                if (h < 0) { y += h; h = Math.abs(h); this.resizingCorner = (this.resizingCorner + 2) % 4; }
                this.currentSelection.x = x;
                this.currentSelection.y = y;
                this.currentSelection.width = w;
                this.currentSelection.height = h;
                this.redrawCurrentSelection();
            } else if (this.movingRect && this.currentSelection) {
                // Move rectangle
                this.currentSelection.x = pos.x - this.dragOffset.x;
                this.currentSelection.y = pos.y - this.dragOffset.y;
                this.redrawCurrentSelection();
            } else {
                this.currentSelection = {
                    type: 'rectangle',
                    x: Math.min(this.startX, pos.x),
                    y: Math.min(this.startY, pos.y),
                    width: Math.abs(pos.x - this.startX),
                    height: Math.abs(pos.y - this.startY)
                };
                this.redrawCurrentSelection();
            }
        } else if (this.selectionMode === 'polygon' && this.polygonPoints.length > 0) {
            this.redrawCurrentSelection(pos);
        }
    }
    
    handleMouseUp(e) {
        if (this.selectionMode === 'edit-polygon' && this.draggedVertex) {
            this.isDrawing = false;
            this.draggedVertex = false;
            this.editingVertexIndex = null;
        } else if (this.selectionMode === 'calibrate' && this.isDrawing) {
            this.isDrawing = false;
            this.finishCalibration();
        } else if (this.selectionMode === 'rectangle' && this.isDrawing) {
            // Finalize rectangle drawing or editing
            this.isDrawing = false;
            if (this.editingSelectionIndex !== undefined && this.editingSelectionIndex !== null) {
                // We were editing an existing rectangle — clear transient flags but keep currentSelection
                this.resizingCorner = null;
                this.movingRect = false;
                this.dragOffset = { x: 0, y: 0 };
                // Redraw saved selections and current overlay
                this.redrawSelections();
                this.redrawCurrentSelection();
            } else {
                // Creating a new rectangle selection — add it
                if (this.currentSelection) {
                    this.addSelection();
                }
            }
        }
    }
    
    handleDoubleClick(e) {
        if (this.selectionMode === 'polygon' && this.polygonPoints.length >= 3) {
            this.currentSelection = {
                type: 'polygon',
                points: [...this.polygonPoints]
            };
            this.polygonPoints = [];
            // Auto-add polygon selection on double-click (consistent with rectangle behavior)
            this.addSelection();
        }
    }
    
    // Calibration methods
    startCalibration() {
        this.selectionMode = 'calibrate';
        this.calibrationLine = null;
        document.body.classList.add('calibration-active');
        this.interactionCanvas.style.cursor = 'crosshair';
        this.showStatus('Draw a line on the map (e.g., along a grid line or known distance)', 'success');
        this.redrawCalibrationLine();
    }
    
    redrawCalibrationLine() {
        const w = this.displayWidth || this.interactionCanvas.width;
        const h = this.displayHeight || this.interactionCanvas.height;
        this.intCtx.clearRect(0, 0, w, h);
        
        if (this.calibrationLine) {
            const { start, end } = this.calibrationLine;
            
            // Draw the line
            this.intCtx.beginPath();
            this.intCtx.moveTo(start.x, start.y);
            this.intCtx.lineTo(end.x, end.y);
            this.intCtx.strokeStyle = MapPrinter.COLORS.calibration;
            this.intCtx.lineWidth = 2;
            this.intCtx.setLineDash([]);
            this.intCtx.stroke();
            
            // Draw perpendicular tick marks at endpoints
            this.drawCalibrationTicks(start, end, MapPrinter.TICK_SIZE);
            
            // Draw length label
            const length = this.distance(start, end);
            const midX = (start.x + end.x) / 2;
            const midY = (start.y + end.y) / 2;
            
            this.intCtx.fillStyle = MapPrinter.COLORS.calibration;
            this.intCtx.font = 'bold 14px sans-serif';
            this.intCtx.fillText(`${length.toFixed(1)}px`, midX + 10, midY - 10);
        }
    }

    // Draw perpendicular tick marks at calibration line endpoints
    drawCalibrationTicks(start, end, tickSize, ctx = this.intCtx, lineWidth = 2) {
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        const perpAngle = angle + Math.PI / 2;
        
        ctx.strokeStyle = MapPrinter.COLORS.calibration;
        ctx.lineWidth = lineWidth;
        
        // Tick at start point
        ctx.beginPath();
        ctx.moveTo(
            start.x - tickSize * Math.cos(perpAngle),
            start.y - tickSize * Math.sin(perpAngle)
        );
        ctx.lineTo(
            start.x + tickSize * Math.cos(perpAngle),
            start.y + tickSize * Math.sin(perpAngle)
        );
        ctx.stroke();
        
        // Tick at end point
        ctx.beginPath();
        ctx.moveTo(
            end.x - tickSize * Math.cos(perpAngle),
            end.y - tickSize * Math.sin(perpAngle)
        );
        ctx.lineTo(
            end.x + tickSize * Math.cos(perpAngle),
            end.y + tickSize * Math.sin(perpAngle)
        );
        ctx.stroke();
    }
    
    finishCalibration() {
        if (!this.calibrationLine) return;
        
        const { start, end } = this.calibrationLine;
        const lengthPx = this.distance(start, end);
        
        if (lengthPx < 10) {
            this.showStatus('Line too short. Please draw a longer reference line.', 'error');
            return;
        }
        
        document.getElementById('calibrationPixels').value = lengthPx.toFixed(1);
        document.getElementById('calibrationInfo').style.display = 'block';
        document.body.classList.remove('calibration-active');
        
        // Create zoom view
        this.createCalibrationZoom();
        
        // Reset to rectangle mode
        this.selectionMode = 'rectangle';
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        document.querySelector('.tab[data-tab="rectangle"]').classList.add('active');
        
        this.updateCalibration();
        this.showStatus('Calibration line set! Adjust the inches value if needed.', 'success');
        this.saveWorkspace();
    }
    
    createCalibrationZoom() {
        if (!this.calibrationLine) return;
        
        const { start, end } = this.calibrationLine;
        const zoomCanvas = document.getElementById('zoomCanvas');
        const zoomLevel = MapPrinter.ZOOM_LEVEL;
        
        // Calculate bounds for zoom area (center on calibration line)
        const centerX = (start.x + end.x) / 2;
        const centerY = (start.y + end.y) / 2;
        const lineLength = this.distance(start, end);
        
        // Make zoom window square and a bit larger than the line
        const padding = lineLength * 0.5;
        const zoomSize = lineLength + padding;
        
        // Source rectangle (what we're zooming from) - square
        const srcX = centerX - zoomSize / 2;
        const srcY = centerY - zoomSize / 2;
        
        // Set zoom canvas size as square
        zoomCanvas.width = zoomSize * zoomLevel;
        zoomCanvas.height = zoomSize * zoomLevel;
        
        const ctx = zoomCanvas.getContext('2d');
        
        // Convert CSS/display coordinates to source image natural pixels
        const sx = this.naturalScaleX || (this.mapImg.naturalWidth / this.displayWidth);
        const sy = this.naturalScaleY || (this.mapImg.naturalHeight / this.displayHeight);
        const srcXNat = srcX * sx;
        const srcYNat = srcY * sy;
        const zoomSizeNatX = zoomSize * sx;
        const zoomSizeNatY = zoomSize * sy;

        // Draw the zoomed portion of the map using natural image coordinates
        ctx.drawImage(
            this.mapImg,
            srcXNat, srcYNat, zoomSizeNatX, zoomSizeNatY,
            0, 0, zoomCanvas.width, zoomCanvas.height
        );
        
        // Draw semi-transparent overlay
        ctx.fillStyle = 'rgba(26, 26, 46, 0.3)';
        ctx.fillRect(0, 0, zoomCanvas.width, zoomCanvas.height);
        
        // Draw the calibration line (zoomed)
        const scaledStartX = (start.x - srcX) * zoomLevel;
        const scaledStartY = (start.y - srcY) * zoomLevel;
        const scaledEndX = (end.x - srcX) * zoomLevel;
        const scaledEndY = (end.y - srcY) * zoomLevel;
        
        ctx.beginPath();
        ctx.moveTo(scaledStartX, scaledStartY);
        ctx.lineTo(scaledEndX, scaledEndY);
        ctx.strokeStyle = MapPrinter.COLORS.calibration;
        ctx.lineWidth = 4;
        ctx.setLineDash([]);
        ctx.stroke();
        
        // Draw perpendicular tick marks at endpoints (scaled for zoom)
        const scaledStart = { x: scaledStartX, y: scaledStartY };
        const scaledEnd = { x: scaledEndX, y: scaledEndY };
        this.drawCalibrationTicks(scaledStart, scaledEnd, 25, ctx, 4);
        
        // Draw zoom label
        ctx.fillStyle = MapPrinter.COLORS.calibration;
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('300% Zoom - Verify Calibration', zoomCanvas.width / 2, 25);
        
        // Show the zoom canvas and endpoint controls
        zoomCanvas.style.display = 'block';
        document.getElementById('endpointAdjust').style.display = 'block';
        
        // Populate endpoint inputs
        document.getElementById('startX').value = Math.round(start.x);
        document.getElementById('startY').value = Math.round(start.y);
        document.getElementById('endX').value = Math.round(end.x);
        document.getElementById('endY').value = Math.round(end.y);
    }
    
    updateEndpoints() {
        if (!this.calibrationLine) return;
        
        const startX = parseFloat(document.getElementById('startX').value);
        const startY = parseFloat(document.getElementById('startY').value);
        const endX = parseFloat(document.getElementById('endX').value);
        const endY = parseFloat(document.getElementById('endY').value);
        
        if (!isNaN(startX) && !isNaN(startY) && !isNaN(endX) && !isNaN(endY)) {
            this.calibrationLine.start = { x: startX, y: startY };
            this.calibrationLine.end = { x: endX, y: endY };
            
            // Update pixel length
            const lengthPx = this.distance(this.calibrationLine.start, this.calibrationLine.end);
            document.getElementById('calibrationPixels').value = lengthPx.toFixed(1);
            
            // Redraw calibration line and zoom
            this.redrawCalibrationLine();
            this.createCalibrationZoom();
            this.updateCalibration();
            this.saveWorkspace();
        }
    }
    
    updateCalibration() {
        const pixels = parseFloat(document.getElementById('calibrationPixels').value) || 0;
        const inches = parseFloat(document.getElementById('calibrationInches').value) || 1;
        
        if (pixels > 0 && inches > 0) {
            this.pixelsPerInch = pixels / inches;
            this.updateScaleInfo();
            this.checkAllSelectionsFit();
        }
    }
    
    updateScaleInfo() {
        if (this.pixelsPerInch) {
            document.getElementById('scaleInfo').textContent = `${this.pixelsPerInch.toFixed(1)}px = 1 inch`;
            document.getElementById('ppiInfo').textContent = this.pixelsPerInch.toFixed(1);
        } else {
            document.getElementById('scaleInfo').textContent = 'Not calibrated - draw a reference line';
            document.getElementById('ppiInfo').textContent = '--';
        }
    }
    
    redrawCurrentSelection(mousePos = null) {
        const w = this.displayWidth || this.interactionCanvas.width;
        const h = this.displayHeight || this.interactionCanvas.height;
        this.intCtx.clearRect(0, 0, w, h);
        
        // Redraw calibration line if it exists
        if (this.calibrationLine && this.selectionMode !== 'calibrate') {
            const { start, end } = this.calibrationLine;
            this.intCtx.beginPath();
            this.intCtx.moveTo(start.x, start.y);
            this.intCtx.lineTo(end.x, end.y);
            this.intCtx.strokeStyle = 'rgba(0, 255, 0, 0.5)';
            this.intCtx.lineWidth = 2;
            this.intCtx.setLineDash([5, 5]);
            this.intCtx.stroke();
        }
        
        if (this.selectionMode === 'rectangle' && this.currentSelection) {
            this.intCtx.strokeStyle = '#e94560';
            this.intCtx.lineWidth = 3;
            this.intCtx.setLineDash([10, 5]);
            this.intCtx.strokeRect(
                this.currentSelection.x,
                this.currentSelection.y,
                this.currentSelection.width,
                this.currentSelection.height
            );
            
            // Draw fill with transparency
            this.intCtx.fillStyle = 'rgba(233, 69, 96, 0.2)';
            this.intCtx.fillRect(
                this.currentSelection.x,
                this.currentSelection.y,
                this.currentSelection.width,
                this.currentSelection.height
            );
            
            // Show dimensions in inches if calibrated
            if (this.pixelsPerInch) {
                const widthIn = this.currentSelection.width / this.pixelsPerInch;
                const heightIn = this.currentSelection.height / this.pixelsPerInch;
                this.intCtx.fillStyle = '#e94560';
                this.intCtx.font = 'bold 14px sans-serif';
                this.intCtx.setLineDash([]);
                this.intCtx.fillText(
                    `${widthIn.toFixed(1)}" × ${heightIn.toFixed(1)}"`,
                    this.currentSelection.x + 5,
                    this.currentSelection.y + this.currentSelection.height + 20
                );
            }

            // If editing an existing selection, draw corner handles to indicate interactivity
            if (this.editingSelectionIndex !== null) {
                const r = this.currentSelection;
                const corners = [
                    { x: r.x, y: r.y },
                    { x: r.x + r.width, y: r.y },
                    { x: r.x + r.width, y: r.y + r.height },
                    { x: r.x, y: r.y + r.height }
                ];
                corners.forEach((c, idx) => {
                    this.intCtx.beginPath();
                    this.intCtx.arc(c.x, c.y, MapPrinter.HANDLE_RADIUS, 0, Math.PI * 2);
                    this.intCtx.fillStyle = (this.resizingCorner === idx) ? MapPrinter.COLORS.handleActive : MapPrinter.COLORS.handle;
                    this.intCtx.fill();
                    this.intCtx.lineWidth = 2;
                    this.intCtx.strokeStyle = '#000';
                    this.intCtx.stroke();
                });
            }
        } else if (this.selectionMode === 'polygon' || this.selectionMode === 'edit-polygon') {
            // Draw polygon points and lines for in-progress polygon
            if (this.selectionMode === 'polygon' && this.polygonPoints.length > 0) {
                this.intCtx.beginPath();
                this.intCtx.moveTo(this.polygonPoints[0].x, this.polygonPoints[0].y);

                for (let i = 1; i < this.polygonPoints.length; i++) {
                    this.intCtx.lineTo(this.polygonPoints[i].x, this.polygonPoints[i].y);
                }

                if (mousePos) {
                    this.intCtx.lineTo(mousePos.x, mousePos.y);
                }

                this.intCtx.strokeStyle = '#e94560';
                this.intCtx.lineWidth = 3;
                this.intCtx.setLineDash([10, 5]);
                this.intCtx.stroke();

                // Draw points
                this.polygonPoints.forEach(point => {
                    this.intCtx.beginPath();
                    this.intCtx.arc(point.x, point.y, 6, 0, Math.PI * 2);
                    this.intCtx.fillStyle = '#e94560';
                    this.intCtx.fill();
                });
            }

            // Draw completed polygon or polygon being edited
            if (this.currentSelection && this.currentSelection.type === 'polygon') {
                this.drawPolygon(this.intCtx, this.currentSelection.points, 'rgba(233, 69, 96, 0.3)', '#e94560', 3);

                // If in edit mode, draw draggable vertex handles
                if (this.selectionMode === 'edit-polygon') {
                    this.currentSelection.points.forEach((point, idx) => {
                        this.intCtx.beginPath();
                        this.intCtx.arc(point.x, point.y, 8, 0, Math.PI * 2);
                        this.intCtx.fillStyle = (this.editingVertexIndex === idx) ? '#ffea00' : '#00ff00';
                        this.intCtx.fill();
                        this.intCtx.strokeStyle = '#000';
                        this.intCtx.lineWidth = 2;
                        this.intCtx.stroke();
                    });
                }
            }
        }
    }
    
    drawPolygon(ctx, points, fillColor, strokeColor, lineWidth) {
        if (points.length < 3) return;
        
        ctx.beginPath();
        ctx.moveTo(points[0].x, points[0].y);
        
        for (let i = 1; i < points.length; i++) {
            ctx.lineTo(points[i].x, points[i].y);
        }
        
        ctx.closePath();
        
        if (fillColor) {
            ctx.fillStyle = fillColor;
            ctx.fill();
        }
        
        if (strokeColor) {
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = lineWidth;
            ctx.setLineDash([]);
            ctx.stroke();
        }
    }
    
    redrawSelections() {
        const w = this.displayWidth || this.selectionCanvas.width;
        const h = this.displayHeight || this.selectionCanvas.height;
        this.selCtx.clearRect(0, 0, w, h);
        
        const colors = ['#3498db', '#2ecc71', '#f39c12', '#9b59b6', '#1abc9c', '#e74c3c'];
        
        this.selections.forEach((sel, index) => {
            const color = colors[index % colors.length];
            
            // Denormalize for drawing (convert from 0-1 to current canvas pixels)
            const drawSel = sel.isNormalized ? this.denormalizeSelection(sel) : sel;
            
            if (drawSel.type === 'rectangle') {
                this.selCtx.strokeStyle = color;
                this.selCtx.lineWidth = 3;
                this.selCtx.setLineDash([]);
                this.selCtx.strokeRect(drawSel.x, drawSel.y, drawSel.width, drawSel.height);
                
                this.selCtx.fillStyle = color + '33'; // Add transparency
                this.selCtx.fillRect(drawSel.x, drawSel.y, drawSel.width, drawSel.height);
                
                // Draw label
                this.selCtx.fillStyle = color;
                this.selCtx.font = 'bold 16px sans-serif';
                this.selCtx.fillText(sel.name || `Selection ${index + 1}`, drawSel.x + 5, drawSel.y + 20);
            } else if (drawSel.type === 'polygon') {
                this.drawPolygon(this.selCtx, drawSel.points, color + '33', color, 3);
                
                // Draw label at centroid
                const centroid = this.getPolygonCentroid(drawSel.points);
                this.selCtx.fillStyle = color;
                this.selCtx.font = 'bold 16px sans-serif';
                this.selCtx.fillText(sel.name || `Selection ${index + 1}`, centroid.x, centroid.y);
            }
        });
    }
    
    getPolygonCentroid(points) {
        let x = 0, y = 0;
        points.forEach(p => {
            x += p.x;
            y += p.y;
        });
        return { x: x / points.length, y: y / points.length };
    }
    
    getPolygonBounds(points) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        points.forEach(p => {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
        });
        return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    }
    
    getPageDimensions() {
        const pageSize = document.getElementById('pageSize').value;
        const orientation = document.getElementById('orientation').value;
        const margin = parseFloat(document.getElementById('margin').value) || 0.5;
        
        const pageSizes = {
            letter: { width: 8.5, height: 11 },
            legal: { width: 8.5, height: 14 },
            tabloid: { width: 11, height: 17 },
            a4: { width: 8.27, height: 11.69 }
        };
        
        let pageWidth = pageSizes[pageSize].width;
        let pageHeight = pageSizes[pageSize].height;
        
        if (orientation === 'landscape') {
            [pageWidth, pageHeight] = [pageHeight, pageWidth];
        }
        
        return {
            pageWidth,
            pageHeight,
            printableWidth: pageWidth - 2 * margin,
            printableHeight: pageHeight - 2 * margin,
            margin
        };
    }
    
    checkSelectionFit(selection) {
        if (!this.pixelsPerInch) {
            return { fits: false, message: 'Not calibrated', needsCalibration: true };
        }
        
        const { printableWidth, printableHeight } = this.getPageDimensions();
        
        // Denormalize if needed to get pixel dimensions
        const pixelSel = selection.isNormalized ? this.denormalizeSelection(selection) : selection;
        
        let bounds;
        if (pixelSel.type === 'rectangle') {
            bounds = { width: pixelSel.width, height: pixelSel.height };
        } else {
            const b = this.getPolygonBounds(pixelSel.points);
            bounds = { width: b.width, height: b.height };
        }
        
        // Convert to inches
        const widthInches = bounds.width / this.pixelsPerInch;
        const heightInches = bounds.height / this.pixelsPerInch;
        
        // Check if fits in portrait orientation
        const fitsNormal = widthInches <= printableWidth && heightInches <= printableHeight;
        
        // Check if fits when rotated 90 degrees
        const fitsRotated = heightInches <= printableWidth && widthInches <= printableHeight;
        
        if (fitsNormal) {
            return { 
                fits: true, 
                rotated: false,
                widthInches, 
                heightInches,
                message: `✓ Fits: ${widthInches.toFixed(1)}" × ${heightInches.toFixed(1)}"`
            };
        } else if (fitsRotated) {
            return { 
                fits: true, 
                rotated: true,
                widthInches, 
                heightInches,
                message: `✓ Fits rotated: ${widthInches.toFixed(1)}" × ${heightInches.toFixed(1)}"`
            };
        } else {
            // Calculate how much it exceeds
            const overflowW = Math.max(0, widthInches - printableWidth);
            const overflowH = Math.max(0, heightInches - printableHeight);
            const overflowWR = Math.max(0, heightInches - printableWidth);
            const overflowHR = Math.max(0, widthInches - printableHeight);
            
            return { 
                fits: false, 
                widthInches, 
                heightInches,
                overflow: { normal: { w: overflowW, h: overflowH }, rotated: { w: overflowWR, h: overflowHR } },
                message: `✗ Too large: ${widthInches.toFixed(1)}" × ${heightInches.toFixed(1)}" (max: ${printableWidth.toFixed(1)}" × ${printableHeight.toFixed(1)}")`
            };
        }
    }
    
    checkAllSelectionsFit() {
        const warningsDiv = document.getElementById('fitWarnings');
        
        if (this.selections.length === 0) {
            warningsDiv.innerHTML = '';
            return;
        }
        
        if (!this.pixelsPerInch) {
            warningsDiv.innerHTML = `
                <div class="fit-warning">
                    ⚠️ Please calibrate the scale first to check if selections fit on the page.
                </div>
            `;
            return;
        }
        
        let html = '';
        this.selections.forEach((sel, index) => {
            const result = this.checkSelectionFit(sel);
            const name = sel.name || `Selection ${index + 1}`;
            
            if (result.fits) {
                const rotateNote = result.rotated ? ' (will be rotated)' : '';
                html += `<div class="fit-warning fit-ok">${name}: ${result.message}${rotateNote}</div>`;
            } else {
                html += `<div class="fit-warning fit-error">${name}: ${result.message}</div>`;
            }
        });
        
        warningsDiv.innerHTML = html;
    }
    
    updateSelectionList() {
        const list = document.getElementById('selectionList');
        
        if (this.selections.length === 0) {
            list.innerHTML = '<p style="color: #666; font-size: 12px; text-align: center;">No selections yet</p>';
            return;
        }
        
        list.innerHTML = this.selections.map((sel, index) => `
            <div class="selection-item">
                <span class="name">#${index + 1}</span>
                <input type="text" value="${sel.name || ''}" placeholder="Name..." 
                    onchange="mapPrinter.renameSelection(${index}, this.value)">
                <button class="edit-btn" onclick="mapPrinter.editSelection(${index})" style="background: #4a7c59; color: white; width: 24px; height: 24px; padding: 0; border: none; border-radius: 3px; cursor: pointer; font-size: 12px; line-height: 1; margin-right: 5px;">✎</button>
                <button class="delete-btn" onclick="mapPrinter.deleteSelection(${index})">×</button>
            </div>
        `).join('');
        
        this.checkAllSelectionsFit();
    }
    
    addSelection() {
        if (!this.currentSelection) {
            this.showStatus('Please make a selection first', 'error');
            return;
        }
        
        // Normalize coordinates before storing
        const normalized = this.normalizeSelection(this.currentSelection);
        normalized.name = `Room ${this.selections.length + 1}`;
        normalized.isNormalized = true; // Flag for backward compatibility
        
        this.selections.push(normalized);
        this.currentSelection = null;
        this.polygonPoints = [];
        
        this.updateAllUI();
        this.showStatus(`Selection added (${this.selections.length} total)`, 'success');
        this.saveWorkspace();
    }
    
    deleteSelection(index) {
        this.selections.splice(index, 1);
        this.updateAllUI();
        this.saveWorkspace();
    }
    
    editSelection(index) {
        const selection = this.selections[index];
        if (!selection) return;
        
        // Load the selection as the current selection for editing
        // Denormalize if needed so we work in pixel space during editing
        const denormalized = selection.isNormalized ? this.denormalizeSelection(selection) : selection;
        this.currentSelection = JSON.parse(JSON.stringify(denormalized));
        this.editingSelectionIndex = index;
        
        // Switch to rectangle or polygon mode based on selection type
        if (selection.type === 'rectangle') {
            this.selectionMode = 'rectangle';
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelector('.tab[data-tab="rectangle"]').classList.add('active');
        } else if (selection.type === 'polygon') {
            this.selectionMode = 'edit-polygon';
            // Don't change tabs - keep polygon view but enable vertex dragging
        }
        
        // Toggle button visibility
        document.getElementById('addSelectionBtn').style.display = 'none';
        document.getElementById('updateSelectionBtn').style.display = 'block';
        
        // Redraw to show the selection being edited
        this.redrawCurrentSelection();
        this.showStatus(`Editing selection "${selection.name}". Drag vertices to adjust. Click "Update Selection" to save changes.`, 'success');
        // Persist that we're editing this selection so it survives reloads
        this.saveWorkspace();
    }
    
    updateCurrentSelection() {
        if (this.editingSelectionIndex !== null) {
            // Update existing selection
            if (!this.currentSelection) {
                this.showStatus('No selection to update', 'error');
                return;
            }
            
            // Normalize before saving
            const normalized = this.normalizeSelection(this.currentSelection);
            normalized.name = this.selections[this.editingSelectionIndex].name; // Preserve name
            normalized.isNormalized = true;
            this.selections[this.editingSelectionIndex] = normalized;
            this.editingSelectionIndex = null;
            this.currentSelection = null;
            
            // Toggle button visibility back
            document.getElementById('addSelectionBtn').style.display = 'block';
            document.getElementById('updateSelectionBtn').style.display = 'none';
            
            this.updateAllUI();
            this.showStatus('Selection updated', 'success');
            this.saveWorkspace();
        } else {
            // Create new selection
            this.addSelection();
        }
    }
    
    renameSelection(index, name) {
        this.selections[index].name = name;
        this.updateAllUI();
        this.saveWorkspace();
    }
    
    clearCurrentSelection() {
        this.currentSelection = null;
        this.polygonPoints = [];
        this.isDrawing = false;
        this.redrawCurrentSelection();
    }
    
    showStatus(message, type) {
        const status = document.getElementById('status');
        status.className = 'status ' + type;
        status.textContent = message;
        
        setTimeout(() => {
            status.className = 'status';
            status.textContent = '';
        }, 3000);
    }
    
    async generatePDF() {
        if (this.selections.length === 0) {
            this.showStatus('Please add at least one selection', 'error');
            return;
        }
        
        if (!this.pixelsPerInch) {
            this.showStatus('Please calibrate the scale first', 'error');
            return;
        }
        
        // Check if all selections fit
        let hasErrors = false;
        this.selections.forEach((sel, index) => {
            const result = this.checkSelectionFit(sel);
            if (!result.fits) {
                hasErrors = true;
            }
        });
        
        if (hasErrors) {
            if (!confirm('Some selections are too large to fit on the page at the current scale. Continue anyway? (They will be cropped)')) {
                return;
            }
        }
        
        const { jsPDF } = window.jspdf;
        
        // Get settings
        const { pageWidth, pageHeight, printableWidth, printableHeight, margin } = this.getPageDimensions();
        const orientation = document.getElementById('orientation').value;
        
        // Fixed scale from calibration
        const pxToInch = 1 / this.pixelsPerInch;
        
        // Create PDF
        const pdf = new jsPDF({
            orientation: orientation,
            unit: 'in',
            format: [pageWidth, pageHeight]
        });
        
        // Process each selection
        for (let i = 0; i < this.selections.length; i++) {
            if (i > 0) {
                pdf.addPage([pageWidth, pageHeight], orientation);
            }
            
            const selection = this.selections[i];
            const fitResult = this.checkSelectionFit(selection);
            
            // Denormalize selection to get pixel coordinates for rendering
            const pixelSel = selection.isNormalized ? this.denormalizeSelection(selection) : selection;
            
            // Get bounds
            let bounds;
            if (pixelSel.type === 'rectangle') {
                bounds = { x: pixelSel.x, y: pixelSel.y, width: pixelSel.width, height: pixelSel.height };
            } else {
                bounds = this.getPolygonBounds(pixelSel.points);
            }
            
            // Calculate output size using FIXED scale
            let outputWidthInches = bounds.width * pxToInch;
            let outputHeightInches = bounds.height * pxToInch;
            
            // Determine if we need to rotate
            let shouldRotate = fitResult.fits && fitResult.rotated;
            
            // Create a canvas for this selection
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            // Canvas resolution for good quality
            const dpi = MapPrinter.PDF_DPI;
            
            if (shouldRotate) {
                canvas.width = outputHeightInches * dpi;
                canvas.height = outputWidthInches * dpi;
            } else {
                canvas.width = outputWidthInches * dpi;
                canvas.height = outputHeightInches * dpi;
            }
            
            // Draw the map portion
            // Convert CSS/display bounds to natural image pixels for source region
            const sx = this.naturalScaleX || (this.mapImg.naturalWidth / this.displayWidth);
            const sy = this.naturalScaleY || (this.mapImg.naturalHeight / this.displayHeight);
            const srcXNat = bounds.x * sx;
            const srcYNat = bounds.y * sy;
            const srcWNat = bounds.width * sx;
            const srcHNat = bounds.height * sy;

            if (shouldRotate) {
                ctx.save();
                ctx.translate(canvas.width / 2, canvas.height / 2);
                ctx.rotate(-Math.PI / 2);
                ctx.drawImage(
                    this.mapImg,
                    srcXNat, srcYNat, srcWNat, srcHNat,
                    -canvas.height / 2, -canvas.width / 2, canvas.height, canvas.width
                );
                ctx.restore();
            } else {
                ctx.drawImage(
                    this.mapImg,
                    srcXNat, srcYNat, srcWNat, srcHNat,
                    0, 0, canvas.width, canvas.height
                );
            }
            
            // Apply polygon mask if needed (before fog)
            if (pixelSel.type === 'polygon') {
                const maskCanvas = document.createElement('canvas');
                maskCanvas.width = canvas.width;
                maskCanvas.height = canvas.height;
                const maskCtx = maskCanvas.getContext('2d');
                
                maskCtx.drawImage(canvas, 0, 0);
                maskCtx.globalCompositeOperation = 'destination-in';
                
                // Scale points to canvas (using pixel coordinates)
                const srcToDstScale = canvas.width / bounds.width;
                if (shouldRotate) {
                    // Handle rotation for polygon
                    maskCtx.beginPath();
                    const scaledPoints = pixelSel.points.map(p => ({
                        x: (p.y - bounds.y) * (canvas.width / bounds.height),
                        y: canvas.height - (p.x - bounds.x) * (canvas.height / bounds.width)
                    }));
                    maskCtx.moveTo(scaledPoints[0].x, scaledPoints[0].y);
                    for (let j = 1; j < scaledPoints.length; j++) {
                        maskCtx.lineTo(scaledPoints[j].x, scaledPoints[j].y);
                    }
                } else {
                    maskCtx.beginPath();
                    const scaledPoints = pixelSel.points.map(p => ({
                        x: (p.x - bounds.x) * srcToDstScale,
                        y: (p.y - bounds.y) * srcToDstScale
                    }));
                    maskCtx.moveTo(scaledPoints[0].x, scaledPoints[0].y);
                    for (let j = 1; j < scaledPoints.length; j++) {
                        maskCtx.lineTo(scaledPoints[j].x, scaledPoints[j].y);
                    }
                }
                maskCtx.closePath();
                maskCtx.fillStyle = 'white';
                maskCtx.fill();
                
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(maskCanvas, 0, 0);
            }
            
            // Calculate final dimensions for PDF
            let finalWidth, finalHeight;
            if (shouldRotate) {
                finalWidth = outputHeightInches;
                finalHeight = outputWidthInches;
            } else {
                finalWidth = outputWidthInches;
                finalHeight = outputHeightInches;
            }
            
            // Center on page
            const xOffset = margin + (printableWidth - Math.min(finalWidth, printableWidth)) / 2;
            const yOffset = margin + (printableHeight - Math.min(finalHeight, printableHeight)) / 2;
            
            // Clip to printable area if needed
            const clippedWidth = Math.min(finalWidth, printableWidth);
            const clippedHeight = Math.min(finalHeight, printableHeight);
            
            const imgData = canvas.toDataURL('image/png');
            pdf.addImage(imgData, 'PNG', xOffset, yOffset, clippedWidth, clippedHeight);
            
            // Add title and scale info
            pdf.setFontSize(10);
            pdf.setTextColor(100);
            const title = selection.name || `Selection ${i + 1}`;
            const scaleNote = `Scale: 1" = 1" (${this.pixelsPerInch.toFixed(1)}px)`;
            pdf.text(title, margin, margin - 0.15);
            pdf.text(scaleNote, pageWidth - margin, margin - 0.15, { align: 'right' });
        }
        
        // Save PDF
        pdf.save('map_rooms.pdf');
        this.showStatus(`PDF generated with ${this.selections.length} pages at consistent scale`, 'success');
    }
    
}

// Helper functions for global scope
function clearCurrentSelection() {
    mapPrinter.clearCurrentSelection();
}

function addSelection() {
    mapPrinter.addSelection();
}

function generatePDF() {
    mapPrinter.generatePDF();
}

function startCalibration() {
    mapPrinter.startCalibration();
}

// Initialize app
let mapPrinter;
document.addEventListener('DOMContentLoaded', () => {
    mapPrinter = new MapPrinter();
});
