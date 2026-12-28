# Wolke 7

One sound in, one cloudy beat out.

**[Open it in your browser](https://scheinsicher.github.io/wolke7/)** or [get the Mac plugin](https://github.com/Scheinsicher/wolke7/releases/latest).

![Wolke 7 in swag mode](docs/screenshot.png)

I grew up on cloud rap. Yung Lean, Lil B, early A$AP Rocky, everything Clams Casino touched. Every time I tried to make music like that myself, it sounded terrible. So this is a tool for people who have no idea about music and still don't want an AI to make the song for them.

"Wolke 7" means cloud seven, which is where Germans go when English speakers are on cloud nine.

## How it works

You start with a sound: the 1916 record that comes with it, any song on your computer, or your own voice. Wolke 7 cuts it up, tunes the pieces so they fit together and puts them on the pads. The chords, the melody and the drums are built from that same sound.

- **Pads** play the pieces, the chords and a melody. Every pad shows its key on the keyboard.
- **Feelings** are the knobs. Cloud adds reverb, Screw slows everything down, and so on. Turn them until you like it.
- **Roll the dice** writes a new beat, and Undo brings the old one back.
- **Song** turns your loop into a track with an intro and a break.
- **Swag mode** is the pool with the dolphin. If your boss walks in, press Normal.
- **Pro view** has the step grid, the drum kits and the 808, if you know what those are.
- **Share** saves a video, a WAV, a link or the whole project.

There is no AI model in the tool. The dice are random numbers with some music theory on top.

Your sounds stay on your computer. There is no server and no tracking.

## Please be honest

I like this thing, but I don't really make music. If you do, tell me what's missing, what's annoying and what sounds wrong. [Open an issue](../../issues), one sentence is enough.

Things I already know about:

- It can't export the drums and the melody as separate files yet.
- You can't set the tempo or the key directly.
- Firefox saves the video as WebM, not MP4.
- The plugin only runs on a Mac. Windows is next, and I need people to test it.

## The plugin

It opens the whole thing inside your music program and follows its tempo. There's an Audio Unit (Logic, GarageBand) and a VST3 (Ableton, FL Studio, Cubase, Reaper). It needs macOS 11 or newer. Intel and Apple chips both have a build in there, but I've only run it on an Apple chip.

This is version 0.1. It passes Apple's `auval` and the VST3 validator, but it hasn't seen many real music programs yet. Save your project first.

1. Download the zip from [Releases](https://github.com/Scheinsicher/wolke7/releases/latest) and unpack it.
2. Put `Wolke 7.component` into `~/Library/Audio/Plug-Ins/Components` and `Wolke 7.vst3` into `~/Library/Audio/Plug-Ins/VST3`. In Finder, press Shift+Cmd+G and paste the path.
3. I don't pay Apple for a developer certificate, so macOS blocks the plugin. Open Terminal and paste this:

```
xattr -dr com.apple.quarantine ~/Library/Audio/Plug-Ins/Components/Wolke\ 7.component ~/Library/Audio/Plug-Ins/VST3/Wolke\ 7.vst3
```

That turns off a safety check for these two files. If you don't want to do that for a stranger from the internet, use the website, or build the plugin yourself from [`plugin/`](plugin).

Then restart your music program and look for Wolke 7 by Scheinsicher under instruments.

## Run it yourself

Download `docs/index.html` and open it. That one file is the whole tool. The microphone and shared links work best from a real web address.

To change something, edit the files in `src` and build it again. You need [Node](https://nodejs.org), nothing else.

```
node build.mjs
```

| File | What's in it |
| --- | --- |
| `src/engine.js` | everything you hear: cutting, tuning, drums, reverb, the dice |
| `src/ui.js` | everything you click, plus the water and the video export |
| `src/style.css`, `src/index.html` | how it looks |
| `assets/` | sounds, pictures and fonts |
| `plugin/` | the Mac plugin, written in C++, with the same page as its window |

The tests open the page in real browsers and play with it:

```
npm install
npx playwright install
npm test
```

An AI wrote the code. I told it what I wanted, listened, and complained until it sounded right. Some parts have very short names and could be nicer to read. Pull requests are welcome, for that too.

## License

The code is [MIT](LICENSE), so do what you want with it. The recording, the pictures and the fonts come from other people, see [CREDITS.md](CREDITS.md).

The beats you make are yours. If you load someone else's song, their rights still apply.
