/** Ignore a browser's delayed click after a swipe, scroll or cancelled touch.
 * A fresh touch resets the deadline, so the next deliberate tap still opens. */
export function galleryClickBlockedUntil(moved: boolean, cancelled: boolean, now: number): number {
  return moved || cancelled ? now + 800 : 0;
}
export function shouldBlockGalleryClick(blockedUntil: number, now: number): boolean {
  return now < blockedUntil;
}
