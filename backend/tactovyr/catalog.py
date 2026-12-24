"""Ability and weapon classifications used across all modules.

The GRID feed names abilities by ID but does not classify them. The categories
below are TACTOVYR's own grouping by tactical role. An ability missing from the
table is reported as "other" rather than guessed.
"""

from __future__ import annotations

ABILITY_CATEGORY: dict[str, str] = {
    # smokes and vision blockers
    "dark-cover": "smoke", "sky-smoke": "smoke", "poison-cloud": "smoke", "toxic-screen": "smoke",
    "nebula-dissipate": "smoke", "cloudburst": "smoke", "cove": "smoke", "high-tide": "smoke",
    "cascade": "smoke", "ruse": "smoke", "cyber-cage": "smoke", "viper's-pit": "smoke",
    # flashes and blinds
    "blindside": "flash", "flashpoint": "flash", "guiding-light": "flash", "curveball": "flash",
    "paranoia": "flash", "leer": "flash", "flash-drive": "flash", "dizzy": "flash", "arc-rose": "flash",
    "light-speed": "flash",
    # reconnaissance
    "recon-bolt": "recon", "owl-drone": "recon", "haunt": "recon", "prowler": "recon", "seekers": "recon",
    "trailblazer": "recon", "stealth-drone": "recon", "zero-point": "recon", "wingman": "recon",
    # placeable traps and sentries
    "trapwire": "trap", "spycam": "trap", "alarmbot": "trap", "turret": "trap", "nanoswarm": "trap",
    "sonic-sensor": "trap", "trademark": "trap", "razorvine": "trap", "gravnet": "trap",
    # walls and barriers
    "barrier-orb": "wall", "barrier-mesh": "wall", "shear": "wall", "fast-lane": "wall", "blaze": "wall",
    "contingency": "wall",
    # damage utility
    "snake-bite": "damage", "incendiary": "damage", "hot-hands": "damage", "paint-shells": "damage",
    "boom-bot": "damage", "frag-ment": "damage", "mosh-pit": "damage", "shock-bolt": "damage",
    "guided-salvo": "damage", "special-delivery": "control", "aftershock": "damage",
    # crowd control
    "fault-line": "control", "relay-bolt": "control", "nova-pulse": "control", "gravity-well": "control",
    "slow-orb": "control", "seize": "control", "meddle": "control", "undercut": "control",
    "saturate": "control",
    # movement
    "updraft": "movement", "tailwind": "movement", "high-gear": "movement", "blast-pack": "movement",
    "gatecrash": "movement", "shrouded-step": "movement", "rendezvous": "movement", "fakeout": "decoy",
    "dimensional-drift": "ultimate", "stars": "placement",
    # sustain
    "healing-orb": "support", "regrowth": "support", "stim-beacon": "support", "double-tap": "support",
    "pick-me-up": "support", "devour": "support", "headhunter": "weapon",
    # ultimates
    "annihilation": "ultimate", "armageddon": "ultimate", "convergent-paths": "ultimate",
    "from-the-shadows": "ultimate", "hunter's-fury": "ultimate", "kill-contract": "ultimate",
    "lockdown": "ultimate", "neural-theft": "ultimate", "nightfall": "ultimate", "not-dead-yet": "ultimate",
    "null-cmd": "ultimate", "orbital-strike": "ultimate", "reckoning": "ultimate", "resurrection": "ultimate",
    "rolling-thunder": "ultimate", "showstopper": "ultimate", "steel-garden": "ultimate", "thrash": "ultimate",
    "refract": "ultimate",
}

ANALYSED_CATEGORIES = ("smoke", "flash", "recon", "trap", "damage", "control", "wall", "movement")

# Rough price ordering of primary weapons, used only to name a player's main weapon.
PRIMARY_WEAPONS: dict[str, int] = {
    "odin": 9, "operator": 8, "vandal": 7, "phantom": 7, "guardian": 6, "marshal": 6, "outlaw": 6,
    "bulldog": 5, "ares": 5, "judge": 4, "spectre": 4, "bucky": 3, "stinger": 3,
    "sheriff": 2, "ghost": 1, "frenzy": 1, "shorty": 1, "classic": 0,
}


def ability_category(ability_id: str | None) -> str:
    if not ability_id:
        return "other"
    return ABILITY_CATEGORY.get(ability_id, "other")


def main_weapon(item_ids: list[str]) -> str | None:
    ranked = [item for item in item_ids if item in PRIMARY_WEAPONS]
    if not ranked:
        return None
    return max(ranked, key=lambda item: PRIMARY_WEAPONS[item])


def display_name(identifier: str | None) -> str:
    """Readable form of a GRID identifier, e.g. "toxic-screen" -> "Toxic Screen"."""
    if not identifier:
        return ""
    return " ".join(part[:1].upper() + part[1:] for part in identifier.replace("-", " ").split())
