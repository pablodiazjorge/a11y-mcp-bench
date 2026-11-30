import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form, FormField, required, validate } from '@angular/forms/signals';
import { AppField, FieldControl } from './field';

/** A form with one field of each kind of control: an input, a select and a checkbox. */
@Component({
  selector: 'app-field-host',
  imports: [AppField, FieldControl, FormField],
  template: `
    <app-field label="City" hint="Such as Dublin">
      <input appFieldControl [formField]="sample.city" />
    </app-field>
    <app-field label="Country">
      <select appFieldControl [formField]="sample.country">
        <option value="">Choose a country</option>
        <option value="IE">Ireland</option>
      </select>
    </app-field>
    <app-field label="I accept the terms" inline>
      <input appFieldControl type="checkbox" [formField]="sample.terms" />
    </app-field>
  `,
})
class FieldHost {
  readonly sample = form(
    signal({ city: '', country: '', terms: false }),
    (path) => {
      required(path.city, { message: 'Enter the city.' });
      required(path.country, { message: 'Choose a country.' });
      validate(path.terms, ({ value }) =>
        value() ? undefined : { kind: 'terms', message: 'Accept the terms to go on.' },
      );
    },
    { name: 'sample' },
  );
}

async function host() {
  const fixture = TestBed.createComponent(FieldHost);
  await fixture.whenStable();
  const page = fixture.nativeElement as HTMLElement;
  const find = <T extends HTMLElement>(selector: string): T => {
    const element = page.querySelector<T>(selector);
    if (element === null) throw new Error(`nothing matches ${selector}`);
    return element;
  };
  /** Leaves a control, as Tab does, which touches its field. */
  const leave = async (control: HTMLElement) => {
    control.dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
  };
  /** Gives a control a value, as the user does. */
  const set = async (control: HTMLInputElement | HTMLSelectElement, value: string | boolean) => {
    if (typeof value === 'boolean' && control instanceof HTMLInputElement) control.checked = value;
    else control.value = String(value);
    control.dispatchEvent(new Event('input'));
    control.dispatchEvent(new Event('change'));
    await fixture.whenStable();
  };
  return { page, find, leave, set };
}

