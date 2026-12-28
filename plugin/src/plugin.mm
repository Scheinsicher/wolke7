// Wolke 7 as an instrument for music programs: CLAP on the inside, wrapped as Audio Unit and VST3 by clap-wrapper.
// The window is the web page itself. The sound comes from engine.hpp, so it also works with the window closed.
#import <Cocoa/Cocoa.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <WebKit/WebKit.h>
#include <clap/clap.h>
#include "files.hpp"

static const char PAGE[] = {
#embed "index.html"
};
static const char BRIDGE[] = {
#embed "plugin.js"
};
static const char STYLE[] = {
#embed "plugin.css"
};
static const char DUSTY[] = {
#embed "drums-dusty.wav"
};
static const char TAPE[] = {
#embed "drums-tape.wav"
};
constexpr int kFirstNote = 36, kWidth = 1200, kHeight = 634;
constexpr double kPageWidth = 1440;  // the page is laid out for this width and scaled to the window
static const char *kNames[w7::kKnobs] = {"Cloud", "Screw", "Choir", "Chop", "Pump", "Dust", "Busy", "808"};

static const w7::Shared &shared() {
  static const w7::Shared s(w7::readWav(DUSTY, sizeof DUSTY), w7::readWav(TAPE, sizeof TAPE));
  return s;
}

@class W7Window;
struct Wolke {
  clap_plugin plugin{};
  const clap_host *host = nullptr;
  w7::Engine engine{shared()};
  // Knobs the page has turned and the host should hear about, and the other way round
  std::atomic<uint32_t> tellHost{0}, tellPage{0};
  // Main thread only
  std::string beat;
  w7::BankData sound;
  bool fresh = true;
  W7Window *window = nil;
  dispatch_queue_t worker = dispatch_queue_create("wolke7.sound", DISPATCH_QUEUE_SERIAL);

  void changed() {
    fresh = false;
    if (auto *s = (const clap_host_state *)host->get_extension(host, CLAP_EXT_STATE)) s->mark_dirty(host);
  }
};
static Wolke *self(const clap_plugin *p) { return (Wolke *)p->plugin_data; }

// ---- Window ----
@interface W7Window : NSObject <WKScriptMessageHandler, WKUIDelegate>
@property(assign) Wolke *owner;
@property(strong) WKWebView *web;
@property(strong) NSTimer *timer;
@property(assign) BOOL ready;
@end

