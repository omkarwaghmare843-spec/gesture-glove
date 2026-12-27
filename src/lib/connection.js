// Two transports, one line protocol (see firmware):
//   "G:<1-8>"            gesture detected
//   "S:a,b,c,d,e"        raw flex readings (0-1023), ~5 Hz
//   "CAL:START|CAL:DONE" calibration status
//
// - 'classic': HC-05 (Bluetooth Classic SPP) through the Web Serial API
//              (Chrome/Edge 117+, desktop & Android). HC-05 must be paired in the OS first.
// - 'ble':     BLE UART modules (HM-10 / HC-08 / AT-09, service 0xFFE0) via Web Bluetooth.

const SPP_UUID = '00001101-0000-1000-8000-00805f9b34fb';
const BLE_SERVICE = 0xffe0;
const BLE_CHAR = 0xffe1;

export const support = {
  classic: typeof navigator !== 'undefined' && 'serial' in navigator,
  ble: typeof navigator !== 'undefined' && 'bluetooth' in navigator,
};

export class GloveConnection {
  constructor({ onLine, onStatus, onRaw }) {
    this.onLine = onLine;
    this.onRaw = onRaw;
    this.onStatus = onStatus;
    this.buffer = '';
    this.cleanup = null;
    this.write = null;
  }

  _feed(text, bytes) {
    if (this.onRaw) this.onRaw(text, bytes);
    this.buffer += text;
    let i;
    while ((i = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, i).trim();
      this.buffer = this.buffer.slice(i + 1);
      if (line) this.onLine(line);
    }
    if (this.buffer.length > 512) this.buffer = '';
  }

  // mode 'bluetooth': Bluetooth-filtered chooser. mode 'port': every serial port (e.g. the Windows COM port of a paired HC-05, or the Nano over USB).
  async connectClassic(mode = 'port') {
    let port;
    if (mode === 'bluetooth') {
      port = await navigator.serial.requestPort({
        allowedBluetoothServiceClassIds: [SPP_UUID],
        filters: [{ bluetoothServiceClassId: SPP_UUID }],
      });
    } else {
      port = await navigator.serial.requestPort();
    }
    // A paired HC-05 often times out on the first attempt while Windows brings the radio link up.
    for (let attempt = 1; ; attempt++) {
      try {
        await port.open({ baudRate: 9600 });
        break;
      } catch (e) {
        if (attempt >= 3 || e.name === 'InvalidStateError') throw e;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    const decoder = new TextDecoder();
    const reader = port.readable.getReader();
    const writer = port.writable.getWriter();
    let closed = false;
    this.write = (s) => writer.write(new TextEncoder().encode(s));
    this.cleanup = async () => {
      closed = true;
      try { await reader.cancel(); } catch {}
      try { writer.releaseLock(); } catch {}
      try { await port.close(); } catch {}
    };
    const info = port.getInfo?.() || {};
    this.onStatus('connected', info.bluetoothServiceClassId ? 'HC-05 (Bluetooth)' : 'Serial port');
    (async () => {
      try {
        while (!closed) {
          const { value, done } = await reader.read();
          if (done) break;
          this._feed(decoder.decode(value, { stream: true }), value);
        }
      } catch {}
      if (!closed) {
        this.cleanup = null;
        this.onStatus('disconnected');
      }
    })();
  }

  async connectBle() {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [BLE_SERVICE] }],
      optionalServices: [BLE_SERVICE],
    }).catch((e) => {
      if (e.name === 'NotFoundError') throw e;
      return navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [BLE_SERVICE] });
    });
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(BLE_SERVICE);
    const ch = await service.getCharacteristic(BLE_CHAR);
    const decoder = new TextDecoder();
    const handler = (e) => this._feed(decoder.decode(e.target.value), new Uint8Array(e.target.value.buffer));
    ch.addEventListener('characteristicvaluechanged', handler);
    await ch.startNotifications();
    const onDrop = () => { this.cleanup = null; this.onStatus('disconnected'); };
    device.addEventListener('gattserverdisconnected', onDrop);
    this.write = async (s) => {
      const bytes = new TextEncoder().encode(s);
      for (let i = 0; i < bytes.length; i += 20) await ch.writeValueWithoutResponse(bytes.slice(i, i + 20));
    };
    this.cleanup = async () => {
      device.removeEventListener('gattserverdisconnected', onDrop);
      ch.removeEventListener('characteristicvaluechanged', handler);
      if (device.gatt.connected) device.gatt.disconnect();
    };
    this.onStatus('connected', device.name || 'BLE device');
  }

  async send(text) {
    if (this.write) await this.write(text);
  }

  async disconnect() {
    const c = this.cleanup;
    this.cleanup = null;
    this.write = null;
    if (c) await c();
    this.onStatus('disconnected');
  }
}
