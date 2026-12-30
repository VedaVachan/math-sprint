import math
import random
import re
import secrets
import time
import uuid
from dataclasses import dataclass, field

TEAM_ROUNDS = 3
TEAM_MAX_PLAYERS = 15
MIN_PLAYERS = 2
COUNTDOWN_MS = 3000
ROUND_MS = 30000
# answers typed just before the end still need time to reach the server
ANSWER_GRACE_MS = 500
POINTS_PER_SUM = 10
MAX_SPEED_BONUS = 10
# slower than this earns no speed bonus
SPEED_BONUS_MS = 6000
SUMS_PER_BATCH = 100
LEADERBOARD_SIZE = 10
ROOM_MAX_IDLE_MS = 30 * 60 * 1000
MAX_NAME_LENGTH = 16
CODE_LENGTH = 4
CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'  # no O or I, they look like 0 and 1

rooms = {}


def now_ms():
    return int(time.time() * 1000)


@dataclass
class Player:
    name: str
    # secret, the phone needs it to rejoin
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    sid: str | None = None
    connected: bool = True
    alive: bool = True
    eliminated_in_round: int | None = None
    total: int = 0  # points
    total_solved: int = 0
    total_time: float = 0  # ms, breaks ties between equal totals
    points: int = 0
    solved: int = 0
    solved_at: float = 0  # ms into the round when the last sum was solved


@dataclass
class Room:
    code: str
    # secret, the host needs it to reconnect
    host_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    host_sid: str | None = None
    # only set when the host plays along on their phone
    host_player: Player | None = None
    mode: str = 'team'
    phase: str = 'lobby'
    round: int = 0
    players: list = field(default_factory=list)
    round_results: list = field(default_factory=list)
    last_activity: float = field(default_factory=now_ms)
    seed: int = 0
    sums: list = field(default_factory=list)
    started_at: float = 0
    ends_at: float = 0


def is_number(value):
    # True counts as 1 in python, so leave out booleans
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def create_room():
    while True:
        code = ''.join(secrets.choice(CODE_LETTERS) for _ in range(CODE_LENGTH))
        if code not in rooms:
            break
    rooms[code] = Room(code)
    return rooms[code]


def get_room(code):
    return rooms.get(code)


def delete_room(room):
    rooms.pop(room.code, None)


def get_idle_rooms(now=None):
    now = now_ms() if now is None else now
    return [room for room in rooms.values() if now - room.last_activity > ROOM_MAX_IDLE_MS]


def set_mode(room, mode):
    if room.phase == 'lobby' and mode in ('team', 'tournament'):
        room.mode = mode


def make_unique_name(room, raw_name):
    base_name = re.sub(r'\s+', ' ', raw_name.strip())[:MAX_NAME_LENGTH].strip()
    if not base_name:
        return ''

    taken = {player.name.lower() for player in room.players}
    name = base_name
    number = 2
    while name.lower() in taken:
        suffix = f' {number}'
        name = base_name[:MAX_NAME_LENGTH - len(suffix)].strip() + suffix
        number += 1
    return name


def add_player(room, raw_name):
    """Returns (player, error), one of them is None."""
    if room.phase != 'lobby':
        return None, 'That game has already started.'
    name = make_unique_name(room, raw_name)
    if not name:
        return None, 'Please enter a name.'
    player = Player(name)
    room.players.append(player)
    return player, None


def remove_player(room, player):
    if room.phase == 'lobby':
        room.players.remove(player)
    else:
        # keep them in the list so the leaderboard stays complete
        player.connected = False


def get_alive_players(room):
    return [player for player in room.players if player.alive]


def get_start_error(room):
    if room.phase != 'lobby':
        return 'The game has already started.'
    connected = sum(player.connected for player in room.players)
    if connected < MIN_PLAYERS:
        return f'You need at least {MIN_PLAYERS} players.'
    if room.mode == 'team' and len(room.players) > TEAM_MAX_PLAYERS:
        return f'Team mode is for up to {TEAM_MAX_PLAYERS} players. Switch to Tournament.'
    return None


def make_addition(rng, low, high):
    a = rng.randint(low, high)
    b = rng.randint(low, high)
    return {'text': f'{a} + {b}', 'answer': a + b}


def make_add_or_subtract(rng):
    if rng.random() < 0.5:
        return make_addition(rng, 10, 99)
    # bigger number first so the answer is never negative
    b, a = sorted([rng.randint(10, 99), rng.randint(10, 99)])
    return {'text': f'{a} − {b}', 'answer': a - b}


def make_multiplication(rng):
    a = rng.randint(2, 12)
    b = rng.randint(2, 12)
    return {'text': f'{a} × {b}', 'answer': a * b}


def make_division(rng):
    # start from the answer so it always comes out whole
    a = rng.randint(2, 12)
    b = rng.randint(2, 12)
    return {'text': f'{a * b} ÷ {b}', 'answer': a}


def make_sum(rng, number):
    if number <= 5:
        return make_addition(rng, 1, 9)
    if number <= 15:
        return make_add_or_subtract(rng)
    pick_first = rng.random() < 0.5
    if number <= 30:
        return make_multiplication(rng) if pick_first else make_add_or_subtract(rng)
    return make_division(rng) if pick_first else make_addition(rng, 50, 199)


# a longer list from the same seed starts with exactly the same sums
def generate_sums(seed, count):
    rng = random.Random(seed)
    return [make_sum(rng, number) for number in range(1, count + 1)]


