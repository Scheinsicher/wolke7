// The player: pads, drums, mixing desk and sequencer. A port of class Engine in engine.js, driven by the host's clock.
// process() never allocates, locks or waits.
#pragma once
#include <atomic>
#include "sounds.hpp"

namespace w7 {
enum Knob { Cloud, Screw, Choir, ChopIt, Pump, Dust, Busy, Bass, kKnobs };
struct Note { int16_t step, pad; float length, velocity; int64_t mutedPass; };
struct Scene {
  std::vector<Note> notes;  // sorted by step
  std::array<uint8_t, 16> kick{}, snare{}, hat{}, open{};
};
struct Block { uint8_t scene = 0; bool noDrums = false, underwater = false; };
struct Project {
  Scene scenes[4];
  std::vector<Block> song;
  int mood = 0, kit = 2, scene = 0, queued = -1, start = 0;
  uint32_t sceneChange = 0;  // counts up whenever the user picks another scene
  bool drums = true, songMode = false, sync = true;
  bool water = false, stutter = false, reverse = false, tape = false;
};
struct Transport { bool valid = false, playing = false; double beat = 0, tempo = 120; };

// Hands objects to the audio thread and brings the old ones back, without waiting on either side
template <class T> struct Handover {
  std::atomic<T *> fresh{nullptr}, old[8] = {};
  T *current = nullptr;
  ~Handover() { delete fresh.load(); delete current; clean(); }
  void send(std::unique_ptr<T> x) { clean(); delete fresh.exchange(x.release()); }
  bool room() const { for (auto &o : old) if (!o.load()) return true; return false; }
  void retire(T *x) { if (x) for (auto &o : old) { T *none = nullptr; if (o.compare_exchange_strong(none, x)) return; } }
  void clean() { for (auto &o : old) delete o.exchange(nullptr); }
};

class Engine {
 public:
  static constexpr int kVoices = 128;
  static constexpr int64_t kNoStep = std::numeric_limits<int64_t>::min();
  static constexpr double kTempo = 76, kNever = 1e300;
  std::atomic<float> knobs[kKnobs];
  Handover<Bank> banks;
  Handover<Project> projects;
  // From the page
  std::atomic<uint32_t> padsDown{0}, padsUp{0};
  std::atomic<int> play{-1};
  std::atomic<bool> probe{false}, jump{false};  // jump: a project was loaded, do not glide to its knobs
  // For the page
  struct Status {
    std::atomic<int> playing{0}, step{0}, scene{0}, block{0};  // playing: 0 no, 1 own clock, 2 host
    std::atomic<int64_t> pass{0};
    std::atomic<uint32_t> sceneChange{0}, hits{0}, finished{0};
    std::atomic<float> position{0}, level{0}, tempo{0}, hostTempo{0};
  } status;

  explicit Engine(const Shared &s) : shared(s) {
    const float start[kKnobs] = {.55f, .25f, .3f, 0, .5f, 0, .5f, .65f};
    for (int i = 0; i < kKnobs; i++) knobs[i] = start[i];
    for (int i = 0; i < 2049; i++) {
      double x = (i - 1024) / 1024.0, a = std::fabs(2 * x);
      tapeCurve[i] = (float)(std::tanh(1.8 * x) / std::tanh(1.8));
      softCurve[i] = (float)(std::tanh(1.5 * x) / 1.25);
      clipCurve[i] = (float)(a < .6 ? 2 * x : std::copysign(.6 + .32 * std::tanh((a - .6) / .32), x));
    }
  }
  ~Engine() { delete dying; }
  Engine(const Engine &) = delete;
  int latency() const { return std::max(1, (int)(.006 * rate)); }

