// MTG Scanner auto-feeder: ESP32 firmware (concept demo, untested on hardware).
//
// Loop: feed one card from the hopper -> carry it onto the stop finger under the phone -> wait for the phone's
// verdict -> (bad card: flap up) -> drop the finger and run the card off the belts into its drawer -> repeat until the
// hopper is empty.
//
// Every pin, distance and servo setting comes from layout.h, which make_docs.py writes from the same layout.py the
// 3D model is built from. Don't put numbers for the machine here: change layout.py and run make_docs.py.
//
// The phone talks to this board with light, not radio: in Feeder mode the app draws two patches at the bottom of
// its screen, and two light sensors in the sensor clip read them.
//   both lit  = READY   (the app is waiting for a card)
//   both dark = BUSY    (a card is in view and being read)
//   left only = GOOD    (card identified and added)
//   right only= PROBLEM (no match, glare, or unreadable within the app's time limit)
// The app holds GOOD / PROBLEM until the card has left the camera's view, then shows READY again.
//
// Board: ESP32 DevKit V1 (Arduino core 3.x). Library: ESP32Servo. Motors: 2x 28BYJ-48 5 V steppers on ULN2003
// boards. Servos: 2x SG90. Power: 5 V 3 A.

#include <ESP32Servo.h>
#include "layout.h"

int cardThreshold = 1800;    // TCRT5000 reading with a card over it (calibrated at start)
int patchThreshold = 1500;   // light-sensor reading for a lit patch (calibrated at start)

Servo stopServo, flapServo;
int cards = 0, good = 0, problem = 0;

// What the phone's two patches say. Declared before any function: the Arduino IDE puts its function prototypes
// above the first function, so a type declared later can't be used in them. The SIG_ prefix keeps clear of names the
// ESP32 core already uses (BUSY is one).
enum Signal { SIG_READY, SIG_BUSY, SIG_GOOD, SIG_PROBLEM, SIG_UNSURE };   // UNSURE: nothing held steady before the deadline

// ---------------------------------------------------------------- steppers (half-step, no library)
const uint8_t HALF[8][4] = {{1,0,0,0},{1,1,0,0},{0,1,0,0},{0,1,1,0},{0,0,1,0},{0,0,1,1},{0,0,0,1},{1,0,0,1}};
int feedPhase = 0, beltPhase = 0;
void coil(const int pins[4], int phase) { for (int i = 0; i < 4; i++) digitalWrite(pins[i], HALF[phase][i]); }
void release(const int pins[4]) { for (int i = 0; i < 4; i++) digitalWrite(pins[i], LOW); }  // no holding current
// one half-step of either or both motors
void step(bool feed, bool belt) {
  if (feed) { feedPhase = (feedPhase + FEED_DIR + 8) & 7; coil(FEED_PINS, feedPhase); }
  if (belt) { beltPhase = (beltPhase + BELT_DIR + 8) & 7; coil(BELT_PINS, beltPhase); }
  delayMicroseconds(STEP_US);
}
long stepsFor(float mm) { return (long)(mm / MM_PER_STEP + 0.5f); }

// ---------------------------------------------------------------- sensors
int readAvg(int pin) { long s = 0; for (int i = 0; i < 8; i++) s += analogRead(pin); return s / 8; }
bool cardAtStation() { return readAvg(PIN_CARD_SENSOR) > cardThreshold; }

// Run the belts (and the roller, if feed) for mm, stopping early when until() turns true. True if it did.
bool run(float mm, bool feed, bool (*until)() = nullptr) {
  long n = stepsFor(mm);
  for (long i = 0; i < n; i++) {
    if (until && (i & 15) == 0 && until()) return true;
    step(feed, true);
  }
  return until ? until() : false;
}

Signal readSignal() {
  bool g = readAvg(PIN_PATCH_GOOD) > patchThreshold, p = readAvg(PIN_PATCH_PROBLEM) > patchThreshold;
  return g && p ? SIG_READY : g ? SIG_GOOD : p ? SIG_PROBLEM : SIG_BUSY;
}
bool before(unsigned long deadline) { return (long)(deadline - millis()) > 0; }
// A signal that has held for 150 ms, and finished holding before the deadline (a millis() time); else UNSURE.
// OLED screens flicker (PWM dimming): the 1 uF across each sensor's 10 k resistor and the 8-read average smooth that.
Signal steadySignal(unsigned long deadline) {
  Signal s = readSignal();
  unsigned long t = millis();
  while (true) {
    unsigned long now = millis();               // one clock reading for both tests, so nothing counts past the deadline
    if ((long)(deadline - now) <= 0) return SIG_UNSURE;
    if (now - t >= 150) return s;
    delay(5);
    Signal n = readSignal();
    if (n != s) { s = n; t = millis(); }
  }
}
bool waitFor(Signal want, unsigned long ms) {
  unsigned long deadline = millis() + ms;
  while (before(deadline)) { if (steadySignal(deadline) == want) return true; }
  return false;
}

