"""What a verified game's server.py imports. Raise GameError for a move the player can be told about."""


class GameError(Exception):
    """A rejected action (bad input, game over). The message is shown to the player."""
