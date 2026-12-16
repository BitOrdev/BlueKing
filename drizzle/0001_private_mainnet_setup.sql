CREATE TABLE private_mainnet_setup (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  owner_user TEXT NOT NULL,
  wallets TEXT NOT NULL,
  created INTEGER NOT NULL
);