  void prepare(double sampleRate) {
    rate = sampleRate;
    const double ratio = kRate / rate;
    std::vector<float> room[2];
    for (int c = 0; c < 2; c++) {
      const auto &x = shared.room[c];
      room[c].resize((size_t)(x.size() / ratio) - 2);
      // fewer or more samples for the same room: scale so that it stays equally loud
      const float g = (float)ratio;
      for (size_t i = 0; i < room[c].size(); i++) {
        double p = i * ratio;
        size_t k = (size_t)p;
        float f = (float)(p - k);
        room[c][i] = g * (x[k] * (1 - f) + x[std::min(x.size() - 1, k + 1)] * f);
      }
    }
    reverb.load(room[0], room[1]);
    for (auto &e : echo) e.assign((size_t)(2.1 * rate), 0);
    glue.setup(rate, -18, 4, 5, .008, .07), master.setup(rate, -20, 8, 4, .012, .11);
    wetHp.highpass(260, .7, rate), warm.peak(210, .7, 4, rate), dark.highshelf(1000, -7, rate);
    roomHp.highpass(125, .7, rate), rumble.highpass(24, .7, rate);
    reset();
  }
  void reset() {
    now = 0, tape = 1, tapeClock = 0;
    for (auto &v : voices) v.on = false;
    for (auto &c : choke) c = 0;
    for (auto &h : heldPad) h = 0;
    gate.reset(1), pump.reset(1), water.reset(19000), duckMusic.reset(1);
    reverb.clear(), glue.clear(), master.clear();
    for (auto *b : {&wetHp, &warm, &dark, &roomHp, &rumble, &waterLp, &toneLp}) b->clear();
    for (auto &e : echo) std::fill(e.begin(), e.end(), 0.f);
    echoAt = 0, step = 0, nextStep = 0, running = 0, lastHostStep = kNoStep, gateActive = underwater = noDrums = false, root = -1;
    glide(true);
  }

  void pad(int p, bool down, double velocity, int offset) {
    if (p < 0 || p > 15) return;
    if (down) {
      release(p, now + offset);
      heldPad[p] = trigger(p, now + offset, -1, velocity);
      if (p < 4) root = kRoots[mood()][p];
    } else release(p, now + offset);
  }

  void process(float *left, float *right, int frames, const Transport &host, int offset = 0) {
    adopt();
    if (jump.exchange(false)) glide(true);
    for (uint32_t on = padsDown.exchange(0), i = 0; i < 16; i++) if (on >> i & 1) pad(i, true, 1, 0);
    for (uint32_t off = padsUp.exchange(0), i = 0; i < 16; i++) if (off >> i & 1) pad(i, false, 0, 0);
    const bool sync = project && project->sync && host.valid && host.playing;
    if (int want = play.exchange(-1); want >= 0 && !sync) want == 1 ? start() : stop(want == 2 ? 1.2 : .15);  // 2: let it ring out
    if (sync != (running == 2)) sync ? followHost() : stop(.15);
    // Fast projects count twice as fast as cloud rap feels: above 105 BPM play in half time
    hostTempo = host.valid ? host.tempo : 0;
    const double half = hostTempo > 105 ? .5 : 1;
    if (probe.exchange(false)) playProbe();
    for (int done = 0; done < frames;) {
      const int n = std::min(kChunk, frames - done);
      moveTape(n);
      glide(false);
      if (running == 2) hostSteps((host.beat + (offset + done) * host.tempo / 60 / rate) * 4 * half, host.tempo * half / 15 / rate, n);
      else ownSteps(n);
      mix(left + done, right + done, n);
      now += n, done += n;
    }
    publish(frames);
  }

 private:
  enum Group { None, ChopGroup, LeadGroup, BassGroup, ChordGroup, ChoirGroup, kGroups };
  enum Bus { ToChop, ToLead, ToChoir, ToKick, ToSnare, ToHats, ToBass, ToShimmer, kBuses };
  struct Voice {
    const Sound *sound;
    double position, start, fadeAt, stopAt, attack;
    float rate, gain, envelope, fadeCoef, panA, panB;
    uint32_t id;
    uint8_t bus, group;
    bool on, loop, reverse, wobble, shimmer, dead, fromBank;
    int8_t panSide;  // 0 none, 1 mono, 2 stereo to the left, 3 stereo to the right
  };
  struct Options {
    double rate = 1, gain = 1, attack = .003, offset = 0, length = -1, release = .05, chokeTime = .012, pan = 0;
    int bus = ToChop, group = None;
    bool loop = false, reverse = false, wobble = true, shimmer = false;
  };

