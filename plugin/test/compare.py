# Compares the plugin core with the web page: python compare.py <out folder> case...
import sys, numpy as np, soundfile as sf
from scipy.signal import welch, correlate
B = [30, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000]
for n in sys.argv[2:]:
    a, s = sf.read(f'{sys.argv[1]}/{n}.wav'); b = np.fromfile(f'{sys.argv[1]}/{n}.f32', '<f4').reshape(-1, 2)
    m = min(len(a), len(b)) - 3 * s; a, b = a[:m], b[:m]; k = np.argmax(correlate(a[:s * 4, 0], b[:s * 4, 0], 'full', 'fft')) - (s * 4 - 1); lag = k / s * 1e3
    if k > 0: a = a[k:]; b = b[:len(a)]
    elif k < 0: b = b[-k:]; a = a[:len(b)]
    L = lambda x: 10 * np.log10((x ** 2).mean() + 1e-12); P = lambda x: [10 * np.log10(p[(f >= u) & (f < v)].sum() + 1e-15) for f, p in [welch(x.mean(1), s, nperseg=8192)] for u, v in zip(B, B[1:])]
    e = lambda x: np.sqrt((x[:len(x) // 2400 * 2400].reshape(-1, 2400 * 2) ** 2).mean(1)); print(f'{n:6} lag {lag:5.1f} ms  level {L(a):6.2f} / {L(b):6.2f} dB  rest {L(a - b) - L(a):6.1f} dB  envelope {np.corrcoef(e(a), e(b))[0, 1]:.4f}  bands', np.round(np.array(P(b)) - P(a), 1))
