import json
import random
import re

import game

START = 1000000


def make_room(mode, player_count):
    room = game.create_room()
    game.set_mode(room, mode)
    for i in range(1, player_count + 1):
        game.add_player(room, f'P{i}')
    return room


def start_live_round(room, seed=1):
    game.start_round(room, seed, START)
    game.start_playing(room, START)


def solve_next(room, player, now=START + 1000):
    index = player.solved
    answer = {'round': room.round, 'index': index, 'value': room.sums[index]['answer']}
    return game.check_answer(room, player, answer, now)


# one (score, ms of the last answer) per player still in
def play_round(room, scores):
    alive_players = game.get_alive_players(room)
    start_live_round(room)
    for player, (score, ms) in zip(alive_players, scores, strict=True):
        for _ in range(score):
            assert solve_next(room, player, START + ms)
    game.end_round(room)


def alive_names(room):
    return [player.name for player in game.get_alive_players(room)]


def test_the_same_seed_gives_the_same_sums_another_seed_does_not():
    assert game.generate_sums(42, 100) == game.generate_sums(42, 100)
    assert game.generate_sums(42, 100) != game.generate_sums(43, 100)
    assert game.generate_sums(42, 200)[:100] == game.generate_sums(42, 100)


def test_every_sum_is_correct_whole_not_negative_and_at_most_4_digits():
    calculate = {
        '+': lambda a, b: a + b,
        '−': lambda a, b: a - b,
        '×': lambda a, b: a * b,
        '÷': lambda a, b: a / b,
    }
    for seed in range(300):
        for question in game.generate_sums(seed, 120):
            a, sign, b = question['text'].split(' ')
            assert calculate[sign](int(a), int(b)) == question['answer'], question['text']
            assert isinstance(question['answer'], int) and 0 <= question['answer'] <= 9999, question['text']


def test_sums_get_harder_during_the_round():
    for seed in range(100):
        texts = [question['text'] for question in game.generate_sums(seed, 100)]
        for text in texts[:5]:
            assert re.fullmatch(r'\d \+ \d', text)
        for text in texts[5:15]:
            assert re.fullmatch(r'\d\d [+−] \d\d', text)
        for text in texts[15:30]:
            assert re.fullmatch(r'\d\d? × \d\d?|\d\d [+−] \d\d', text)
        for text in texts[30:]:
            assert re.fullmatch(r'\d+ ÷ \d\d?|\d+ \+ \d+', text)


def test_only_a_correct_answer_to_the_current_sum_counts():
    room = make_room('team', 2)
    player = room.players[0]
    start_live_round(room)
    answer = room.sums[0]['answer']

    def check(sent):
        return game.check_answer(room, player, sent, START + 1000)

    assert check({'round': 2, 'index': 0, 'value': answer}) is False
    assert check({'round': 1, 'index': 1, 'value': room.sums[1]['answer']}) is False
    assert check({'round': 1, 'index': 0, 'value': answer + 1}) is False
    for value in (str(answer), float('nan'), None, {}, [answer], True):
        assert check({'round': 1, 'index': 0, 'value': value}) is False
    assert check({'round': True, 'index': False, 'value': answer}) is False
    for junk in (None, 5, 'x', {}, []):
        assert check(junk) is False
    assert player.solved == 0

    assert check({'round': 1, 'index': 0, 'value': answer}) is True
    assert check({'round': 1, 'index': 0, 'value': answer}) is False
    assert player.solved == 1


def test_answers_count_until_500_ms_after_the_timer_and_only_while_playing():
    room = make_room('team', 2)
    player = room.players[0]
    game.start_round(room, 1, START)
    assert solve_next(room, player) is False
    game.start_playing(room, START)
    assert solve_next(room, player, START + 30500) is True
    assert solve_next(room, player, START + 30501) is False
    game.end_round(room)
    assert solve_next(room, player) is False


def test_eliminated_players_cannot_score():
    room = make_room('tournament', 3)
    play_round(room, [(3, 100), (2, 100), (1, 100)])
    start_live_round(room)
    assert solve_next(room, room.players[2]) is False


def test_a_very_fast_player_gets_more_sums_before_running_out():
    room = make_room('team', 2)
    player = room.players[0]
    start_live_round(room)
    first_sums = room.sums
    batches = 0
    for _ in range(250):
        assert solve_next(room, player)
        batches += game.needs_more_sums(room, player)
    assert batches == 2
    assert room.sums[:100] == first_sums


def test_faster_answers_earn_more_points():
    assert [game.get_points(ms) for ms in (0, 1000, 3000, 5000, 6000, 20000)] == [20, 18, 15, 12, 10, 10]


def test_the_time_for_each_sum_starts_at_the_previous_answer():
    room = make_room('team', 2)
    player = room.players[0]
    start_live_round(room)
    solve_next(room, player, START + 3000)
    assert player.points == 15
    wrong = {'round': 1, 'index': 1, 'value': room.sums[1]['answer'] + 1}
    assert not game.check_answer(room, player, wrong, START + 3500)
    solve_next(room, player, START + 4000)
    assert player.points == 15 + 18


def test_fewer_but_faster_sums_can_win():
    room = make_room('tournament', 2)
    start_live_round(room)
    slow, fast = room.players
    for number in range(1, 4):
        solve_next(room, slow, START + number * 7000)
    for number in range(1, 3):
        solve_next(room, fast, START + number * 500)
    game.end_round(room)
    assert (slow.points, fast.points) == (30, 38)
    assert alive_names(room) == ['P2']


