ALTER TABLE puzzles
    DROP CONSTRAINT puzzles_game_type_check,
    ADD CONSTRAINT puzzles_game_type_check CHECK (
        game_type IN (
            'nerdle',
            'crossmath',
            'no_touch',
            'equation_search',
            'kenken',
            'mini_sudoku',
            'digits',
            'make_1'
        )
    );
