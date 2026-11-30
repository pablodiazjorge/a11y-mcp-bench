// The order's part of the API: one write, when the user places the order. It is a user's action,
// never a request at load, so an audit, which loads a page and never activates anything, sends
// none (ADR 0010).

import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import type { CartLine } from './product';

/** The path of the API's orders. */
export const ORDERS_PATH = '/api/orders';

/** A postal address, as the checkout form takes it. */
export interface Address {
  readonly name: string;
  readonly line1: string;
  readonly city: string;
  readonly postalCode: string;
  /** An ISO 3166 code, such as `IE`. */
  readonly country: string;
}

/** The ways to deliver an order. */
export const DELIVERY_OPTIONS = [
  { value: 'standard', name: 'Standard', days: '2 to 4 working days', priceCents: 0 },
  { value: 'express', name: 'Express', days: 'the next working day', priceCents: 900 },
] as const;

export type Delivery = (typeof DELIVERY_OPTIONS)[number]['value'];

/** What the shop needs to send an order. */
export interface OrderRequest {
  readonly email: string;
  readonly shipping: Address;
  readonly billing: Address;
  readonly delivery: Delivery;
  readonly lines: readonly CartLine[];
}

/** What the API answers for a placed order. */
export interface PlacedOrder {
  readonly number: string;
}

/** Sends the order, and gives what the API answered. */
export function placeOrder(http: HttpClient, order: OrderRequest): Promise<PlacedOrder> {
  return firstValueFrom(http.post<PlacedOrder>(ORDERS_PATH, order));
}
