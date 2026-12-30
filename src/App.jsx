import { useCallback, useEffect, useRef, useState } from 'react';
import { GESTURES, FINGERS } from './lib/gestures.js';
import { loadSettings, saveSettings, defaultSettings } from './lib/store.js';
import { GloveConnection, support } from './lib/connection.js';
import { speak, unlockSpeech, getVoices, onVoicesChanged, speechSupported } from './lib/speech.js';

const MIN_SPAN = 25; // same as the firmware

export default function App() {
  const [tab, setTab] = useState('home');
  const [settings, setSettings] = useState(loadSettings);
  const [status, setStatus] = useState({ state: 'disconnected', name: '' });
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(null); // { id, text, at }
  const [history, setHistory] = useState([]);
  const [sensors, setSensors] = useState([0, 0, 0, 0, 0]);
  const [calibrating, setCalibrating] = useState(false);
  const [calRange, setCalRange] = useState(null); // per finger [min, max] seen during the last calibration
  const calActive = useRef(false);
  const [needCal, setNeedCal] = useState(''); // e.g. "1,3": fingers without a usable calibration
  const [raw, setRaw] = useState({ text: '', hex: '', count: 0 });
  const connRef = useRef(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => saveSettings(settings), [settings]);

  const handleGesture = useCallback((id) => {
    const s = settingsRef.current;
    const text = (s.texts[id] || '').trim();
    if (!text) return;
    setCurrent({ id, text, at: Date.now() });
    setHistory((h) => [{ id, text, at: Date.now() }, ...h].slice(0, 8));
    if (s.speak) speak(text, s);
  }, []);

  const handleLine = useCallback((line) => {
    if (line.startsWith('G:')) {
      const id = parseInt(line.slice(2), 10);
      setNeedCal('');
      if (GESTURES.some((g) => g.id === id)) handleGesture(id);
    } else if (line.startsWith('S:')) {
      const v = line.slice(2).split(',').map(Number);
      if (v.length === 5 && v.every((n) => !Number.isNaN(n))) {
        setSensors(v);
        if (calActive.current) setCalRange((c) => v.map((n, i) => (c ? [Math.min(c[i][0], n), Math.max(c[i][1], n)] : [n, n])));
      }
    } else if (line.startsWith('CAL:NEED:')) setNeedCal(line.slice(9));
    else if (line === 'CAL:START') { calActive.current = true; setCalRange(null); setCalibrating(true); setNeedCal(''); }
    else if (line === 'CAL:DONE') { calActive.current = false; setCalibrating(false); }
  }, [handleGesture]);

  if (!connRef.current) {
    connRef.current = new GloveConnection({
      onLine: (l) => handleLine(l),
      onStatus: (state, name = '') => {
        setStatus({ state, name });
        calActive.current = false;
        setCalRange(null);
        setCalibrating(false);
        setNeedCal('');
        if (state === 'connected') setRaw({ text: '', hex: '', count: 0 });
      },
      onRaw: (text, bytes) =>
        setRaw((r) => ({
          text: (r.text + text).slice(-1500),
          hex: (r.hex + ' ' + Array.from(bytes || [], (b) => b.toString(16).padStart(2, '0')).join(' ')).slice(-3000),
          count: r.count + (bytes ? bytes.length : text.length),
        })),
    });
  }
  // keep the line handler fresh
  connRef.current.onLine = handleLine;

  const connect = async (kind) => {
    setError('');
    unlockSpeech(); // user gesture: allow speech later on mobile
    setStatus({ state: 'connecting', name: '' });
    try {
      await (kind === 'ble' ? connRef.current.connectBle() : connRef.current.connectClassic(kind));
    } catch (e) {
      setStatus({ state: 'disconnected', name: '' });
      setError(e.name === 'NotFoundError'
        ? 'No device selected. On Windows use "Connect COM port" and choose "Standard Serial over Bluetooth link" for the HC-05, or "USB-SERIAL CH340" for the USB cable.'
        : `${e.message || e} - close other apps using this port (Serial Monitor, Bluetooth terminal) and retry.`);
    }
  };

  const connected = status.state === 'connected';

  return (
    <div className="app">
      <header>
        <h1>🧤 Gesture Glove</h1>
        <nav>
          <button className={tab === 'home' ? 'on' : ''} onClick={() => setTab('home')}>Home</button>
          <button className={tab === 'config' ? 'on' : ''} onClick={() => setTab('config')}>Configure</button>
        </nav>
        <span className={`chip ${status.state}`}>
          {connected ? `● ${status.name}` : status.state === 'connecting' ? 'Connecting…' : '○ Not connected'}
        </span>
      </header>

      {connected && needCal && (
        <p className="error banner">
          Calibration needed for: {needCal.split(',').map((n) => FINGERS[n - 1]).filter(Boolean).join(', ')}. Go to Configure, press
          Calibrate, and fully open and close your hand for 10 seconds.
        </p>
      )}

      {tab === 'home' ? (
        <Home
          current={current}
          history={history}
          connected={connected}
          status={status}
          error={error}
          connect={connect}
          disconnect={() => connRef.current.disconnect()}
        />
      ) : (
        <Config
          settings={settings}
          setSettings={setSettings}
          sensors={sensors}
          raw={raw}
          clearRaw={() => setRaw({ text: '', hex: '', count: 0 })}
          connected={connected}
          calibrating={calibrating}
          calRange={calRange}
          onCalibrate={() => connRef.current.send('CAL\n')}
          simulate={handleGesture}
        />
      )}
    </div>
  );
}

