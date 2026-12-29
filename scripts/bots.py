# usage: python scripts/bots.py ROOMCODE COUNT [URL]
import asyncio
import random
import sys
import time

import socketio

MIN_SOLVE_MS = 800
MAX_SOLVE_MS = 3000
SLOW_BOT_CHANCE = 0.3
PAUSE_CHANCE = 0.05
PAUSE_MS = 3000


async def start_bot(number, room_code, url, stopped):
    sio = socketio.AsyncClient()
    extra_ms = 1500 if random.random() < SLOW_BOT_CHANCE else 0
    alive = True

    @sio.event
    async def connect():
        await sio.emit('join', (room_code, f'Bot {number}'))

    @sio.on('problem')
    def on_problem(message):
        stop(message)

    @sio.on('room-closed')
    def on_room_closed():
        stop('The room was closed.')

    def stop(message):
        if not stopped.done():
            stopped.set_result(message)

    @sio.on('state')
    def on_state(new_state):
        nonlocal alive
        alive = new_state['alive']
        if number == 1 and new_state['phase'] == 'finished':
            print(f"winner: {new_state['standings'][0]['name']}", flush=True)

    @sio.on('math-play')
    async def on_math_play(play):
        if not alive:
            return
        ends_at = time.monotonic() + play['msLeft'] / 1000
        for index in range(play['solved'], len(play['sums'])):
            ms = random.uniform(MIN_SOLVE_MS, MAX_SOLVE_MS) + extra_ms
            if random.random() < PAUSE_CHANCE:
                ms += PAUSE_MS
            if time.monotonic() + ms / 1000 > ends_at:
                return
            await asyncio.sleep(ms / 1000)
            value = play['sums'][index]['answer']
            await sio.emit('math-answer', {'round': play['round'], 'index': index, 'value': value})

    await sio.connect(url, retry=True)


async def main():
    room_code = sys.argv[1] if len(sys.argv) > 1 else ''
    bot_count = sys.argv[2] if len(sys.argv) > 2 else '10'
    url = sys.argv[3] if len(sys.argv) > 3 else 'http://localhost:3001'

    if not room_code or not bot_count.isdigit() or int(bot_count) < 1:
        sys.exit('usage: python scripts/bots.py ROOMCODE COUNT [URL]')

    print(f'{bot_count} bots joining {room_code} on {url}', flush=True)
    stopped = asyncio.get_running_loop().create_future()
    numbers = range(1, int(bot_count) + 1)
    await asyncio.gather(*(start_bot(number, room_code, url, stopped) for number in numbers))
    sys.exit(await stopped)


asyncio.run(main())
