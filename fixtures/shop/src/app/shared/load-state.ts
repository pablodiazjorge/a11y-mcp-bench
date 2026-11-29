import { Component, DestroyRef, effect, inject, input, output, untracked } from '@angular/core';
import { StatusAnnouncer } from '../shell/status-announcer';

/** Where a page's data stands. */
export type LoadStatus = 'loading' | 'error' | 'done';

/**
 * The state of a page's data. While the data loads, the page shows "Loading products…", and the
 * shell's status region, which is in the page from the start, says it too, politely. When the data
 * arrives, the region says the `done` text, if any, such as "16 products". An error is an alert
 * (`role="alert"`), read as soon as it appears, with a button to try again. When the page goes, the
 * region falls silent.
 */
@Component({
  selector: 'app-load-state',
  templateUrl: './load-state.html',
  styleUrl: './load-state.css',
})
export class LoadState {
  readonly status = input.required<LoadStatus>();
  /** What is loading, in a few words, such as "products". */
  readonly what = input.required<string>();
  /** What the status region says once the data has arrived, such as "16 products"; nothing by default. */
  readonly done = input('');
  /**
   * The data that the page shows, if the page gives it. Each new value has the region say the
   * `done` text again, even when the text is the same, as when a new filter of the catalog finds
   * as many products as the last one.
   */
  readonly data = input<unknown>();
  /** The user asks to load the data again. */
  readonly retry = output();

  constructor() {
    const announcer = inject(StatusAnnouncer);
    effect(() => {
      const status = this.status();
      // Read so that each new list says the `done` text again.
      this.data();
      const text =
        status === 'loading' ? `Loading ${this.what()}…` : status === 'done' ? this.done() : '';
      // The effect depends on its inputs alone, whatever `say` reads: a dependency on the
      // region's text would run it again at each change of that text, without end.
      untracked(() => {
        announcer.say(text);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      announcer.say('');
    });
  }
}
