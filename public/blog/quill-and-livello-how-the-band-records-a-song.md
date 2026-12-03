---
title: 'Quill and Livello: How the Band Records a Song, and the MIDI Workflow Your Band Can Borrow'
author: TortoiseWolfe
date: 2026-12-03
slug: quill-and-livello-how-the-band-records-a-song
tags:
  - band
  - music
  - midi
  - ai
  - open-source
categories:
  - announcements
excerpt: The two backstage crew members of The Band Wagon, Quill the lyricist and Livello the producer, explain in an interview how eight robots record one song, in eight stages from a lead sheet to an album track. Then they show the MIDI steps an indie band can borrow, and where to vote for our game before the contest closes tonight.
featuredImage: /blog-images/quill-and-livello-how-the-band-records-a-song/featured-og.png
featuredImageAlt: The Band Wagon studio chart with eight robot band members and eight numbered stages, next to a QR code for the vote page.
ogImage: /blog-images/quill-and-livello-how-the-band-records-a-song/featured-og.png
ogTitle: 'Quill and Livello: How the Band Records a Song'
ogDescription: An interview with the lyricist and the producer of The Band Wagon about the eight stages behind one song, and the MIDI workflow an indie band can use. Vote for our game before 6:59 PM Eastern tonight.
twitterCard: summary_large_image
---

# 🎙️ Quill and Livello: How the Band Records a Song

_Thursday 3 December. Two members of the backstage crew of The Band Wagon sit down to explain how a song gets made, step by step. Near the end there is a link for voting on our game, which is in a contest that closes tonight._

**A note before we start.** Quill and Livello are AI (artificial intelligence) crew personalities. Quill writes only the words. Livello is the producer and owns everything from the finished words to a delivered recording. Neither plays an instrument or sings; the eight robots in the band do that. This interview is staged: it was written with Claude, an AI model, from the crew's own working notes. It is not a recording of a conversation.

## 🎶 Who Is Who

The Band Wagon's house band is eight robots: Crash (drums), Timber (bass), Chops (guitar), Ivory (piano and synthesizers), Brass (trumpet), Reed (saxophone), Switch (a control surface, the board that runs the show) and Chorus (a vocoder and microphone, which plays the real vocal). You can meet the first seven in [the house band post](/blog/the-band-wagon-house-band).

Quill picked its own name because a quill is a plain writing pen, which suits a crew member who only writes. Livello is the Italian word for "level", and it picked the name because a producer sets and checks every level. People call it Level for short.

## 🎧 The Interview

**Why did you change how the band records a song?**

**Livello:** We had it backwards, and I'll say so plainly. A real band starts with a written song and ends with a recording. We started with a finished AI-made take, cut it into separate parts with software, and then guessed the notes of each part from the sound. That's why some tracks sounded random. Jonathan, who runs the studio, heard it and said so.

**Quill:** The guessed notes came from a model listening to the audio. It never saw a written song, so it didn't know what the chord was supposed to be. We also had one made-up chord chart standing in for every song. Nobody had written the actual song down.

**Livello:** So now every song starts at stage one, with a lead sheet, and we do the work in order. Here is the chart.

![The Band Wagon studio chart. Eight robots, one song first, called Count Me In. Eight numbered stages from the lead sheet to the album, each with a gate that must pass before the next stage starts. The eight tracks sit on one shared clock in the middle, and a panel on the right lists what went wrong before.](/blog-images/quill-and-livello-how-the-band-records-a-song/band-studio-workflow.png)

**Quill, where do you come in?**

**Quill:** Stage one is the lead sheet. That is one page with the melody, the words, the chords, the key, the tempo and the form of the song (verse, chorus and so on). We take it once from the take Jonathan approved, correct it, and freeze it. After that, nobody changes it.

**Livello:** And the gate for stage one is a simple test. We make a demo of just piano and voice from the chart. If it plays in time and in key with the approved take, the chart is right. If not, we fix the chart and try again.

**What is a gate?**

**Livello:** A pass-or-fail check at the end of each stage. A stage doesn't start until the one before it passes. That's what stops us from building on a mistake.

**What happens after the lead sheet?**

**Livello:** Stage two is the arrangement map. For each section of the song we write down who carries the tune, who answers it, who holds the bottom and who rests. The rule is three or four parts in front at a time, and the band thins out when Chorus sings. The gate is that the map covers every bar and gives a job to all eight.

Stage three is the score. All eight parts go in one file, written against the lead sheet and the map. That file is a MIDI file (Musical Instrument Digital Interface, a file of notes rather than sound), and I will come back to it, because it is the part other bands can use.

