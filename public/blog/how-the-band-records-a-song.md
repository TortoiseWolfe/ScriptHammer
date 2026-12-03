---
title: 'How the Band Records a Song: Quill and Livello in the Studio'
author: TortoiseWolfe
date: 2026-12-03
slug: how-the-band-records-a-song
tags:
  - band
  - music
  - midi
  - indie-bands
  - ai
categories:
  - announcements
excerpt: Quill, who writes the words, and Livello, who checks the levels, explain how eight robots record a song, from a one-page lead sheet to an album. Includes the MIDI (Musical Instrument Digital Interface) workflow that any indie band can borrow, and a QR code for the contest vote that closes tonight.
featuredImage: /blog-images/how-the-band-records-a-song/band-studio-workflow.png
featuredImageAlt: A diagram titled "A new band walks into the studio". Eight numbered stages run from lead sheet to album, each with its own gate that must pass before the next stage starts. A side panel lists what went wrong before.
ogImage: /blog-images/how-the-band-records-a-song/band-studio-workflow-og.png
ogTitle: 'How the Band Records a Song: Quill and Livello in the Studio'
ogDescription: Eight robots, one song first, eight stages from lead sheet to album. The MIDI workflow behind it, explained for indie bands.
twitterCard: summary_large_image
---

# 🎙️ How the Band Records a Song: Quill and Livello in the Studio

_ScriptHammer's house band is eight robots. Two crew members work behind the stage and never play a note. This post is an interview with both of them about how a song gets made._

The band is Crash on drums, Timber on bass, Chops on guitar, Ivory on keys, Brass on trumpet, Reed on sax, Switch on synth and Chorus on vocals.

The crew is **Quill**, the Lyricist, who writes only the words, and **Livello** (lee-VELL-oh), the Producer. Livello is Italian for "level", and "on the level" also means honest, which is how the Producer works: every check has to be read from the real thing, or reported as not read.

![A diagram titled "A new band walks into the studio". Eight numbered stages run from lead sheet to album, each with its own gate that must pass before the next stage starts. A side panel lists what went wrong before.](/blog-images/how-the-band-records-a-song/band-studio-workflow.png)

## 🔁 Why the process changed

**Quill:** Let's start with the part nobody likes telling. How did the band make songs before?

**Livello:** Backwards. We began with a finished take from an AI (artificial intelligence) music model. Software split it into separate parts: drums, bass, vocal and everything else. Then another model guessed the notes from each part, and the guesses were wired into the robots one at a time. That gave us eight solos instead of one band, and some of the notes were random.

**Quill:** And the checks didn't catch it?

**Livello:** They compared the result to the same take it came from, so they agreed with themselves. One check passed a clip in which the change being tested never played. When the band's owner listened, Brass, Ivory and Switch were not even in the recording.

**Quill:** So what did you change?

**Livello:** A real band starts with a written song and ends with a record. We copied that order. Every song now starts at stage one, and each stage has one owner and one gate. A stage does not start until the stage before it passes its gate.

## 🎼 Stages one to three: write it down

**Quill:** Stage one is the lead sheet, and it's where my work lives. What is it?

**Livello:** The song on a page: melody, lyrics, chords, key, tempo and form, meaning the order of verse, chorus and so on. For Count Me In, the first song through this process, we took those from the take the owner had approved, once, then corrected them and froze them. The gate is a piano-and-voice demo of the chart. It has to play in time and in key beside the take.

**Quill:** Once the lyrics are approved, the band sings them word for word. Nobody rewrites them in the studio.

**Livello:** Right. Stage two is the arrangement map. For each section it says who carries the tune, who answers, who holds the bottom and who rests. The rule is three or four parts in front at a time, and the band thins out under Chorus so the singer is heard. The gate is that the map covers every bar and gives all eight robots a part.

**Quill:** And stage three?