@implementation W7Window
- (instancetype)initWithOwner:(Wolke *)w {
  self = [super init];
  _owner = w;
  auto *cfg = [WKWebViewConfiguration new];
  [cfg.userContentController addScriptMessageHandler:self name:@"wolke"];
  NSString *js = [[NSString alloc] initWithBytes:BRIDGE length:sizeof BRIDGE encoding:NSUTF8StringEncoding];
  NSString *page = [[NSString alloc] initWithBytes:PAGE length:sizeof PAGE encoding:NSUTF8StringEncoding];
  NSString *style = [[NSString alloc] initWithBytes:STYLE length:sizeof STYLE encoding:NSUTF8StringEncoding];
  js = [NSString stringWithFormat:@"document.head.insertAdjacentHTML('beforeend', `<style>%@</style>`);\n%@", style, js];
  [cfg.userContentController addUserScript:[[WKUserScript alloc] initWithSource:js injectionTime:WKUserScriptInjectionTimeAtDocumentEnd forMainFrameOnly:YES]];
  cfg.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
  _web = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, kWidth, kHeight) configuration:cfg];
  _web.UIDelegate = self;
  _web.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  _web.pageZoom = kWidth / kPageWidth;
  [_web loadHTMLString:page baseURL:[NSURL URLWithString:@"https://wolke7.localhost/"]];
  __weak W7Window *weak = self;
  _timer = [NSTimer timerWithTimeInterval:1 / 30.0 repeats:YES block:^(NSTimer *) { [weak news]; }];
  [NSRunLoop.mainRunLoop addTimer:_timer forMode:NSRunLoopCommonModes];
  return self;
}
- (void)close {
  _owner = nullptr;
  [_timer invalidate];
  [_web.configuration.userContentController removeScriptMessageHandlerForName:@"wolke"];
  [_web stopLoading];
  [_web removeFromSuperview];
  _web = nil;
}
- (void)call:(NSString *)name with:(id)object {
  NSData *d = [NSJSONSerialization dataWithJSONObject:object ?: NSNull.null options:NSJSONWritingFragmentsAllowed error:nil];
  NSString *s = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
  [_web evaluateJavaScript:[NSString stringWithFormat:@"W7.%@(%@)", name, s] completionHandler:nil];
}
- (NSArray *)knobs {
  NSMutableArray *k = [NSMutableArray new];
  for (auto &v : _owner->engine.knobs) [k addObject:@(v.load())];
  return k;
}
- (void)news {
  if (!_owner || !_ready || _web.hidden) return;
  auto &s = _owner->engine.status;
  NSMutableDictionary *d = [@{
    @"playing" : @(s.playing.load()), @"position" : @(s.position.load()), @"pass" : @(s.pass.load()), @"scene" : @(s.scene.load()), @"block" : @(s.block.load()),
    @"change" : @(s.sceneChange.load()), @"hits" : @(s.hits.exchange(0)), @"finished" : @(s.finished.load()), @"level" : @(s.level.load()),
    @"tempo" : @(s.tempo.load()), @"host" : @(s.hostTempo.load())
  } mutableCopy];
  if (_owner->tellPage.exchange(0)) d[@"knobs"] = [self knobs];
  [self call:@"news" with:d];
}
- (void)restore {
  if (_owner->fresh || _owner->beat.empty()) return [self call:@"open" with:nil];
  std::string wav = w7::writeWav(_owner->sound.x), b = w7::toBase64((const uint8_t *)wav.data(), wav.size());
  [self call:@"open" with:@{@"json" : @(_owner->beat.c_str()), @"sound" : @(b.c_str()), @"knobs" : [self knobs]}];
}
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
  Wolke *w = _owner;
  if (!w || ![m.body isKindOfClass:NSDictionary.class]) return;
  NSDictionary *d = m.body;
  NSString *type = d[@"type"];
  auto text = [&](NSString *k) { NSString *s = d[k]; return std::string([s isKindOfClass:NSString.class] ? s.UTF8String : ""); };
  auto number = [&](NSString *k) { NSNumber *n = d[k]; return [n isKindOfClass:NSNumber.class] ? n.doubleValue : 0.0; };
  if ([type isEqual:@"beat"]) {
    w7::Json j;
    std::string s = text(@"json");
    if (!w7::Json::parse(s, j)) return;
    if (auto p = w7::readProject(j)) w->beat = std::move(s), w->engine.projects.send(std::move(p)), w->changed();
  } else if ([type isEqual:@"knob"]) {
    const int k = (int)number(@"id");
    if (k < 0 || k >= w7::kKnobs) return;
    w->engine.knobs[k] = (float)std::clamp(number(@"value"), 0.0, 1.0);
    w->tellHost |= 1u << k;
    if (auto *q = (const clap_host_params *)w->host->get_extension(w->host, CLAP_EXT_PARAMS)) q->request_flush(w->host);
  } else if ([type isEqual:@"down"] || [type isEqual:@"up"]) {
    (([type isEqual:@"down"]) ? w->engine.padsDown : w->engine.padsUp).fetch_or(1u << ((int)number(@"pad") & 15));
  } else if ([type isEqual:@"play"]) w->engine.play = (int)number(@"on") == 1 ? 1 : (int)number(@"on") == 2 ? 2 : 0;
  else if ([type isEqual:@"probe"]) w->engine.probe = true;
  else if ([type isEqual:@"sound"]) [self sound:d];
  else if ([type isEqual:@"save"]) [self save:text(@"data") as:d[@"name"]];
  else if ([type isEqual:@"hello"]) _ready = YES, [self restore];
  else if ([type isEqual:@"log"] && getenv("WOLKE7_LOG")) fprintf(stderr, "ui: %s\n", text(@"text").c_str());
}
- (void)sound:(NSDictionary *)d {
  NSData *raw = [NSJSONSerialization dataWithJSONObject:d options:0 error:nil];
  w7::Json j;
  w7::BankData b;
  if (!raw || !w7::Json::parse({(const char *)raw.bytes, raw.length}, j) || !w7::readBank(j, b)) return;
  Wolke *w = _owner;
  w->sound = b, w->changed();
  // Growing the choir takes a moment, so it happens next to the main thread. destroy() waits for it.
  auto data = std::make_shared<w7::BankData>(std::move(b));
  dispatch_async(w->worker, ^{ w->engine.banks.send(w7::Bank::make(*data)); });
}
- (void)save:(std::string)data as:(NSString *)name {
  auto bytes = std::make_shared<std::vector<uint8_t>>(w7::fromBase64(data));
  NSSavePanel *p = [NSSavePanel savePanel];
  p.nameFieldStringValue = [name isKindOfClass:NSString.class] ? name.lastPathComponent : @"wolke7.wav";
  [p beginWithCompletionHandler:^(NSModalResponse r) {
    if (r == NSModalResponseOK) [[NSData dataWithBytes:bytes->data() length:bytes->size()] writeToURL:p.URL atomically:YES];
  }];
}
- (void)webView:(WKWebView *)v runOpenPanelWithParameters:(WKOpenPanelParameters *)q initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(NSArray<NSURL *> *))done {
  NSOpenPanel *p = [NSOpenPanel openPanel];
  p.allowedContentTypes = @[ UTTypeAudio, UTTypeMovie, UTTypeJSON ];
  [p beginWithCompletionHandler:^(NSModalResponse r) { done(r == NSModalResponseOK ? p.URLs : nil); }];
}
- (void)webView:(WKWebView *)v requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)o initiatedByFrame:(WKFrameInfo *)f type:(WKMediaCaptureType)t decisionHandler:(void (^)(WKPermissionDecision))done API_AVAILABLE(macos(12.0)) {
  done(t == WKMediaCaptureTypeMicrophone ? WKPermissionDecisionGrant : WKPermissionDecisionDeny);
}
@end