def start_round(room, seed, now=None):
    room.round += 1
    room.phase = 'countdown'
    room.ends_at = (now_ms() if now is None else now) + COUNTDOWN_MS
    room.round_results = []
    room.seed = seed
    room.sums = generate_sums(seed, SUMS_PER_BATCH)
    for player in room.players:
        player.points = 0
        player.solved = 0
        player.solved_at = 0


def start_playing(room, now=None):
    room.phase = 'playing'
    room.started_at = now_ms() if now is None else now
    room.ends_at = room.started_at + ROUND_MS


# the sum appeared when the previous answer was accepted, or when the round started
def get_points(ms):
    return POINTS_PER_SUM + round(MAX_SPEED_BONUS * max(0, 1 - ms / SPEED_BONUS_MS))


# answer comes straight from the phone: {'round', 'index', 'value'}
def check_answer(room, player, answer, now=None):
    now = now_ms() if now is None else now
    if room.phase != 'playing' or now > room.ends_at + ANSWER_GRACE_MS:
        return False
    if not player.alive or not isinstance(answer, dict):
        return False
    if not all(is_number(answer.get(key)) for key in ('round', 'index', 'value')):
        return False
    if answer['round'] != room.round or answer['index'] != player.solved:
        return False
    if answer['value'] != room.sums[player.solved]['answer']:
        return False

    solved_at = now - room.started_at
    player.points += get_points(solved_at - player.solved_at)
    player.solved += 1
    player.solved_at = solved_at
    return True


# true a little before the player runs out, so the phone never has to wait for sums
def needs_more_sums(room, player):
    if player.solved % SUMS_PER_BATCH != SUMS_PER_BATCH - 10:
        return False
    count = player.solved + 10 + SUMS_PER_BATCH
    if len(room.sums) < count:
        room.sums = generate_sums(room.seed, count)
    return True


def end_round(room):
    alive_players = get_alive_players(room)

    if room.mode == 'team':
        for player in alive_players:
            player.total += player.points
            player.total_solved += player.solved
            player.total_time += player.solved_at
    else:
        for player in choose_eliminated(alive_players):
            player.alive = False
            player.eliminated_in_round = room.round

    room.round_results = rank_round(alive_players)

    if room.mode == 'team':
        is_over = room.round >= TEAM_ROUNDS
    else:
        is_over = len(get_alive_players(room)) == 1
    room.phase = 'finished' if is_over else 'results'


# these return tuples, so python compares the score first and the time only on a tie
def round_key(player):
    return (-player.points, player.solved_at)


def team_key(player):
    return (-player.total, player.total_time)


def choose_eliminated(alive_players):
    scorers = sorted((p for p in alive_players if p.points > 0), key=round_key)

    # everyone got 0, so nobody goes out and the round gets replayed
    if not scorers:
        return []

    survivor_count = len(alive_players) - len(alive_players) // 2
    last_survivor = scorers[min(survivor_count, len(scorers)) - 1]
    # only players ranked below the last survivor go out, so an exact tie stays in
    return [
        p for p in alive_players
        if p.points == 0 or round_key(p) > round_key(last_survivor)
    ]


def rank_round(alive_players):
    return [
        {
            'place': 1 + sum(round_key(p) < round_key(player) for p in alive_players),
            'name': player.name,
            'score': player.points,
            'solved': player.solved,
            'total': player.total,
            'eliminated': not player.alive,
        }
        for player in sorted(alive_players, key=round_key)
    ]


def get_standings(room):
    key = team_key if room.mode == 'team' else tournament_key
    return [
        {
            'place': 1 + sum(key(other) < key(player) for other in room.players),
            'name': player.name,
            'total': player.total,
            'totalSolved': player.total_solved,
            'eliminatedInRound': player.eliminated_in_round,
        }
        for player in sorted(room.players, key=key)
    ]


def tournament_key(player):
    # the champion has no eliminated_in_round, so count that as lasting forever
    return -(player.eliminated_in_round or math.inf)


def reset_room(room):
    room.phase = 'lobby'
    room.round = 0
    room.round_results = []
    room.players = [player for player in room.players if player.connected]
    for player in room.players:
        player.alive = True
        player.eliminated_in_round = None
        player.total = 0
        player.total_solved = 0
        player.total_time = 0


def get_leaderboard(room):
    leaders = sorted(get_alive_players(room), key=round_key)[:LEADERBOARD_SIZE]
    return [
        {'name': player.name, 'score': player.points, 'solved': player.solved}
        for player in leaders
    ]


def get_ms_left(room, now=None):
    return max(0, room.ends_at - (now_ms() if now is None else now))


# player ids stay out of these views, anyone who knows an id can rejoin as that player.
# the keys are camelCase because the browser code reads them
def get_host_view(room):
    alive_players = get_alive_players(room)
    round_is_running = room.phase in ('countdown', 'playing')
    return {
        'code': room.code,
        'mode': room.mode,
        'phase': room.phase,
        'round': room.round,
        'totalRounds': TEAM_ROUNDS,
        'players': [{'name': p.name, 'connected': p.connected} for p in room.players],
        'aliveCount': len(alive_players),
        'msLeft': get_ms_left(room) if round_is_running else 0,
        'leaderboard': get_leaderboard(room) if round_is_running else [],
        'results': room.round_results,
        'standings': get_standings(room) if room.phase == 'finished' else [],
    }


def get_player_view(room, player):
    return {
        'code': room.code,
        'name': player.name,
        'isHost': player is room.host_player,
        'alive': player.alive,
        'mode': room.mode,
        'phase': room.phase,
        'round': room.round,
        'totalRounds': TEAM_ROUNDS,
        'aliveCount': len(get_alive_players(room)),
        'results': room.round_results,
        'standings': get_standings(room) if room.phase == 'finished' else [],
    }
