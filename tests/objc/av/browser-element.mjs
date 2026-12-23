/** Media elements that load everything as soon as they are told to and play as far as a test moves them. */
export function elements({phone = false, width = 0, height = 0, duration = 1, held = false, events = ['loadedmetadata','loadeddata']} = {}) {
  const made = [];
  class Video extends EventTarget {
    style = {setProperty() {}}; error = null; paused = true; ended = false; muted = false; videoWidth = width; videoHeight = height; duration = duration; readyState = 4; currentTime = 0; playbackRate = 1;
    buffered = {length: 0}; #src = ''; #volume = 1;
    constructor() { super(); made.push(this); }
    get volume() { return this.#volume; }
    set volume(value) { if (!phone) this.#volume = value; }
    get src() { return this.#src; }
    get currentSrc() { return this.#src; }
    set src(value) { this.#src = value; this.currentTime = 0; }
    load() { this.currentTime = 0; if (this.#src && !held) queueMicrotask(() => { for (const name of events) this.dispatchEvent(new Event(name)); }); }
    pause() { this.paused = true; } async play() { this.paused = false; } remove() {} removeAttribute() { this.#src = ''; } canPlayType() { return ''; }
  }
  return {Video, made};
}
