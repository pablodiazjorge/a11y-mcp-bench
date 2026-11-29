import { Injectable, signal, untracked } from '@angular/core';

/**
 * How long the region stays empty before it says the same text again, in milliseconds: long
 * enough for a screen reader to see two changes, short enough that nobody sees the gap. A common
 * value, not measured here.
 */
export const REPEAT_DELAY_MS = 100;

/**
 * The text of the app's one status region, a polite live region in the shell (`role="status"`).
 * The region is in the page from the app's first render, empty, so a screen reader reads each
 * change of its text: a region that comes into the page with its text may not be read. Pages set
 * the text through this service, such as "Loading products…" and then "16 products".
 */
@Injectable({ providedIn: 'root' })
export class StatusAnnouncer {
  private readonly text = signal('');
  readonly message = this.text.asReadonly();
  private repeat: ReturnType<typeof setTimeout> | undefined;

  /**
   * Sets the text of the status region; an empty text says nothing. The same text again, as when
   * a new filter finds as many products as the last one, would leave the region as it is, and a
   * screen reader would say nothing. So the region is emptied and gets the text back a moment
   * later, which a screen reader reads as a new message.
   */
  say(text: string): void {
    clearTimeout(this.repeat);
    this.repeat = undefined;
    // Pages call this from an effect, which must not depend on the text that it writes: it would
    // run again at each change of the text, and an emptied region would loop forever.
    if (text === '' || text !== untracked(this.text)) {
      this.text.set(text);
      return;
    }
    this.text.set('');
    this.repeat = setTimeout(() => {
      this.repeat = undefined;
      this.text.set(text);
    }, REPEAT_DELAY_MS);
  }
}
