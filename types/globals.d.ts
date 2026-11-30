// Globals the type checker can't see from app.js / insights.js alone.

/** Tesseract.js, loaded from the CDN by index.html before app.js. */
declare const Tesseract: any;

interface Window {
  /** Older Safari's prefixed AudioContext (app.js beep). */
  webkitAudioContext: typeof AudioContext;
  /** Tesseract.js on window, checked while it loads (app.js getWorker). */
  Tesseract: any;
  /** Helpers exposed for testing in the browser console (app.js). */
  __mtg: any;
  /** Insights helpers exposed for testing (insights.js). */
  __insights: any;
}
