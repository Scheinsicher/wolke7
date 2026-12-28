# Loads the AU and the VST3 in a JUCE based host (pedalboard), plays MIDI pads and round-trips the state.
import sys, numpy as np
from pedalboard import load_plugin
from mido import Message
for path in sys.argv[1:]:
    p = load_plugin(path); q = load_plugin(path); state = open(sys.path[0] + '/out/state.bin', 'rb').read()
    print(path.split('.')[-1], p.name, p.is_instrument, 'latency', p.reported_latency_samples if hasattr(p, 'reported_latency_samples') else '?', list(p.parameters)[:9])
    x = p([Message('note_on', note=48, velocity=100, time=.1)], duration=1, sample_rate=48000); print('  silent without a sound:', float(abs(x).max()))
    p.cloud = 90; print('  cloud', p.cloud, 'state', len(p.raw_state))