  const Shared &shared;
  Project *project = nullptr;
  Bank *bank = nullptr, *dying = nullptr;
  double rate = kRate, now = 0, tape = 1, tapeClock = 0, nextStep = 0, hostTempo = 0;
  Voice voices[kVoices] = {};
  uint32_t nextId = 1, choke[kGroups] = {}, heldPad[16] = {}, sceneSeen = 0;
  int running = 0, step = 0, scene = 0, queued = -1, block = 0, root = -1;
  int64_t pass = 0, lastHostStep = kNoStep;
  double hostStepLength = 0;
  bool gateActive = false, underwater = false, noDrums = false;
  Automation gate, pump, water, duckMusic;
  Glide wet, dry, shimmer, crackle, wobble, music, bassGain, drums, echoTime, tone, speed, waterQ;
  Convolver reverb;
  Compressor glue, master;
  Biquad wetHp, warm, dark, roomHp, rumble, waterLp, toneLp;
  std::vector<float> echo[2];
  size_t echoAt = 0, crackleAt = 0;
  double wobblePhase = 0;
  float tapeCurve[2049], softCurve[2049], clipCurve[2049], bus[kBuses][2][kChunk];
  uint32_t hits = 0;
  float peakLevel = 0;

  double knob(int k) const { return knobs[k].load(std::memory_order_relaxed); }
  double sec(double s) const { return s * rate; }
  int mood() const { return project ? project->mood : 0; }
  double r() const { return (1 - .32 * knob(Screw)) * tape; }
  double stepLength() const {
    return running == 2 && hostStepLength > 0 ? hostStepLength : 15 * rate / kTempo / std::max(.05, r());
  }
  static float shape(const float *curve, float x) {
    float p = (std::clamp(x, -1.f, 1.f) + 1) * 1024;
    int k = std::min(2047, (int)p);
    return curve[k] + (curve[k + 1] - curve[k]) * (p - k);
  }

  void adopt() {
    if (Project *p = projects.fresh.load() ; p && projects.room()) {
      p = projects.fresh.exchange(nullptr);
      if (p) {
        projects.retire(projects.current), projects.current = project = p;
        if (p->sceneChange != sceneSeen) sceneSeen = p->sceneChange, scene = p->scene, queued = p->queued;
        if (running && p->songMode && !p->song.empty()) block = std::min(block, (int)p->song.size() - 1), scene = p->song[block].scene;
      }
    }
    if (dying && banks.room()) {
      bool used = false;
      for (auto &v : voices) used |= v.on && v.fromBank;
      if (!used || banks.fresh.load()) {
        for (auto &v : voices) if (v.fromBank) v.on = false;
        banks.retire(dying), dying = nullptr;
      }
    }
    if (!dying && banks.fresh.load()) {
      if (Bank *b = banks.fresh.exchange(nullptr)) {
        dying = bank, banks.current = bank = b;
        for (auto &v : voices) if (v.on && v.fromBank) halt(v, now, sec(.03));
      }
    }
  }