// ---- Audio ----
static void listen(Wolke *w, const clap_event_header *e, int offset) {
  if (e->space_id != CLAP_CORE_EVENT_SPACE_ID) return;
  if (e->type == CLAP_EVENT_NOTE_ON || e->type == CLAP_EVENT_NOTE_OFF || e->type == CLAP_EVENT_NOTE_CHOKE) {
    auto *n = (const clap_event_note *)e;
    w->engine.pad(n->key - kFirstNote, e->type == CLAP_EVENT_NOTE_ON, .3 + .7 * n->velocity, offset);
  } else if (e->type == CLAP_EVENT_MIDI) {
    auto *m = (const clap_event_midi *)e;
    const int kind = m->data[0] & 0xf0;
    if (kind == 0x90 || kind == 0x80) w->engine.pad(m->data[1] - kFirstNote, kind == 0x90 && m->data[2], .3 + .7 * m->data[2] / 127., offset);
  } else if (e->type == CLAP_EVENT_PARAM_VALUE) {
    auto *v = (const clap_event_param_value *)e;
    if (v->param_id < w7::kKnobs) w->engine.knobs[v->param_id] = (float)std::clamp(v->value, 0.0, 1.0), w->tellPage |= 1u << v->param_id;
  }
}
static void tellHost(Wolke *w, const clap_output_events *out) {
  const uint32_t turned = w->tellHost.exchange(0);
  for (uint32_t k = 0; k < w7::kKnobs; k++) {
    if (!(turned >> k & 1)) continue;
    clap_event_param_gesture g{{sizeof g, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_GESTURE_BEGIN, 0}, k};
    clap_event_param_value v{};
    v.header = {sizeof v, 0, CLAP_CORE_EVENT_SPACE_ID, CLAP_EVENT_PARAM_VALUE, 0};
    v.param_id = k, v.note_id = v.port_index = v.channel = v.key = -1, v.value = w->engine.knobs[k];
    out->try_push(out, &g.header), out->try_push(out, &v.header);
    g.header.type = CLAP_EVENT_PARAM_GESTURE_END, out->try_push(out, &g.header);
  }
}
static clap_process_status process(const clap_plugin *p, const clap_process *x) {
  auto *w = self(p);
  if (!x->audio_outputs_count || x->audio_outputs[0].channel_count < 2) return CLAP_PROCESS_CONTINUE;
#if defined(__aarch64__)
  const uint64_t before = __builtin_arm_rsr64("FPCR");
  __builtin_arm_wsr64("FPCR", before | 1 << 24);  // very quiet numbers become zero, they only cost time
#elif defined(__SSE__)
  const unsigned before = __builtin_ia32_stmxcsr();
  __builtin_ia32_ldmxcsr(before | 0x8040);
#endif
  float *l = x->audio_outputs[0].data32[0], *r = x->audio_outputs[0].data32[1];
  w7::Transport t;
  if (auto *h = x->transport; h && (h->flags & CLAP_TRANSPORT_HAS_BEATS_TIMELINE) && (h->flags & CLAP_TRANSPORT_HAS_TEMPO) && h->tempo > 1)
    t = {true, (h->flags & CLAP_TRANSPORT_IS_PLAYING) != 0, (double)h->song_pos_beats / CLAP_BEATTIME_FACTOR, h->tempo};
  const uint32_t n = x->frames_count, count = x->in_events->size(x->in_events);
  uint32_t done = 0;
  for (uint32_t i = 0; i < count; i++) {
    auto *e = x->in_events->get(x->in_events, i);
    const uint32_t at = std::min(e->time, n);
    if (at > done && e->type == CLAP_EVENT_PARAM_VALUE) w->engine.process(l + done, r + done, (int)(at - done), t, (int)done), done = at;
    listen(w, e, (int)(at - done));
  }
  if (done < n) w->engine.process(l + done, r + done, (int)(n - done), t, (int)done);
  tellHost(w, x->out_events);
#if defined(__aarch64__)
  __builtin_arm_wsr64("FPCR", before);
#elif defined(__SSE__)
  __builtin_ia32_ldmxcsr(before);
#endif
  return CLAP_PROCESS_CONTINUE;
}