void beep(int n) {
  for (int i = 0; i < n; i++) { digitalWrite(PIN_BUZZER, HIGH); delay(120); digitalWrite(PIN_BUZZER, LOW); delay(120); }
}
// BOOT presses are caught by an interrupt and remembered, so a quick press during a card's cycle isn't missed. The
// run checks it between cards: after the last card is in its drawer and the motors are off, before the next feed.
volatile bool pressed = false;
volatile unsigned long lastEdge = 0;
// On every edge: a press is a fall to LOW after 50 ms with no edges. Contact bounce (on pressing and on releasing)
// comes in edges a few ms apart, so it never counts as a second press, however long the button was held.
void IRAM_ATTR onButton() {
  unsigned long now = millis();
  if (digitalRead(PIN_BUTTON) == LOW && now - lastEdge > 50) pressed = true;
  lastEdge = now;
}
bool buttonPressed() {
  if (!pressed) return false;
  pressed = false;
  return true;
}

// ---------------------------------------------------------------- the moves
// Feed one card onto the finger. False if no card arrives (hopper empty or jammed).
bool feedOne() {
  stopServo.writeMicroseconds(STOP_UP_US);
  delay(150);
  // a. roller and belts together (same surface speed): the bottom card comes fully out of the hopper. The next
  //    card is pushed a few mm under the gate at the end, which is fine: the next feed starts from there.
  run(FEED_MM, true);
  release(FEED_PINS);
  // b. belts carry it to the sensor, which only sees it near the finger
  if (!run(SEEK_MM, false, cardAtStation)) { release(BELT_PINS); return false; }
  // c. a little further: onto the finger, square. The belts slip under the stopped card.
  run(SETTLE_MM, false);
  release(BELT_PINS);
  return true;
}
// Run the card off the belts into its drawer. The flap rests as the ramp to the GOOD drawer; it stands up as a
// wall only for a bad card (which then drops into the PROBLEM drawer) and goes straight back afterwards.
void eject(bool isGood) {
  if (!isGood) { flapServo.write(FLAP_PROBLEM_DEG); delay(350); }
  stopServo.writeMicroseconds(STOP_DOWN_US);
  delay(150);
  run(EJECT_MM, false);
  release(BELT_PINS);
  stopServo.writeMicroseconds(STOP_UP_US);
  if (!isGood) { delay(400); flapServo.write(FLAP_GOOD_DEG); delay(350); }   // card has dropped: back to the ramp
}

// ---------------------------------------------------------------- setup and loop
void calibrate() {
  // with no card at the station and the app showing READY (both patches lit):
  long dark = 0, lit = 0;
  for (int i = 0; i < 32; i++) {
    dark += analogRead(PIN_CARD_SENSOR);
    lit += min(analogRead(PIN_PATCH_GOOD), analogRead(PIN_PATCH_PROBLEM));
    delay(5);
  }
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
  attachInterrupt(digitalPinToInterrupt(PIN_BUTTON), onButton, CHANGE);
  analogReadResolution(12);
  stopServo.attach(PIN_STOP_SERVO, 500, 2400); flapServo.attach(PIN_FLAP_SERVO, 500, 2400);
  stopServo.writeMicroseconds(STOP_UP_US); flapServo.write(FLAP_GOOD_DEG);
  Serial.println("Feeder ready: put the phone in Feeder mode (READY patches lit), load the hopper, press BOOT.");
}

void loop() {
  if (!buttonPressed()) return;
  calibrate();
  cards = good = problem = 0;
  beep(1);
  while (true) {
    if (buttonPressed()) { Serial.println("stopped"); break; }   // a press any time during the last card
    if (!waitFor(SIG_READY, 8000)) { Serial.println("app not READY: is Feeder mode on?"); beep(3); break; }
    if (buttonPressed()) { Serial.println("stopped"); break; }   // a press while waiting for READY
    if (!feedOne()) {
      Serial.printf("no card reached the finger (hopper empty or jammed): %d cards, %d good, %d problem\n",
                    cards, good, problem);
      beep(2);
      break;
    }
    cards++;
    // the app goes BUSY when it sees the card, then GOOD or PROBLEM; no verdict in time counts as a problem
    Signal s = SIG_UNSURE;
    unsigned long deadline = millis() + RESULT_TIMEOUT_MS;
    while (before(deadline)) { s = steadySignal(deadline); if (s == SIG_GOOD || s == SIG_PROBLEM) break; }
    bool isGood = s == SIG_GOOD;
    if (isGood) good++; else problem++;
    Serial.printf("card %d: %s\n", cards, isGood ? "GOOD" : (s == SIG_PROBLEM ? "PROBLEM" : "PROBLEM (no answer)"));
    eject(isGood);
  }
}