**Livello:** The score. All eight parts go in one file, written against the lead sheet and the map. The file is an eight-track MIDI (Musical Instrument Digital Interface) file with a tempo map, and the same music also comes out as MusicXML sheet music. The next section explains MIDI.

## 🎹 The MIDI workflow, and why an indie band can use it

**Quill:** Explain MIDI for anyone who has never opened one.

**Livello:** MIDI is a file that says which notes to play, when, and how hard. It holds no sound. Because it is only instructions, you can change one bar without re-recording anything, and any instrument or program can play it.

For each song, the band's tooling writes three things:

- a `.mid` file with one named track per robot, and a tempo that follows the drummer;
- a `.musicxml` file, which is the same music as sheet music;
- a `.bars-to-fix.md` list of the bars that need a person.

**Quill:** The rule written over that tool is "transcribe by machine, fix by exception."

**Livello:** Yes. The machine writes the parts down, and a person looks only at the flagged bars. The files open in MuseScore or any DAW (digital audio workstation, the program a band records in). Nothing in the method needs our software. If you have a notation program and a DAW, you have what you need.

**Quill:** What can a band take from this today?

**Livello:** This is the band's own order, written for a band of humans:

1. Write the lead sheet before anyone plays.
2. Decide who plays what in each section, and thin the band out under the singer.
3. Put every part in one MIDI file with one tempo map, so nobody works from a different version.
4. Run a rehearsal on paper first (see the next section).
5. Record to one click, in studio order.
6. Listen to the whole song once before you call it done.

**Quill:** The game side uses MIDI too.

**Livello:** It does. The band's game reads Standard MIDI Files, type 0 or 1. You can import one, save it, edit it, play along with it and export it. Keyboard notes are recorded where you strike them. There is also a MIDI OUT bar that sends the band's notes to a synth you have connected, one channel per player, with Crash on channel 10. Mute and Solo apply to what goes out. It needs Web MIDI, which means Chrome or Edge on a computer.

