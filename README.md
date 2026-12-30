# Math Sprint

A quick mental math race that colleagues play together from their phones.

Live: https://math-sprint-tab1.onrender.com (the first load can take up to a minute if the free server is asleep)

## How to play

1. The host opens the link, clicks "Host a game", creates a room and picks Team or Tournament. "I'm playing too" is already ticked, so the host plays as well. Untick it to use the screen as a big screen instead.
2. Everyone else scans the QR code, or types the room code on their phone, and enters a name.
3. The host presses Start, and a 3-2-1 countdown begins.
4. Solve each sum on the keypad. The next one appears as soon as you get it right.
5. After 30 seconds the results show, and the host starts the next round.

## Rules

Everyone gets the same sums in the same order, and they get harder as you go. A correct answer gives 10 points plus a speed bonus of up to 10. The bonus shrinks steadily while you think, rounded to whole points, and after 6 seconds it's 0. Wrong answers cost no points, only time.

If two players have the same points, the one who got their last correct answer earlier in the round is ahead. For team totals, I add up those times over all rounds. If the times are exactly equal too, they share the place.

**Team mode** is for 2 to 15 players. You play 3 rounds, and the highest total wins.

**Tournament mode** works for any group of 2 or more. After each round the bottom half goes out, rounded down, so with 5 players 2 go out. Players with 0 points always go out, but if everyone has 0, nobody does and the round is played again. An exact tie at the cutoff stays in. It goes on until one champion is left.

## Choices I made

- **A math race:** anyone can play, it takes seconds to learn, and it works for 2 or 100 people because everyone plays at once.
- **Same sums, checked by the server:** it's fair, and nobody can send a fake score.
- **Python with FastAPI and python-socketio:** I get real-time updates, and phones reconnect by themselves.
- **No database:** games only last minutes. The downside is that a server restart ends running games.
- **Two ways to host:** the host can play from their phone, or run a big screen if there is one.
- **Free hosting:** it costs nothing, but the server sleeps when nobody is using it, so the first load is slow.

## Run locally

You need Python 3.11 or newer.

```
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn server:app --reload --port 3001
```

On Mac or Linux, the second line is `source .venv/bin/activate`. Then open http://localhost:3001.

For the tests and bots, run `pip install -r requirements-dev.txt` and `playwright install chromium`. Then `pytest` runs the tests, and `python scripts/bots.py ABCD 30` adds 30 bots to room ABCD.
