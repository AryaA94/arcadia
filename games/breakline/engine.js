// From Fuji Drift by Diffusion Studio Inc., MIT licence, see vendor/LICENSE-fuji-drift.txt. Unchanged below this line.
// Procedural exhaust and contact sounds, running at the device sample rate on
// the audio thread. Six combustion events per two turns. Each cylinder drives
// one of two collectors, which meet in the longer resonant exhaust.
const tau = 2 * Math.PI
const decay = (seconds) => Math.exp(-1 / (seconds * sampleRate))
const slew = (seconds) => 1 - decay(seconds)
const pole = (hz) => 1 - Math.exp((-tau * hz) / sampleRate)
const power = [1, 0.72, 0.89, 0.78, 1.12, 0.68]
const timing = [0.019, -0.039, 0.035, -0.011, -0.026, 0.021]

class Resonance {
  constructor(frequency, q) {
    const w = (frequency * tau) / sampleRate
    const a = Math.sin(w) / (2 * q)
    this.b = a / (1 + a)
    this.c = (2 * Math.cos(w)) / (1 + a)
    this.d = (1 - a) / (1 + a)
    this.x1 = this.x2 = this.y1 = this.y2 = 0
  }
  filter(x) {
    const y = this.b * (x - this.x2) + this.c * this.y1 - this.d * this.y2
    this.x2 = this.x1
    this.x1 = x
    this.y2 = this.y1
    this.y1 = y
    return y
  }
}

