Component({
  properties: {
    imageSrc: { type: String, value: '' },
    aspectRatio: {
      type: Number,
      value: 295 / 413,
      observer() {
        this.recalcViewport();
      },
    },
    bgHex: { type: String, value: 'transparent' },
    showPortraitGuide: { type: Boolean, value: true },
  },

  data: {
    vpW: 200,
    vpH: 280,
    imgNatW: 0,
    imgNatH: 0,
    baseW: 200,
    baseH: 280,
    zoom: 1,
    zoomText: '1.0',
    offsetX: 0,
    offsetY: 0,
    rotateDeg: 0,
  },

  lifetimes: {
    attached() {
      this._touchState = null;
      this.recalcViewport();
    },
  },

  methods: {
    recalcViewport() {
      const ratio = Math.max(0.35, Math.min(2.8, Number(this.data.aspectRatio) || 295 / 413));
      const maxW = 224;
      const maxH = 276;
      let vpW = maxW;
      let vpH = Math.round(vpW / ratio);
      if (vpH > maxH) {
        vpH = maxH;
        vpW = Math.round(vpH * ratio);
      }
      this.setData({ vpW, vpH }, () => {
        if (this.data.imgNatW > 0) {
          this.fitImageCover();
        }
      });
    },

    onImgLoad(e) {
      const { width, height } = e.detail || {};
      if (!width || !height) return;
      this.setData({ imgNatW: width, imgNatH: height }, () => {
        this.fitImageCover();
      });
    },

    fitImageCover() {
      const { vpW, vpH, imgNatW, imgNatH, rotateDeg } = this.data;
      if (!imgNatW || !imgNatH) return;
      const swapped = rotateDeg % 180 !== 0;
      const effNatW = swapped ? imgNatH : imgNatW;
      const effNatH = swapped ? imgNatW : imgNatH;
      const scale = Math.max(vpW / effNatW, vpH / effNatH);
      const baseW = imgNatW * scale;
      const baseH = imgNatH * scale;
      const visH = swapped ? baseW : baseH;
      const maxOffY = Math.max(0, (visH - vpH) * 0.5);
      const initOffY = this.data.showPortraitGuide ? Math.min(maxOffY, (visH - vpH) * 0.22) : 0;

      this.setData({
        baseW,
        baseH,
        zoom: 1,
        zoomText: '1.0',
        offsetX: 0,
        offsetY: initOffY,
      });
    },

    clampOffsets(nextX, nextY, zoomVal) {
      const { vpW, vpH, baseW, baseH, rotateDeg } = this.data;
      const swapped = rotateDeg % 180 !== 0;
      const dispW = (swapped ? baseH : baseW) * zoomVal;
      const dispH = (swapped ? baseW : baseH) * zoomVal;
      const limitX = Math.max(0, (dispW - vpW) * 0.5);
      const limitY = Math.max(0, (dispH - vpH) * 0.5);
      return {
        x: Math.max(-limitX, Math.min(limitX, nextX)),
        y: Math.max(-limitY, Math.min(limitY, nextY)),
      };
    },

    onTouchStart(e) {
      const touches = e.touches || [];
      if (touches.length === 1) {
        this._touchState = {
          mode: 'pan',
          startX: touches[0].clientX,
          startY: touches[0].clientY,
          origX: this.data.offsetX,
          origY: this.data.offsetY,
        };
      } else if (touches.length >= 2) {
        const dx = touches[1].clientX - touches[0].clientX;
        const dy = touches[1].clientY - touches[0].clientY;
        this._touchState = {
          mode: 'pinch',
          startDist: Math.max(10, Math.hypot(dx, dy)),
          origZoom: this.data.zoom,
          origX: this.data.offsetX,
          origY: this.data.offsetY,
        };
      }
    },

    onTouchMove(e) {
      if (!this._touchState) return;
      const touches = e.touches || [];

      if (this._touchState.mode === 'pan' && touches.length === 1) {
        const dx = touches[0].clientX - this._touchState.startX;
        const dy = touches[0].clientY - this._touchState.startY;
        const clamped = this.clampOffsets(
          this._touchState.origX + dx,
          this._touchState.origY + dy,
          this.data.zoom
        );
        this.setData({ offsetX: clamped.x, offsetY: clamped.y });
      } else if (touches.length >= 2) {
        const dx = touches[1].clientX - touches[0].clientX;
        const dy = touches[1].clientY - touches[0].clientY;
        const dist = Math.max(10, Math.hypot(dx, dy));
        if (this._touchState.mode !== 'pinch') {
          this._touchState = {
            mode: 'pinch',
            startDist: dist,
            origZoom: this.data.zoom,
            origX: this.data.offsetX,
            origY: this.data.offsetY,
          };
          return;
        }
        const rawZoom = this._touchState.origZoom * (dist / this._touchState.startDist);
        const nextZoom = Math.max(1, Math.min(3.6, Number(rawZoom.toFixed(3))));
        const clamped = this.clampOffsets(this.data.offsetX, this.data.offsetY, nextZoom);
        this.setData({
          zoom: nextZoom,
          zoomText: nextZoom.toFixed(1),
          offsetX: clamped.x,
          offsetY: clamped.y,
        });
      }
    },

    onTouchEnd() {
      this._touchState = null;
    },

    onStepZoom(e) {
      const delta = Number(e.currentTarget.dataset.delta || 0);
      const nextZoom = Math.max(1, Math.min(3.6, Number((this.data.zoom + delta).toFixed(2))));
      const clamped = this.clampOffsets(this.data.offsetX, this.data.offsetY, nextZoom);
      this.setData({
        zoom: nextZoom,
        zoomText: nextZoom.toFixed(1),
        offsetX: clamped.x,
        offsetY: clamped.y,
      });
    },

    onRotate90() {
      const nextDeg = (this.data.rotateDeg + 90) % 360;
      this.setData({ rotateDeg: nextDeg }, () => this.fitImageCover());
    },

    onResetTransform() {
      this.setData({ rotateDeg: 0 }, () => this.fitImageCover());
    },

    getCropRect() {
      const { vpW, vpH, imgNatW, imgNatH, baseW, baseH, zoom, offsetX, offsetY, rotateDeg } = this.data;
      if (!imgNatW || !imgNatH) return null;

      const dispW = baseW * zoom;
      const dispH = baseH * zoom;
      const imgLeft = (vpW - dispW) * 0.5 + offsetX;
      const imgTop = (vpH - dispH) * 0.5 + offsetY;

      const scaleToNatX = imgNatW / dispW;
      const scaleToNatY = imgNatH / dispH;

      const sx = Math.max(0, (-imgLeft) * scaleToNatX);
      const sy = Math.max(0, (-imgTop) * scaleToNatY);
      const sWidth = Math.min(imgNatW - sx, vpW * scaleToNatX);
      const sHeight = Math.min(imgNatH - sy, vpH * scaleToNatY);

      return {
        sx,
        sy,
        sWidth,
        sHeight,
        rotateDeg,
        affine: { vpW, vpH, dispW, dispH, offsetX, offsetY, rotateDeg },
      };
    },
  },
});
