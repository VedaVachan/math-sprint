# Math Sprint

A quick mental math game for the office, played on your phone.

Live link: https://math-sprint-tab1.onrender.com

## The game

Everyone gets the same sums and has 30 seconds to solve as many as possible. Your phone shows one sum at a time with a keypad. When you type the right answer it jumps to the next one, so there is no submit button. A wrong answer costs nothing but time.

Each correct sum gives 10 points, plus a speed bonus of up to 10. The bonus shrinks to 0 after 6 seconds. I made speed count because players often solved the same number of sums and tied. Now quick thinking is rewarded and ties are rare.

This is my second game, next to Reflex Royale. I made it to show that the same rooms and tournament system can work for a different kind of game. It's a separate app with its own code.

## How to play

**If you're hosting**, click "Host a game" first. There are two ways to do it:

- **Host and play from your phone.** Leave "I'm playing too" on and enter your name. You play like everyone else, with a small bar on top to invite people, pick a mode and start the rounds. If you go out in a tournament, you keep the bar.
- **Use a big screen**, like a laptop or TV. Turn "I'm playing too" off. This screen shows the QR code and the results, and doesn't play.

Then:

1. Pick a mode and wait for everyone to join.
2. Press Start.
3. Press "Next round" when people are ready.

**If you're playing** (on your phone):

1. Scan the QR code, or type in the room code.
2. Enter your name and wait for the host to start.
3. After the 3-2-1 countdown, type the answers on the keypad.

The sums start easy and get harder. The big screen shows a live top 10 during the round.

## The two modes

**Team mode** is for 2 to 15 players. You play 3 rounds, and the most points in total wins.

**Tournament mode** is for bigger groups. Each round, the bottom half goes out, until one champion is left. A score of 0 always goes out, unless everyone has 0, and then the round is played again. If you're out, you can still follow the results on your phone.

If two players have the same points, the one who got there first is ahead. For the team total, I add up those times from all rounds. If the time is exactly the same too, they share the place, and in a tournament they both stay in.

## How I built it

- **Python with FastAPI** for the server. I chose Python because the game rules are easy to read in it, and FastAPI can handle many open connections at once.
- **Socket.IO** sends the sums and scores back and forth, and reconnects a phone if it drops off. The server uses python-socketio, and the pages use the normal Socket.IO browser script.
- **Plain HTML, CSS and JavaScript** for the pages. There are only two, so I didn't need a framework.
- **No database.** Games are short, so they're kept in memory and deleted after 30 minutes without activity.

The rooms and rules are in `game.py`, and the connections and timers are in `server.py`.

The server has to run as a single process (one uvicorn worker). The rooms are in memory, so with more workers, players in the same room could end up in different processes.

## Is it fair?

Everyone gets the same sums in the same order. The phone sends each answer to the server, which checks it, measures how long it took and keeps the score, so you can't just send a fake score.

## Known issues

- The tiebreak uses the time when the answer reaches the server, so it includes a bit of network lag.
- The phone gets the answers together with the sums, so it can react right away. Someone could write a script that solves everything.
- If your connection drops, you can't type until it's back. You then continue from your last saved score, but the clock keeps running.
- If the server restarts, running games are lost.
- The free server sleeps when nobody is using it, so the first load can take up to a minute.
- The host page was empty on the live site, because the start command ran `server:fastapi_app`, which had the pages but not Socket.IO. Now both names start the full game.

## Run it yourself

You need Python 3.11 or newer.

```
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn server:app --reload --port 3001
```

On Mac or Linux, the second line is `source .venv/bin/activate`.

Then open http://localhost:3001. To join from your phone, start it with `python server.py` instead and use the wifi address shown in the terminal.

You can also add fake players to a room. The bots and tests need a few extra packages, so run `pip install -r requirements-dev.txt` first. This adds 30 bots to room ABCD:

```
python scripts/bots.py ABCD 30
```

To use bots on a live site, add its URL at the end.

## Running the tests

The tests also need the packages from `requirements-dev.txt`, and a browser for Playwright:

```
playwright install chromium
pytest
```

`tests/test_game.py` checks the rules: the sums, answer checking, ranking, ties and who goes out in a tournament. `tests/test_server.py` starts the real server and plays short rounds against it, including a player who drops out and comes back. `tests/test_browser.py` opens the host pages in a real browser, on a desktop and two phone sizes.

## Deploying it

These are the settings for Render:

- Runtime: Python 3
- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn server:app --host 0.0.0.0 --port $PORT`
- Environment variable: `PYTHON_VERSION` set to `3.12`

## If I had more time

I'd let the host choose how hard the sums are. I'd also like a mode where teams play against each other, and a leaderboard that saves the best scores.
