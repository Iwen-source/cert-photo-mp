const cloudClient = require('./services/cloudClient');

App({
  onLaunch() {
    this.globalData = {
      cloudEnvId: '', // 开通云开发后填入环境 ID；留空则使用默认环境，未部署云函数时自动降级本地开发态
      userState: {
        openid: '',
        isVip: false,
        vipExpireAt: 0,
        firstFreeUsed: false,
      },
      remoteConfig: {
        // WARMUP_FREE: <500UV 冷启动免广告期 | STRICT_A: 每次导出必看激励视频 | FIRST_FREE_B: 首单免视频
        adMode: 'STRICT_A',
        enableVirtualPay: false,
        interstitialDailyCap: 2,
        onnxModelFileId: '',
      },
      // 页面间内存级数据总线：杜绝把无水印成片提前落盘暴露给视图层
      activeDraft: {
        sourceImagePath: '',
        spec: null,
        bgColorKey: 'KEEP',
      },
      dualBufferSession: null,
    };

    this.initCloudAndAuth();
  },

  initCloudAndAuth() {
    if (typeof wx !== 'undefined' && wx.cloud) {
      const initOpts = { traceUser: true };
      if (this.globalData.cloudEnvId) {
        initOpts.env = this.globalData.cloudEnvId;
      }
      wx.cloud.init(initOpts);
    }

    cloudClient.silentLogin().then((bootData) => {
      if (!bootData) return;
      if (bootData.userState) {
        this.globalData.userState = Object.assign({}, this.globalData.userState, bootData.userState);
      }
      if (bootData.remoteConfig) {
        this.globalData.remoteConfig = Object.assign({}, this.globalData.remoteConfig, bootData.remoteConfig);
      }
    });
  },
});
