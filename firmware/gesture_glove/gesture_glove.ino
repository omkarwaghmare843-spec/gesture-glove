/*
  Gesture Glove - Arduino Nano (or Uno) + 5 flex sensors + HC-05

  WIRING
    Each flex sensor: 5V -> flex -> A_n -> 10k resistor -> GND   (voltage divider, see BENT_READS_LOW)
      Thumb A0, Index A1, Middle A2, Ring A3, Pinky A4
    HC-05:  VCC -> 5V, GND -> GND
            HC-05 TXD -> Nano D2 (SoftwareSerial RX)
            HC-05 RXD <- Nano D3 (SoftwareSerial TX) THROUGH a divider (1k from D3, 2k to GND, tap -> HC-05 RXD)
            (HC-05 RX is 3.3 V logic)
    HC-05 default baud 9600 (data mode).

  PROTOCOL (9600 baud, newline-terminated)
    -> "G:<1..9>"          stable gesture detected (sent once per new gesture)
    -> "S:a,b,c,d,e"       raw readings ~5 Hz
    -> "CAL:START"/"CAL:DONE"
    -> "CAL:NEED:1,3"      fingers (1 = thumb) without a usable calibration; gestures are off until fixed
    <- "CAL"               start 10 s calibration (open & close hand slowly several times).
                           Fingers that do not move keep their previous calibration.

  Board: Arduino Nano -> Tools > Board: Arduino Nano, Processor: ATmega328P (try "Old Bootloader" if upload fails).
  Do NOT use D0/D1 for the HC-05 (shared with USB).

  GESTURES (1 = bent, order Thumb,Index,Middle,Ring,Pinky) - keep in sync with src/lib/gestures.js
*/
#include <SoftwareSerial.h>
#include <EEPROM.h>

const uint8_t NUM = 5;
const uint8_t PINS[NUM] = {A0, A1, A2, A3, A4};
// ---- HC-05 link settings -------------------------------------------------
// No data in the web app? Flip SWAP_BT_PINS to 1 and re-upload (no rewiring needed).
//   0 : Nano D2 = RX (HC-05 TXD),  D3 = TX (HC-05 RXD)   <- documented wiring
//   1 : Nano D3 = RX (HC-05 TXD),  D2 = TX (HC-05 RXD)   <- if the two wires are crossed
#define SWAP_BT_PINS 0
#define BT_BAUD 9600   // try 38400 or 115200 if your HC-05 was configured differently
#if SWAP_BT_PINS
SoftwareSerial bt(3, 2);  // RX, TX
#else
SoftwareSerial bt(2, 3);  // RX, TX
#endif

// bit 4 = thumb ... bit 0 = pinky
const uint8_t PATTERNS[] = {
  0b11111,  // 1 Fist
  0b00000,  // 2 Open hand
  0b10111,  // 3 Point (index straight)
  0b10011,  // 4 Peace (index+middle)
  0b01111,  // 5 Thumbs up
  0b11110,  // 6 Pinky only
  0b10110,  // 7 Rock (index+pinky)
  0b10001,  // 8 Three fingers (index,middle,ring)
  0b10000,  // 9 Four fingers (only thumb folded)
};
const uint8_t NUM_GESTURES = sizeof(PATTERNS);

// 1 : 5V -> flex -> pin -> 10k -> GND  (bending LOWERS the reading)  <- this glove
// 0 : 5V -> 10k -> pin -> flex -> GND  (bending RAISES the reading)
// If every gesture comes out inverted (fist detected as open hand), flip this.
#define BENT_READS_LOW 1

// Everything is sent to both the HC-05 and USB serial, so the glove also works/debugs over the USB cable.
class Both : public Print {
 public:
  size_t write(uint8_t c) { Serial.write(c); return bt.write(c); }
  using Print::write;
} out;

const unsigned long STABLE_MS = 400;   // pattern must hold this long
const unsigned long CAL_MS = 10000;
const int MIN_SPAN = 25;               // smallest usable straight-to-bent change; keep in sync with src/App.jsx
const int EE_MAGIC = 0, EE_DATA = 2;

int lo[NUM], hi[NUM];                  // calibrated lowest / highest readings
bool bent[NUM];
uint8_t candidate = 0xFF, lastSent = 0xFF;
unsigned long candSince = 0, lastStream = 0;
bool calibrating = false;
unsigned long calStart = 0;
int calMin[NUM], calMax[NUM];
String cmdBt, cmdUsb;