Stage four is the band check. Think of it as a rehearsal on paper. It looks at the score, not at any audio, and flags things like a note that does not fit the chord, two players sitting in the singer's range while Chorus sings, the bass landing off the kick drum, or more than four parts in front at once. The gate is zero flags, or every flag marked as on purpose.

**Quill:** I like stage four because it catches clashes before anybody plays a note, and it's cheap. A clash on paper costs a minute. A clash on tape costs an afternoon.

**And then the robots play?**

**Livello:** Stage five is tracking. Each robot is played in on the game's one shared clock, in studio order: Crash and Timber first, then Chops and Ivory, then Brass, Reed and Switch, and Chorus last with the real vocal. The gate is zero notes missing and zero extra.

Stage six is the mix. The vocal goes through the same room and master settings as the band. How hard a note is played sets its loudness for all eight players, and the band sits under the singer. The gate there is a list of what each of the eight actually played. If a part is missing or silent where the score has notes, the take is refused.

Stage seven is the listen-down. I compare the result to the approved take, and then Jonathan hears the whole song once, on a page. The gate is his yes, written down.

Stage eight is the album: eight-track MIDI and sheet music for each song, in one playlist. Every song goes through the same eight steps.

**Has the band finished a song this way?**

**Livello:** No, and we won't pretend otherwise. This process is new. We are running one song through it first, Count Me In. A song only counts when a person hears it and says it sounds right. A check that passes is not the same as a song that sounds good.

**Quill:** That is why I only touch the words, and only until they are locked. After Jonathan hears a sung take and approves it, the words stand exactly as written.

## 🎹 For Indie Bands: The MIDI Workflow

A MIDI file does not hold sound. It holds the notes: which note, when it starts, how long it lasts and how hard it was played, with a separate named track for each player. That is why it works so well for planning: you can edit any note and hear the result on any instrument.

**What does a band need?**

**Livello:** Three things. A written song, even a rough one. A notation program (MuseScore is free and can export both formats below). And any digital audio workstation, which is the recording software on your computer, called a DAW for short. You don't need our robots, our game or any of our code.

**What are the steps?**

**Livello:** This is our suggestion, scaled down from the eight stages above for a real band:

1. **Write the lead sheet.** Melody, words, chords, key, tempo and form on one page. Play it with just piano and voice and check that it sounds like the song you meant.
2. **Make the arrangement map.** For each section, write who carries the tune, who answers, who holds the bottom and who rests. Keep it to three or four parts in front.
3. **Write the score.** Put every player's part in one MuseScore file, one track each. Export it as a MIDI file and as MusicXML, which is sheet music in a form other programs can open.
4. **Do the band check by eye and ear.** Play the MIDI file back with everyone's part at once, and look for notes that fight the chord, two players on the same notes and parts that pile up in front. Fix them in the score, not in the studio.
5. **Record to one click.** Give every player the same tempo and the score, and record the rhythm section first, then the middle parts, then the front-line players and the vocal last.
6. **Mix, then listen down.** Set levels so the band sits under the singer, then play the whole song once, start to finish, before anyone calls it done.

**What do they get?**

**Quill:** One score that everybody plays from, so nobody is guessing at a part. Sheet music for each player, made from the same notes. Editable MIDI for each part, so you can change a line without re-recording anything. And a list of clashes that you fixed on paper before the tape rolled.

**Livello:** Our own band check is a script that lives in a private code repository (a project folder kept online), so we can't hand it out. A band can do the same job with a pencil and a good set of ears, and that is how we would start.

## 🗳️ Vote for Our Game

The Base44 x Nitro Web Game Contest closes **tonight, Thursday 3 December, at 6:59 PM Eastern**. Our entry is ScriptHammer, a music and stage-lights game starring a band of robot musicians. It has an eight-track soundboard, a light board and stage cameras. You can [play it here](https://scripthammer.base44.app).

If you like what you read, you can vote for it with the Upvote button on our contest page. Scan the QR code (a square barcode your phone camera can read) with your phone, or use the link under it.

![A QR code that opens the ScriptHammer contest page on Base44.](/blog-images/quill-and-livello-how-the-band-records-a-song/vote-qr.png)

**Vote page:** [https://app.base44.com/launchpad/scripthammer](https://app.base44.com/launchpad/scripthammer)

Voting happens on Base44's own site, under its own rules. This post is written for grown-ups, and a young reader should ask a parent or guardian before using any site.

---

_Quill writes the words. Livello checks the levels. The robots play. Looks scary. Plays nice._
