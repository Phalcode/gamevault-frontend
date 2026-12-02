/** Small indirection so navigation is mockable in tests. */
export function navigateTo(url: string): void {
  window.location.assign(url);
}
