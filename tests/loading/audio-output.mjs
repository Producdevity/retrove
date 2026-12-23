const RATE = 44_100, MILLISECONDS = 1000;

/** An audio output that plays in real time as far as an app can tell; every sound file lasts `soundMs`. */
export function audioOutput(soundMs) {
  const began = performance.now(), node = () => ({connect() {}, disconnect() {}, gain: {}, pan: {}, playbackRate: {}});
  const samples = (channels, length) => {
    const data = Array.from({length: channels}, () => new Float32Array(length));
    return {duration: length / RATE, length, numberOfChannels: channels, sampleRate: RATE, getChannelData: channel => data[channel], copyToChannel: (from, channel) => data[channel].set(from)};
  };
  const output = {
    state: 'running', sampleRate: RATE, destination: {}, createGain: node, createStereoPanner: node,
    decodeAudioData: async () => samples(1, RATE * soundMs / MILLISECONDS), createBuffer: samples,
    get currentTime() { return (performance.now() - began) / MILLISECONDS; },
    createBufferSource: () => {
      let timer;
      const source = {
        ...node(), stop: () => clearTimeout(timer),
        start: (at = 0) => { timer = setTimeout(() => source.onended?.(), (Math.max(0, at - output.currentTime) + source.buffer.duration) * MILLISECONDS); },
      };
      return source;
    },
  };
  return output;
}