describe('AppField', () => {
  it.each([
    ['an input', 'sample-city', 'City'],
    ['a select', 'sample-country', 'Country'],
    ['a checkbox', 'sample-terms', 'I accept the terms'],
  ])('labels %s, whose id comes from its name in the form', async (_kind, id, label) => {
    const { find } = await host();

    const control = find(`#${id}`);
    expect(find(`label[for="${id}"]`).textContent.trim()).toBe(label);
    expect(control.hasAttribute('aria-invalid')).toBe(false);
  });

  it('ties the hint to its control from the start, and nothing else before the field is touched', async () => {
    const { find, page } = await host();

    expect(find('#sample-city').getAttribute('aria-describedby')).toBe('sample-city-hint');
    expect(find('#sample-city-hint').textContent.trim()).toBe('Such as Dublin');
    expect(find('#sample-country').hasAttribute('aria-describedby')).toBe(false);
    expect(find('#sample-terms').hasAttribute('aria-describedby')).toBe(false);
    expect(page.querySelectorAll('.error')).toHaveLength(0);
  });

  it.each([
    ['an input', 'sample-city', 'Enter the city.', 'sample-city-hint sample-city-error'],
    ['a select', 'sample-country', 'Choose a country.', 'sample-country-error'],
    ['a checkbox', 'sample-terms', 'Accept the terms to go on.', 'sample-terms-error'],
  ])(
    'shows the error of %s once touched and invalid, tied to it and marked invalid',
    async (_kind, id, message, describedBy) => {
      const { find, leave } = await host();

      await leave(find(`#${id}`));

      expect(find(`#${id}-error`).textContent.trim()).toBe(message);
      expect(find(`#${id}`).getAttribute('aria-describedby')).toBe(describedBy);
      expect(find(`#${id}`).getAttribute('aria-invalid')).toBe('true');
    },
  );

  it.each([
    ['an input', 'sample-city', 'Dublin', 'sample-city-hint'],
    ['a select', 'sample-country', 'IE', null],
    ['a checkbox', 'sample-terms', true, null],
  ] as const)(
    'drops the error of %s once its value is good',
    async (_kind, id, value, describedBy) => {
      const { find, leave, set, page } = await host();
      const control = find<HTMLInputElement | HTMLSelectElement>(`#${id}`);
      await leave(control);

      await set(control, value);

      expect(page.querySelector(`#${id}-error`)).toBeNull();
      expect(control.getAttribute('aria-describedby')).toBe(describedBy);
      expect(control.hasAttribute('aria-invalid')).toBe(false);
    },
  );

  describe('when an error moves the control that has focus', () => {
    /** Gives the country focus, at `top` in a window of jsdom's 768 px, and watches its scroll. */
    async function focusCountryAt(top: number) {
      const tools = await host();
      const country = tools.find<HTMLSelectElement>('#sample-country');
      country.focus();
      vi.spyOn(country, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 16, y: top, width: 384, height: 40 }),
      );
      // jsdom does not scroll, and has no `scrollIntoView`.
      const scroll = vi.fn();
      country.scrollIntoView = scroll;
      return { ...tools, country, scroll };
    }

    it('scrolls it back into view, by the least distance, when the error pushed it out', async () => {
      const { find, leave, country, scroll } = await focusCountryAt(740);

      // The city's error shows as the user leaves it, above the country, which has focus.
      await leave(find('#sample-city'));

      expect(find('#sample-city-error')).toBeTruthy();
      expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
      expect(document.activeElement).toBe(country);
    });

    it('leaves the page where it is when the control is still in view', async () => {
      const { find, leave, country, scroll } = await focusCountryAt(400);

      await leave(find('#sample-city'));

      expect(find('#sample-city-error')).toBeTruthy();
      expect(scroll).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(country);
    });

    it("scrolls it back when it ends at the window's edge, with no room for its focus ring", async () => {
      // The window of jsdom is 768 px high, and the country ends exactly there. Its scroll
      // margin, the room for its ring, is 13 px, as the app's styles give a form control.
      const realStyle = window.getComputedStyle.bind(window);
      const { find, leave, country, scroll } = await focusCountryAt(728);
      // jsdom does not compute `scroll-margin`, so the country's style says it here.
      const margins = {
        scrollMarginTop: '13px',
        scrollMarginRight: '13px',
        scrollMarginBottom: '13px',
        scrollMarginLeft: '13px',
      } as unknown as CSSStyleDeclaration;
      vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) =>
        element === country ? margins : realStyle(element, pseudo),
      );

      await leave(find('#sample-city'));

      expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    });

    it('scrolls it back when the error disappears and moves it up out of view', async () => {
      const { find, leave, set, scroll } = await focusCountryAt(-30);
      const city = find<HTMLInputElement>('#sample-city');
      await leave(city);
      scroll.mockClear();

      await set(city, 'Dublin');

      expect(scroll).toHaveBeenCalledOnce();
    });

    it("does not scroll on a field's first render, as when the billing fields appear", async () => {
      const outside = document.createElement('button');
      document.body.append(outside);
      outside.focus();
      vi.spyOn(outside, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ x: 16, y: 900, width: 120, height: 40 }),
      );
      const scroll = vi.fn();
      outside.scrollIntoView = scroll;

      await host();

      expect(scroll).not.toHaveBeenCalled();
      outside.remove();
    });
  });

  it('puts the label of a checkbox after the box on screen only, and first in the page', async () => {
    const { find } = await host();

    const row = find('#sample-terms').parentElement;
    expect(row?.classList.contains('inline')).toBe(true);
    expect(row?.firstElementChild?.tagName).toBe('LABEL');
  });
});
