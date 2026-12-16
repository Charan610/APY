CREATE TABLE IF NOT EXISTS semester_records (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    term TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    section_id INTEGER NOT NULL,
    records TEXT NOT NULL,
    PRIMARY KEY (user_id, term)
);
