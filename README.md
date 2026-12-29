# Math Sprint

A quick mental math game for the office, played on your phone.

Live link: _add link here_

## The game

Everyone gets the same sums and has 30 seconds to solve as many as possible. Your phone shows one sum at a time with a keypad. When you type the right answer it jumps to the next one, so there is no submit button. A wrong answer costs nothing but time.

This is my second game, next to Reflex Royale. I made it to show that the same rooms and tournament system can work for a different kind of game. It's a separate app with its own code.

## How to play

**If you're hosting** (on a laptop or TV):

1. Click "Host a game" and pick a mode.
2. Wait for everyone to join, then press Start.
3. Press "Next round" when people are ready.

**If you're playing** (on your phone):

1. Scan the QR code, or type in the room code.
2. Enter your name and wait for the host to start.
3. After the 3-2-1 countdown, type the answers on the keypad.

The sums start easy and get harder. The host screen shows a live top 10 during the round.

## The two modes

**Team mode** is for 2 to 15 players. You play 3 rounds, and the most sums solved in total wins.

**Tournament mode** is for bigger groups. Each round, the bottom half goes out, until one champion is left. A score of 0 always goes out, unless everyone has 0, and then the round is played again. If you're out, you can still follow the results on your phone.

If two players have the same score, the one who got there first is ahead. For the team total, I add up those times from all rounds. If the time is exactly the same too, they share the place, and in a tournament they both stay in.

## How I built it

- **Node.js and Express** run the server.
- **Socket.IO** sends the sums and scores back and forth, and reconnects a phone if it drops off.
- **Plain HTML, CSS and JavaScript** for the pages. There are only two, so I didn't need a framework.
- **No database.** Games are short, so they're kept in memory and deleted after 30 minutes without activity.

The rooms and rules are in `game.js`, and the connections and timers are in `server.js`.

## Is it fair?

Everyone gets the same sums in the same order. The phone sends each answer to the server, which checks it and keeps the score, so you can't just send a fake score.

## Known issues

- The tiebreak uses the time when the answer reaches the server, so it includes a bit of network lag.
- The phone gets the answers together with the sums, so it can react right away. Someone could write a script that solves everything.
- If your connection drops, you can't type until it's back. You then continue from your last saved score, but the clock keeps running.
- If the server restarts, running games are lost.

## Run it yourself

You need Node.js 20 or newer.

```
npm install
npm start
```

Then open http://localhost:3001. To join from your phone, use the wifi address shown in the terminal instead.

You can also add fake players to a room. This adds 30 bots to room ABCD:

```
npm run bots -- ABCD 30
```

To use bots on a live site, add its URL at the end. To test the rules, run `npm test`.

## If I had more time

I'd let the host choose how hard the sums are. I'd also like a mode where teams play against each other, and a leaderboard that saves the best scores.
