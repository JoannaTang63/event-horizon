// 深空环境音：低频引力嗡鸣 + 吸积嘶声，全部由 WebAudio 实时合成
export class SpaceAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private hissFilter: BiquadFilterNode | null = null;
  private hissGain: GainNode | null = null;
  muted = false;

  /** 必须在用户手势中调用 */
  ensure(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.16;
    master.connect(ctx.destination);
    this.master = master;

    // 引力嗡鸣：双失谐低频 + 慢速 LFO 呼吸
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    droneGain.connect(lp).connect(master);
    for (const [freq, type, g] of [
      [54, 'sine', 0.5],
      [54.6, 'sine', 0.42],
      [108.2, 'triangle', 0.10],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const og = ctx.createGain();
      og.gain.value = g;
      osc.connect(og).connect(droneGain);
      osc.start();
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.14;
    lfo.connect(lfoGain).connect(droneGain.gain);
    lfo.start();

    // 吸积嘶声：循环噪声 → 带通
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 0.7;
    const ng = ctx.createGain();
    ng.gain.value = 0.16;
    noise.connect(bp).connect(ng).connect(master);
    noise.start();
    this.hissFilter = bp;
    this.hissGain = ng;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx && this.master) {
      this.master.gain.linearRampToValueAtTime(m ? 0 : 0.16, this.ctx.currentTime + 0.35);
    }
  }

  /** 嘶声随吸积盘转速变化 */
  update(speed: number): void {
    if (!this.ctx || !this.hissFilter || !this.hissGain) return;
    const t = this.ctx.currentTime;
    this.hissFilter.frequency.linearRampToValueAtTime(300 + speed * 260, t + 0.4);
    this.hissGain.gain.linearRampToValueAtTime(0.06 + speed * 0.09, t + 0.4);
  }
}