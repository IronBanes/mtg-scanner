// MTG Scanner auto-feeder: ESP32 firmware (concept demo, untested on hardware).
//
// Loop: feed one card from the hopper -> carry it to the scan station (the stop finger holds it) -> wait for the
// phone's verdict -> set the sorter flap -> release the card into the GOOD or PROBLEM bin -> repeat until the
// hopper is empty.
//
// The phone talks to this board with light, not radio: in Feeder mode the app draws two patches at the bottom of
// its screen, and two light sensors in the sensor clip read them.
//   both lit  = READY   (the app is waiting for a card)
//   both dark = BUSY    (a card is in view and being read)
//   left only = GOOD    (card identified and added)
//   right only= PROBLEM (no match, glare, or unreadable within the app's time limit)
// The app holds GOOD / PROBLEM until the card has left the camera's view, then shows READY again.
//
// Board: ESP32 DevKit V1 (Arduino core 3.x). Library: ESP32Servo (Kevin Harrington / John K. Bennett).
// Motors: 2x 28BYJ-48 5 V steppers on ULN2003 boards. Servos: 2x SG90. Power: 5 V 3 A USB supply.

#include <ESP32Servo.h>

// ---------------------------------------------------------------- pins
const int FEED_PINS[4] = {13, 12, 14, 27};  // ULN2003 #1 IN1..IN4: hopper feed roller
const int BELT_PINS[4] = {26, 25, 33, 32};  // ULN2003 #2 IN1..IN4: conveyor belts
const int PIN_STOP_SERVO = 18;              // stop finger at the scan station
const int PIN_FLAP_SERVO = 19;              // sorter flap
const int PIN_CARD_SENSOR = 34;             // TCRT5000 analog out, under the station (input-only pin)
const int PIN_PATCH_GOOD = 35;              // phototransistor over the left screen patch (input-only)
const int PIN_PATCH_PROBLEM = 36;           // phototransistor over the right screen patch (VP, input-only)
const int PIN_BUZZER = 23;                  // optional piezo
const int PIN_BUTTON = 0;                   // the DevKit's BOOT button: start / stop

// ---------------------------------------------------------------- tuning
const int STOP_UP = 90, STOP_DOWN = 0;      // servo angles: finger raised (holds the card) / lowered
const int FLAP_GOOD = 110, FLAP_PROBLEM = 0;// servo angles: flap up on the divider (card drops into the near bin) / 25 deg ramp (-> far bin)
const int STEP_US = 1200;                   // half-step period: ~12 RPM on a 28BYJ-48
const unsigned long FEED_TIMEOUT_MS = 4000; // no card at the station by then = hopper empty or jammed
const unsigned long SETTLE_MS = 400;        // keep the belts running so the card squares up on the finger
const unsigned long RESULT_TIMEOUT_MS = 12000;
const unsigned long EJECT_EXTRA_MS = 700;   // belts keep running after the card has left the sensor
int cardThreshold = 1800;                   // TCRT5000 reading with a card above it (calibrated at start)
int patchThreshold = 1500;                  // light sensor reading for a lit patch (calibrated at start)

Servo stopServo, flapServo;
int cards = 0, good = 0, problem = 0;

// ---------------------------------------------------------------- steppers (half-step, no library)
const uint8_t HALF[8][4] = {{1,0,0,0},{1,1,0,0},{0,1,0,0},{0,1,1,0},{0,0,1,0},{0,0,1,1},{0,0,0,1},{1,0,0,1}};
int feedPhase = 0, beltPhase = 0;
void coil(const int pins[4], int phase) { for (int i = 0; i < 4; i++) digitalWrite(pins[i], HALF[phase][i]); }
void release(const int pins[4]) { for (int i = 0; i < 4; i++) digitalWrite(pins[i], LOW); }  // no holding current
// one half-step of either or both motors
void step(bool feed, bool belt) {
  if (feed) { feedPhase = (feedPhase + 1) & 7; coil(FEED_PINS, feedPhase); }
  if (belt) { beltPhase = (beltPhase + 1) & 7; coil(BELT_PINS, beltPhase); }
  delayMicroseconds(STEP_US);
}

