"""Starts the real server on a free port and plays against it like a browser would."""
import asyncio
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn
from socketio import AsyncSimpleClient

import game
import server


@pytest.fixture(scope='module')
def url():
    config = uvicorn.Config(server.app, port=0, log_level='warning')
    uvicorn_server = uvicorn.Server(config)
    thread = threading.Thread(target=uvicorn_server.run, daemon=True)
    thread.start()
    while not uvicorn_server.started:
        assert thread.is_alive(), 'the server did not start'
        time.sleep(0.01)
    port = uvicorn_server.servers[0].sockets[0].getsockname()[1]
    yield f'http://127.0.0.1:{port}'
    uvicorn_server.should_exit = True
    thread.join(timeout=5)


@pytest.fixture
def short_rounds(monkeypatch):
    monkeypatch.setattr(game, 'COUNTDOWN_MS', 50)
    monkeypatch.setattr(game, 'ROUND_MS', 700)
    monkeypatch.setattr(game, 'ANSWER_GRACE_MS', 100)


async def connect(url):
    client = AsyncSimpleClient()
    await client.connect(url)
    return client


async def wait_for(client, wanted, check=lambda message: True):
    """Skips other messages until the wanted one arrives, and returns its data."""
    while True:
        event, *args = await client.receive(timeout=5)
        message = args[0] if args else None
        if event == wanted and check(message):
            return message


async def wait_for_phase(client, phase):
    return await wait_for(client, 'state', lambda state: state['phase'] == phase)


async def open_room(url):
    host = await connect(url)
    await host.emit('create-room')
    return host, await wait_for(host, 'room-created')


async def join(url, code, name):
    player = await connect(url)
    await player.emit('join', (code, name))
    return player, await wait_for(player, 'joined')


async def close(*clients):
    for client in clients:
        await client.disconnect()


def test_players_can_join_with_a_lowercase_code_and_get_unique_names(url):
    async def play():
        host, room = await open_room(url)
        first, _ = await join(url, room['code'].lower(), 'Sam')
        second, me = await join(url, room['code'], 'Sam')
        assert me['name'] == 'Sam 2'
        state = await wait_for(host, 'state', lambda state: len(state['players']) == 2)
        assert [player['name'] for player in state['players']] == ['Sam', 'Sam 2']
        await close(host, first, second)
    asyncio.run(play())


def test_joining_an_unknown_room_shows_a_problem(url):
    async def play():
        player = await connect(url)
        await player.emit('join', ('OOOO', 'Sam'))
        assert await wait_for(player, 'problem') == 'No room with that code.'
        await close(player)
    asyncio.run(play())


def test_the_host_cannot_start_with_one_player(url):
    async def play():
        host, room = await open_room(url)
        player, _ = await join(url, room['code'], 'Sam')
        await host.emit('start-game')
        assert await wait_for(host, 'problem') == 'You need at least 2 players.'
        await close(host, player)
    asyncio.run(play())


def test_a_full_round_only_counts_correct_answers(url, short_rounds):
    async def play():
        host, room = await open_room(url)
        ann, _ = await join(url, room['code'], 'Ann')
        ben, _ = await join(url, room['code'], 'Ben')
        await host.emit('start-game')

        play_ann = await wait_for(ann, 'math-play')
        play_ben = await wait_for(ben, 'math-play')
        assert play_ann['sums'] == play_ben['sums']

        for index in range(3):
            answer = play_ann['sums'][index]['answer']
            await ann.emit('math-answer', {'round': 1, 'index': index, 'value': answer})
        wrong = play_ben['sums'][0]['answer'] + 1
        await ben.emit('math-answer', {'round': 1, 'index': 0, 'value': wrong})
        await ben.emit('math-answer', 'junk')

        leaderboard = await wait_for(host, 'math-progress')
        assert leaderboard[0] == {'name': 'Ann', 'score': 3}
        state = await wait_for_phase(host, 'results')
        assert [(row['name'], row['score']) for row in state['results']] == [('Ann', 3), ('Ben', 0)]
        await close(host, ann, ben)
    asyncio.run(play())


def test_a_player_who_drops_out_mid_round_continues_with_the_same_score(url, short_rounds):
    async def play():
        host, room = await open_room(url)
        ann, me = await join(url, room['code'], 'Ann')
        ben, _ = await join(url, room['code'], 'Ben')
        await host.emit('start-game')
        first = await wait_for(ann, 'math-play')
        answer = {'round': 1, 'index': 0, 'value': first['sums'][0]['answer']}
        await ann.emit('math-answer', answer)
        await wait_for(host, 'math-progress')
        await close(ann)

        ann = await connect(url)
        await ann.emit('rejoin', (me['code'], me['playerId']))
        again = await wait_for(ann, 'math-play')
        assert again['solved'] == 1
        assert again['sums'] == first['sums']
        assert again['msLeft'] < first['msLeft']
        await close(host, ann, ben)
    asyncio.run(play())


def test_the_host_can_reconnect_but_only_with_the_secret_id(url):
    async def play():
        host, room = await open_room(url)
        await close(host)

        stranger = await connect(url)
        await stranger.emit('rejoin-host', (room['code'], 'wrong id'))
        await wait_for(stranger, 'room-closed')

        host = await connect(url)
        await host.emit('rejoin-host', (room['code'], room['hostId']))
        assert (await wait_for(host, 'state'))['code'] == room['code']
        await close(stranger, host)
    asyncio.run(play())


def test_opening_a_new_room_closes_the_old_one_for_its_players(url):
    async def play():
        host, room = await open_room(url)
        player, _ = await join(url, room['code'], 'Sam')
        await host.emit('create-room')
        await wait_for(player, 'room-closed')
        new_room = await wait_for(host, 'room-created')
        assert new_room['code'] != room['code']
        await close(host, player)
    asyncio.run(play())


def test_pages_and_qr_code_load(url):
    async def get_code():
        host, room = await open_room(url)
        await close(host)
        return room['code']

    code = asyncio.run(get_code())
    for path in ('/', '/host.html', '/player.js', f'/qr/{code}'):
        assert urllib.request.urlopen(url + path).status == 200
    with pytest.raises(urllib.error.HTTPError, match='404'):
        urllib.request.urlopen(url + '/qr/NOPE')
