#include <clap/clap.h>
extern "C" {
bool wolke_init(const char *); void wolke_deinit(); const void *wolke_factory(const char *);
extern const CLAP_EXPORT struct clap_plugin_entry clap_entry = {CLAP_VERSION, wolke_init, wolke_deinit, wolke_factory};
}
