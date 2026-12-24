-- One row for each player and day: the player's best landing of that day's challenge.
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
