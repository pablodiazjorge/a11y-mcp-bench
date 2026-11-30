import {
  afterRenderEffect,
  booleanAttribute,
  Component,
  computed,
  contentChild,
  Directive,
  DOCUMENT,
  inject,
  input,
} from '@angular/core';
import { FormField } from '@angular/forms/signals';

/**
 * The `id` of the control of a field named `name` in its form, such as `checkout-shipping-city` for
 * `checkout.shipping.city`. The control and every link to it, such as one of a summary of errors,
 * take it from here.
 */
export function fieldId(name: string): string {
  return name.replaceAll('.', '-');
}

/**
 * The focused element when part of it, or of the room that its `scroll-margin` keeps for its
 * focus indicator, is outside the viewport, in a new object each time, so that the same element
 * pushed out twice is scrolled twice; otherwise `null`. A control that ends exactly at the edge
 * of the window would have its indicator cut off.
 */
function focusedOutOfView(document: Document): { element: Element } | null {
  const element = document.activeElement;
  const view = document.defaultView;
  if (element === null || element === document.body || view === null) return null;
  const box = element.getBoundingClientRect();
  const style = view.getComputedStyle(element);
  const margin = (value: string) => {
    const pixels = Number.parseFloat(value);
    return Number.isNaN(pixels) ? 0 : pixels;
  };
  const inView =
    box.top - margin(style.scrollMarginTop) >= 0 &&
    box.left - margin(style.scrollMarginLeft) >= 0 &&
    box.bottom + margin(style.scrollMarginBottom) <= view.innerHeight &&
    box.right + margin(style.scrollMarginRight) <= view.innerWidth;
  return inView ? null : { element };
}

/**
 * The control of an `app-field`: an `<input>`, a `<select>` or a checkbox that a Signal Forms
 * field binds (`[formField]`). It gives the control its `id`, ties it to the field's hint and
 * error with `aria-describedby`, and sets `aria-invalid` once the field is touched and invalid
 * (ADR 0010, decision 3). Neither Signal Forms nor the browser sets these.
 *
 * The `id` comes from the field's name in the form, such as `checkout-shipping-city`: fixed from
 * one load to the next, unique in the form, and with no number at its end, which a finding's
 * identifier would drop as a counter (ADR 0004).
 *
 * When the error shows or goes, the form below it moves. The error shows as the user leaves the
 * field, so the control that has just taken focus is the one that moves: near the bottom of the
 * window, it would leave the screen, and a keyboard user would lose where they are. Once the
 * error is drawn, the focused control is scrolled back into view, only when part of it is out,
 * and by the least distance; focus does not move.
 */
@Directive({
  selector: '[appFieldControl]',
  host: {
    '[id]': 'id()',
    '[attr.aria-describedby]': 'describedBy()',
    '[attr.aria-invalid]': "error() ? 'true' : null",
  },
})
export class FieldControl {
  private readonly formField = inject(FormField);
  private readonly host = inject(AppField, { optional: true });

  readonly id = computed(() => fieldId(this.formField.state().name()));
  /**
   * The field's first error, once the field is touched: when the user leaves it, or submits the
   * form. An error shown while the user still types would interrupt them.
   */
  readonly error = computed(() => {
    const state = this.formField.state();
    return state.touched() && state.invalid() ? (state.errors()[0]?.message ?? '') : '';
  });
  /** The hint and the error, when there is either; an empty description would add nothing. */
  protected readonly describedBy = computed(() => {
    const ids = [
      this.host?.hint() ? `${this.id()}-hint` : '',
      this.error() ? `${this.id()}-error` : '',
    ].filter((id) => id !== '');
    return ids.length === 0 ? null : ids.join(' ');
  });

  constructor() {
    const document = inject(DOCUMENT);
    // `undefined` until the first render, when no error has shown or gone yet.
    let shown: string | undefined;
    afterRenderEffect({
      earlyRead: () => {
        const error = this.error();
        const changed = shown !== undefined && error !== shown;
        shown = error;
        return changed ? focusedOutOfView(document) : null;
      },
      write: (pushed) => {
        pushed()?.element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      },
    });
  }
}

/**
 * A field of a form: its label, its control, given as content with `appFieldControl`, an optional
 * hint and its error text, each with an `id` that the control's `aria-describedby` names
 * (ADR 0010, decision 3). It works with an `<input>`, a `<select>` and a checkbox, which takes
 * `inline` so that its label follows the box.
 *
 * ```html
 * <app-field label="City">
 *   <input appFieldControl autocomplete="shipping address-level2" [formField]="form.city" />
 * </app-field>
 * ```
 */
@Component({
  selector: 'app-field',
  templateUrl: './field.html',
  styleUrl: './field.css',
})
export class AppField {
  readonly label = input.required<string>();
  /** A line under the label that says what the field takes, such as an example. */
  readonly hint = input('');
  /** A checkbox, whose label follows the box on screen. */
  readonly inline = input(false, { transform: booleanAttribute });

  protected readonly control = contentChild.required(FieldControl);
}
