// Reads what the page sends and what lies in a project file. Nothing in here trusts its input.
#pragma once
#include <string>
#include <string_view>
#include "engine.hpp"

namespace w7 {
struct Json {
  enum Kind { Null, Number, Text, List, Object } kind = Null;
  double number = 0;
  std::string text;
  std::vector<Json> items;
  std::vector<std::string> keys;
  const Json &operator[](std::string_view k) const {
    static const Json none;
    for (size_t i = 0; i < keys.size(); i++) if (keys[i] == k) return items[i];
    return none;
  }
  const Json &operator[](size_t i) const { static const Json none; return i < items.size() ? items[i] : none; }
  double get(double low, double high, double other) const { return kind == Number && std::isfinite(number) ? std::clamp(number, low, high) : other; }
  bool on() const { return kind == Number && number != 0; }
  static bool parse(std::string_view s, Json &out) {
    size_t i = 0;
    return value(s, i, out, 0) && (space(s, i), i == s.size());
  }

 private:
  static void space(std::string_view s, size_t &i) { while (i < s.size() && (s[i] == ' ' || s[i] == '\n' || s[i] == '\t' || s[i] == '\r')) i++; }
  static bool word(std::string_view s, size_t &i, std::string_view w) { return s.substr(i, w.size()) == w ? (i += w.size(), true) : false; }
  static bool string(std::string_view s, size_t &i, std::string &o) {
    if (i >= s.size() || s[i] != '"') return false;
    for (i++; i < s.size() && s[i] != '"'; i++) {
      if (s[i] != '\\') { o += s[i]; continue; }
      if (++i >= s.size()) return false;
      if (s[i] == 'u') i += 4, o += '?';
      else o += s[i] == 'n' ? '\n' : s[i] == 't' ? '\t' : s[i];
    }
    return i++ < s.size();
  }
  static bool value(std::string_view s, size_t &i, Json &o, int depth) {
    space(s, i);
    if (i >= s.size() || depth > 12) return false;
    if (s[i] == '"') return o.kind = Text, string(s, i, o.text);
    if (word(s, i, "null")) return true;
    if (word(s, i, "false")) return o.kind = Number, true;
    if (word(s, i, "true")) return o.kind = Number, o.number = 1, true;
    if (s[i] == '[' || s[i] == '{') {
      const bool object = s[i] == '{';
      const char end = object ? '}' : ']';
      o.kind = object ? Object : List;
      i++, space(s, i);
      if (i < s.size() && s[i] == end) return i++, true;
      for (;;) {
        if (object) {
          space(s, i), o.keys.emplace_back();
          if (!string(s, i, o.keys.back())) return false;
          space(s, i);
          if (i >= s.size() || s[i++] != ':') return false;
        }
        o.items.emplace_back();
        if (!value(s, i, o.items.back(), depth + 1)) return false;
        space(s, i);
        if (i >= s.size()) return false;
        if (s[i] == end) return i++, true;
        if (s[i++] != ',') return false;
      }
    }
    // Numbers, always with a dot, whatever the system's language is
    double sign = 1, v = 0;
    if (s[i] == '-') sign = -1, i++;
    const size_t from = i;
    for (; i < s.size() && isdigit((unsigned char)s[i]); i++) v = v * 10 + (s[i] - '0');
    if (i == from) return false;
    if (i < s.size() && s[i] == '.') for (double f = .1; ++i < s.size() && isdigit((unsigned char)s[i]); f /= 10) v += f * (s[i] - '0');
    if (i < s.size() && (s[i] == 'e' || s[i] == 'E')) {
      int e = 0, es = 1;
      if (++i < s.size() && (s[i] == '-' || s[i] == '+')) es = s[i++] == '-' ? -1 : 1;
      for (; i < s.size() && isdigit((unsigned char)s[i]); i++) e = std::min(400, e * 10 + (s[i] - '0'));
      v *= std::pow(10, es * e);
    }
    return o.kind = Number, o.number = sign * v, true;
  }
};

inline std::unique_ptr<Project> readProject(const Json &j) {
  if (j.kind != Json::Object || j["sz"].items.size() != 4) return nullptr;
  auto p = std::make_unique<Project>();
  p->mood = (int)j["mood"].get(0, kMoods - 1, 0), p->kit = (int)j["kit"].get(0, 2, 2);
  p->scene = (int)j["scene"].get(0, 3, 0), p->queued = (int)j["queued"].get(-1, 3, -1), p->start = (int)j["start"].get(0, 63, 0);
  p->sceneChange = (uint32_t)j["change"].get(0, 4e9, 0);
  p->drums = j["drums"].on(), p->songMode = j["songMode"].on(), p->sync = j["sync"].on();
  p->water = j["fx"][(size_t)0].on(), p->stutter = j["fx"][1].on(), p->reverse = j["fx"][2].on(), p->tape = j["fx"][3].on();
  for (size_t i = 0; i < 4; i++) {
    const Json &z = j["sz"][i];
    const std::string &g = z["g"].text;
    Scene &s = p->scenes[i];
    if (g.size() == 64)
      for (int k = 0; k < 16; k++) {
        auto cell = [&](int row, int max) { return (uint8_t)std::clamp(g[row * 16 + k] - '0', 0, max); };
        s.kick[k] = cell(0, 1), s.snare[k] = cell(1, 1), s.hat[k] = cell(2, 2), s.open[k] = cell(3, 1);
      }
    const Json &e = z["ev"];
    for (size_t k = 0; k + 4 < e.items.size() && s.notes.size() < 400; k += 5)
      s.notes.push_back({(int16_t)e[k].get(0, 63, 0), (int16_t)e[k + 1].get(0, 15, 0), (float)e[k + 2].get(.5, 64, 2), (float)e[k + 3].get(.1, 1, 1), (int64_t)e[k + 4].get(-1, 1e15, -1)});
    std::stable_sort(s.notes.begin(), s.notes.end(), [](auto &a, auto &b) { return a.step < b.step; });
  }
  for (auto &b : j["song"].items) {
    if (p->song.size() == 64) break;
    const int v = (int)b.get(0, 15, 0);
    p->song.push_back({(uint8_t)(v & 3), (v & 4) != 0, (v & 8) != 0});
  }
  return p;
}

// ---- Project file of the host: knobs, the page's own description, the recording ----
struct Writer {
  std::vector<uint8_t> data;
  void raw(const void *p, size_t n) { data.insert(data.end(), (const uint8_t *)p, (const uint8_t *)p + n); }
  template <class T> void one(const T &v) { raw(&v, sizeof v); }
  template <class V> void list(const V &v) { one((uint32_t)v.size()), raw(v.data(), v.size() * sizeof(v[0])); }
};
struct Reader {
  const uint8_t *p, *end;
  bool ok = true;
  template <class T> void one(T &v) {
    if ((size_t)(end - p) < sizeof v) { ok = false; return; }
    std::memcpy(&v, p, sizeof v), p += sizeof v;
  }
  template <class V> void list(V &v, size_t most) {
    uint32_t n = 0;
    one(n);
    if (!ok || n > most || (size_t)(end - p) < n * sizeof(v[0])) { ok = false; return; }
    v.resize(n);
    if (n) std::memcpy(v.data(), p, n * sizeof(v[0]));
    p += n * sizeof(v[0]);
  }
};
constexpr uint32_t kMagic = 0x31503757;  // W7P1

inline std::vector<uint8_t> writeState(const std::atomic<float> *knobs, const std::string &json, const BankData &b) {
  Writer w;
  w.one(kMagic);
  for (int i = 0; i < kKnobs; i++) w.one(knobs[i].load());
  w.list(json), w.one((uint8_t)b.singing), w.one(b.scale);
  w.list(b.x), w.list(b.leads), w.list(b.kit), w.list(b.cuts), w.list(b.timbre);
  return std::move(w.data);
}
inline bool readState(const std::vector<uint8_t> &data, float *knobs, std::string &json, BankData &b) {
  Reader r{data.data(), data.data() + data.size()};
  uint32_t magic = 0;
  uint8_t singing = 0;
  r.one(magic);
  if (magic != kMagic) return false;
  for (int i = 0; i < kKnobs; i++) r.one(knobs[i]), knobs[i] = std::isfinite(knobs[i]) ? std::clamp(knobs[i], 0.f, 1.f) : .5f;
  r.list(json, 4 << 20), r.one(singing), r.one(b.scale), b.singing = singing != 0;
  r.list(b.x, 16 << 20), r.list(b.leads, 4 << 20), r.list(b.kit, 1 << 20), r.list(b.cuts, 8), r.list(b.timbre, 6 * 2048);
  if (!std::isfinite(b.scale)) b.scale = 1;
  for (auto &v : b.timbre) if (!std::isfinite(v)) v = 0;
  for (auto &c : b.cuts) if (!std::isfinite(c.rate)) c.rate = 1;
  return r.ok;
}
}  // namespace w7
