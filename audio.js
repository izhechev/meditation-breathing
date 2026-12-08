class SessionAudio {
  context;
  tracks = {};
  rainLoading;
  rainEnabled = false;
  musicEnabled = false;
  lastMusicLevel;
  lastBreathPulse;

  async update({ rain, music }) {
    this.rainEnabled = rain;
    this.musicEnabled = music;
    if (!this.context && !rain && !music) return;
    this.context ??= new AudioContext();

    const resume = (rain || music) && this.context.state !== 'running'
      ? this.context.resume()
      : undefined;

    if (music) this.tracks.music ??= this.createTrack(this.makeMusic(), .09);
    if (this.tracks.music) this.fade(this.tracks.music, music);
    if (this.tracks.rain) this.fade(this.tracks.rain, rain);
    if (rain && !this.tracks.rain) this.rainLoading ??= this.loadRain();
    await Promise.all([resume, rain ? this.rainLoading : undefined]);
  }

  async loadRain() {
    try {
      const response = await fetch('soft-rain.mp3');
      if (!response.ok) throw new Error('Rain recording unavailable');
      const recording = await this.context.decodeAudioData(await response.arrayBuffer());
      this.tracks.rain = this.createTrack(recording, .32);
      this.fade(this.tracks.rain, this.rainEnabled);
    } finally {
      this.rainLoading = undefined;
    }
  }

  fade({ gain, volume }, enabled) {
    const now = this.context.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setTargetAtTime(enabled ? volume : 0, now, .12);
    if (!enabled) this.lastMusicLevel = undefined;
    if (!enabled) this.lastBreathPulse = undefined;
  }

  syncMusicToBreath(expansion) {
    if (!this.context || !this.tracks.music || !this.musicEnabled) return;
    const level = this.tracks.music.volume * (.28 + .72 * expansion);
    if (this.lastMusicLevel !== undefined && Math.abs(level - this.lastMusicLevel) < .003) return;
    const now = this.context.currentTime;
    const musicGain = this.tracks.music.gain.gain;
    musicGain.cancelScheduledValues(now);
    musicGain.setValueAtTime(Math.max(.0001, musicGain.value), now);
    musicGain.linearRampToValueAtTime(level, now + .06);
    this.lastMusicLevel = level;
  }

  pulseBreathSecond(second, inhaling) {
    if (!this.context || !this.tracks.music || !this.musicEnabled) return;
    const pulse = `${inhaling ? 'in' : 'out'}-${second}`;
    if (pulse === this.lastBreathPulse) return;
    this.lastBreathPulse = pulse;

    const now = this.context.currentTime;
    const musicGain = this.tracks.music.gain.gain;
    const peak = this.tracks.music.volume * (inhaling ? .95 : .7);
    const rest = this.tracks.music.volume * (inhaling ? .58 : .3);
    musicGain.cancelScheduledValues(now);
    musicGain.setValueAtTime(Math.max(.0001, musicGain.value), now);
    musicGain.linearRampToValueAtTime(peak, now + .04);
    musicGain.linearRampToValueAtTime(rest, now + .62);
    this.lastMusicLevel = rest;
  }

  createTrack(buffer, volume) {
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain).connect(this.context.destination);
    source.start();
    return { gain, volume };
  }

  makeMusic() {
    const rate = this.context.sampleRate;
    const chords = [[48, 55, 62, 64], [45, 52, 59, 60], [41, 48, 55, 57], [43, 50, 55, 62]];
    const chordSeconds = 7;
    const buffer = this.context.createBuffer(1, rate * chordSeconds * chords.length, rate);
    const samples = buffer.getChannelData(0);

    for (const [index, chord] of chords.entries()) {
      for (const [voice, note] of chord.entries()) {
        const frequency = 440 * 2 ** ((note - 69) / 12);
        const start = index * chordSeconds + voice * .22 - .8;
        const length = chordSeconds + .5;
        for (let i = 0; i < Math.floor(rate * length); i++) {
          const time = i / rate;
          const envelope = Math.min(1, time / 1.35, (length - time) / 1.55);
          const angle = 2 * Math.PI * frequency * time;
          const sample = (Math.round(start * rate) + i + samples.length) % samples.length;
          samples[sample] += envelope * (.15 * Math.sin(angle) + .025 * Math.sin(2 * angle));
        }
      }
    }
    return buffer;
  }
}
