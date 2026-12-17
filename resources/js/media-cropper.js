document.addEventListener('alpine:init', function () {
    Alpine.data('mediaCropper', function (config) {
        return {
            cropper: null,
            preset: 'custom',
            location: config.defaultLocation || '',
            locationLocked: config.locationLocked || false,
            breakpoints: ['mobile', 'tablet', 'desktop'],
            cropKey: '',
            label: '',
            format: config.defaultFormat,
            quality: 90,
            targetWidth: 0,
            targetHeight: 0,
            cropData: { x: 0, y: 0, width: 0, height: 0, rotate: 0, scaleX: 1, scaleY: 1 },
            aspectRatio: 'NaN',
            presets: config.presets,
            locations: config.locations || [],
            modalId: config.modalId || '',
            saving: false,
            _initAttempts: 0,
            _fitTimer: null,
            _userHasInteracted: false,
            guideLines: [],
            _cropBoxData: null,
            toolbarStyle: '',
            toolbarDragging: false,
            _toolbarDrag: null,

            // Editing an existing crop: its id (so save() replaces it in place
            // instead of creating a new one), its previously-saved geometry to
            // restore into Cropper once ready, and whether that restore had to
            // fall back because the source image no longer matches.
            editingCropId: config.editingCropId || null,
            _initialGeometry: config.initialGeometry || null,
            _geometryUnavailable: false,

            init: function () {
                if (this.editingCropId) {
                    // Editing: seed the sidebar with this crop's own prior
                    // settings rather than defaulting/guessing from a location.
                    this.cropKey = config.initialKey || '';
                    this.label = config.initialLabel || config.initialKey || '';
                    this.location = config.initialLocation || '';
                    // An empty stored list is a gap, not a deliberate choice:
                    // a crop serving no breakpoints is unreachable, and nothing
                    // else restores it, so editing one would re-save the empty
                    // list and make the emptied state permanent. Fall back to
                    // the all-three default when the list is empty as well as
                    // when it is absent.
                    this.breakpoints = config.initialBreakpoints && config.initialBreakpoints.length
                        ? config.initialBreakpoints.slice()
                        : ['mobile', 'tablet', 'desktop'];
                    this.format = config.initialFormat || this.format;
                    this.quality = config.initialQuality || this.quality;
                    this.targetWidth = config.initialTargetWidth || 0;
                    this.targetHeight = config.initialTargetHeight || 0;
                    this.preset = 'custom';
                    if (this.locationLocked && this.location) {
                        // A locked location is authoritative. If this crop was
                        // saved with a stale or mismatched key (e.g. via a path
                        // that bypassed the lock, like the standalone Media
                        // Library editor), re-derive the canonical key/label
                        // from the registry instead of perpetuating a key the
                        // front end's hardcoded lookup (e.g. "silo_image")
                        // would never match.
                        var loc = this.findRegisteredLocation();
                        if (loc) {
                            this.cropKey = loc.key;
                            this.label = loc.label;
                            // Guide lines are a purely visual overlay keyed
                            // off the preset, which selectPreset() normally
                            // sets - but editing always keeps preset
                            // "custom" (to preserve this crop's own saved
                            // format/quality/dimensions), so that never
                            // runs here. Pull just the guide lines from the
                            // location's default preset without touching
                            // anything else this crop already has saved.
                            if (loc.default_preset) {
                                for (var i = 0; i < this.presets.length; i++) {
                                    if (this.presets[i].key === loc.default_preset) {
                                        this.guideLines = this.presets[i].guide_lines || [];
                                        break;
                                    }
                                }
                            }
                        }
                    }
                    if (!this._initialGeometry) {
                        this._geometryUnavailable = true;
                    }
                } else if (this.location) {
                    // Pre-select the default location and its matching preset
                    this.selectLocation();
                }
                this._tryInit();
            },

            _tryInit: function () {
                var img = this.$refs.image;
                if (img && img.offsetParent !== null && typeof Cropper !== 'undefined') {
                    this.initCropper();
                    return;
                }
                if (this._initAttempts++ < 40) {
                    var self = this;
                    setTimeout(function () { self._tryInit(); }, 100);
                }
            },

            initCropper: function () {
                var img = this.$refs.image;
                if (!img || typeof Cropper === 'undefined') return;
                if (this.cropper) { this.cropper.destroy(); this.cropper = null; }
                var self = this;
                this.cropper = new Cropper(img, {
                    viewMode: 0,
                    autoCropArea: 0.8,
                    background: true,
                    guides: true,
                    center: true,
                    movable: true,
                    zoomable: true,
                    rotatable: true,
                    scalable: true,
                    minCanvasWidth: 0,
                    minCanvasHeight: 0,
                    ready: function () {
                        self._restoreGeometryOrFallback();
                        // Only auto-fit a fresh, blank crop box — never override a
                        // successfully restored/edited geometry with the default layout.
                        if (!self.editingCropId || !self._initialGeometry || self._geometryUnavailable) {
                            // selectPreset() may have run before the cropper existed
                            // (it's called synchronously from init() while the cropper
                            // is still being created asynchronously in _tryInit()), in
                            // which case its setAspectRatio()/_fitImageToCropHeight()
                            // call was a no-op. Re-apply it now that the cropper is
                            // actually ready so the crop box matches the selected preset.
                            if (self.preset !== 'custom' && self.targetWidth && self.targetHeight) {
                                var ratio = self.targetWidth / self.targetHeight;
                                self.cropper.setAspectRatio(ratio);
                                self._fitImageToCropHeight(ratio);
                                self.aspectRatio = '';
                            } else {
                                self.fitCanvasWithMargin();
                            }
                        }
                    },
                    cropstart: function () { self._userHasInteracted = true; },
                    cropend: function () { self.cropData = self.cropper.getData(true); self._cropBoxData = self.cropper.getCropBoxData(); },
                    crop: function () { self._cropBoxData = self.cropper.getCropBoxData(); },
                    zoom: function (_e) {
                        self._userHasInteracted = true;
                        // After Cropper recalculates boundaries on zoom, it clamps canvas.top >= 0
                        // when the canvas is smaller than the container (known Cropper.js bug).
                        // We restore the previous top so the user can drag the canvas above the container.
                        var prevCanvas = self.cropper ? self.cropper.getCanvasData() : null;
                        if (prevCanvas) {
                            var prevTop = prevCanvas.top;
                            setTimeout(function () {
                                if (!self.cropper) return;
                                var c = self.cropper.getCanvasData();
                                if (prevTop < 0 && c.top === 0) {
                                    self.cropper.setCanvasData({ top: prevTop });
                                }
                            }, 0);
                        }
                    },
                });
            },

            // Restore this crop's previously-saved rectangle into the freshly
            // initialized Cropper instance, or fall back to the default blank
            // crop box (today's behavior) when there's nothing to restore or
            // the source image no longer matches what the geometry was
            // computed against (e.g. the file was replaced at a different
            // resolution since this crop was last saved).
            _restoreGeometryOrFallback: function () {
                this.cropData = this.cropper.getData(true);
                this._cropBoxData = this.cropper.getCropBoxData();

                if (!this.editingCropId || !this._initialGeometry) {
                    return;
                }

                var g = this._initialGeometry;
                var natural = this.cropper.getImageData();

                if (
                    typeof g.source_width !== 'number' ||
                    typeof g.source_height !== 'number' ||
                    g.source_width !== natural.naturalWidth ||
                    g.source_height !== natural.naturalHeight
                ) {
                    this._geometryUnavailable = true;
                    return;
                }

                this.cropper.setData({
                    x: g.x, y: g.y, width: g.width, height: g.height,
                    rotate: g.rotate, scaleX: g.scaleX, scaleY: g.scaleY,
                });
                this.cropData = this.cropper.getData(true);
                this._cropBoxData = this.cropper.getCropBoxData();
            },

            // Shrinks the image very slightly within the container (leaving only a
            // thin margin per side — the image still reads as filling the screen)
            // and expands the crop box to fill the full container, so there's
            // always a bit of free space around the image for the crop box to be
            // dragged past its edges (adding whitespace) without first zooming out
            // manually.
            fitCanvasWithMargin: function () {
                if (!this.cropper) return;

                var contData = this.cropper.getContainerData();
                var imgData = this.cropper.getImageData();
                if (!contData.width || !contData.height || !imgData.naturalWidth || !imgData.naturalHeight) return;

                // Shrink the image to a fraction of the container so the crop box
                // (sized to the full container) has room to move past every edge.
                var margin = 0.98;
                var imgRatio = imgData.naturalWidth / imgData.naturalHeight;
                var canvasH = contData.height * margin;
                var canvasW = canvasH * imgRatio;
                if (canvasW > contData.width * margin) {
                    canvasW = contData.width * margin;
                    canvasH = canvasW / imgRatio;
                }
                var canvasLeft = (contData.width - canvasW) / 2;
                var canvasTop = (contData.height - canvasH) / 2;

                this.cropper.setCanvasData({
                    left: canvasLeft,
                    top: canvasTop,
                    width: canvasW,
                    height: canvasH,
                });

                this.cropper.setCropBoxData({
                    left: 0,
                    top: 0,
                    width: contData.width,
                    height: contData.height,
                });

                this.cropData = this.cropper.getData(true);
                this._cropBoxData = this.cropper.getCropBoxData();
            },

            // Find the registered location a (possibly per-record) location value
            // was derived from. Prefer an exact registry hit. A locked location
            // may instead be a per-record key (e.g. "silo_image_123") that the
            // registry never registers verbatim, so fall back to the longest
            // registered key it starts with ("<key>_").
            findRegisteredLocation: function () {
                if (!this.location) return null;
                for (var i = 0; i < this.locations.length; i++) {
                    if (this.locations[i].key === this.location) return this.locations[i];
                }
                var loc = null;
                if (this.locationLocked) {
                    for (var j = 0; j < this.locations.length; j++) {
                        var k = this.locations[j].key;
                        if (this.location.indexOf(k + '_') === 0 && (!loc || k.length > loc.key.length)) {
                            loc = this.locations[j];
                        }
                    }
                }
                return loc;
            },

            // Human-readable label for the locked Location display — e.g. "Silo
            // Image" rather than the raw per-record key "silo_image_123", since
            // which registered slot it's for is all that's meaningful to show.
            lockedLocationLabel: function () {
                var loc = this.findRegisteredLocation();
                return loc ? loc.label : this.location;
            },

            selectLocation: function () {
                if (!this.location) {
                    // Cleared to "None" — reset key so user must enter custom
                    this.cropKey = '';
                    return;
                }
                // Find matching location for label and default_preset — this only
                // drives the crop key/preset defaults, never the (locked)
                // location value itself.
                var loc = this.findRegisteredLocation();
                if (loc) {
                    this.cropKey = loc.key;
                    this.label = loc.label;
                    // Auto-select the default preset if one is defined
                    if (loc.default_preset) {
                        this.preset = loc.default_preset;
                        this.selectPreset();
                    }
                }
            },

            selectPreset: function () {
                if (this.preset === 'custom') {
                    this.guideLines = [];
                    return;
                }
                var p = null;
                for (var i = 0; i < this.presets.length; i++) {
                    if (this.presets[i].key === this.preset) { p = this.presets[i]; break; }
                }
                if (!p) return;
                // Only override cropKey/label when there's no location selected
                // (location already set these; preset just updates dimensions/format/quality)
                if (!this.location) {
                    this.cropKey = p.key;
                    this.label = p.label;
                }
                this.format = p.format;
                this.quality = p.quality;
                this.targetWidth = p.width;
                this.targetHeight = p.height;
                this.guideLines = p.guide_lines || [];
                if (this.cropper && p.width && p.height) {
                    this.cropper.setAspectRatio(p.width / p.height);
                    this._fitImageToCropHeight(p.width / p.height);
                    this.aspectRatio = '';
                }
            },

            _fitImageToCropHeight: function (aspectRatio) {
                var self = this;
                if (self._userHasInteracted) return;
                if (self._fitTimer) { clearTimeout(self._fitTimer); }
                self._fitTimer = setTimeout(function () {
                    self._fitTimer = null;
                    if (!self.cropper || self._userHasInteracted) return;
                    var imgData = self.cropper.getImageData();
                    var contData = self.cropper.getContainerData();

                    // Shrink the canvas very slightly (rather than filling the
                    // container exactly) so there's always a thin margin of free
                    // screen space around the image — the image still reads as
                    // filling the screen, but the crop box has a bit of room to be
                    // dragged past its edges to add whitespace. Otherwise, once the
                    // canvas fills the container with zero margin, there's no room
                    // left to drag the crop box further. Always derived from natural
                    // dimensions so repeated calls are idempotent.
                    var margin = 0.98;
                    var imgRatio = imgData.naturalWidth / imgData.naturalHeight;
                    var canvasH = contData.height * margin;
                    var canvasW = canvasH * imgRatio;
                    if (canvasW > contData.width * margin) {
                        canvasW = contData.width * margin;
                        canvasH = canvasW / imgRatio;
                    }
                    var canvasLeft = (contData.width - canvasW) / 2;
                    var canvasTop = (contData.height - canvasH) / 2;

                    self.cropper.setCanvasData({
                        left: canvasLeft,
                        top: canvasTop,
                        width: canvasW,
                        height: canvasH,
                    });

                    // Fit the crop box to the canvas at the preset aspect ratio,
                    // centered within the container so there's margin to drag past
                    // every edge, not just the ones the aspect ratio already clips.
                    var cropW = canvasW;
                    var cropH = canvasH;
                    if (aspectRatio) {
                        if (cropW / cropH > aspectRatio) {
                            cropW = cropH * aspectRatio;
                        } else {
                            cropH = cropW / aspectRatio;
                        }
                    }
                    self.cropper.setCropBoxData({
                        left: (contData.width - cropW) / 2,
                        top: (contData.height - cropH) / 2,
                        width: cropW,
                        height: cropH,
                    });

                    self.cropData = self.cropper.getData(true);
                }, 50);
            },

            toggleBreakpoint: function (bp) {
                var idx = this.breakpoints.indexOf(bp);
                if (idx === -1) {
                    this.breakpoints.push(bp);
                } else {
                    this.breakpoints.splice(idx, 1);
                }
            },

            flipH: function () {
                if (!this.cropper) return;
                var d = this.cropper.getData(true);
                this.cropper.scaleX(d.scaleX === -1 ? 1 : -1);
                this.cropData = this.cropper.getData(true);
            },

            flipV: function () {
                if (!this.cropper) return;
                var d = this.cropper.getData(true);
                this.cropper.scaleY(d.scaleY === -1 ? 1 : -1);
                this.cropData = this.cropper.getData(true);
            },

            guideLineStyle: function (guide) {
                var box = this._cropBoxData;
                if (!box) return 'display:none';
                if (guide.axis === 'y') {
                    var top = box.top + (box.height * guide.percent / 100);
                    return 'top:' + top + 'px;left:' + box.left + 'px;width:' + box.width + 'px;';
                }
                var left = box.left + (box.width * guide.percent / 100);
                return 'left:' + left + 'px;top:' + box.top + 'px;height:' + box.height + 'px;';
            },

            // Dragging the floating toolbar around the canvas. Grabbing the
            // handle switches it from its default CSS-centered position to an
            // explicit left/top pinned to wherever it's dropped, clamped so it
            // can't be dragged outside the visible canvas.
            toolbarDragStart: function (e) {
                e.preventDefault();
                var toolbarEl = this.$refs.toolbar;
                var canvasEl = toolbarEl.offsetParent;
                if (!toolbarEl || !canvasEl) return;
                var canvasRect = canvasEl.getBoundingClientRect();
                var toolbarRect = toolbarEl.getBoundingClientRect();
                var point = e.touches ? e.touches[0] : e;
                var self = this;

                this._toolbarDrag = {
                    startX: point.clientX,
                    startY: point.clientY,
                    originLeft: toolbarRect.left - canvasRect.left,
                    originTop: toolbarRect.top - canvasRect.top,
                    maxLeft: canvasRect.width - toolbarRect.width,
                    maxTop: canvasRect.height - toolbarRect.height,
                };
                this.toolbarDragging = true;

                var move = function (ev) { self._toolbarDragMove(ev); };
                var up = function () { self._toolbarDragEnd(move, up); };
                document.addEventListener('mousemove', move);
                document.addEventListener('mouseup', up);
                document.addEventListener('touchmove', move, { passive: false });
                document.addEventListener('touchend', up);
            },

            _toolbarDragMove: function (e) {
                if (!this._toolbarDrag) return;
                e.preventDefault();
                var d = this._toolbarDrag;
                var point = e.touches ? e.touches[0] : e;
                var left = d.originLeft + (point.clientX - d.startX);
                var top = d.originTop + (point.clientY - d.startY);
                left = Math.max(0, Math.min(left, Math.max(0, d.maxLeft)));
                top = Math.max(0, Math.min(top, Math.max(0, d.maxTop)));
                this.toolbarStyle = 'left:' + left + 'px; top:' + top + 'px; right:auto; bottom:auto; transform:none;';
            },

            _toolbarDragEnd: function (move, up) {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                document.removeEventListener('touchmove', move);
                document.removeEventListener('touchend', up);
                this._toolbarDrag = null;
                this.toolbarDragging = false;
            },

            save: async function () {
                if (this.saving) return;
                var effectiveKey = this.location || this.cropKey;
                if (!effectiveKey) {
                    alert('Please select a location or enter a custom key.');
                    return;
                }
                if (!this.cropper) {
                    alert('Cropper not ready. Please wait and try again.');
                    return;
                }
                this.saving = true;
                var saveBtn = document.querySelector('[data-mz-cropper__save-btn]');
                if (saveBtn) {
                    saveBtn.disabled = true;
                    saveBtn.style.opacity = '0.6';
                    saveBtn.style.pointerEvents = 'none';
                    var originalHTML = saveBtn.innerHTML;
                    saveBtn.innerHTML = '<svg style="display:inline-block;width:14px;height:14px;margin-right:6px;vertical-align:middle;animation:mz-cropper__spin 0.7s linear infinite" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>Saving…';
                }
                var d = this.cropper.getData(true);
                try {
                    await this.$wire.saveCrop({
                        id: this.editingCropId || null,
                        x: d.x, y: d.y,
                        width: d.width, height: d.height,
                        rotate: d.rotate,
                        scaleX: d.scaleX, scaleY: d.scaleY,
                        key: effectiveKey,
                        label: this.label || effectiveKey,
                        location: this.location || null,
                        breakpoints: this.breakpoints,
                        format: this.format,
                        quality: parseInt(this.quality),
                        targetWidth: parseInt(this.targetWidth) || 0,
                        targetHeight: parseInt(this.targetHeight) || 0,
                    });
                    // Close the slide-over — try all ancestor wire IDs with all known Filament suffixes
                    var wireId = this.$wire.id;
                    var suffixes = ['-form-component-action', '-table-action', '-action'];
                    var node = this.$el.parentElement;
                    var tried = new Set([wireId]);
                    while (node) {
                        var id = node.getAttribute && node.getAttribute('wire:id');
                        if (id && !tried.has(id)) {
                            tried.add(id);
                            for (var s = 0; s < suffixes.length; s++) {
                                window.dispatchEvent(new CustomEvent('close-modal', { detail: { id: id + suffixes[s] } }));
                            }
                        }
                        node = node.parentElement;
                    }
                    // Also try own wire ID as fallback
                    for (var si = 0; si < suffixes.length; si++) {
                        window.dispatchEvent(new CustomEvent('close-modal', { detail: { id: wireId + suffixes[si] } }));
                    }
                } catch (e) {
                    console.error('MediaZone crop save error:', e);
                    alert('Crop save failed: ' + e.message);
                } finally {
                    this.saving = false;
                    if (saveBtn) {
                        saveBtn.disabled = false;
                        saveBtn.style.opacity = '';
                        saveBtn.style.pointerEvents = '';
                        saveBtn.innerHTML = originalHTML || 'Save crop';
                    }
                }
            },
        };
    });
});
