// Renders test/out/*.json with the plugin core, for compare.py. Usage: render <out folder> <sample rate> <block size> case...
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include "../src/files.hpp"
#include "../src/project.hpp"
using namespace w7;
static std::string load(const std::string &f) { std::ifstream i(f, std::ios::binary); return {std::istreambuf_iterator<char>(i), {}}; }
int main(int argc, char **argv) {
  const std::string dir = argv[1];
  const double rate = atof(argv[2]);
  const int block = atoi(argv[3]);
  auto t0 = std::chrono::steady_clock::now();
  auto lap = [&](const char *what) { auto t = std::chrono::steady_clock::now(); printf("%s %.0f ms\n", what, std::chrono::duration<double, std::milli>(t - t0).count()), t0 = t; };
  Json j;
  if (!Json::parse(load(dir + "/bank.json"), j)) return puts("bank?"), 1;
  BankData d;
  if (!readBank(j, d)) return puts("bank data?"), 1;
  const std::string a = load(dir + "/../../../assets/drums-dusty.wav"), b = load(dir + "/../../../assets/drums-tape.wav");
  Shared shared(readWav(a.data(), a.size()), readWav(b.data(), b.size()));
  lap("shared"), Bank::make(d), lap("bank");
  for (int i = 4; i < argc; i++) {
    Json c;
    if (!Json::parse(load(dir + "/" + argv[i] + ".json"), c)) return puts("case?"), 1;
    auto e = std::make_unique<Engine>(shared);
    for (int k = 0; k < kKnobs; k++) e->knobs[k] = (float)c["knobs"][k].get(0, 1, .5);
    e->projects.send(readProject(c["beat"])), e->banks.send(Bank::make(d)), e->prepare(rate), e->play = 1;
    const int n = (int)((64 * 15 / Engine::kTempo / (1 - .32 * e->knobs[Screw]) + 3) * rate);
    std::vector<float> l(n), r(n), o(2 * n);
    lap("setup");
    for (int at = 0; at < n; at += block) e->process(&l[at], &r[at], std::min(block, n - at), {});
    lap(argv[i]);
    for (int k = 0; k < n; k++) o[2 * k] = l[k], o[2 * k + 1] = r[k];
    std::ofstream(dir + "/" + argv[i] + ".f32", std::ios::binary).write((char *)o.data(), o.size() * 4);
  }
}