  // ---- Voices ----
  uint32_t playSound(const Sound &s, double t, const Options &o, uint32_t id = 0, bool fromBank = true) {
    if (s.size() < 2) return 0;
    if (!id) id = nextId++;
    if (o.group && choke[o.group] != id) {
      for (auto &v : voices) if (v.on && v.id == choke[o.group]) fadeOut(v, t, sec(o.chokeTime));
      choke[o.group] = id;
    }
    Voice *v = nullptr;
    for (auto &q : voices) if (!q.on) { v = &q; break; }
    if (!v) return id;
    *v = {&s, o.offset * kRate, t, kNever, kNever, std::max(1.0, sec(o.attack)), (float)o.rate, (float)o.gain, 1, 0, 1, 1, id, (uint8_t)o.bus, (uint8_t)o.group, true, o.loop, o.reverse, o.wobble, o.shimmer, false, fromBank, 0};
    if (o.pan) {
      const bool stereo = !s.r.empty();
      double x = stereo ? (o.pan <= 0 ? o.pan + 1 : o.pan) : (o.pan + 1) / 2;
      v->panSide = stereo ? (o.pan <= 0 ? 2 : 3) : 1;
      v->panA = (float)std::cos(x * kPi / 2), v->panB = (float)std::sin(x * kPi / 2);
    }
    if (o.length >= 0) fadeOut(*v, t + o.length, sec(o.release));
    return id;
  }
  void fadeOut(Voice &v, double t, double samples) {
    if (v.dead) return;
    halt(v, t, samples);
  }
  void halt(Voice &v, double t, double samples) {
    v.dead = true, v.fadeAt = t, v.fadeCoef = (float)(1 - std::exp(-1 / std::max(1.0, samples))), v.stopAt = t + 8 * samples;
  }
  void fadeId(uint32_t id, double t, double seconds) {
    if (id) for (auto &v : voices) if (v.on && v.id == id) fadeOut(v, t, sec(seconds));
  }
  uint32_t choir(const int *notes, int count, double t, double gain, double attack) {
    constexpr double pans[4] = {-.1, .45, -.5, .25};
    const uint32_t id = nextId++;
    for (int i = 0; i < count; i++) {
      const auto &s = bank->choir[std::clamp(notes[i], 0, 127)];
      if (!s) continue;
      Options o;
      o.loop = true, o.offset = std::fmod(notes[i] * .37, 3), o.gain = (i ? .5 : .62) * gain, o.attack = attack;
      o.bus = ToChoir, o.pan = pans[i % 4], o.shimmer = i > 1;
      playSound(*s, t, o, id);
    }
    return id;
  }
  // length in steps, negative while a pad is held
  uint32_t trigger(int p, double t, double length, double velocity) {
    if (!bank) return 0;
    const double d = length < 0 ? -1 : length * stepLength() / rate, amount = knob(Choir);
    const bool reverse = project && project->reverse;
    uint32_t id = 0;
    hits |= 1u << p;
    if (p < 4) {
      root = kRoots[mood()][p];
      fadeId(choke[ChordGroup], t, .25);
      choke[ChordGroup] = id = choir(kChords[mood()][p], 4, t, velocity * .9, .35);
      if (d >= 0) fadeId(id, t + sec(d), .35);
    } else if (p < 12) {
      const Chop &c = bank->chops[p - 4];
      Options o;
      o.rate = c.rate, o.gain = velocity, o.bus = ToChop, o.group = ChopGroup, o.reverse = reverse;
      id = playSound(c.sound, t, o);
      if (amount > .03) {
        fadeId(choke[ChoirGroup], t, .2);
        const int b = c.note + (c.note < 50 ? 12 : 0), notes[2] = {b, nearestNote(b + 7)};
        const uint32_t w = choke[ChoirGroup] = choir(notes, 2, t, amount * (bank->singing ? .6 : .95), bank->singing ? .5 : .12);
        fadeId(w, t + sec(bank->singing ? c.sound.size() / kRate / c.rate / r() * .85 : d >= 0 ? d : .5), .35);
      }
    } else {
      Options o;
      o.gain = velocity, o.bus = ToLead, o.group = LeadGroup, o.chokeTime = .03, o.reverse = reverse, o.shimmer = true, o.pan = (p - 13.5) * .12;
      id = playSound(bank->leads[p - 12], t, o);
      if (d >= 0) fadeId(id, t + std::max(sec(d), stepLength() * 1.5), .09);
      if (amount > .03) {
        const int note = kLeads[p - 12] - 12;
        fadeId(choir(&note, 1, t, amount * .6, .1), t + sec(d >= 0 ? d : .6), .3);
      }
    }
    return id;
  }
  void release(int p, double t) {
    const uint32_t id = heldPad[p];
    heldPad[p] = 0;
    if (!id) return;
    if (p < 4) fadeId(id, t, .35);
    else if (p >= 12) fadeId(id, t + sec(.03), .12);
  }

