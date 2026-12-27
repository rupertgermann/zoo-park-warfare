# Glossary

**Gender**
A cosmetic per-actor property, male or female, that only the Park visitor species has; it changes model, voice pitch and the per-actor species name, never the game rules.
_Avoid_: variant, skin

**Game event**
Something that happened in a match (`ko`, `damage`, `special`, `bossLand`, ...), announced by `game.js` and heard through `g.on(type, fn)`. The rules only say what happened; the HUD (`ui.js`), the bot chat and `sounds.js` decide how it looks and sounds.
_Avoid_: callback, hook, cue
