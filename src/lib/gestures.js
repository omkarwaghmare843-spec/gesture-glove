// Finger order: thumb, index, middle, ring, pinky.  1 = bent, 0 = straight.
// Must match the table in firmware/gesture_glove/gesture_glove.ino
export const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'];

export const GESTURES = [
  { id: 1, name: 'Fist', pattern: [1, 1, 1, 1, 1], defaultText: 'Hello' },
  { id: 2, name: 'Open hand', pattern: [0, 0, 0, 0, 0], defaultText: 'Thank you' },
  { id: 3, name: 'Point (index)', pattern: [1, 0, 1, 1, 1], defaultText: 'I need help' },
  { id: 4, name: 'Peace (index + middle)', pattern: [1, 0, 0, 1, 1], defaultText: 'Yes' },
  { id: 5, name: 'Thumbs up', pattern: [0, 1, 1, 1, 1], defaultText: 'No' },
  { id: 6, name: 'Pinky only', pattern: [1, 1, 1, 1, 0], defaultText: 'Water please' },
  { id: 7, name: 'Rock (index + pinky)', pattern: [1, 0, 1, 1, 0], defaultText: 'I am hungry' },
  { id: 8, name: 'Three fingers', pattern: [1, 0, 0, 0, 1], defaultText: 'Please call someone' },
  { id: 9, name: 'Four fingers', pattern: [1, 0, 0, 0, 0], defaultText: 'Goodbye' },
];