  // ---- Clock ----
  void start() {
    running = 1, step = 0, nextStep = now + sec(.02), pass++, block = 0;
    if (inSong()) block = std::clamp(project->start, 0, (int)project->song.size() - 1), scene = project->song[block].scene;
  }
  void followHost() {
    silence(.05);
    running = 2, lastHostStep = kNoStep, pass++;
  }
  void stop(double softness) {
    silence(softness);
    running = 0, nextStep = now, step = 0, lastHostStep = kNoStep;
    setBlock(now, nullptr);
    if (queued >= 0) scene = queued, queued = -1;
  }
  void silence(double softness) {
    for (auto &v : voices) if (v.on) halt(v, now, sec(softness));
  }
  bool inSong() const { return project && project->songMode && !project->song.empty(); }
  void setBlock(double t, const Block *b) {
    noDrums = b && b->noDrums;
    const bool under = b && b->underwater;
    if (under != underwater) underwater = under, water.set(t, under ? 520 : 19000, sec(under ? .03 : .09));
  }
  void moveTape(int n) {
    const bool stopping = project && project->tape;
    for (tapeClock += n; tapeClock >= sec(.025); tapeClock -= sec(.025)) {
      const double goal = stopping ? .04 : 1;
      if (std::fabs(tape - goal) <= .001) continue;
      tape += (goal - tape) * (goal < 1 ? .075 : .22);
      if (std::fabs(tape - goal) < .01) tape = goal;
    }
  }
  void ownSteps(int n) {
    while (nextStep < now + n) {
      if (tape < .12) { nextStep = now + n; return; }
      const double t = std::max(nextStep, now), L = stepLength();
      if (running && inSong() && step == 0) setBlock(t, &project->song[block]);
      playStep(step, t, running);
      if (running && inSong() && step == 48) swellBefore(t);
      nextStep = t + L;
      if (++step < 64) continue;
      step = 0, pass++;
      if (running && inSong()) {
        if (++block >= (int)project->song.size()) {
          block = 0, scene = project->song[0].scene;
          stop(1.2), status.finished++;
        } else scene = project->song[block].scene;
      } else if (queued >= 0) scene = queued, queued = -1;
    }
  }
  void hostSteps(double at, double perSample, int n) {
    hostStepLength = 1 / perSample;
    // The tape wobbles in step with the song, so every bounce comes out the same
    wobblePhase = std::fmod(2 * kPi * .55 * std::max(0.0, at) * hostStepLength / rate, 2 * kPi);
    const double end = at + n * perSample;
    int64_t k = (int64_t)std::ceil(at - 1e-6);
    if (lastHostStep != kNoStep && (k > lastHostStep + 1 || k < lastHostStep)) {  // jumped or looped
      silence(.02), lastHostStep = kNoStep, pass++;
    }
    if (lastHostStep == kNoStep) chase(at);
    for (; k < end - 1e-6; k++) {
      if (k <= lastHostStep) continue;
      lastHostStep = k;
      if (k < 0) continue;
      const double t = now + std::max(0.0, (k - at) / perSample);
      step = (int)(k & 63);
      if (step == 0) {
        pass++;
        if (!inSong() && queued >= 0) scene = queued, queued = -1;
      }
      if (!place(k)) continue;
      if (inSong() && step == 0) setBlock(t, &project->song[block]);
      if (tape >= .12) playStep(step, t, true);
      if (inSong() && step == 48) swellBefore(t);
    }
    if (lastHostStep == kNoStep) lastHostStep = k - 1;
    status.position = (float)(at - 64 * std::floor(at / 64));
  }
  // Song mode: which block belongs to this place in the arrangement. False after the end of the song.
  bool place(int64_t k) {
    if (!inSong()) { if (noDrums || underwater) setBlock(now, nullptr); return true; }
    const int64_t b = k >> 6;
    if (b >= (int64_t)project->song.size()) return false;
    block = (int)b, scene = project->song[block].scene;
    return true;
  }
  // Started in the middle: bring back the chord that should already be sounding
  void chase(double at) {
    if (at <= 0 || at == std::floor(at) || !project || !place((int64_t)at)) return;
    if (inSong()) setBlock(now, &project->song[block]);
    const double s = at - 64 * std::floor(at / 64);
    const Note *last = nullptr;
    for (auto &e : project->scenes[scene].notes) if (e.pad < 4 && e.step < s) last = &e;
    if (last && last->step + last->length > s + .5) trigger(last->pad, now, last->step + last->length - s, last->velocity);
  }
  void swellBefore(double t) {
    if (!bank || !project->song[block].noDrums || block + 1 >= (int)project->song.size() || project->song[block + 1].noDrums) return;
    const Chop &c = bank->chops[bank->longest];
    const double speedNow = c.rate * r(), length = c.sound.size() / kRate, L = std::min(length / speedNow, stepLength() * 14 / rate);
    Options o;
    o.rate = c.rate, o.reverse = true, o.offset = std::max(0.0, length - L * speedNow), o.gain = .75, o.attack = L * .8, o.shimmer = true, o.length = sec(L), o.release = .02;
    playSound(c.sound, t + 16 * stepLength() - sec(L), o);
  }

