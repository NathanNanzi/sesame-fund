/**
 * ocrImageTiles — 智能截图预处理工具
 * - 普通短截图（高宽比 <= 2.15）：保留宽 <= 1200px 高清整图（1 段）
 * - 手机超长滚动截屏（高宽比 > 2.15）：自动按 24% 重叠区切成 2~5 段高清切片并行识图再合并去重
 */

export async function prepareOcrImageTiles(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;
        if (!srcW || !srcH) {
          reject(new Error('图片尺寸无效'));
          return;
        }

        const prevScale = Math.min(1, 720 / Math.max(srcW, srcH));
        const prevCanvas = document.createElement('canvas');
        prevCanvas.width = Math.max(1, Math.round(srcW * prevScale));
        prevCanvas.height = Math.max(1, Math.round(srcH * prevScale));
        prevCanvas.getContext('2d').drawImage(img, 0, 0, prevCanvas.width, prevCanvas.height);
        const previewUrl = prevCanvas.toDataURL('image/jpeg', 0.8);

        const aspect = srcH / srcW;
        const tiles = [];

        if (aspect <= 2.15) {
          const scale = Math.min(1, 1200 / srcW, 2400 / srcH);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(srcW * scale));
          canvas.height = Math.max(1, Math.round(srcH * scale));
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          tiles.push(canvas.toDataURL('image/jpeg', 0.9));
        } else {
          const sliceSrcH = Math.round(srcW * 1.55);
          const stepSrcH = Math.max(200, Math.round(sliceSrcH * 0.76));
          const maxTiles = 5;
          let y = 0;
          while (y < srcH && tiles.length < maxTiles) {
            const isLastAllowed = tiles.length === maxTiles - 1;
            const segH = isLastAllowed ? srcH - y : Math.min(sliceSrcH, srcH - y);
            const scale = Math.min(1, 1120 / srcW, 1800 / segH);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(srcW * scale));
            canvas.height = Math.max(1, Math.round(segH * scale));
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, y, srcW, segH, 0, 0, canvas.width, canvas.height);
            tiles.push(canvas.toDataURL('image/jpeg', 0.9));
            if (y + segH >= srcH) break;
            y += stepSrcH;
          }
        }

        resolve({ previewUrl, tiles, width: srcW, height: srcH });
      };
      img.onerror = () => reject(new Error('图片解码失败'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}