def test_ranked_by_points_then_by_who_got_there_first():
    room = make_room('team', 4)
    play_round(room, [(5, 20000), (7, 29000), (5, 15000), (5, 20000)])
    assert [(row['place'], row['name']) for row in room.round_results] == [
        (1, 'P2'), (2, 'P3'), (3, 'P1'), (3, 'P4'),
    ]


def test_team_mode_totals_add_up_over_3_rounds():
    room = make_room('team', 3)
    play_round(room, [(5, 9000), (4, 8000), (0, 0)])
    assert [player.total for player in room.players] == [90, 70, 0]
    play_round(room, [(2, 9000), (4, 8000), (1, 500)])
    assert room.phase == 'results'
    play_round(room, [(3, 9000), (2, 8000), (1, 500)])
    assert room.phase == 'finished'
    standings = game.get_host_view(room)['standings']
    assert [(row['place'], row['name'], row['total']) for row in standings] == [
        (1, 'P2', 170), (2, 'P1', 170), (3, 'P3', 38),
    ]


def test_play_again_starts_from_zero():
    room = make_room('team', 2)
    for _ in range(3):
        play_round(room, [(2, 100), (1, 100)])
    game.reset_room(room)
    play_round(room, [(1, 700), (1, 800)])
    assert [(p.total, p.total_time) for p in room.players] == [(19, 700), (19, 800)]


def test_tournament_the_bottom_half_goes_out_rounded_down():
    room = make_room('tournament', 5)
    play_round(room, [(1, 100), (9, 100), (5, 900), (5, 800), (3, 100)])
    assert alive_names(room) == ['P2', 'P3', 'P4']


def test_tournament_a_score_of_0_always_goes_out():
    room = make_room('tournament', 4)
    play_round(room, [(0, 0), (0, 0), (0, 0), (1, 100)])
    assert alive_names(room) == ['P4']
    assert room.phase == 'finished'


def test_tournament_if_everyone_scores_0_the_round_is_replayed():
    room = make_room('tournament', 3)
    play_round(room, [(0, 0), (0, 0), (0, 0)])
    assert len(alive_names(room)) == 3
    assert room.phase == 'results'


def test_tournament_exact_ties_at_the_cutoff_stay_in():
    room = make_room('tournament', 4)
    play_round(room, [(9, 100), (5, 700), (5, 700), (5, 701)])
    assert alive_names(room) == ['P1', 'P2', 'P3']


def test_tournament_any_size_ends_with_exactly_one_champion():
    for size in range(2, 101):
        room = make_room('tournament', size)
        while room.phase != 'finished':
            assert room.round < 500, 'the tournament never ended'
            # few possible scores and times, so ties and zeros happen a lot
            scores = [(random.randrange(5), random.randrange(4) * 100) for _ in alive_names(room)]
            play_round(room, scores)
        assert len(alive_names(room)) == 1
        standings = game.get_host_view(room)['standings']
        assert sum(row['place'] == 1 for row in standings) == 1


def test_the_live_leaderboard_shows_the_top_10():
    room = make_room('tournament', 12)
    start_live_round(room)
    solve_next(room, room.players[11])
    leaderboard = game.get_leaderboard(room)
    assert len(leaderboard) == 10
    assert leaderboard[0] == {'name': 'P12', 'score': 18, 'solved': 1}


def test_room_codes_are_4_letters_without_o_or_i():
    for _ in range(200):
        assert re.fullmatch('[A-HJ-NP-Z]{4}', game.create_room().code)


def test_names_are_trimmed_limited_to_16_characters_and_unique():
    room = game.create_room()
    assert game.add_player(room, '  Sam ')[0].name == 'Sam'
    assert game.add_player(room, 'sam')[0].name == 'sam 2'
    assert game.add_player(room, 'Sam')[0].name == 'Sam 3'
    assert game.add_player(room, 'A' * 30)[0].name == 'A' * 16
    assert game.add_player(room, 'A' * 30)[0].name == 'A' * 14 + ' 2'
    assert game.add_player(room, '   ')[1]


def test_nobody_can_join_after_the_game_has_started():
    room = make_room('team', 2)
    game.start_round(room, 1)
    assert game.add_player(room, 'Late')[1]


def test_team_mode_needs_2_to_15_players_tournament_has_no_upper_limit():
    assert game.get_start_error(make_room('team', 1))
    assert game.get_start_error(make_room('team', 15)) is None
    assert game.get_start_error(make_room('team', 16))
    assert game.get_start_error(make_room('tournament', 100)) is None


def test_rooms_are_idle_after_30_minutes():
    room = game.create_room()
    assert room not in game.get_idle_rooms(room.last_activity + 29 * 60 * 1000)
    assert room in game.get_idle_rooms(room.last_activity + 31 * 60 * 1000)


def test_views_never_leak_the_secret_player_or_host_ids():
    room = make_room('team', 2)
    play_round(room, [(1, 100), (2, 100)])
    seen = json.dumps([game.get_host_view(room), game.get_player_view(room, room.players[0])])
    assert room.host_id not in seen
    for player in room.players:
        assert player.id not in seen
