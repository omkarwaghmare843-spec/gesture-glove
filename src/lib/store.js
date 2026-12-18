import { GESTURES } from './gestures.js';

const KEY = 'gesture-glove-settings-v1';

export const defaultSettings = {
  texts: Object.fromEntries(GESTURES.map((g) => [g.id, g.defaultText])),
  speak: true,
  voiceURI: '',
  rate: 1,
  pitch: 1,
  volume: 1,
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { ...defaultSettings, ...saved, texts: { ...defaultSettings.texts, ...(saved.texts || {}) } };
  } catch {
    return defaultSettings;
  }
}

export function saveSettings(s) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
