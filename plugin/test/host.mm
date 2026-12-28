// Opens the built .clap like a music program would: window, own clock, host clock, save, load without a window.
// Usage: host "build/out/Wolke 7.clap/Contents/MacOS/Wolke 7" <out folder>
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#include <clap/clap.h>
#include <dlfcn.h>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>
static int failures = 0;
static void check(const char *what, bool good, const char *detail = "") { printf("%s %s %s\n", good ? "ok  " : "FAIL", what, detail), failures += !good; }
static void spin(double s) { [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:s]]; }
constexpr int N = 256;
constexpr double RATE = 44100;
struct Host {
  clap_host host{CLAP_VERSION, nullptr, "test", "", "", "1", [](const clap_host *, const char *) -> const void * { return nullptr; }, [](const clap_host *) {}, [](const clap_host *) {}, [](const clap_host *) {}};
  const clap_plugin *p = nullptr;
  NSWindow *win = nil;
  double beat = 0, tempo = 140;
  bool playing = false;
  std::vector<clap_event_note> events;
  int turned = 0;
  double slowest = 0, spent = 0;
  explicit Host(const clap_plugin_factory *f) { p = f->create_plugin(f, &host, "com.scheinsicher.wolke7"), p->init(p), p->activate(p, RATE, 1, 4096), p->start_processing(p); }
  ~Host() { p->stop_processing(p), p->deactivate(p), p->destroy(p); }
  template <class T> const T *ext(const char *id) { return (const T *)p->get_extension(p, id); }
  WKWebView *web() { return (WKWebView *)win.contentView.subviews.firstObject; }
  void open() {
    auto *g = ext<clap_plugin_gui>(CLAP_EXT_GUI);
    g->create(p, CLAP_WINDOW_API_COCOA, false);
    uint32_t w, h;
    g->get_size(p, &w, &h);
    win = [[NSWindow alloc] initWithContentRect:NSMakeRect(40, 40, w, h) styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    win.releasedWhenClosed = NO;
    [win orderFrontRegardless];
    clap_window c{CLAP_WINDOW_API_COCOA, {.cocoa = (__bridge void *)win.contentView}};
    g->set_parent(p, &c), g->show(p);
  }
  void close() { ext<clap_plugin_gui>(CLAP_EXT_GUI)->destroy(p), [win close], win = nil; }
  std::string js(NSString *s) {
    __block std::string o;
    __block bool done = false;
    [web() evaluateJavaScript:s completionHandler:^(id r, NSError *e) { o = [NSString stringWithFormat:@"%@", e ? e.localizedDescription : r].UTF8String, done = true; }];
    for (int i = 0; i < 100 && !done; i++) spin(.02);
    return o;
  }
  void shot(std::string f) {
    __block bool done = false;
    [web() takeSnapshotWithConfiguration:nil completionHandler:^(NSImage *im, NSError *) {
      if (im) [[[NSBitmapImageRep imageRepWithData:im.TIFFRepresentation] representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:@(f.c_str()) atomically:YES];
      done = true;
    }];
    for (int i = 0; i < 100 && !done; i++) spin(.05);
  }
  void note(int key, bool on) { clap_event_note e{}; e.header = {sizeof e, 0, CLAP_CORE_EVENT_SPACE_ID, (uint16_t)(on ? CLAP_EVENT_NOTE_ON : CLAP_EVENT_NOTE_OFF), 0}, e.note_id = -1, e.key = (int16_t)key, e.velocity = 1, events.push_back(e); }
  // live: in real time with the run loop turning, otherwise as fast as possible like a bounce
  std::vector<float> run(double seconds, bool live = false) {
    std::vector<float> out;
    clap_input_events in{this, [](const clap_input_events *l) { return (uint32_t)((Host *)l->ctx)->events.size(); }, [](const clap_input_events *l, uint32_t i) -> const clap_event_header * { return &((Host *)l->ctx)->events[i].header; }};
    clap_output_events oe{this, [](const clap_output_events *l, const clap_event_header *e) { return ((Host *)l->ctx)->turned += e->type == CLAP_EVENT_PARAM_VALUE, true; }};
    auto begin = std::chrono::steady_clock::now();
    for (int b = 0; b < seconds * RATE / N; b++) {
      float l[N], r[N], *ch[2] = {l, r};
      clap_audio_buffer a{ch, nullptr, 2, 0, 0};
      clap_event_transport t{};
      t.flags = CLAP_TRANSPORT_HAS_TEMPO | CLAP_TRANSPORT_HAS_BEATS_TIMELINE | (playing ? CLAP_TRANSPORT_IS_PLAYING : 0), t.tempo = tempo, t.song_pos_beats = (int64_t)(beat * CLAP_BEATTIME_FACTOR);
      clap_process x{0, N, &t, nullptr, &a, 0, 1, &in, &oe};
      auto t0 = std::chrono::steady_clock::now();
      p->process(p, &x), events.clear();
      double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
      slowest = std::max(slowest, ms), spent += ms / 1000;
      if (playing) beat += N * tempo / 60 / RATE;
      for (int i = 0; i < N; i++) out.push_back(l[i]), out.push_back(r[i]);
      if (live) while (std::chrono::duration<double>(std::chrono::steady_clock::now() - begin).count() < (b + 1) * N / RATE) spin(.002);
    }
    return out;
  }
};
static double db(const std::vector<float> &x) { double e = 0; for (float v : x) e += v * v; return 10 * log10(e / x.size() + 1e-12); }
static void write(const std::string &f, const std::vector<float> &x) { FILE *o = fopen(f.c_str(), "wb"); fwrite(x.data(), 4, x.size(), o), fclose(o); }
int main(int argc, char **argv) {
  @autoreleasepool {
    setenv("WOLKE7_LOG", "1", 1), [NSApplication sharedApplication], [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    const std::string dir = std::string(argv[2]) + "/";
    void *lib = dlopen(argv[1], RTLD_NOW);
    if (!lib) return puts(dlerror()), 1;
    auto *entry = (const clap_plugin_entry *)dlsym(lib, "clap_entry");
    entry->init(argv[1]);
    auto *f = (const clap_plugin_factory *)entry->get_factory(CLAP_PLUGIN_FACTORY_ID);
    char s[200];
    std::vector<uint8_t> saved;
    std::vector<float> first;
    clap_ostream os{&saved, [](const clap_ostream *o, const void *b, uint64_t n) { ((std::vector<uint8_t> *)o->ctx)->insert(((std::vector<uint8_t> *)o->ctx)->end(), (const uint8_t *)b, (const uint8_t *)b + n); return (int64_t)n; }};
    {
      Host h(f);
      check("silent before anything is loaded", db(h.run(.2)) < -100);
      h.open();
      double waited = 0;
      while (waited < 30 && h.js(@"String(typeof lastSaved!='undefined'&&!!lastSaved&&!loading&&!!K)") != "true") spin(.25), waited += .25;
      snprintf(s, 200, "after %.1f s", waited), check("page is ready", waited < 30, s);
      spin(1.2), h.run(.1), h.note(48, true);
      auto x = h.run(1);
      snprintf(s, 200, "%.1f dB", db(x)), check("MIDI plays a pad", db(x) > -40, s), h.note(48, false), h.run(3);
      h.js(@"$('#play').click();1");
      x = h.run(4, true);
      snprintf(s, 200, "%.1f dB, page says %s", db(x), h.js(@"[playing,i,$('#play').textContent,$('#sync').textContent].join()").c_str()), check("Play button", db(x) > -25, s);
      h.shot(dir + "window.png");
      h.js(@"REG.cloud(.8);REG.screw(.3);1"), spin(.2), h.run(.1);
      snprintf(s, 200, "%d", h.turned), check("host hears about turned knobs", h.turned >= 2, s);
      h.js(@"$('#play').click();1"), spin(.1), h.run(6);
      h.playing = true, h.beat = 0, h.slowest = h.spent = 0;
      first = h.run(30), write(dir + "host.f32", first);
      snprintf(s, 200, "%.1f dB, %.1f %% of one core, slowest block %.2f of %.2f ms", db(first), h.spent / 30 * 100, h.slowest, N / RATE * 1000), check("follows the host", db(first) > -20, s);
      h.run(2, true), check("page knows", h.js(@"[playing,$('#play').textContent,$('#sync').textContent].join()") == "1,Stop,Sync 140 ÷ 2 BPM", h.js(@"[playing,$('#play').textContent,$('#sync').textContent].join()").c_str());
      h.playing = false;
      snprintf(s, 200, "%.1f dB", db((h.run(9), h.run(1)))), check("stops with the host", db(h.run(.5)) < -60, s);
      check("saves", h.ext<clap_plugin_state>(CLAP_EXT_STATE)->save(h.p, &os)), printf("     %.2f MB\n", saved.size() / 1e6);
      h.close();
    }
    {
      Host h(f);
      struct In { std::vector<uint8_t> *d; size_t at; } from{&saved, 0};
      clap_istream is{&from, [](const clap_istream *i, void *b, uint64_t n) { auto *q = (In *)i->ctx; n = std::min<uint64_t>(n, q->d->size() - q->at), memcpy(b, q->d->data() + q->at, n), q->at += n; return (int64_t)n; }};
      auto t0 = std::chrono::steady_clock::now();
      check("loads", h.ext<clap_plugin_state>(CLAP_EXT_STATE)->load(h.p, &is));
      printf("     %.0f ms\n", std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count());
      h.playing = true;
      auto x = h.run(30);
      write(dir + "loaded.f32", x);
      double e = 0, a = 0;
      for (size_t i = 0; i < x.size(); i++) e += pow(x[i] - first[i], 2), a += pow(first[i], 2);
      snprintf(s, 200, "difference %.1f dB", 10 * log10(e / a + 1e-12)), check("sounds the same without a window", e / a < .02, s);
      h.playing = false, h.open();
      double waited = 0;
      while (waited < 30 && h.js(@"String(typeof lastSaved!='undefined'&&!!lastSaved&&!loading&&!!K)") != "true") spin(.25), waited += .25;
      spin(.5);
      auto now = h.js(@"[P.cloud,P.screw,sz[0].ev.length>0].join()");
      check("window shows the loaded beat", now.rfind("0.8", 0) == 0, now.c_str());
      h.close(), h.open(), spin(.3), h.close(), check("opens and closes again", true);
    }
    printf(failures ? "%d problem(s)\n" : "All good.\n", failures);
    return failures ? 1 : 0;
  }
}
