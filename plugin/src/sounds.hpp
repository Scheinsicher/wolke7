// Everything that gets played: chops and leads from the page, choir, deep bass, room and drum kits.
#pragma once
#include <array>
#include <map>
#include "dsp.hpp"

namespace w7 {
struct Sound {
  std::vector<float> l, r;  // r stays empty for mono
  size_t size() const { return l.size(); }
};
using SoundPtr = std::unique_ptr<Sound>;

inline double rms(const float *x, size_t n) {
  double s = 0;
  for (size_t i = 0; i < n; i++) s += (double)x[i] * x[i];
  return std::sqrt(s / std::max<size_t>(1, n));
}
inline void fade(std::vector<float> &x, double in, double out) {
  size_t a = std::min(x.size() / 2, (size_t)(in * kRate)), b = std::min(x.size() / 2, (size_t)(out * kRate));
  for (size_t i = 0; i < a; i++) x[i] *= (float)i / a;
  for (size_t i = 0; i < b; i++) x[x.size() - 1 - i] *= (float)i / b;
}
constexpr int kMoods = 4;
constexpr int kChords[kMoods][4][4] = {
    {{42, 54, 57, 61}, {50, 57, 61, 66}, {47, 57, 59, 62}, {42, 54, 61, 64}},
    {{50, 57, 61, 66}, {49, 56, 59, 64}, {47, 57, 59, 62}, {54, 57, 61, 64}},
    {{54, 57, 61, 68}, {50, 57, 61, 66}, {52, 57, 61, 64}, {52, 56, 59, 66}},
    {{54, 57, 61, 66}, {49, 56, 61, 64}, {50, 57, 62, 66}, {49, 56, 59, 64}}};
constexpr int kRoots[kMoods][4] = {{30, 38, 35, 30}, {38, 37, 35, 30}, {30, 38, 33, 28}, {30, 37, 38, 37}};
constexpr int kLeads[4] = {57, 61, 64, 66};
inline int nearestNote(double m) {
  constexpr bool scale[12] = {0, 1, 1, 0, 1, 0, 1, 0, 1, 1, 0, 1};
  int best = 0;
  double d = 99;
  for (int k = (int)std::floor(m) - 3; k < m + 4; k++)
    if (scale[((k % 12) + 12) % 12] && std::fabs(k - m) < d) d = std::fabs(k - m), best = k;
  return best;
}

struct Kit { Sound kick, snare, ghost, hats[4], open; };
// All hits of a kit in one piece, see KIT_PARTS in engine.js
inline Kit cutKit(const std::vector<float> &x) {
  Kit k;
  auto cut = [&](double at, double length) {
    size_t a = std::min(x.size(), (size_t)(at * kRate)), b = std::min(x.size(), (size_t)((at + length) * kRate));
    Sound s;
    s.l.assign(x.begin() + a, x.begin() + b);
    fade(s.l, 0, .01);
    return s;
  };
  k.kick = cut(0, .4), k.snare = cut(.4, .45), k.ghost = cut(.85, .22), k.open = cut(1.67, .52);
  for (int i = 0; i < 4; i++) k.hats[i] = cut(1.07 + .15 * i, .15);
  return k;
}

// The parts that are the same for every sound
struct Shared {
  std::vector<float> room[2];
  Sound crackle;
  std::map<int, Sound> bass;
  Kit kits[2];  // dusty, tape
  static int deep(int n) {
    while (hz(n) > 58) n -= 12;
    while (hz(n) < 34) n += 12;
    return n;
  }
  Shared(const std::vector<float> &dusty, const std::vector<float> &tape) {
    kits[0] = cutKit(dusty), kits[1] = cutKit(tape);
    Random R(77);
    for (auto &y : room) {
      y.resize((size_t)(5.2 * kRate));
      double lp = 0, l2 = 0, e = 0;
      for (size_t i = 0; i < y.size(); i++) {
        double t = i / kRate, k = .5 * std::exp(-t * .75) + .07;
        lp += k * (R.gauss() - lp), l2 += .022 * (lp - l2);
        y[i] = (float)((lp - l2) * std::exp(-t * 1.45) * std::min(1.0, t / .04));
        e += (double)y[i] * y[i];
      }
      for (auto &v : y) v /= (float)std::sqrt(e);
    }
    auto &c = crackle.l;
    c.resize(6 * 48000);
    Biquad hp, lp;  // plain Q of 0.707 is -3 dB
    hp.highpass(1100, 20 * std::log10(.707), kRate), lp.lowpass(7000, 20 * std::log10(.707), kRate);
    for (auto &v : c) {
      double x = R() < 5 / kRate ? R.gauss() * 1.4 : 0;
      x += R.gauss() * .012;
      v = lp.run(hp.run((float)x, 0), 0);
    }
    for (auto &mood : kRoots)
      for (int root : mood) {
        int n = deep(root);
        if (bass.count(n)) continue;
        auto &y = bass[n].l;
        y.resize((size_t)(3.2 * kRate));
        double p = 0, l = 0;
        for (size_t i = 0; i < y.size(); i++) {
          double t = i / kRate, e = std::exp(-t * .75);
          p += 6.2831853 * hz(n + 19 * std::exp(-t / .018)) / kRate;
          l += .045 * (std::tanh(3.4 * std::sin(p) * e + .12 * std::sin(2 * p) * e) - l);
          y[i] = (float)(.62 * std::sin(p) * e + .55 * l);
        }
        fade(y, .002, .15);
      }
  }
};

struct Chop { Sound sound; float rate = 1; int note = 57; };
// What the page worked out about one recording, in a form that fits into a project file
struct BankData {
  bool singing = false;
  float scale = 1;                // x * scale = original level
  std::vector<int16_t> x, leads, kit;  // recording, four sung notes in a row, own drums
  struct Cut { int32_t start, length; float rate; int32_t note; };
  std::vector<Cut> cuts;
  std::vector<float> timbre;      // six spectral envelopes with 2048 points each
  bool valid() const { return !x.empty() && cuts.size() == 8 && timbre.size() == 6 * 2048 && !leads.empty(); }
};

struct Bank {
  bool singing = false;
  Chop chops[8];
  Sound leads[4];
  Kit kit;
  std::array<SoundPtr, 128> choir;
  int longest = 0;