function Home({ current, history, connected, error, connect, disconnect }) {
  return (
    <main className="home">
      <section className="display" aria-live="polite">
        {current ? (
          <div key={current.at} className="bigtext pop">{current.text}</div>
        ) : (
          <div className="placeholder">
            {connected ? 'Waiting for a gesture…' : 'Connect your glove to begin'}
          </div>
        )}
      </section>

      <section className="connect">
        {connected ? (
          <button className="btn danger" onClick={disconnect}>Disconnect</button>
        ) : (
          <>
            <button className="btn primary" disabled={!support.classic} onClick={() => connect('port')}>
              Connect COM port (HC-05 on Windows)
            </button>
            <button className="btn" disabled={!support.classic} onClick={() => connect('bluetooth')}>
              Connect HC-05 (Bluetooth, Android)
            </button>
            <button className="btn" disabled={!support.ble} onClick={() => connect('ble')}>
              Connect BLE module
            </button>
          </>
        )}
        {!connected && (
          <p className="hint">
            Pair the HC-05 in your phone/PC Bluetooth settings first (PIN <b>1234</b> or <b>0000</b>), then tap connect and pick it
            from the list. Requires Chrome or Edge.
            {!support.classic && <b className="warn"> This browser has no Web Serial support.</b>}
          </p>
        )}
        {error && <p className="error">{error}</p>}
      </section>

      {history.length > 1 && (
        <section className="history">
          {history.slice(1).map((h) => (
            <span key={h.at} className="tag">{h.text}</span>
          ))}
        </section>
      )}
    </main>
  );
}

function Config({ settings, setSettings, sensors, raw, clearRaw, connected, calibrating, calRange, onCalibrate, simulate }) {
  const [voices, setVoices] = useState(getVoices());
  const [hex, setHex] = useState(false);
  const rawRef = useRef(null);
  useEffect(() => { if (rawRef.current) rawRef.current.scrollTop = rawRef.current.scrollHeight; }, [raw, hex]);
  useEffect(() => onVoicesChanged(() => setVoices(getVoices())), []);
  const set = (patch) => setSettings((s) => ({ ...s, ...patch }));
  const setText = (id, v) => setSettings((s) => ({ ...s, texts: { ...s.texts, [id]: v } }));

  return (
    <main className="config">
      <section className="card">
        <h2>Gesture texts</h2>
        <p className="hint">Text shown in big letters (and spoken) when the glove detects each gesture. Dark dot = bent finger.</p>
        {GESTURES.map((g) => (
          <div className="grow" key={g.id}>
            <div className="ginfo">
              <b>{g.id}. {g.name}</b>
              <div className="fingers" title={FINGERS.join(', ')}>
                {g.pattern.map((b, i) => (
                  <span key={i} className={b ? 'f bent' : 'f'}>{FINGERS[i][0]}</span>
                ))}
              </div>
            </div>
            <input
              value={settings.texts[g.id]}
              placeholder="Text to show & speak"
              onChange={(e) => setText(g.id, e.target.value)}
            />
            <button className="btn small" onClick={() => simulate(g.id)}>Test</button>
          </div>
        ))}
      </section>

      <section className="card">
        <h2>Voice</h2>
        {!speechSupported && <p className="error">Speech synthesis is not supported in this browser.</p>}
        <label className="row">
          <input type="checkbox" checked={settings.speak} onChange={(e) => set({ speak: e.target.checked })} />
          Speak detected text through the speaker
        </label>
        <label className="col">Voice
          <select value={settings.voiceURI} onChange={(e) => set({ voiceURI: e.target.value })}>
            <option value="">Default</option>
            {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
          </select>
        </label>
        {[['rate', 'Speed', 0.5, 2], ['pitch', 'Pitch', 0.5, 2], ['volume', 'Volume', 0, 1]].map(([k, label, min, max]) => (
          <label className="col" key={k}>{label}: {settings[k].toFixed(1)}
            <input type="range" min={min} max={max} step="0.1" value={settings[k]} onChange={(e) => set({ [k]: parseFloat(e.target.value) })} />
          </label>
        ))}
      </section>

      <section className="card">
        <h2>Raw incoming data</h2>
        <p className="hint">
          {connected ? `${raw.count} bytes received.` : 'Not connected.'}{' '}
          {connected && raw.count === 0 && 'Nothing yet: check HC-05 LED (double blink = linked), D2/D3 wiring, baud 9600, firmware uploaded.'}
        </p>
        <pre className="rawbox" ref={rawRef}>
          {(hex ? raw.hex.trim() : raw.text.replace(/\r/g, '\\r')) || '(empty)'}
        </pre>
        <div className="row">
          <label className="row"><input type="checkbox" checked={hex} onChange={(e) => setHex(e.target.checked)} /> Show as hex</label>
          <button className="btn small" onClick={clearRaw}>Clear</button>
        </div>
      </section>

      <section className="card">
        <h2>Glove calibration &amp; live sensors</h2>
        <div className="bars">
          {sensors.map((v, i) => (
            <div key={i} className="barcol">
              <div className="bar"><div style={{ height: `${Math.min(100, (v / 1023) * 100)}%` }} /></div>
              <small>{FINGERS[i]}<br />{v}</small>
              {calRange && (
                <small className={calRange[i][1] - calRange[i][0] >= MIN_SPAN ? 'calok' : 'warn'}>
                  <br />{calRange[i][0]}–{calRange[i][1]}<br />{calRange[i][1] - calRange[i][0] >= MIN_SPAN ? '✓ OK' : 'bend more'}
                </small>
              )}
            </div>
          ))}
        </div>
        <button className="btn primary" disabled={!connected || calibrating} onClick={onCalibrate}>
          {calibrating ? 'Calibrating… open & close hand slowly' : 'Calibrate glove (10 s)'}
        </button>
        <button className="btn" onClick={() => set({ ...defaultSettings })}>Reset all settings</button>
      </section>
    </main>
  );
}
