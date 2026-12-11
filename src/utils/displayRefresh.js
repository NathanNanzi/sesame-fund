/**
 * displayRefresh — 原生 Android 120Hz 刷新率解锁与硬件模式查询桥接
 */

import { Capacitor, registerPlugin } from '@capacitor/core';

const DisplayRefresh = registerPlugin('DisplayRefresh');

export async function requestNativeMaxRefreshRate() {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform?.() !== 'android') return null;
  try {
    return await DisplayRefresh.requestMaxRefreshRate();
  } catch {
    return null;
  }
}

export async function getDisplayRefreshInfo() {
  if (!Capacitor.isNativePlatform()) {
    return {
      isNative: false,
      currentHz: null,
      maxSupportedHz: null,
      manufacturer: '',
      model: '',
    };
  }
  if (Capacitor.getPlatform?.() === 'ios') {
    return {
      isNative: true,
      currentHz: null,
      maxSupportedHz: null,
      manufacturer: 'Apple',
      model: 'iOS',
    };
  }
  try {
    const info = await DisplayRefresh.getRefreshInfo();
    return {
      isNative: true,
      currentHz: Number(info?.currentHz) || 60,
      maxSupportedHz: Number(info?.maxSupportedHz) || 60,
      supportedHzList: Array.isArray(info?.supportedHzList) ? info.supportedHzList : [],
      androidSdk: info?.androidSdk || 0,
      manufacturer: info?.manufacturer || '',
      model: info?.model || '',
    };
  } catch {
    return {
      isNative: true,
      currentHz: null,
      maxSupportedHz: null,
      manufacturer: '',
      model: '',
    };
  }
}