  static Sound choirTone(int note, const std::vector<float> &timbre, const FFT<double> &fft) {
    constexpr int N = 16384, HOP = 4096, F = 44, L = F * HOP;
    static const std::vector<double> window = [] { std::vector<double> w(N); for (int i = 0; i < N; i++) w[i] = std::sin(kPi * (i + .5) / N); return w; }();
    std::vector<double> l(L), r(L), re(N), im(N);
    Random R(note * 31);
    const double f0 = hz(note);
    auto env = [&](double t, double f) {
      double p = (t - std::floor(t)) * 6;
      int a = (int)p, b = std::min(2047, (int)(f * 4096 / kRate));
      double g = p - a;
      return timbre[(a % 6) * 2048 + b] * (1 - g) + timbre[((a + 1) % 6) * 2048 + b] * g;
    };
    for (int k = 0; k < F; k++) {
      std::fill(re.begin(), re.end(), 0), std::fill(im.begin(), im.end(), 0);
      for (int h = 1; f0 * h < 7500; h++) {
        double fb = f0 * h * N / kRate, a = env((double)k / F, f0 * h / 1.12) * std::pow(h, -.25), sg = .55 + fb * .0016;
        for (int b = std::max(1, (int)std::floor(fb - 3 * sg)); b <= fb + 3 * sg; b++) {
          double z = (b - fb) / sg, g = a * std::exp(-.5 * z * z) / std::sqrt(sg), p = 6.2831853 * R(), q = 6.2831853 * R();
          double Lr = g * std::cos(p), Li = g * std::sin(p), Rr = g * std::cos(q) * .75 + Lr * .45, Ri = g * std::sin(q) * .75 + Li * .45;
          re[b] += Lr - Ri, im[b] += Li + Rr, re[N - b] += Lr + Ri, im[N - b] += -Li + Rr;
        }
      }
      fft.run(re.data(), im.data(), true);
      for (int i = 0; i < N; i++) {
        int j = (k * HOP + i) % L;
        l[j] += re[i] * window[i], r[j] += im[i] * window[i];
      }
    }
    double sl = 0, sr = 0;
    for (int i = 0; i < L; i++) sl += l[i] * l[i], sr += r[i] * r[i];
    const double g = .1 / ((std::sqrt(sl / L) + std::sqrt(sr / L)) / 2);
    Sound s;
    s.l.resize(L), s.r.resize(L);
    for (int i = 0; i < L; i++) s.l[i] = (float)(l[i] * g), s.r[i] = (float)(r[i] * g);
    return s;
  }
  static std::unique_ptr<Bank> make(const BankData &d) {
    if (!d.valid()) return nullptr;
    auto b = std::make_unique<Bank>();
    b->singing = d.singing;
    std::array<bool, 128> wanted{};
    auto want = [&](int n) { if (n >= 0 && n < 128) wanted[n] = true; };
    for (int i = 0; i < 8; i++) {
      const auto &c = d.cuts[i];
      size_t from = std::min(d.x.size(), (size_t)std::max(0, c.start)), to = std::min(d.x.size(), from + (size_t)std::max(0, c.length));
      auto &y = b->chops[i].sound.l;
      y.resize(std::max<size_t>(2, to - from));
      for (size_t k = from; k < to; k++) y[k - from] = d.x[k] * d.scale / 32767.f;
      double level = rms(y.data(), y.size());
      const float g = (float)std::min(3.0, .16 / (level > 0 ? level : 1));
      for (auto &v : y) v *= g;
      fade(y, d.singing ? .02 : .004, d.singing ? .12 : .03);
      b->chops[i].rate = std::clamp(c.rate, .1f, 8.f), b->chops[i].note = std::clamp(c.note, 0, 115);
      if (y.size() > b->chops[b->longest].sound.size()) b->longest = i;
      int n = b->chops[i].note + (b->chops[i].note < 50 ? 12 : 0);
      want(n), want(nearestNote(n + 7));
    }
    const size_t each = d.leads.size() / 4;
    for (int i = 0; i < 4; i++) {
      b->leads[i].l.resize(each);
      for (size_t k = 0; k < each; k++) b->leads[i].l[k] = d.leads[i * each + k] / 32767.f;
      want(kLeads[i] - 12);
    }
    std::vector<float> kit(d.kit.size());
    for (size_t i = 0; i < kit.size(); i++) kit[i] = d.kit[i] / 32767.f;
    b->kit = cutKit(kit);
    for (auto &mood : kChords) for (auto &chord : mood) for (int n : chord) want(n);
    FFT<double> fft(16384);
    for (int n = 0; n < 128; n++) if (wanted[n]) b->choir[n] = std::make_unique<Sound>(choirTone(n, d.timbre, fft));
    return b;
  }
};
}  // namespace w7