  // ---- One step of the pattern ----
  void gateStep(int i, double t) {
    const bool stutter = project && project->stutter;
    const double c = stutter ? 1 : knob(ChopIt), L = stepLength();
    if (c < .03) {
      if (gateActive) gate.cancel(t), gate.set(t, 1, sec(.01)), gateActive = false;
      return;
    }
    gateActive = true;
    const double depth = stutter ? 1 : std::min(1.0, c * 1.35);
    const int pulses = stutter ? 2 : c < .4 ? 0 : c < .75 ? 1 : 2;
    if (!pulses) {
      if (i % 2 == 0) gate.set(t, 1, sec(.003)), gate.set(t + L * 1.15, 1 - depth, sec(.012));
    } else
      for (int k = 0; k < pulses; k++) {
        const double q = t + k * L / pulses;
        gate.set(q, 1, sec(.002)), gate.set(q + L / pulses * .55, 1 - depth, sec(.006));
      }
  }
  void duck(double t) {
    const double d = knob(Pump) * .75;
    if (d < .01) return;
    pump.cancel(t), pump.set(t, 1 - d, sec(.006)), pump.set(t + sec(.045), 1, sec(.17));
  }
  const Kit *kit() const {
    const int k = project ? project->kit : 2;
    return k == 1 ? (bank && bank->kit.kick.size() ? &bank->kit : nullptr) : &shared.kits[k == 2];
  }
  void hit(const Sound &s, int to, double t, double gain) {
    Options o;
    o.bus = to, o.gain = gain, o.attack = .0003, o.wobble = false;
    playSound(s, t, o, 0, project && project->kit == 1);
  }
  void playStep(int i, double t, bool pattern) {
    const double L = stepLength();
    const int s = i % 16, bar = i / 16;
    if (i % 2) t += L * .09;
    gateStep(i, t);
    if (!pattern || !project) return;
    const Scene &z = project->scenes[scene];
    bool chords = false;
    for (auto &e : z.notes) {
      chords |= e.pad < 4;
      if (e.step == i && e.mutedPass != pass) trigger(e.pad, t, e.length, e.velocity);
    }
    const bool live = heldPad[0] || heldPad[1] || heldPad[2] || heldPad[3];
    if (!chords && s == 0 && !live) root = kRoots[mood()][bar];
    const Kit *D = kit();
    if (!project->drums || noDrums || !D) return;
    const double busy = knob(Busy), x = std::sin(i * 127.1) * 43758.5, dice = x - std::floor(x), late = (i % 2 ? L * .08 : 0) + (dice - .5) * sec(.006);
    const auto &K = z.kick;
    auto at = [&](int k) { return k >= 0 && k < 16 ? (int)K[k] : 0; };
    // Bars 2 and 4 answer bars 1 and 3: a double kick loses its first hit, the end moves
    const bool odd = bar % 2 && busy > .3;
    int last = -1;
    for (int k = 0; k < 16; k++) if (K[k]) last = k;
    auto kickAt = [&](int k) {
      if (k < 0 || k > 15) return 0;
      if (odd && at(k) && at(k + 1)) return 0;
      if (odd && bar == 1 && k > 8 && (k == last || k == last - 1) && !at(last - 1)) return (int)(k == last - 1);
      if (odd && bar == 3 && k == 14 && !at(13) && !at(15) && last >= 0) return 1;
      return at(k);
    };
    // The deep note leaves space: never on double kicks, fewer in the answering bars
    auto bassAt = [&](int k) { return kickAt(k) && !kickAt(k - 1) && !kickAt(k + 1) && !(odd && k % 8 && k < 11); };
    if (kickAt(s)) hit(D->kick, ToKick, t + late, 1), duck(t);
    if (bassAt(s)) {
      int length = 1;
      while (s + length < 16 && !bassAt(s + length)) length++;
      Options o;
      o.bus = ToBass, o.wobble = false, o.group = BassGroup, o.chokeTime = .02, o.attack = .006, o.length = length * L * .9, o.release = .06;
      auto b = shared.bass.find(Shared::deep(root < 0 ? 38 : root));
      if (b != shared.bass.end()) playSound(b->second, t, o, 0, false);
    }
    bool anySnare = false, anyHat = false;
    for (int k = 0; k < 16; k++) anySnare |= z.snare[k] > 0, anyHat |= z.hat[k] > 0;
    if (z.snare[s]) hit(D->snare, ToSnare, t + late + sec(.012), 1);
    else if (anySnare && ((busy > .25 && s == (bar == 1 ? 8 : 7)) || (busy > .4 && s == 15 && bar != 1) || (busy > .45 && bar == 3 && (s == 9 || s == 14))))
      hit(D->ghost, ToSnare, t + late, .28);
    const bool breath = odd && s == 10 && busy > .4 && z.hat[s] == 1;
    const int h = breath ? 0 : z.hat[s];
    const Sound &hat = D->hats[(int)(dice * 4) & 3];
    if (h && busy >= .06 && !(busy < .2 && s % 4))
      for (int j = 0; j < (h == 2 ? 3 : 1); j++)
        hit(hat, ToHats, t + late + j * L / 3, (s % 4 == 0 ? .8 : 1) * (.85 + .3 * dice) * (h == 2 ? .6 + .2 * j : 1));
    else if (busy > .75 && anyHat && s % 2) hit(hat, ToHats, t + late, .4);
    if (breath || (z.open[s] && busy > .12)) hit(D->open, ToHats, t + late, .7);
  }
  void playProbe() {
    const Kit *D = kit();
    if (!D) return;
    if (running) { duckMusic.cancel(now), duckMusic.set(now, .12, sec(.03)), duckMusic.set(now + sec(3.2), 1, sec(.25)); return; }
    const double L = stepLength(), t = now + sec(.02);
    for (int k : {0, 6, 10}) hit(D->kick, ToKick, t + k * L, 1);
    for (int k : {4, 12}) hit(D->snare, ToSnare, t + k * L, 1);
    for (int k = 0; k < 14; k += 2) hit(D->hats[(k / 2) % 4], ToHats, t + k * L, k % 4 ? 1 : .8);
    hit(D->open, ToHats, t + 14 * L, .7);
  }

