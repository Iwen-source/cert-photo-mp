const adConfig = require('../../config/adUnits');

Component({
  properties: {
    visible: { type: Boolean, value: false },
    enablePay: { type: Boolean, value: false },
    abortTip: { type: String, value: '' },
  },
  data: {
    playingMockVideo: false,
    remainSec: 5,
    canClaim: false,
  },
  lifetimes: {
    detached() {
      this.clearVideoTimer();
    },
  },
  methods: {
    clearVideoTimer() {
      if (this._timer) {
        clearInterval(this._timer);
        this._timer = null;
      }
    },

    onWatchAd() {
      const hasRealUnit = adConfig.hasRealRewardAd();
      if (adConfig.isMockEnabled() && !hasRealUnit) {
        this.startVisualMockVideo();
        return;
      }
      this.triggerEvent('watchad', { mockOutcome: '' });
    },

    startVisualMockVideo() {
      this.clearVideoTimer();
      this.setData({
        playingMockVideo: true,
        remainSec: 5,
        canClaim: false,
      });
      this._timer = setInterval(() => {
        const next = this.data.remainSec - 1;
        if (next <= 0) {
          this.clearVideoTimer();
          this.setData({ remainSec: 0, canClaim: true });
        } else {
          this.setData({ remainSec: next });
        }
      }, 1000);
    },

    onCloseMockVideo() {
      const finished = this.data.canClaim;
      this.clearVideoTimer();
      this.setData({ playingMockVideo: false });
      this.triggerEvent('watchad', {
        mockOutcome: finished ? 'ENDED' : 'ABORTED',
      });
    },

    onSimulateNoFill() {
      this.clearVideoTimer();
      this.setData({ playingMockVideo: false });
      this.triggerEvent('watchad', { mockOutcome: 'NO_FILL' });
    },

    onClose() {
      this.clearVideoTimer();
      this.setData({ playingMockVideo: false });
      this.triggerEvent('close');
    },
  },
});