class StraightSix extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      if (data.shift !== this.lastGear && this.target) this.clunk = 0.68
      if (data.lift > 0.1) this.release = Math.max(this.release, data.lift)
      // Lift already includes boost. Its rising edge distinguishes a real
      // throttle closure from the gearbox's short torque cut.
      if (data.audible && this.target?.audible && data.lift > 0.38 && this.target.lift <= 0.38) {
        this.surge = Math.min(1, 1.6 * (data.lift - 0.3))
        this.flutterPhase = 0.71
      }
      if (data.audible && data.afterfire && !this.target?.afterfire) this.spark = 2.8 * data.afterfire
      if (data.impact > (this.target?.impact ?? 0) + 0.08) this.hit = data.impact
      this.lastGear = data.shift
      this.target = data
      this.lastUpdate = currentTime
    }
    this.seed = 918273
    this.rpm = 935
    this.phase = this.turbine = this.whine = this.scrub = this.cylinder = 0
    this.pulseA = this.pulseB = this.throat = this.pipe = this.hiss = 0
    this.chamber = this.intake = this.backPressure = this.spark = this.late = 0
    this.charge = this.nitro = this.release = this.gas = this.hit = this.clunk = this.squeal = 0
    this.speed = this.gravel = this.spray = this.road = this.master = this.woods = 0
    this.airL = this.airR = this.spin = this.hunt = this.dc = 0
    this.surge = this.flutterPhase = this.ductLow = this.ductBand = 0
    this.delay = new Float32Array(16384)
    this.cursor = 0
    this.left = Math.round(0.0467 * sampleRate)
    this.right = Math.round(0.0731 * sampleRate)
    this.tail = Math.round(0.126 * sampleRate)
    this.shell = new Resonance(84, 1.62)
    this.collector = new Resonance(184, 1.45)
    this.bore = new Resonance(510, 1.75)
    this.valves = new Resonance(1190, 1.8)
    this.chest = new Resonance(128, 1.6)
    this.plenum = new Resonance(260, 0.96)
    this.overrun = new Resonance(368, 2.2)
    this.wastegate = new Resonance(2860, 0.87)
    this.rubber = new Resonance(1100, 1.25)
    this.rattle = new Resonance(620, 1.1)
    this.stoneL = new Resonance(1860, 4)
    this.stoneR = new Resonance(1490, 5)
    this.kickL = this.kickR = 0
  }
  noise() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 2147483648 - 1
  }
  process(_, outputs) {
    const [left, right] = outputs[0]
    const t = this.target
    if (!t) return true
    // Fade safely on a stalled or background tab, even without animation ticks.
    const active = t.audible && currentTime - this.lastUpdate < 0.4
    if (!active && this.master < 0.0001) return true
    const smooth = slew(0.026),
      fast = slew(0.012),
      coast = slew(0.074)
    const close = decay(0.00103),
      burn = decay(0.00057),
      pluck = decay(0.006)
    const venting = active && t.shift && t.rpm > 1500 && (t.load < 0.55 || t.lift > 0.3)
    const impactDecay = decay(0.078),
      surgeDecay = decay(venting ? 0.22 : 0.012),
      release = decay(0.142),
      strike = decay(0.032),
      popDecay = decay(0.009)
    const dc = pole(36),
      rumble = pole(290),
      high = pole(2750)
    const hiss = pole(1350),
      wind = pole(218),
      wobble = pole(8)
    const stoneRate = (t.gravel * (39 + t.speed * 130 + 80 * t.skid)) / sampleRate
    for (let i = 0; i < left.length; i++) {
      const n = this.noise(),
        v = this.noise()
      this.master += (Number(active) - this.master) * fast
      this.gas += (t.load - this.gas) * fast
      this.rpm += (t.rpm - this.rpm) * smooth
      this.speed += (t.speed - this.speed) * smooth
      this.charge += (t.boost - this.charge) * coast
      this.nitro += (t.nitro - this.nitro) * smooth
      this.squeal += (t.skid - this.squeal) * smooth
      this.gravel += (t.gravel - this.gravel) * smooth
      this.spray += (t.spray - this.spray) * coast
      this.road += (t.road - this.road) * fast
      this.woods += (t.woods - this.woods) * coast
      this.hunt += (n - this.hunt) * wobble
      this.spin += (v - this.spin) * rumble
      const rpm = this.rpm * (1 + (0.56 + 0.34 * (1 - this.gas)) * this.hunt + 0.044 * this.spin)
      this.phase += rpm / (20 * sampleRate)
      if (this.phase >= 1 + timing[this.cylinder] + this.late) {
        this.phase -= 1
        this.cylinder = (this.cylinder + 1) % 6
        this.late = n * (0.032 + 0.046 * (1 - this.gas))
        const pressure = power[this.cylinder] * (0.94 + 0.29 * n + 0.17 * v)
        if (this.gas < 0.08 && rpm > 3500 && v > 0.93) this.spark = 0.75 + 0.25 * n
        if (this.cylinder % 2) this.pulseA += pressure
        else this.pulseB += pressure
      }
      this.pulseA *= burn
      this.pulseB *= close
      const valves = this.pulseA + 0.66 * this.pulseB
      // The exhaust gets brighter at wide throttle, with air turbulence
      // in the expansion pulse. Remove the mean flow before the pipe banks.
      this.dc += (valves - this.dc) * dc
      const pulse = valves - this.dc + (0.59 * valves + 0.067) * n
      this.throat += (pulse - this.throat) * high
      this.pipe += (this.throat - this.pipe) * (rumble + 0.104 * this.gas)
      const bass = this.shell.filter(this.pipe)
      // Alternating banks feed the intake and the shared plenum out of
      // phase. The common pipe is driven both by pressure and by flow noise.
      this.chamber += (this.pulseA - 0.6 * this.pulseB - this.chamber) * rumble
      const low = this.chest.filter(this.chamber)
      this.backPressure += (this.spin - this.backPressure) * dc
      const breath = (this.spin - this.backPressure) * (0.63 + 2 * valves)
      const collector = this.collector.filter(this.pipe + 0.47 * breath)
      this.intake += (breath - this.intake) * high
      const growl = this.plenum.filter(this.intake + 0.22 * this.chamber)
      const body = this.bore.filter(this.throat)
      const rasp = this.valves.filter(this.throat)
      const motor =
        (0.62 + 0.41 * this.gas + 0.22 * this.charge) *
        (1.45 * bass +
          2.42 * low +
          0.76 * collector +
          0.44 * body +
          (0.091 + 0.26 * this.gas) * rasp +
          0.22 * this.pipe)
      const crank = ((this.phase + this.cylinder) * Math.PI) / 3
      const induction =
        (0.034 + 0.052 * this.gas) * Math.sin(2 * crank + 0.42 * Math.sin(3 * crank)) +
        (0.68 + 0.84 * this.gas) * growl
      // Separate shaft inertia from engine pitch so the whistle continues
      // briefly when the throttle snaps shut.
      this.turbine = (this.turbine + (680 + 1820 * this.charge + 150 * this.spin) / sampleRate) % 1
      this.whine = (this.whine + (this.speed * 1320) / sampleRate) % 1
      this.scrub = (this.scrub + (710 + 238 * this.squeal + 710 * this.spin) / sampleRate) % 1
      const wheel = this.speed * (0.009 * Math.sin(tau * this.whine) + 0.005 * Math.sin(tau * 2 * this.whine))
      const whine = 0.013 * this.charge * Math.sin(tau * this.turbine)
      this.release *= release
      this.clunk *= strike
      this.hit *= impactDecay
      this.spark *= popDecay
      const pop = this.overrun.filter(this.spark * n) * 2
      const airJet = this.wastegate.filter(v)
      const hissLevel = 0.22 * this.release * (1 - 0.68 * this.surge)
      let exhale = airJet * (hissLevel + 0.038 * this.charge + 0.31 * this.nitro)
      if (this.surge > 0) {
        // Turbulence through the intake. Let the duct resonance settle
        // continuously as pressure falls, without re-pitching each puff.
        this.surge *= surgeDecay
        const rate = 5.5 + 8.5 * this.surge + 15 * this.hunt
        this.flutterPhase = (this.flutterPhase + rate / sampleRate) % 1
        const puff = 0.5 + 0.5 * Math.sin(tau * this.flutterPhase)
        const f = (tau / sampleRate) * (430 + 380 * this.surge)
        this.ductLow += f * this.ductBand
        this.ductBand += f * (v - this.ductLow - 0.4 * this.ductBand)
        exhale += this.surge * puff * puff * (0.9 * this.ductBand + 0.32 * this.ductLow)
        if (this.surge < 0.015) this.surge = 0
      }
      const squeak = (0.13 * Math.sin(tau * this.scrub) + 0.32 * this.rubber.filter(n)) * this.squeal
      const chassis =
        (this.hit + 0.33 * this.clunk + 0.078 * this.road) * (this.spin * 4.1 + 0.87 * this.rattle.filter(n))
      this.airL += (n - this.airL) * wind
      this.airR += (v - this.airR) * wind
      this.hiss += (v - this.hiss) * hiss
      // Random short undertray hits are independent in the two channels.
      if (n > 1 - stoneRate) this.kickL += 0.28 + 0.7 * v * v
      if (v > 1 - stoneRate) this.kickR += 0.28 + 0.7 * n * n
      this.kickL *= pluck
      this.kickR *= pluck
      const chipL = this.stoneL.filter(n * this.kickL)
      const chipR = this.stoneR.filter(v * this.kickR)
      const tread = this.road * (0.15 + 0.28 * this.gravel) + this.spray * 0.34
      const air = 1.34 * this.speed * this.speed + 0.32 * this.road + 0.65 * this.nitro
      const full = motor + induction + chassis + squeak + whine + wheel + exhale + pop
      const j = this.cursor,
        buffer = this.delay
      const echoL = buffer[(j - this.left) & 16383],
        echoR = buffer[(j - this.right) & 16383]
      const reflection = 0.16 + 0.25 * this.woods
      buffer[j] = full + buffer[(j - this.tail) & 16383] * 0.24
      this.cursor = (j + 1) & 16383
      const mid = full + 0.62 * this.hiss * tread
      const l = mid + air * this.airL + 0.71 * chipL + tread * 0.27 * n + echoL * reflection
      const r = mid + air * this.airR + 0.71 * chipR + tread * 0.27 * v + echoR * reflection
      left[i] = this.master * 0.82 * Math.tanh(0.51 * l)
      right[i] = this.master * 0.82 * Math.tanh(0.51 * r)
    }
    return true
  }
}
registerProcessor('straight-six', StraightSix)
