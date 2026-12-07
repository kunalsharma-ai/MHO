// src/utils/geo.js
// Best-effort IP -> country (ISO-2, lowercase). Never throws, never blocks signup.
// get-country first, then the API's own lookup, then the time zone: see utils/ipCountry.js.
import { API_BASE } from '../data/site.js';
import ipCountry from './ipCountry.js';

export async function detectCountry({ signal } = {}) {
  const { country } = await ipCountry({ base: API_BASE });
  if (signal?.aborted) return '';
  return country ? country.toLowerCase() : '';
}