// ---- What the host can ask for ----
static const clap_plugin_audio_ports audioPorts = {
    [](const clap_plugin *, bool in) -> uint32_t { return in ? 0 : 1; },
    [](const clap_plugin *, uint32_t i, bool in, clap_audio_port_info *o) {
      if (in || i) return false;
      *o = {0, "Main", CLAP_AUDIO_PORT_IS_MAIN, 2, CLAP_PORT_STEREO, CLAP_INVALID_ID};
      return true;
    }};
static const clap_plugin_note_ports notePorts = {
    [](const clap_plugin *, bool in) -> uint32_t { return in ? 1 : 0; },
    [](const clap_plugin *, uint32_t i, bool in, clap_note_port_info *o) {
      if (!in || i) return false;
      *o = {0, CLAP_NOTE_DIALECT_CLAP | CLAP_NOTE_DIALECT_MIDI, CLAP_NOTE_DIALECT_CLAP, "Pads"};
      return true;
    }};
static const clap_plugin_latency latency = {[](const clap_plugin *p) -> uint32_t { return (uint32_t)self(p)->engine.latency(); }};
static const clap_plugin_tail tail = {[](const clap_plugin *) -> uint32_t { return 6 * 48000; }};
static const clap_plugin_params params = {
    [](const clap_plugin *) -> uint32_t { return w7::kKnobs; },
    [](const clap_plugin *, uint32_t i, clap_param_info *o) {
      if (i >= w7::kKnobs) return false;
      static const float start[] = {.55f, .25f, .3f, 0, .5f, 0, .5f, .65f};
      *o = {};
      o->id = i, o->flags = CLAP_PARAM_IS_AUTOMATABLE, o->max_value = 1, o->default_value = start[i];
      strlcpy(o->name, kNames[i], sizeof o->name);
      return true;
    },
    [](const clap_plugin *p, clap_id i, double *v) { return i < w7::kKnobs ? (*v = self(p)->engine.knobs[i], true) : false; },
    [](const clap_plugin *, clap_id i, double v, char *o, uint32_t n) { return i < w7::kKnobs ? (snprintf(o, n, "%.0f", v * 100), true) : false; },
    [](const clap_plugin *, clap_id i, const char *s, double *v) { return i < w7::kKnobs ? (*v = std::clamp(atof(s) / 100, 0.0, 1.0), true) : false; },
    [](const clap_plugin *p, const clap_input_events *in, const clap_output_events *out) {
      for (uint32_t i = 0; i < in->size(in); i++) if (in->get(in, i)->type == CLAP_EVENT_PARAM_VALUE) listen(self(p), in->get(in, i), 0);
      tellHost(self(p), out);
    }};
