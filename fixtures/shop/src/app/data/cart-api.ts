// The cart's part of the API: one read, the cart's lines when the app starts. Adding, changing
// and removing lines stay in the app's memory and send nothing: an audit loads a page twice, and
// a write would arrive twice (ADR 0010).

import { httpResource, type HttpResourceRef } from '@angular/common/http';
import type { CartLine } from './product';

/** The path of the API's cart. */
export const CART_PATH = '/api/cart';

/** The cart's lines, fetched once. Call it in an injection context. */
export function cartResource(): HttpResourceRef<readonly CartLine[] | undefined> {
  return httpResource<readonly CartLine[]>(() => CART_PATH);
}
