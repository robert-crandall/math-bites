CREATE TABLE puzzles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seed_key TEXT UNIQUE,
    game_type TEXT NOT NULL CHECK (
        game_type IN (
            'nerdle',
            'crossmath',
            'no_touch',
            'equation_search',
            'kenken',
            'mini_sudoku'
        )
    ),
    difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
    title TEXT,
    author_note TEXT,
    tags TEXT[] NOT NULL DEFAULT '{}',
    puzzle_data JSONB NOT NULL,
    solution_data JSONB NOT NULL,
    fingerprint TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX puzzles_active_fingerprint_uidx
    ON puzzles (fingerprint)
    WHERE deleted_at IS NULL;

CREATE INDEX puzzles_active_filter_idx
    ON puzzles (game_type, difficulty, created_at)
    WHERE deleted_at IS NULL AND status = 'active';

CREATE TABLE puzzle_progress (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    puzzle_id UUID NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'in_progress' CHECK (
        status IN ('in_progress', 'solved', 'given_up')
    ),
    state_data JSONB NOT NULL,
    hints_used INT NOT NULL DEFAULT 0,
    checks_used INT NOT NULL DEFAULT 0,
    solved_on DATE,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, puzzle_id)
);

CREATE INDEX puzzle_progress_user_solved_idx
    ON puzzle_progress (user_id, solved_on)
    WHERE status = 'solved';

CREATE INDEX puzzle_progress_user_updated_idx
    ON puzzle_progress (user_id, updated_at DESC);