static const clap_plugin_state state = {
    [](const clap_plugin *p, const clap_ostream *s) {
      auto *w = self(p);
      const auto d = w7::writeState(w->engine.knobs, w->fresh ? "" : w->beat, w->sound);
      for (size_t at = 0; at < d.size();) {
        const int64_t n = s->write(s, d.data() + at, d.size() - at);
        if (n <= 0) return false;
        at += (size_t)n;
      }
      return true;
    },
    [](const clap_plugin *p, const clap_istream *s) {
      auto *w = self(p);
      std::vector<uint8_t> d;
      uint8_t part[65536];
      for (int64_t n; (n = s->read(s, part, sizeof part)) > 0;) {
        if (n < 0 || d.size() > 64 << 20) return false;
        d.insert(d.end(), part, part + n);
      }
      float knobs[w7::kKnobs];
      std::string beat;
      w7::BankData sound;
      if (!w7::readState(d, knobs, beat, sound)) return false;
      for (int i = 0; i < w7::kKnobs; i++) w->engine.knobs[i] = knobs[i];
      w->tellPage = ~0u, w->engine.jump = true;
      w7::Json j;
      if (beat.empty() || !w7::Json::parse(beat, j)) return true;
      if (auto q = w7::readProject(j)) w->engine.projects.send(std::move(q));
      w->beat = std::move(beat), w->sound = std::move(sound), w->fresh = false;
      // Right away and not in the background: the host may start to bounce the moment this returns
      dispatch_sync(w->worker, ^{ w->engine.banks.send(w7::Bank::make(w->sound)); });
      if (w->window.ready) [w->window restore];
      return true;
    }};
