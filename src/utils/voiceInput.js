/**
 * voiceInput — 端到端语音录制与转写引擎（v5.4.0）
 *
 * 三级渐进方案（兼容桌面浏览器、Android WebView 与无 Web Speech API 设备）：
 *  1. 首选 Web Speech API（SpeechRecognition / webkitSpeechRecognition）：零延迟实时流式出字；
 *  2. 自动降级 MediaRecorder 真实麦克风录音：
 *     - 若已配置 OpenAI 兼容 API Key，直接调用 /v1/audio/transcriptions（Whisper / 厂商 STT）转写文字；
 *     - 若厂商不支持音频转写或未配置 Key，返回可回放本地音频胶囊（dataUrl + 时长），让用户试听或附带说明发送，绝不无声失败。
 */

import { sanitizeBaseUrl, sanitizeApiKey } from './aiResponseParser.js';

export function isWebSpeechSupported() {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
  );
}

export function isMediaRecorderSupported() {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

/**
 * 调用 OpenAI 兼容 /v1/audio/transcriptions 接口将录音 Blob 转写为中文文本
 */
export async function transcribeAudioBlob(blob, { apiKey = '', baseUrl = '' } = {}) {
  const key = sanitizeApiKey(apiKey);
  const urlBase = sanitizeBaseUrl(baseUrl);
  if (!key || !urlBase || !blob) {
    return { ok: false, reason: 'no_stt_config' };
  }

  const endpoint = urlBase.endsWith('/v1')
    ? `${urlBase}/audio/transcriptions`
    : `${urlBase}/v1/audio/transcriptions`;

  try {
    const ext = blob.type?.includes('mp4')
      ? 'm4a'
      : blob.type?.includes('ogg')
        ? 'ogg'
        : 'webm';
    const form = new FormData();
    form.append('file', blob, `voice-${Date.now()}.${ext}`);
    form.append('model', 'whisper-1');
    form.append('language', 'zh');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 18000);
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!resp.ok) {
      return { ok: false, reason: `http_${resp.status}` };
    }
    const data = await resp.json().catch(() => null);
    const text = String(data?.text || '').trim();
    if (!text) return { ok: false, reason: 'empty_transcript' };
    return { ok: true, text };
  } catch (err) {
    return { ok: false, reason: err?.name === 'AbortError' ? 'timeout' : 'network_error' };
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read_failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * 创建统一语音录入会话控制器
 * - start(): 启动录入（自动择优：Web Speech → MediaRecorder）
 * - stop(): 停止并触发转写/交付
 * - cancel(): 取消录入并释放麦克风
 */
export function createVoiceSession({
  onStart,
  onInterimText,
  onFinalText,
  onAudioFallback,
  onError,
  onEnd,
  sttConfig = {},
} = {}) {
  let activeMode = null; // 'speech' | 'recorder'
  let recognition = null;
  let mediaRecorder = null;
  let mediaStream = null;
  let chunks = [];
  let startedAt = 0;
  let cancelled = false;

  const cleanupStream = () => {
    if (mediaStream) {
      try {
        mediaStream.getTracks().forEach((t) => t.stop());
      } catch {
        // ignore
      }
      mediaStream = null;
    }
  };

  const startMediaRecorder = async () => {
    if (!isMediaRecorderSupported()) {
      onError?.('当前环境未开放麦克风权限，请直接点击输入法麦克风语音说话');
      onEnd?.();
      return false;
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported?.('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported?.('audio/mp4')
          ? 'audio/mp4'
          : '';
      mediaRecorder = mimeType
        ? new MediaRecorder(mediaStream, { mimeType })
        : new MediaRecorder(mediaStream);
      chunks = [];
      startedAt = Date.now();
      activeMode = 'recorder';

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      mediaRecorder.onstop = async () => {
        const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        cleanupStream();
        if (cancelled) {
          onEnd?.();
          return;
        }
        const blob = new Blob(chunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
        if (blob.size < 256) {
          onError?.('录音时间过短，请按住或稍长一点再说');
          onEnd?.();
          return;
        }

        const sttRes = await transcribeAudioBlob(blob, sttConfig);
        if (sttRes.ok && sttRes.text) {
          onFinalText?.(sttRes.text);
          onEnd?.();
          return;
        }

        try {
          const dataUrl = await blobToDataUrl(blob);
          onAudioFallback?.({
            id: `aud-${Date.now()}`,
            dataUrl,
            durationSec,
            mimeType: blob.type || 'audio/webm',
            sttReason: sttRes.reason,
          });
        } catch {
          onError?.('录音保存失败，请重试');
        }
        onEnd?.();
      };

      mediaRecorder.start(250);
      onStart?.('recorder');
      return true;
    } catch {
      cleanupStream();
      onError?.('麦克风权限未授予或设备被占用，请在系统设置中允许录音权限');
      onEnd?.();
      return false;
    }
  };

  const start = async () => {
    cancelled = false;
    if (isWebSpeechSupported()) {
      try {
        const SpeechAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
        const rec = new SpeechAPI();
        rec.lang = 'zh-CN';
        rec.continuous = false;
        rec.interimResults = true;

        let gotAnyResult = false;
        let finalTranscript = '';

        rec.onstart = () => {
          activeMode = 'speech';
          onStart?.('speech');
        };
        rec.onresult = (event) => {
          gotAnyResult = true;
          let transcript = '';
          for (let i = 0; i < event.results.length; i++) {
            transcript += event.results[i][0]?.transcript || '';
          }
          finalTranscript = transcript.trim();
          if (finalTranscript) onInterimText?.(finalTranscript);
        };
        rec.onerror = async (ev) => {
          const errCode = ev?.error || '';
          if (
            !cancelled &&
            !gotAnyResult &&
            (errCode === 'service-not-allowed' || errCode === 'network' || errCode === 'language-not-supported')
          ) {
            // Android WebView 无 Google 语音服务时自动无缝降级到真麦克风 MediaRecorder 录音！
            recognition = null;
            await startMediaRecorder();
            return;
          }
          if (errCode === 'no-speech') {
            onError?.('未检测到说话声音，请靠近麦克风重试');
          } else if (errCode !== 'aborted') {
            onError?.('语音识别暂时受限，请重试或点击输入法麦克风语音输入');
          }
          onEnd?.();
        };
        rec.onend = () => {
          if (activeMode === 'speech') {
            if (!cancelled && finalTranscript) {
              onFinalText?.(finalTranscript);
            }
            activeMode = null;
            onEnd?.();
          }
        };
        recognition = rec;
        rec.start();
        return true;
      } catch {
        return startMediaRecorder();
      }
    }

    return startMediaRecorder();
  };

  const stop = () => {
    if (activeMode === 'speech' && recognition) {
      try {
        recognition.stop();
      } catch {
        onEnd?.();
      }
    } else if (activeMode === 'recorder' && mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {
        cleanupStream();
        onEnd?.();
      }
    }
  };

  const cancel = () => {
    cancelled = true;
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // ignore
      }
      recognition = null;
    }
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      try {
        mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    cleanupStream();
    activeMode = null;
    onEnd?.();
  };

  return { start, stop, cancel };
}