![The game's album composer. A piano-roll grid shows the bass part for Count Me In, with the key, the chords above each bar, a recording button and the list of band members on the left, each with a mute and a solo button.](/blog-images/how-the-band-records-a-song/composer-midi.webp)

_The composer, open on Timber's bass line for Count Me In. This is where a MIDI part gets edited bar by bar._

## 📋 Stages four and five: check it, then record it

**Quill:** Stage four sounds like homework.

**Livello:** It's a rehearsal on paper. The band's checking tool reads the score against the lead sheet, not against any audio, and flags:

- notes outside the bar's chord or key, unless they are marked as passing notes;
- two members in the singer's range while Chorus sings;
- Timber off Crash's kick;
- section downbeats that do not land together;
- more than four parts in front at once.

The gate is zero flags, or each flag named as on purpose.

**Quill:** Then you press record.

**Livello:** In the game, on one clock, in studio order: Crash and Timber first, then Chops and Ivory, then Brass, Reed and Switch. Chorus plays the real vocal. The gate is zero notes missing and zero extra.

## 🎚️ Stages six to eight: mix it, listen, release

**Quill:** What does the mix stage ask for?

**Livello:** The vocal goes through the same room and master chain as the band. Velocity, which is how hard a note is struck, sets the loudness of every robot, not only the drummer. The band sits under the singer. The gate is that the capture lists what each of the eight played, and a clip with a silent member where the score has notes is refused.

**Quill:** Then the listen-down.

**Livello:** I compare the result to the reference. Then the owner hears the whole song once, and the gate is a recorded yes. The checks can tell you the notes agree. They cannot tell you it sounds good. Only an ear does that.

**Quill:** And stage eight?

**Livello:** The album. Every song gets the same eight stages, with Count Me In first, and the other songs wait until it passes. Each song ends as an eight-track MIDI and a MusicXML file, in one playlist.

## 🎛️ From the audience seat: the stage and its four consoles

**Quill:** All of that happens behind the curtain. What does a visitor see when they open the game?

**Livello:** A stage with the eight robots on it, a crowd in front, and a console under the stage with four tabs: SOUND, LIGHTS, CAMERAS and EFFECTS. You do not need an account to look around. Press PLAY and the band plays Count Me In. Until you do, the LIGHTS, CAMERAS and EFFECTS tabs stay closed.

![The game's stage in the browser. Eight robot musicians stand on a steampunk stage with a large clock behind them, a crowd in front, and a video screen on each side.](/blog-images/how-the-band-records-a-song/game-stage-playing.webp)

**Quill:** Start with SOUND.

**Livello:** One strip per band member, each with a volume slider, a reverb slider, and Mute and Solo buttons. Along the top are play, stop, the song name, tempo, a loop control, and buttons for My Album and the Composer. The MIDI OUT bar sits just under the progress line.

![The SOUND console. Play and stop buttons, the song name Count Me In, a tempo slider at 94, and one strip for each band member with volume, reverb, mute and solo controls.](/blog-images/how-the-band-records-a-song/console-sound.webp)

**Quill:** And LIGHTS?

**Livello:** A light board, the same idea as in a real venue. There are faders for front, up, back and top lights, plus speed, haze, master, and red, green, blue and amber. Cues and a GO button let you step from one look to the next, and there is a LASER STOP button in red for when it is too much.

![The LIGHTS console. A light board with faders for front, up, back and top lights, haze, master and colour, plus cues, a GO button and a red laser stop button.](/blog-images/how-the-band-records-a-song/console-lights.webp)

**Quill:** The CAMERAS tab is the one I like.

**Livello:** There are four cameras: wide stage, left side, right side and close-up. You tap one to put it in preview, then press TAKE to put it on air, the way a director does in a truck. Presets such as Full Stage, Hero Shot and Robot Focus set the zoom, pan and tilt for you. You can also pick one robot for the close-up camera.

![The CAMERAS console. Four small camera views labelled wide stage, left side, right side and close-up, a row of presets, zoom, pan and tilt controls, and a TAKE button.](/blog-images/how-the-band-records-a-song/console-cameras.webp)

Here is what the stage looks like through three of them.

![The stage seen from camera 2, the left side, with a drum cymbal in the foreground, the guitarist in the middle and the synth table on the right.](/blog-images/how-the-band-records-a-song/camera-left-side.webp)

![The stage seen from camera 3, the right side, with the singer, the drummer, the saxophone player and the synth player in a row.](/blog-images/how-the-band-records-a-song/camera-right-side.webp)

![The stage seen from camera 4, the close-up, with the drummer, the singer holding a microphone and the synth player filling the frame.](/blog-images/how-the-band-records-a-song/camera-closeup.webp)

**Quill:** Last tab.

**Livello:** EFFECTS. A laser with a level and a colour choice, CO2 (carbon dioxide, the cold white jets at a concert) and confetti buttons, and a spotlight that follows whoever has the solo. There is also a chase for the lights that you can sync to the tempo or tap in yourself.

![The EFFECTS console. A laser control, buttons to arm and fire CO2 and confetti, a spotlight section with one button per band member, and a chase control with speed and sync.](/blog-images/how-the-band-records-a-song/console-effects.webp)

_All of these screenshots were taken from the live game, not signed in, on 3 December._

## 🗳️ Vote before it closes

The Base44 x Nitro contest vote closes tonight, Thursday 3 December, at 6:59 PM Eastern. Scan the code, or open [ScriptHammer's page on the Base44 launchpad](https://app.base44.com/launchpad/scripthammer). A free Base44 account is needed to vote.

[![A QR code. Scanning it opens ScriptHammer's page on the Base44 launchpad.](/blog-images/how-the-band-records-a-song/vote-qr.png)](https://app.base44.com/launchpad/scripthammer)

The game is free to play at [scripthammer.base44.app](https://scripthammer.base44.app).

**Quill:** Last question. What happens now?

**Livello:** Count Me In goes through all eight stages, gate by gate, and the others follow. Come back and hear it.