  // ---- Mixing desk ----
  void glide(bool jump) {
    auto set = [&](Glide &g, double v, double seconds = .05) { jump ? g.jump(v) : g.to(v, sec(seconds)); };
    const double cloud = knob(Cloud), dust = knob(Dust);
    const bool ghost = project && project->reverse, under = (project && project->water) || underwater, hand = project && project->water;
    set(wet, cloud * 1.35 * (ghost ? 1.5 : 1)), set(dry, (1 - .55 * cloud) * (ghost ? .25 : 1)), set(shimmer, cloud * .5);
    set(tone, std::exp(std::log(17000) - dust * 1.75)), set(crackle, running ? std::max(0.0, dust - .4) * .12 : 0);
    set(wobble, dust * 14), set(music, 1 - .05 * dust), set(bassGain, .68 * knob(Bass)), set(drums, !project || project->drums ? 1 : 0, .01);
    set(echoTime, 3 * stepLength(), .1), set(speed, r(), .03), set(waterQ, hand ? 4 : .9);
    if (jump) water.reset(hand ? 340 : under ? 520 : 19000);
    else if (hand != handWater) water.set(now, hand ? 340 : under ? 520 : 19000, sec(under ? .12 : .2));
    handWater = hand;
  }
  bool handWater = false;

  void mixVoice(Voice &v, int n) {
    const Sound &s = *v.sound;
    const double size = (double)s.size(), ratio = kRate / rate;
    double by = v.rate * speed.v * ratio;
    if (v.wobble && wobble.v > .01f) by *= std::exp2(std::sin(wobblePhase) * wobble.v / 1200);
    float *l = bus[v.bus][0], *rr = bus[v.bus][1], *sl = bus[ToShimmer][0], *sr = bus[ToShimmer][1];
    const float *a = s.l.data(), *b = s.r.empty() ? a : s.r.data();
    for (int i = 0; i < n; i++) {
      const double t = now + i;
      if (t < v.start) continue;
      if (t >= v.stopAt) { v.on = false; return; }
      if (v.loop) { while (v.position >= size) v.position -= size; }
      else if (v.position >= size - 1) { v.on = false; return; }
      size_t k = (size_t)v.position;
      const float f = (float)(v.position - k);
      size_t k2 = k + 1 < s.size() ? k + 1 : 0;
      if (v.reverse) k = s.size() - 1 - k, k2 = k ? k - 1 : 0;
      float x = a[k] + (a[k2] - a[k]) * f, y = b[k] + (b[k2] - b[k]) * f;
      if (t >= v.fadeAt) v.envelope -= v.envelope * v.fadeCoef;
      const double age = t - v.start;
      const float g = v.gain * v.envelope * (age < v.attack ? (float)(age / v.attack) : 1);
      x *= g, y *= g;
      if (v.panSide == 1) y = x * v.panB, x *= v.panA;
      else if (v.panSide == 2) x += y * v.panA, y *= v.panB;
      else if (v.panSide == 3) y += x * v.panB, x *= v.panA;
      l[i] += x, rr[i] += y;
      if (v.shimmer) sl[i] += x, sr[i] += y;
      v.position += by;
    }
  }
  void mix(float *left, float *right, int n) {
    std::memset(bus, 0, sizeof bus);
    for (int i = 0; i < n; i++) speed.next(), wobble.next();
    for (auto &v : voices) if (v.on) mixVoice(v, n);
    wobblePhase = std::fmod(wobblePhase + 2 * kPi * .55 * n / rate, 2 * kPi);
    float cut = 19000, q = .9f;
    for (int i = 0; i < n; i++) cut = water.next(now + i), q = waterQ.next(), tone.next();
    waterLp.lowpass(std::clamp(cut, 60.f, 19000.f), q, rate), toneLp.lowpass(tone.v, .7, rate);
    const size_t E = echo[0].size();
    const auto &noise = shared.crackle.l;
    for (int i = 0; i < n; i++) {
      const double t = now + i;
      const float g = gate.next(t), p = pump.next(t), dm = duckMusic.next(t), w = wet.next(), d = dry.next(), sh = shimmer.next(), mu = music.next(), bg = bassGain.next(), dr = drums.next(), kn = crackle.next(), sm = .08f;
      const double back = std::clamp((double)echoTime.next(), 128.0, (double)E - 2);
      float x[2], c[2], beat[2];
      for (int k = 0; k < 2; k++) {
        // echo of the sung notes
        double from = (double)echoAt - back;
        if (from < 0) from += (double)E;
        const size_t e0 = (size_t)from, e1 = e0 + 1 < E ? e0 + 1 : 0;
        const float ef = (float)(from - e0), heard = echo[k][e0] + (echo[k][e1] - echo[k][e0]) * ef, lead = 1.05f * bus[ToLead][k][i];
        echo[k][echoAt] = lead + .42f * heard;
        const float in = .64f * bus[ToChop][k][i] + lead + bus[ToChoir][k][i] + .4f * heard;
        const float gated = waterLp.run(in, k) * g, snare = .62f * bus[ToSnare][k][i];
        x[k] = gated * d;
        c[k] = wetHp.run(gated + sh * bus[ToShimmer][k][i], k) + sm * snare;
        beat[k] = shape(tapeCurve, .6f * bus[ToKick][k][i] + snare + .05f * bus[ToHats][k][i]);
      }
      if (++echoAt == E) echoAt = 0;
      reverb.run(c[0], c[1]);
      glue.run(beat[0], beat[1]);
      crackleAt = (crackleAt + 1) % noise.size();
      for (int k = 0; k < 2; k++) {
        float m = shape(softCurve, (x[k] + c[k] * w) * p);
        m = roomHp.run(dark.run(warm.run(toneLp.run(m, k), k), k), k) * .72f * mu * dm;
        x[k] = rumble.run(m + dr * (.8f * beat[k] + bg * bus[ToBass][k][i]) + kn * noise[crackleAt], k);
      }
      master.run(x[0], x[1]);
      left[i] = shape(clipCurve, x[0] * .76f * .74f), right[i] = shape(clipCurve, x[1] * .76f * .74f);
      peakLevel += (.5f * (left[i] * left[i] + right[i] * right[i]) - peakLevel) * .001f;
    }
  }
  void publish(int) {
    status.playing = running, status.step = step, status.scene = scene, status.block = block, status.pass = pass, status.sceneChange = sceneSeen;
    status.hits.fetch_or(hits), hits = 0;
    status.level = std::sqrt(std::max(0.f, peakLevel));
    status.tempo = (float)(15 * rate / stepLength()), status.hostTempo = (float)hostTempo;
    if (running == 1) status.position = (float)std::clamp(step - (nextStep - now) / stepLength(), 0.0, 64.0);
  }
};
}  // namespace w7