static const clap_plugin_gui gui = {
    [](const clap_plugin *, const char *api, bool floating) { return !floating && !strcmp(api, CLAP_WINDOW_API_COCOA); },
    [](const clap_plugin *, const char **api, bool *floating) { return *api = CLAP_WINDOW_API_COCOA, *floating = false, true; },
    [](const clap_plugin *p, const char *api, bool floating) {
      if (floating || strcmp(api, CLAP_WINDOW_API_COCOA)) return false;
      if (!self(p)->window) self(p)->window = [[W7Window alloc] initWithOwner:self(p)];
      return true;
    },
    [](const clap_plugin *p) { [self(p)->window close], self(p)->window = nil; },
    [](const clap_plugin *, double) { return false; },
    [](const clap_plugin *p, uint32_t *w, uint32_t *h) {
      WKWebView *v = self(p)->window.web;
      *w = v ? (uint32_t)v.frame.size.width : kWidth, *h = v ? (uint32_t)v.frame.size.height : kHeight;
      return true;
    },
    [](const clap_plugin *) { return true; },
    [](const clap_plugin *, clap_gui_resize_hints *h) { return *h = {true, true, false, 1, 1}, true; },
    [](const clap_plugin *, uint32_t *w, uint32_t *h) { return *w = std::clamp(*w, 800u, 2400u), *h = std::clamp(*h, 420u, 1800u), true; },
    [](const clap_plugin *p, uint32_t w, uint32_t h) {
      WKWebView *v = self(p)->window.web;
      return [v setFrameSize:NSMakeSize(w, h)], v.pageZoom = w / kPageWidth, true;
    },
    [](const clap_plugin *p, const clap_window *win) {
      if (!self(p)->window) return false;
      NSView *parent = (__bridge NSView *)win->cocoa;
      [parent addSubview:self(p)->window.web];
      return true;
    },
    [](const clap_plugin *, const clap_window *) { return false; },
    [](const clap_plugin *, const char *) {},
    [](const clap_plugin *p) { return self(p)->window.web.hidden = NO, true; },
    [](const clap_plugin *p) { return self(p)->window.web.hidden = YES, true; }};

// ---- Plugin ----
static const char *features[] = {CLAP_PLUGIN_FEATURE_INSTRUMENT, CLAP_PLUGIN_FEATURE_SAMPLER, CLAP_PLUGIN_FEATURE_DRUM_MACHINE, CLAP_PLUGIN_FEATURE_STEREO, nullptr};
static const clap_plugin_descriptor desc = {CLAP_VERSION, "com.scheinsicher.wolke7", "Wolke 7", "Scheinsicher", "", "", "", W7_VERSION, "Cloud rap beat machine", features};
static const clap_plugin *create(const clap_plugin_factory *, const clap_host *h, const char *id) {
  if (strcmp(id, desc.id)) return nullptr;
  auto *w = new Wolke;
  w->host = h;
  w->plugin = {
      &desc, w, [](const clap_plugin *) { return true; },
      [](const clap_plugin *p) {
        auto *w = self(p);
        [w->window close], w->window = nil;
        dispatch_sync(w->worker, ^{});
        delete w;
      },
      [](const clap_plugin *p, double rate, uint32_t, uint32_t) { return self(p)->engine.prepare(rate), true; },
      [](const clap_plugin *) {}, [](const clap_plugin *) { return true; }, [](const clap_plugin *) {},
      [](const clap_plugin *p) { self(p)->engine.reset(); }, process,
      [](const clap_plugin *, const char *e) -> const void * {
        const std::pair<const char *, const void *> all[] = {{CLAP_EXT_AUDIO_PORTS, &audioPorts}, {CLAP_EXT_NOTE_PORTS, &notePorts}, {CLAP_EXT_LATENCY, &latency}, {CLAP_EXT_TAIL, &tail}, {CLAP_EXT_PARAMS, &params}, {CLAP_EXT_STATE, &state}, {CLAP_EXT_GUI, &gui}};
        for (auto &[name, x] : all) if (!strcmp(e, name)) return x;
        return nullptr;
      },
      [](const clap_plugin *) {}};
  return &w->plugin;
}
static const clap_plugin_factory factory = {[](const clap_plugin_factory *) -> uint32_t { return 1; }, [](const clap_plugin_factory *, uint32_t i) { return i ? nullptr : &desc; }, create};
extern "C" {
bool wolke_init(const char *) { return true; }
void wolke_deinit() {}
const void *wolke_factory(const char *id) { return strcmp(id, CLAP_PLUGIN_FACTORY_ID) ? nullptr : &factory; }
}
