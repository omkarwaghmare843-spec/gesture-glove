/*
  Gesture Glove - Arduino Nano (or Uno) + 5 flex sensors + HC-05

  WIRING
    Each flex sensor: 5V -> flex -> A_n -> 10k resistor -> GND   (voltage divider)
      Thumb A0, Index A1, Middle A2, Ring A3, Pinky A4
    HC-05:  VCC -> 5V, GND -> GND
            HC-05 TXD -> Nano D2 (SoftwareSerial RX)
            HC-05 RXD <- Nano D3 (SoftwareSerial TX) THROUGH a divider (1k from D3, 2k to GND, tap -> HC-05 RXD)
            (HC-05 RX is 3.3 V logic)
    HC-05 default baud 9600 (data mode).

  PROTOCOL (9600 baud, newline-terminated)
    -> "G:<1..8>"          stable gesture detected (sent once per new gesture)
    -> "S:a,b,c,d,e"       raw readings ~5 Hz
    -> "CAL:START"/"CAL:DONE"
    <- "CAL"               start 6 s calibration (open & close hand slowly several times)

  Board: Arduino Nano -> Tools > Board: Arduino Nano, Processor: ATmega328P (Old Bootloader) for clones.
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
const uint8_t PATTERNS[8] = {
  0b11111,  // 1 Fist
  0b00000,  // 2 Open hand
  0b10111,  // 3 Point (index straight)
  0b10011,  // 4 Peace (index+middle)
  0b01111,  // 5 Thumbs up
  0b11110,  // 6 Pinky only
  0b10110,  // 7 Rock (index+pinky)
  0b10001,  // 8 Three fingers (index,middle,ring)
};

const unsigned long STABLE_MS = 400;   // pattern must hold this long
const unsigned long CAL_MS = 6000;
const int EE_MAGIC = 0, EE_DATA = 2;

int lo[NUM], hi[NUM];                  // calibrated straight / bent readings
bool bent[NUM];
uint8_t candidate = 0xFF, lastSent = 0xFF;
unsigned long candSince = 0, lastStream = 0;
bool calibrating = false;
unsigned long calStart = 0;
int calMin[NUM], calMax[NUM];
String cmd;

void loadCal() {
  if (EEPROM.read(EE_MAGIC) == 0x6C) {
    for (uint8_t i = 0; i < NUM; i++) {
      EEPROM.get(EE_DATA + i * 4, lo[i]);
      EEPROM.get(EE_DATA + i * 4 + 2, hi[i]);
    }
  } else {  // sane defaults; calibrate for best results
    for (uint8_t i = 0; i < NUM; i++) { lo[i] = 300; hi[i] = 600; }
  }
}

void saveCal() {
  EEPROM.update(EE_MAGIC, 0x6C);
  for (uint8_t i = 0; i < NUM; i++) {
    EEPROM.put(EE_DATA + i * 4, lo[i]);
    EEPROM.put(EE_DATA + i * 4 + 2, hi[i]);
  }
}

void startCal() {
  calibrating = true;
  calStart = millis();
  for (uint8_t i = 0; i < NUM; i++) { calMin[i] = 1023; calMax[i] = 0; }
  bt.println(F("CAL:START"));
}

void setup() {
  bt.begin(BT_BAUD);
  loadCal();
}

void handleCommands() {
  while (bt.available()) {
    char c = bt.read();
    if (c == '\n' || c == '\r') {
      cmd.trim();
      if (cmd == "CAL") startCal();
      cmd = "";
    } else if (cmd.length() < 16) cmd += c;
  }
}

void loop() {
  handleCommands();

  int raw[NUM];
  for (uint8_t i = 0; i < NUM; i++) raw[i] = analogRead(PINS[i]);

  if (calibrating) {
    for (uint8_t i = 0; i < NUM; i++) {
      if (raw[i] < calMin[i]) calMin[i] = raw[i];
      if (raw[i] > calMax[i]) calMax[i] = raw[i];
    }
    if (millis() - calStart > CAL_MS) {
      for (uint8_t i = 0; i < NUM; i++) {
        // flex sensors read higher (or lower) when bent depending on wiring; we only need the span
        if (calMax[i] - calMin[i] > 30) { lo[i] = calMin[i]; hi[i] = calMax[i]; }
      }
      saveCal();
      calibrating = false;
      lastSent = 0xFF;
      bt.println(F("CAL:DONE"));
    }
  } else {
    // threshold with hysteresis at 40% / 60% of span. "bent" = reading nearer hi.
    uint8_t mask = 0;
    for (uint8_t i = 0; i < NUM; i++) {
      int span = hi[i] - lo[i];
      int low = lo[i] + span * 4 / 10, high = lo[i] + span * 6 / 10;
      if (raw[i] > high) bent[i] = true;
      else if (raw[i] < low) bent[i] = false;
      if (bent[i]) mask |= 1 << (NUM - 1 - i);
    }

    if (mask != candidate) { candidate = mask; candSince = millis(); }
    else if (millis() - candSince >= STABLE_MS && candidate != lastSent) {
      lastSent = candidate;
      for (uint8_t g = 0; g < 8; g++) {
        if (PATTERNS[g] == candidate) {
          bt.print(F("G:")); bt.println(g + 1);
          break;
        }
      }
    }
  }

  if (millis() - lastStream > 200) {
    lastStream = millis();
    bt.print(F("S:"));
    for (uint8_t i = 0; i < NUM; i++) { bt.print(raw[i]); if (i < NUM - 1) bt.print(','); }
    bt.println();
  }
  delay(5);
}
