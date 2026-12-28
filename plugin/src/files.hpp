// Base64 and simple WAV files.
#pragma once
#include "project.hpp"

namespace w7 {
inline std::vector<uint8_t> fromBase64(std::string_view s) {
  std::vector<uint8_t> o;
  o.reserve(s.size() / 4 * 3);
  uint32_t v = 0;
  int bits = 0;
  for (char c : s) {
    int d = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
    if (d < 0) continue;
    v = v << 6 | (uint32_t)d, bits += 6;
    if (bits >= 8) bits -= 8, o.push_back((uint8_t)(v >> bits));
  }
  return o;
}
inline std::string toBase64(const uint8_t *p, size_t n) {
  constexpr char abc[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string o;
  o.reserve((n + 2) / 3 * 4);
  for (size_t i = 0; i < n; i += 3) {
    uint32_t v = p[i] << 16 | (i + 1 < n ? p[i + 1] << 8 : 0) | (i + 2 < n ? p[i + 2] : 0);
    o += abc[v >> 18], o += abc[v >> 12 & 63], o += i + 1 < n ? abc[v >> 6 & 63] : '=', o += i + 2 < n ? abc[v & 63] : '=';
  }
  return o;
}
template <class T> std::vector<T> unpack(const Json &j) {
  auto b = fromBase64(j.text);
  std::vector<T> o(b.size() / sizeof(T));
  if (!o.empty()) std::memcpy(o.data(), b.data(), o.size() * sizeof(T));
  return o;
}
inline bool readBank(const Json &j, BankData &b) {
  b.singing = j["singing"].on(), b.scale = (float)j["scale"].get(1e-4, 1e4, 1);
  b.x = unpack<int16_t>(j["x"]), b.leads = unpack<int16_t>(j["leads"]), b.kit = unpack<int16_t>(j["kit"]), b.timbre = unpack<float>(j["timbre"]);
  for (auto &c : j["cuts"].items) b.cuts.push_back({(int32_t)c[(size_t)0].get(0, 1e9, 0), (int32_t)c[1].get(0, 1e9, 0), (float)c[2].get(.1, 8, 1), (int32_t)c[3].get(0, 127, 57)});
  for (auto &v : b.timbre) if (!std::isfinite(v)) v = 0;
  return b.valid();
}
// The built-in kits: 16 bit, mono, 24 kHz. Doubled to 48 kHz with a short sinc filter.
inline std::vector<float> readWav(const char *p, size_t n) {
  std::vector<float> x;
  for (size_t i = 44; i + 1 < n; i += 2) { int16_t v; std::memcpy(&v, p + i, 2), x.push_back(v / 32768.f); }
  constexpr int R = 24;
  float w[R];
  for (int k = 0; k < R; k++) { double t = k + .5; w[k] = (float)(std::sin(kPi * t) / (kPi * t) * (.5 + .5 * std::cos(kPi * t / R))); }
  std::vector<float> y(x.size() * 2);
  for (size_t i = 0; i < x.size(); i++) {
    double s = 0;
    for (int k = 0; k < R; k++) s += w[k] * ((i >= (size_t)k ? x[i - k] : 0) + (i + 1 + k < x.size() ? x[i + 1 + k] : 0));
    y[2 * i] = x[i], y[2 * i + 1] = (float)s;
  }
  return y;
}
// 16 bit mono at 48 kHz, for the page
inline std::string writeWav(const std::vector<int16_t> &x) {
  auto w32 = [](std::string &s, uint32_t v) { s.append((const char *)&v, 4); };
  const uint32_t n = (uint32_t)x.size() * 2;
  std::string s = "RIFF";
  w32(s, 36 + n), s += "WAVEfmt ", w32(s, 16), w32(s, 1 | 1 << 16), w32(s, 48000), w32(s, 96000), w32(s, 2 | 16 << 16), s += "data", w32(s, n);
  return s.append((const char *)x.data(), n);
}
}  // namespace w7
