/**
 * 双通道无损交付导出器（真实二进制文件落盘 + 沙盒旧临时文件自动回收）
 * 通道 1：保存到系统相册（含拒绝相册权限时的引导重开闭环）
 * 通道 2：电脑版保存到磁盘，手机端按微信文件分享，均保留原始字节。
 */

function cleanupOldExports(fs, dirPath) {
  try {
    const files = fs.readdirSync(dirPath) || [];
    for (const name of files) {
      if (/^(达标图_|多底色证件照_|六寸冲印_|证件A4_|合并文档_)/.test(name)) {
        try {
          fs.unlinkSync(`${dirPath}/${name}`);
        } catch (_) {}
      }
    }
  } catch (_) {}
}

function writeCleanTempFile(cleanBuffer, fileName) {
  if (!cleanBuffer || cleanBuffer.byteLength === 0) {
    throw new Error('导出字节流为空，请返回重新生成');
  }
  const fs = wx.getFileSystemManager();
  const dirPath = wx.env.USER_DATA_PATH;
  cleanupOldExports(fs, dirPath);

  const safeName = String(fileName || `达标图_${Date.now()}.jpg`).replace(/[\\/:*?"<>|]/g, '_');
  const filePath = `${dirPath}/${safeName}`;
  fs.writeFileSync(filePath, cleanBuffer);
  return {
    ok: true,
    filePath,
    byteLength: cleanBuffer.byteLength,
  };
}

async function saveToPhotosAlbum(filePath) {
  return new Promise((resolve) => {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => resolve({ ok: true }),
      fail: (err) => {
        if (err && err.errMsg && (err.errMsg.includes('auth deny') || err.errMsg.includes('authorize:fail'))) {
          wx.showModal({
            title: '需要开启相册权限',
            content: '请在设置中允许「保存到相册」，即可将处理好的无水印原图存入手机',
            confirmText: '去开启',
            success(modalRes) {
              if (modalRes.confirm) wx.openSetting();
            },
          });
        } else {
          wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        }
        resolve({ ok: false, error: err });
      },
    });
  });
}

function getPlatform() {
  const device = typeof wx.getDeviceInfo === 'function'
    ? wx.getDeviceInfo()
    : typeof wx.getSystemInfoSync === 'function' && wx.getSystemInfoSync();
  return device && device.platform;
}

function isDesktopExport() {
  return ['windows', 'mac', 'devtools'].includes(getPlatform());
}

function deliverOriginalFile(filePath, fileName) {
  const platform = getPlatform();
  if (platform === 'devtools') {
    wx.showModal({
      title: '测试文件已生成',
      content: `文件已写入开发者工具的小程序沙盒。如需通过系统窗口另存为，请在电脑版微信中打开。\n沙盒路径：${filePath}`,
      showCancel: false,
    });
    return Promise.resolve({ ok: true, filePath, sandboxOnly: true });
  }

  return new Promise((resolve) => {
    const desktop = platform === 'windows' || platform === 'mac';
    const reportFailure = (err) => {
      if (/cancel|取消/i.test((err && err.errMsg) || '')) {
        resolve({ ok: false, cancelled: true });
        return;
      }
      wx.showModal({
        title: desktop ? '文件未保存到电脑' : '文件未发送',
        content: desktop
          ? `文件只生成在小程序缓存中。请重试「另存为」，或在支持保存的电脑版微信里打开。\n缓存文件：${filePath}`
          : '请重试，或更新微信后再按文件发送。',
        showCancel: false,
      });
      resolve({ ok: false, error: err });
    };

    const success = (res) => {
      const savedPath = res && (res.savedFilePath || res.filePath);
      if (desktop && savedPath !== filePath && /^(?:[a-z]:[\\/]|\\\\|\/)/i.test(savedPath || '')) {
        wx.showModal({ title: '已保存到电脑', content: savedPath, showCancel: false });
      } else {
        wx.showToast({ title: desktop ? '已保存到电脑' : '已发送原文件', icon: 'success' });
      }
      resolve({ ok: true });
    };

    if (desktop && typeof wx.saveFileToDisk === 'function') {
      wx.saveFileToDisk({ filePath, success, fail: reportFailure });
    } else if (!desktop && typeof wx.shareFileMessage === 'function') {
      wx.shareFileMessage({ filePath, fileName, success, fail: reportFailure });
    } else {
      reportFailure();
    }
  });
}

module.exports = {
  writeCleanTempFile,
  saveToPhotosAlbum,
  deliverOriginalFile,
  isDesktopExport,
};
