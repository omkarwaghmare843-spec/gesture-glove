export const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

export function getVoices() {
  return speechSupported ? window.speechSynthesis.getVoices() : [];
}

export function onVoicesChanged(cb) {
  if (!speechSupported) return () => {};
  window.speechSynthesis.addEventListener('voiceschanged', cb);
  return () => window.speechSynthesis.removeEventListener('voiceschanged', cb);
}

export function speak(text, { voiceURI = '', rate = 1, pitch = 1, volume = 1 } = {}) {
  if (!speechSupported || !text) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voice = getVoices().find((v) => v.voiceURI === voiceURI);
  if (voice) {
    u.voice = voice;
    u.lang = voice.lang;
  }
  u.rate = rate;
  u.pitch = pitch;
  u.volume = volume;
  synth.speak(u);
}

// Mobile browsers only allow speech after a user gesture; call this from a click.
export function unlockSpeech() {
  if (!speechSupported) return;
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  window.speechSynthesis.speak(u);
}
