-- One row for each player and day: the player's best try at that day's challenge.
-- `sink` is the main figure of its kind: ft/min, or the ft or m of src/scoring.js. `place` sorts, lowest first.
CREATE TABLE IF NOT EXISTS scores (
  day INTEGER NOT NULL,
  player TEXT NOT NULL,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  score INTEGER NOT NULL,
  sink INTEGER NOT NULL,
  place INTEGER NOT NULL,
  at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, player)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS ranking ON scores (day, hidden, place, at);

-- Totals of play for each five minutes: slot is the time in milliseconds divided by 300,000.
CREATE TABLE IF NOT EXISTS activity (
  slot INTEGER PRIMARY KEY,
  messages INTEGER NOT NULL,
  beats INTEGER NOT NULL,
  opens INTEGER NOT NULL,
  flights INTEGER NOT NULL,
  landings INTEGER NOT NULL,
  crashes INTEGER NOT NULL,
  daily INTEGER NOT NULL,
  boards INTEGER NOT NULL,
  homes INTEGER NOT NULL,
  instas INTEGER NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  links INTEGER NOT NULL DEFAULT 0,
  duels INTEGER NOT NULL DEFAULT 0
);

-- A database made before challenges between friends were counted needs these three lines once, before the new server:
-- ALTER TABLE activity ADD COLUMN sent INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE activity ADD COLUMN links INTEGER NOT NULL DEFAULT 0;
-- ALTER TABLE activity ADD COLUMN duels INTEGER NOT NULL DEFAULT 0;
