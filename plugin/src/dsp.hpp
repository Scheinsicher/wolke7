// Small building blocks that behave like their Web Audio counterparts, so the plugin sounds like the web page.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <vector>

namespace w7 {
constexpr double kPi = 3.14159265358979323846, kRate = 48000;
constexpr int kChunk = 32;
inline double hz(double note) { return 440 * std::exp2((note - 69) / 12); }

// Same random numbers as rnd() in engine.js
struct Random {
  uint32_t s;
  explicit Random(uint32_t seed) : s(seed ? seed : 1) {}
  double operator()() {
    s += 0x6d2b79f5u;
    uint32_t t = (s ^ (s >> 15)) * (1 | s);
    t = (t + ((t ^ (t >> 7)) * (61 | t))) ^ t;
    return (t ^ (t >> 14)) / 4294967296.0;
  }
  double gauss() {
    double a = (*this)(), b = (*this)();
    return std::sqrt(-2 * std::log(1 - a)) * std::cos(6.2831853 * b);
  }
};

template <class T> struct FFT {
  int n;
  std::vector<T> c, s;
  std::vector<int> swap;
  explicit FFT(int size) : n(size), c(size), s(size), swap(size) {
    // twiddles for each stage lie next to each other: stage with half size h starts at h
    for (int h = 1; h < n; h <<= 1)
      for (int k = 0; k < h; k++) c[h + k] = (T)std::cos(kPi * k / h), s[h + k] = (T)-std::sin(kPi * k / h);
    for (int i = 1, j = 0; i < n; i++) {
      int b = n >> 1;
      for (; j & b; b >>= 1) j ^= b;
      j ^= b;
      swap[i] = j;
    }
  }
  void run(T *re, T *im, bool inverse) const {
    if (inverse) std::swap(re, im);
    for (int i = 1; i < n; i++)
      if (i < swap[i]) std::swap(re[i], re[swap[i]]), std::swap(im[i], im[swap[i]]);
    for (int h = 1; h < n; h <<= 1) {
      const T *wc = &c[h], *ws = &s[h];
      for (int i = 0; i < n; i += 2 * h) {
        T *__restrict ra = re + i, *__restrict ia = im + i, *__restrict rb = ra + h, *__restrict ib = ia + h;
        for (int k = 0; k < h; k++) {
          T x = rb[k] * wc[k] - ib[k] * ws[k], y = rb[k] * ws[k] + ib[k] * wc[k];
          rb[k] = ra[k] - x, ib[k] = ia[k] - y, ra[k] += x, ia[k] += y;
        }
      }
    }
  }
};

// A value that glides to its target, with changes planned for later: setTargetAtTime and cancelScheduledValues
struct Automation {
  struct Event { double time; float target, coef; };
  double v = 0;
  float target = 0, coef = 0;
  Event queue[96];
  int count = 0;
  void reset(double x) { v = target = (float)x, coef = 0, count = 0; }
  void set(double time, double to, double samples) {
    if (count == 96) return;
    int i = count++;
    for (; i > 0 && queue[i - 1].time > time; i--) queue[i] = queue[i - 1];
    queue[i] = {time, (float)to, (float)(1 - std::exp(-1 / std::max(1e-3, samples)))};
  }
  void cancel(double time) {
    while (count && queue[count - 1].time >= time) count--;
  }
  float next(double now) {
    while (count && queue[0].time <= now) {
      target = queue[0].target, coef = queue[0].coef;
      std::memmove(queue, queue + 1, sizeof(Event) * --count);
    }
    v += (target - v) * coef;
    return (float)v;
  }
};

struct Glide {
  // double and with a snap at the end: a float would get stuck slightly beside its target and detune everything
  double v = 0, target = 0, coef = 0;
  void jump(double x) { v = target = x; }
  void to(double x, double samples) { target = x, coef = 1 - std::exp(-1 / samples); }
  float next() {
    v = std::fabs(target - v) < 1e-7 * std::max(1.0, std::fabs(target)) ? target : v + (target - v) * coef;
    return (float)v;
  }
};

struct Biquad {
  double b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  struct Memory { double x1 = 0, x2 = 0, y1 = 0, y2 = 0; } m[2];
  void clear() { m[0] = m[1] = {}; }
  void normal(double p0, double p1, double p2, double q0, double q1, double q2) { b0 = p0 / q0, b1 = p1 / q0, b2 = p2 / q0, a1 = q1 / q0, a2 = q2 / q0; }
  // Q in decibels, as in Web Audio
  void lowpass(double f, double q, double rate) {
    double w = 2 * kPi * std::min(f, rate * 0.499) / rate, c = std::cos(w), a = std::sin(w) / (2 * std::pow(10, q / 20));
    normal((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a);
  }
  void highpass(double f, double q, double rate) {
    double w = 2 * kPi * f / rate, c = std::cos(w), a = std::sin(w) / (2 * std::pow(10, q / 20));
    normal((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a);
  }
  void peak(double f, double q, double gain, double rate) {
    double w = 2 * kPi * f / rate, c = std::cos(w), a = std::sin(w) / (2 * q), A = std::pow(10, gain / 40);
    normal(1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A);
  }
  void highshelf(double f, double gain, double rate) {
    double w = 2 * kPi * f / rate, c = std::cos(w), A = std::pow(10, gain / 40), a = std::sin(w) / 2 * std::sqrt(2.0), k = 2 * std::sqrt(A) * a;
    normal(A * ((A + 1) + (A - 1) * c + k), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - k), (A + 1) - (A - 1) * c + k, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - k);
  }
  float run(float x, int channel) {
    auto &q = m[channel];
    double y = b0 * x + b1 * q.x1 + b2 * q.x2 - a1 * q.y1 - a2 * q.y2;
    if (std::fabs(y) < 1e-18) y = 0;
    q.x2 = q.x1, q.x1 = x, q.y2 = q.y1, q.y1 = y;
    return (float)y;
  }
};

// Follows the DynamicsCompressorNode of Chrome and Safari, including 6 ms look-ahead and make-up gain
struct Compressor {
  double rate = kRate, threshold, knee, ratio, attack, release;
  double k = 5, linear, kneeEnd, kneeEndDb, kneeEndOut, slope, makeup, kA, kB, kC, kD, kE;
  double detector = 0, gain = 1, maxDiff = -1, envelope = 1, target = 0;
  std::vector<float> delay[2];
  int length = 1, at = 0, step = 0;
  static double db(double x) { return 20 * std::log10(std::max(x, 1e-30)); }
  static double lin(double x) { return std::pow(10, x / 20); }
  double kneeCurve(double x, double q) const { return x < linear ? x : linear + (1 - std::exp(-q * (x - linear))) / q; }
  double saturate(double x) const { return x < kneeEnd ? kneeCurve(x, k) : lin(kneeEndOut + slope * (db(x) - kneeEndDb)); }
  void setup(double sr, double t, double kn, double r, double a, double rel) {
    rate = sr, threshold = t, knee = kn, ratio = r, attack = a, release = rel;
    linear = lin(threshold), slope = 1 / ratio, kneeEndDb = threshold + knee, kneeEnd = lin(kneeEndDb);
    double lo = .1, hi = 10000, x = kneeEnd;
    k = 5;
    for (int i = 0; i < 15; i++) {
      double s = x < linear ? 1 : (db(kneeCurve(x * 1.001, k)) - db(kneeCurve(x, k))) / (db(x * 1.001) - db(x));
      (s < slope ? hi : lo) = k;
      k = std::sqrt(lo * hi);
    }
    kneeEndOut = db(kneeCurve(kneeEnd, k));
    makeup = std::pow(1 / saturate(1), .6);
    double f = rate * release, y1 = f * .09, y2 = f * .16, y3 = f * .42, y4 = f * .98;
    kA = .9999999999999998 * y1 + 1.8432219684323923e-16 * y2 - 1.9373394351676423e-16 * y3 + 8.824516011816245e-18 * y4;
    kB = -1.5788320352845888 * y1 + 2.3305837032074286 * y2 - .9141194204840429 * y3 + .1623677525612032 * y4;
    kC = .5334142869106424 * y1 - 1.272736789213631 * y2 + .9258856042207512 * y3 - .18656310191776226 * y4;
    kD = .08783463138207234 * y1 - .1694162967925622 * y2 + .08588057951595272 * y3 - .00429891410546283 * y4;
    kE = -.042416883008123074 * y1 + .1115693827987602 * y2 - .09764676325265872 * y3 + .028494263462021576 * y4;
    length = std::max(1, (int)(.006 * rate));
    for (auto &d : delay) d.assign(length, 0);
    clear();
  }
  void clear() { detector = 0, gain = 1, maxDiff = -1, at = step = 0; for (auto &d : delay) std::fill(d.begin(), d.end(), 0); }
  void run(float &l, float &r) {
    if (step == 0) {
      target = std::asin(std::min(1.0, detector)) / (.5 * kPi);
      double diff = target > 0 ? db(gain / target) : 0;
      if (target > gain) {
        maxDiff = -1;
        double x = .25 * (std::clamp(diff, -12.0, 0.0) + 12);
        envelope = lin(5 / (kA + kB * x + kC * x * x + kD * x * x * x + kE * x * x * x * x));
      } else {
        if (maxDiff == -1 || maxDiff < diff) maxDiff = diff;
        envelope = 1 - std::pow(.25 / std::max(.5, maxDiff), 1 / (std::max(.001, attack) * rate));
      }
    }
    step = (step + 1) % 32;
    double in = std::max(std::fabs(l), std::fabs(r)), cut = in <= .0001 ? 1 : saturate(in) / in;
    if (cut > detector) detector += (cut - detector) * (lin(std::max(2.0, -db(cut)) / (.0025 * rate)) - 1);
    else detector = cut;
    detector = std::min(1.0, detector);
    if (envelope < 1) gain += (target - gain) * envelope;
    else gain = std::min(1.0, gain * envelope);
    float g = (float)(makeup * std::sin(.5 * kPi * gain)), a = delay[0][at], b = delay[1][at];
    delay[0][at] = l, delay[1][at] = r;
    if (++at == length) at = 0;
    l = a * g, r = b * g;
  }
};

// Stereo convolution in blocks of 512. The first 512 samples of the room are left out and make up for the wait.
struct Convolver {
  static constexpr int B = 512, N = 1024, H = 513, Slices = B / kChunk;
  FFT<float> fft{N};
  int parts = 0, head = 0, fill = 0, slice = 0;
  std::vector<float> ir[4], past[4];  // re/im for left and right, one block after the other
  float in[2][N] = {}, out[2][B] = {}, sum[4][H + 7] = {};
  void load(const std::vector<float> &l, const std::vector<float> &r) {
    parts = std::max(1, (int)((l.size() - B + B - 1) / B));
    for (auto &v : ir) v.assign(parts * H, 0);
    for (auto &v : past) v.assign(parts * H, 0);
    float re[N], im[N];
    for (int p = 0; p < parts; p++) {
      std::fill(re, re + N, 0.f), std::fill(im, im + N, 0.f);
      for (int i = 0; i < B; i++) {
        size_t k = (size_t)(p + 1) * B + i;
        if (k < l.size()) re[i] = l[k], im[i] = r[k];
      }
      fft.run(re, im, false);
      split(re, im, ir, p);
    }
    clear();
  }
  void clear() {
    for (auto &v : past) std::fill(v.begin(), v.end(), 0.f);
    std::memset(in, 0, sizeof in), std::memset(out, 0, sizeof out), std::memset(sum, 0, sizeof sum);
    head = fill = slice = 0;
  }
  static void split(const float *re, const float *im, std::vector<float> *to, int p) {
    float *a = &to[0][p * H], *b = &to[1][p * H], *c = &to[2][p * H], *d = &to[3][p * H];
    for (int i = 0; i < H; i++) {
      int j = (N - i) & (N - 1);
      a[i] = .5f * (re[i] + re[j]), b[i] = .5f * (im[i] - im[j]), c[i] = .5f * (im[i] + im[j]), d[i] = .5f * (re[j] - re[i]);
    }
  }
  void add(int first, int last) {
    for (int p = first; p < last; p++) {
      int q = (head + parts - p) % parts;
      for (int c = 0; c < 4; c += 2) {
        const float *__restrict xr = &past[c][q * H], *__restrict xi = &past[c + 1][q * H], *__restrict hr = &ir[c][p * H], *__restrict hi = &ir[c + 1][p * H];
        float *__restrict yr = sum[c], *__restrict yi = sum[c + 1];
        for (int i = 0; i < H; i++) yr[i] += xr[i] * hr[i] - xi[i] * hi[i], yi[i] += xr[i] * hi[i] + xi[i] * hr[i];
      }
    }
  }
  // one sample in, one out
  void run(float &l, float &r) {
    in[0][B + fill] = l, in[1][B + fill] = r;
    l = out[0][fill], r = out[1][fill];
    if (++fill % kChunk == 0) work();
  }
  void work() {
    // Older blocks are known early: spread that work evenly instead of doing it all at once
    int from = 1 + (int)((int64_t)(parts - 1) * slice / Slices), to = 1 + (int)((int64_t)(parts - 1) * (slice + 1) / Slices);
    head = (head + 1) % parts, add(from, to), head = (head + parts - 1) % parts;
    if (++slice < Slices) return;
    slice = fill = 0;
    float re[N], im[N];
    std::memcpy(re, in[0], sizeof re), std::memcpy(im, in[1], sizeof im);
    fft.run(re, im, false);
    head = (head + 1) % parts;
    split(re, im, past, head);
    add(0, 1);
    for (int i = 0; i < H; i++) {
      re[i] = sum[0][i] - sum[3][i], im[i] = sum[1][i] + sum[2][i];
      if (i && i < B) re[N - i] = sum[0][i] + sum[3][i], im[N - i] = sum[2][i] - sum[1][i];
    }
    fft.run(re, im, true);
    for (int i = 0; i < B; i++) out[0][i] = re[B + i] / N, out[1][i] = im[B + i] / N;
    for (int c = 0; c < 2; c++) std::memcpy(in[c], in[c] + B, B * sizeof(float));
    std::memset(sum, 0, sizeof sum);
  }
};
}  // namespace w7