void loadCal() {
  if (EEPROM.read(EE_MAGIC) == 0x6E) {
    for (uint8_t i = 0; i < NUM; i++) {
      EEPROM.get(EE_DATA + i * 4, lo[i]);
      EEPROM.get(EE_DATA + i * 4 + 2, hi[i]);
    }
  } else {  // never calibrated
    for (uint8_t i = 0; i < NUM; i++) { lo[i] = 0; hi[i] = 0; }
  }
}

bool fingerOk(uint8_t i) { return hi[i] - lo[i] >= MIN_SPAN; }

bool allOk() {
  for (uint8_t i = 0; i < NUM; i++) if (!fingerOk(i)) return false;
  return true;
}

void saveCal() {
  EEPROM.update(EE_MAGIC, 0x6E);
  for (uint8_t i = 0; i < NUM; i++) {
    EEPROM.put(EE_DATA + i * 4, lo[i]);
    EEPROM.put(EE_DATA + i * 4 + 2, hi[i]);
  }
}

void startCal() {
  calibrating = true;
  calStart = millis();
  for (uint8_t i = 0; i < NUM; i++) { calMin[i] = 1023; calMax[i] = 0; }
  out.println(F("CAL:START"));
}

int readFlex(uint8_t pin) {  // average of 8 to reject noise
  int sum = 0;
  for (uint8_t k = 0; k < 8; k++) sum += analogRead(pin);
  return sum / 8;
}

void setup() {
#if BENT_READS_LOW
  // ~100k flex sensors over 10k give well under 1 V, so use the 1.1 V reference for ~4.6x more resolution.
  analogReference(INTERNAL);
  for (uint8_t k = 0; k < 10; k++) { analogRead(A0); delay(5); }  // let the reference settle
#endif
  Serial.begin(9600);
  bt.begin(BT_BAUD);
  loadCal();
}

void readCommands(Stream &in, String &cmd) {
  while (in.available()) {
    char c = in.read();
    if (c == '\n' || c == '\r') {
      cmd.trim();
      if (cmd == "CAL") startCal();
      cmd = "";
    } else if (cmd.length() < 16) cmd += c;
  }
}

void loop() {
  readCommands(bt, cmdBt);
  readCommands(Serial, cmdUsb);

  int raw[NUM];
  for (uint8_t i = 0; i < NUM; i++) raw[i] = readFlex(PINS[i]);

  if (calibrating) {
    for (uint8_t i = 0; i < NUM; i++) {
      if (raw[i] < calMin[i]) calMin[i] = raw[i];
      if (raw[i] > calMax[i]) calMax[i] = raw[i];
    }
    if (millis() - calStart > CAL_MS) {
      for (uint8_t i = 0; i < NUM; i++) {
        if (calMax[i] - calMin[i] >= MIN_SPAN) { lo[i] = calMin[i]; hi[i] = calMax[i]; }
      }
      saveCal();
      calibrating = false;
      lastSent = 0xFF;
      out.println(F("CAL:DONE"));
    }
  } else if (allOk()) {
    // threshold with hysteresis at 40% / 60% of span. BENT_READS_LOW picks which end is "bent".
    uint8_t mask = 0;
    for (uint8_t i = 0; i < NUM; i++) {
      int span = hi[i] - lo[i];
      int low = lo[i] + span * 4 / 10, high = lo[i] + span * 6 / 10;
      if (raw[i] > high) bent[i] = !BENT_READS_LOW;
      else if (raw[i] < low) bent[i] = BENT_READS_LOW;
      if (bent[i]) mask |= 1 << (NUM - 1 - i);
    }

    if (mask != candidate) { candidate = mask; candSince = millis(); }
    else if (millis() - candSince >= STABLE_MS && candidate != lastSent) {
      lastSent = candidate;
      for (uint8_t g = 0; g < NUM_GESTURES; g++) {
        if (PATTERNS[g] == candidate) {
          out.print(F("G:")); out.println(g + 1);
          break;
        }
      }
    }
  }

  if (millis() - lastStream > 200) {
    lastStream = millis();
    out.print(F("S:"));
    for (uint8_t i = 0; i < NUM; i++) { out.print(raw[i]); if (i < NUM - 1) out.print(','); }
    out.println();
    if (!calibrating && !allOk()) {
      out.print(F("CAL:NEED:"));
      bool first = true;
      for (uint8_t i = 0; i < NUM; i++) {
        if (fingerOk(i)) continue;
        if (!first) out.print(',');
        out.print(i + 1);
        first = false;
      }
      out.println();
    }
  }
  delay(5);
}