// ---------------------------------------------------------------- sensors
bool cardAtStation() { return analogRead(PIN_CARD_SENSOR) > cardThreshold; }
enum Signal { READY, BUSY, GOOD, PROBLEM };
Signal readSignal() {
  bool g = analogRead(PIN_PATCH_GOOD) > patchThreshold, p = analogRead(PIN_PATCH_PROBLEM) > patchThreshold;
  return g && p ? READY : g ? GOOD : p ? PROBLEM : BUSY;
}
// a signal that holds steady for 150 ms (the screen and the sensors flicker a little)
Signal steadySignal() {
  Signal s = readSignal();
  unsigned long t = millis();
  while (millis() - t < 150) { if (readSignal() != s) { s = readSignal(); t = millis(); } delay(5); }
  return s;
}
bool waitFor(Signal want, unsigned long ms) {
  unsigned long t = millis();
  while (millis() - t < ms) { if (steadySignal() == want) return true; }
  return false;
}

void beep(int n) {
  for (int i = 0; i < n; i++) { digitalWrite(PIN_BUZZER, HIGH); delay(120); digitalWrite(PIN_BUZZER, LOW); delay(120); }
}
bool buttonPressed() {
  if (digitalRead(PIN_BUTTON) == LOW) { delay(30); while (digitalRead(PIN_BUTTON) == LOW) delay(10); return true; }
  return false;
}

// ---------------------------------------------------------------- the three moves
// Feed one card: the roller pushes the bottom card under the gate onto the belts, which carry it to the finger.
bool feedOne() {
  stopServo.write(STOP_UP);
  unsigned long t = millis();
  while (!cardAtStation()) {
    if (millis() - t > FEED_TIMEOUT_MS) { release(FEED_PINS); release(BELT_PINS); return false; }
    // the roller only needs to start the card; once the belts have it, stop the roller so it can't pull a second card
    step(millis() - t < 1500, true);
  }
  release(FEED_PINS);
  t = millis();
  while (millis() - t < SETTLE_MS) step(false, true);  // belts slip under the stopped card: it squares up
  release(BELT_PINS);
  return true;
}
// Release the card into the bin the flap points at.
void eject(bool isGood) {
  flapServo.write(isGood ? FLAP_GOOD : FLAP_PROBLEM);
  delay(250);
  stopServo.write(STOP_DOWN);
  delay(150);
  unsigned long t = millis();
  while (cardAtStation() && millis() - t < 3000) step(false, true);
  t = millis();
  while (millis() - t < EJECT_EXTRA_MS) step(false, true);
  release(BELT_PINS);
  stopServo.write(STOP_UP);
}

// ---------------------------------------------------------------- setup and loop
void calibrate() {
  // with no card at the station and the app showing READY (both patches lit):
  long dark = 0, lit = 0;
  for (int i = 0; i < 32; i++) { dark += analogRead(PIN_CARD_SENSOR); lit += min(analogRead(PIN_PATCH_GOOD), analogRead(PIN_PATCH_PROBLEM)); delay(5); }
  dark /= 32; lit /= 32;
  cardThreshold = dark + 400;      // a card reflects more IR than the black bed
  patchThreshold = lit * 6 / 10;   // a lit patch reads well above a dark one
  Serial.printf("calibrated: card > %d, patch > %d\n", cardThreshold, patchThreshold);
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) { pinMode(FEED_PINS[i], OUTPUT); pinMode(BELT_PINS[i], OUTPUT); }
  release(FEED_PINS); release(BELT_PINS);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  analogReadResolution(12);
  stopServo.attach(PIN_STOP_SERVO); flapServo.attach(PIN_FLAP_SERVO);
  stopServo.write(STOP_UP); flapServo.write(FLAP_GOOD);
  Serial.println("Feeder ready: put the phone in Feeder mode (READY patches lit), load the hopper, press BOOT.");
}

void loop() {
  if (!buttonPressed()) return;
  calibrate();
  cards = good = problem = 0;
  beep(1);
  while (true) {
    if (buttonPressed()) { Serial.println("stopped"); break; }
    if (!waitFor(READY, 8000)) { Serial.println("app not READY: is Feeder mode on?"); beep(3); break; }
    if (!feedOne()) { Serial.printf("hopper empty: %d cards, %d good, %d problem\n", cards, good, problem); beep(2); break; }
    cards++;
    // the app goes BUSY when it sees the card, then GOOD or PROBLEM; no verdict in time counts as a problem
    Signal s = BUSY;
    unsigned long t = millis();
    while (millis() - t < RESULT_TIMEOUT_MS) { s = steadySignal(); if (s == GOOD || s == PROBLEM) break; }
    bool isGood = s == GOOD;
    if (isGood) good++; else problem++;
    Serial.printf("card %d: %s\n", cards, isGood ? "GOOD" : (s == PROBLEM ? "PROBLEM" : "PROBLEM (no answer)"));
    eject(isGood);
  }
}
