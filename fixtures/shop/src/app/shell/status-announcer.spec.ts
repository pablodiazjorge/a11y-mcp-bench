import { effect } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { REPEAT_DELAY_MS, StatusAnnouncer } from './status-announcer';

describe('StatusAnnouncer', () => {
  let announcer: StatusAnnouncer;

  beforeEach(() => {
    vi.useFakeTimers();
    announcer = TestBed.inject(StatusAnnouncer);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts silent, and says a new text at once', () => {
    expect(announcer.message()).toBe('');

    announcer.say('16 products');

    expect(announcer.message()).toBe('16 products');
  });

  it('empties the region for a moment to say the same text again', () => {
    announcer.say('4 products');

    announcer.say('4 products');

    expect(announcer.message()).toBe('');
    vi.advanceTimersByTime(REPEAT_DELAY_MS);
    expect(announcer.message()).toBe('4 products');
  });

  it('says a newer text instead of a repeat that has not come yet', () => {
    announcer.say('4 products');
    announcer.say('4 products');

    announcer.say('Loading products…');
    vi.advanceTimersByTime(REPEAT_DELAY_MS);

    expect(announcer.message()).toBe('Loading products…');
  });

  it('makes an effect that calls it no reader of the text', () => {
    let runs = 0;
    TestBed.runInInjectionContext(() =>
      effect(() => {
        runs++;
        // A cap, so that a dependency fails the test instead of looping forever.
        if (runs <= 5) announcer.say('4 products');
      }),
    );
    TestBed.tick();

    announcer.say('Loading products…');
    TestBed.tick();
    vi.advanceTimersByTime(REPEAT_DELAY_MS);
    TestBed.tick();

    expect(runs).toBe(1);
  });

  it('falls silent at once', () => {
    announcer.say('4 products');
    announcer.say('4 products');

    announcer.say('');
    vi.advanceTimersByTime(REPEAT_DELAY_MS);

    expect(announcer.message()).toBe('');
  });
});
