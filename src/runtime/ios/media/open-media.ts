/**
 * Gives an element its media. Safari stops after the metadata of a hidden element, and never has a
 * picture of it, unless it is told to load.
 */
export function openMedia(element: { src: string; load(): void }, address: string): void {
  element.src = address;
  element.load();
}
