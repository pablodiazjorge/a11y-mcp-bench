import {
  booleanAttribute,
  Component,
  computed,
  contentChild,
  Directive,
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
 * The control of an `app-field`: an `<input>`, a `<select>` or a checkbox that a Signal Forms
 * field binds (`[formField]`). It gives the control its `id`, ties it to the field's hint and
 * error with `aria-describedby`, and sets `aria-invalid` once the field is touched and invalid
 * (ADR 0010, decision 3). Neither Signal Forms nor the browser sets these.
 *
 * The `id` comes from the field's name in the form, such as `checkout-shipping-city`: fixed from
 * one load to the next, unique in the form, and with no number at its end, which a finding's
 * identifier would drop as a counter (ADR 0004).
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
