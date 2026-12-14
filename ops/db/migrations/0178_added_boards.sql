-- Job boards people add themselves (the app's "Add a job board"). Only a site's name is kept, never the pasted address.
-- board_asks: "Ask Jobadabra to support this board": one row per install (the pool's one-way number) and site; told = the app has shown the owner's answer.
CREATE TABLE board_asks (install TEXT NOT NULL, host TEXT NOT NULL, why TEXT NOT NULL, country TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, told INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (install, host));
CREATE INDEX board_asks_host ON board_asks(host);
-- board_rulings: the owner's word on a site: 'supported' (everyone who asked is told once), 'declined' (everyone who asked is told once that it can't be done), 'shared' (an added board goes to everyone before 3 installs have it).
CREATE TABLE board_rulings (host TEXT NOT NULL, ruling TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (host, ruling));
